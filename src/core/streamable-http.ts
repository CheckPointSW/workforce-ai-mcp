/**
 * StreamableHTTP server setup for HTTP-based MCP communication using Hono
 */
import { Hono, Context } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { v4 as uuid } from 'uuid';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { InitializeRequestSchema, JSONRPCError } from '@modelcontextprotocol/sdk/types.js';
import { toReqRes, toFetchResponse } from 'fetch-to-node';

import { SERVER_NAME, SERVER_VERSION } from './consts.js';

const SESSION_ID_HEADER_NAME = 'mcp-session-id';
const JSON_RPC = '2.0';

class MCPStreamableHttpServer {
  createServer: () => Server;
  transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};
  lastSessionId: string | undefined;

  constructor(createServer: () => Server) {
    this.createServer = createServer;
  }

  async handleGetRequest(c: Context) {
    console.error('GET request received - StreamableHTTP transport only supports POST');
    return c.text('Method Not Allowed', 405, { Allow: 'POST' });
  }

  async handlePostRequest(c: Context) {
    const sessionId = c.req.header(SESSION_ID_HEADER_NAME);
    console.error(
      `POST request received ${sessionId ? 'with session ID: ' + sessionId : 'without session ID'}`,
    );

    try {
      // Read the body text once, then create a new Request with that body
      // so toReqRes gets a fresh unconsumed stream
      const bodyText = await c.req.text();
      const body = JSON.parse(bodyText);
      const freshRequest = new Request(c.req.raw.url, {
        method: c.req.raw.method,
        headers: c.req.raw.headers,
        body: bodyText,
      });
      const { req, res } = toReqRes(freshRequest);

      // Reuse existing transport if we have an explicit session ID
      if (sessionId && this.transports[sessionId]) {
        const transport = this.transports[sessionId];
        await transport.handleRequest(req, res, body);
        res.on('close', () => {
          console.error(`Request closed for session ${sessionId}`);
        });
        return toFetchResponse(res);
      }

      // Create new transport for initialize requests (before fallback)
      if (this.isInitializeRequest(body)) {

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => uuid(),
        });

        transport.onerror = (err) => {
          console.error('StreamableHTTP transport error:', err);
        };

        const server = this.createServer();
        await server.connect(transport);
        await transport.handleRequest(req, res, body);

        const newSessionId = transport.sessionId;
        if (newSessionId) {
          console.error(`New session established: ${newSessionId}`);
          this.transports[newSessionId] = transport;
          this.lastSessionId = newSessionId;

          transport.onclose = () => {
            console.error(`Session closed: ${newSessionId}`);
            delete this.transports[newSessionId];
            if (this.lastSessionId === newSessionId) {
              this.lastSessionId = undefined;
            }
          };
        }

        res.on('close', () => {
          console.error(`Request closed for new session`);
        });

        return toFetchResponse(res);
      }

      // Fallback: route session-less non-initialize requests to the last active session
      if (!sessionId && this.lastSessionId && this.transports[this.lastSessionId]) {
        // Inject the session ID header so the transport's own validation passes
        const fallbackRequest = new Request(c.req.raw.url, {
          method: c.req.raw.method,
          headers: new Headers([...c.req.raw.headers.entries(), [SESSION_ID_HEADER_NAME, this.lastSessionId]]),
          body: bodyText,
        });
        const { req: fallbackReq, res: fallbackRes } = toReqRes(fallbackRequest);
        const transport = this.transports[this.lastSessionId];
        await transport.handleRequest(fallbackReq, fallbackRes, body);
        fallbackRes.on('close', () => {
          console.error(`Request closed for fallback session ${this.lastSessionId}`);
        });
        return toFetchResponse(fallbackRes);
      }

      return c.json(this.createErrorResponse('Bad Request: invalid session ID or method.'), 400);
    } catch (error) {
      console.error('Error handling MCP request:', error);
      return c.json(this.createErrorResponse('Internal server error.'), 500);
    }
  }

  private createErrorResponse(message: string): JSONRPCError {
    return {
      jsonrpc: JSON_RPC,
      error: { code: -32000, message },
      id: uuid(),
    };
  }

  private isInitializeRequest(body: any): boolean {
    const isInitial = (data: any) => InitializeRequestSchema.safeParse(data).success;
    if (Array.isArray(body)) {
      return body.some((request) => isInitial(request));
    }
    return isInitial(body);
  }
}

/**
 * Sets up a web server for the MCP server using StreamableHTTP transport
 */
export async function setupStreamableHttpServer(createServer: () => Server, port = 9096) {
  const app = new Hono();

  app.use('*', cors());

  const mcpHandler = new MCPStreamableHttpServer(createServer);

  app.get('/health', (c) => {
    return c.json({ status: 'OK', server: SERVER_NAME, version: SERVER_VERSION });
  });

  app.get('/mcp', (c) => mcpHandler.handleGetRequest(c));
  app.post('/mcp', (c) => mcpHandler.handlePostRequest(c));

  app.get('/*', async (c) => {
    return c.text('Not Found', 404);
  });

  serve(
    { fetch: app.fetch, port },
    (info) => {
      console.error(`MCP StreamableHTTP Server running at http://localhost:${info.port}`);
      console.error(`- MCP Endpoint: http://localhost:${info.port}/mcp`);
      console.error(`- Health Check: http://localhost:${info.port}/health`);
    },
  );

  return app;
}
