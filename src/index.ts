#!/usr/bin/env node
/**
 * Workforce AI MCP Server
 *
 * MCP server that exposes Check Point Workforce AI tools for LLM consumption.
 * Supports both stdio and HTTP (StreamableHTTP) transport modes.
 *
 * Environment variables:
 *   CP_CI_CLIENT_ID     - CloudInfra API key client ID (required)
 *   CP_CI_ACCESS_KEY    - CloudInfra API key secret (required)
 *   CP_CI_GATEWAY       - CloudInfra gateway URL (required)
 *   WRITE_MODE - Enable write tools (default: false)
 *   MCP_MODE            - Transport mode: "stdio" or "http" (required)
 *   PORT                - HTTP port (required when MCP_MODE=http)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
  type CallToolResult,
  type CallToolRequest,
} from '@modelcontextprotocol/sdk/types.js';

import { setupStreamableHttpServer } from './core/streamable-http.js';
import { toolDefinitionMap } from './tools/tools.g.js';
import { executeTool } from './executer/executer.js';
import { SERVER_NAME, SERVER_VERSION } from './core/consts.js';
import { sessionManager } from './core/session.js';
import { McpTransportMode } from './types/types.js';
import { filterTools } from './tool-filter.js';

/**
 * Creates a new MCP Server instance with tool handlers registered.
 * HTTP mode requires a separate Server per session.
 */
function createServer(): Server {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const toolsForClient: Tool[] = Array.from(toolDefinitionMap.values()).map((def) => ({
      name: def.name,
      description: def.description,
      inputSchema: def.inputSchema,
    }));
    return { tools: toolsForClient };
  });

  server.setRequestHandler(
    CallToolRequestSchema,
    async (request: CallToolRequest): Promise<CallToolResult> => {
      const { name: toolName, arguments: toolArgs } = request.params;
      const toolDefinition = toolDefinitionMap.get(toolName);
      if (!toolDefinition) {
        console.error(`Error: Unknown tool requested: ${toolName}`);
        return { content: [{ type: 'text', text: `Error: Unknown tool requested: ${toolName}` }] };
      }
      return await executeTool(toolName, toolDefinition, toolArgs ?? {});
    },
  );

  return server;
}

async function main() {
  // Load config from environment
  const clientId = process.env.CP_CI_CLIENT_ID;
  const accessKey = process.env.CP_CI_ACCESS_KEY;
  const gateway = process.env.CP_CI_GATEWAY;
  const apiBaseOverride = process.env.CP_CI_API_BASE_URL;
  const enableWrite = process.env.WRITE_MODE?.toLowerCase() === 'true';
  const rawMcpMode = process.env.MCP_MODE;
  const port = +(process.env.PORT || '0');

  // Validate required env vars
  if (!clientId || !accessKey || !gateway) {
    console.error('Error: Missing required environment variables.');
    console.error('Required: CP_CI_CLIENT_ID, CP_CI_ACCESS_KEY, CP_CI_GATEWAY');
    process.exit(1);
  }

  if (!rawMcpMode || !Object.values(McpTransportMode).includes(rawMcpMode as McpTransportMode)) {
    console.error(`Error: MCP_MODE must be one of: ${Object.values(McpTransportMode).join(', ')}`);
    process.exit(1);
  }

  const mcpMode = rawMcpMode as McpTransportMode;

  if (mcpMode === McpTransportMode.HTTP && !port) {
    console.error('Error: PORT is required for HTTP mode.');
    process.exit(1);
  }

  console.error(`[main] Starting Workforce AI MCP server`);
  console.error(`[main] Gateway: ${gateway}`);
  console.error(`[main] Write tools: ${enableWrite ? 'ENABLED' : 'disabled'}`);
  console.error(`[main] Transport: ${mcpMode}`);

  // Filter tools by access mode (removes write tools from the map if not enabled)
  filterTools(toolDefinitionMap, enableWrite);

  // Connect to CloudInfra
  try {
    await sessionManager.connect(gateway, clientId, accessKey, apiBaseOverride);
  } catch (error) {
    console.error('Error connecting to CloudInfra gateway:', error);
    process.exit(1);
  }

  // Set up transport
  try {
    if (mcpMode === McpTransportMode.STDIO) {
      console.error('Starting MCP server with StdioServerTransport');
      const server = createServer();
      const stdioTransport = new StdioServerTransport();
      await server.connect(stdioTransport);
      console.error('MCP Server with StdioServerTransport is ready');
    } else {
      console.error(`Starting MCP server with StreamableHTTP on port ${port}`);
      await setupStreamableHttpServer(createServer, port);
    }
  } catch (error) {
    console.error('Error setting up server transport:', error);
    process.exit(1);
  }
}

async function cleanup() {
  console.error('Shutting down MCP server...');
  sessionManager.disconnect();
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

// Prevent crashes from unhandled errors
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception (server will continue):', error);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (server will continue):', reason);
});

main().catch((error) => {
  console.error('Fatal error in main execution:', error);
  process.exit(1);
});
