/**
 * Integration tests — spin up a real MCP server over HTTP, then exercise
 * it via the MCP StreamableHTTP client protocol.
 *
 * Required env vars (or .env file):
 *   CP_CI_CLIENT_ID, CP_CI_ACCESS_KEY, CP_CI_GATEWAY
 *
 * Run:  yarn test:integration
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync } from 'fs';
import { ChildProcess, fork } from 'child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Load .env when running locally
if (existsSync('.env')) {
  const dotenv = await import('dotenv');
  dotenv.config();
}

const PORT = 19876;
const MCP_URL = `http://localhost:${PORT}/mcp`;

/* ------------------------------------------------------------------ */
/*  Server lifecycle                                                   */
/* ------------------------------------------------------------------ */

let serverProcess: ChildProcess;
let mcpClient: Client;
let transport: StreamableHTTPClientTransport;

/** Start the real MCP server as a child process */
async function startServer(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server failed to start within 15s')), 15_000);

    serverProcess = fork('./src/index.ts', [], {
      execArgv: ['--import', 'tsx'],
      env: {
        ...process.env,
        CP_CI_CLIENT_ID: process.env.CP_CI_CLIENT_ID,
        CP_CI_ACCESS_KEY: process.env.CP_CI_ACCESS_KEY,
        CP_CI_GATEWAY: process.env.CP_CI_GATEWAY,
        MCP_MODE: 'http',
        PORT: String(PORT),
        WRITE_MODE: 'true',
      },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });

    serverProcess.stderr?.on('data', (data: Buffer) => {
      const msg = data.toString();
      if (msg.includes('MCP StreamableHTTP Server running')) {
        clearTimeout(timeout);
        resolve();
      }
    });

    serverProcess.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    serverProcess.on('exit', (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timeout);
        reject(new Error(`Server exited with code ${code}`));
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

async function callTool(name: string, args: Record<string, any> = {}): Promise<any> {
  const result = await mcpClient.callTool({ name, arguments: args });
  const text = (result.content as any[])[0].text as string;
  const jsonStart = text.indexOf('\n');
  if (jsonStart === -1 || !text.startsWith('API Response')) {
    throw new Error(text);
  }
  return JSON.parse(text.slice(jsonStart + 1));
}

async function cleanupRulebase(listToolName: string) {
  try {
    const data = await callTool(listToolName);
    for (const rule of data.rules || []) {
      try {
        await callTool('delete_rule', { rule_id: rule.rule_id });
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/*  Connection lifecycle                                               */
/* ------------------------------------------------------------------ */

beforeAll(async () => {
  const clientId = process.env.CP_CI_CLIENT_ID;
  const accessKey = process.env.CP_CI_ACCESS_KEY;
  const gateway = process.env.CP_CI_GATEWAY;

  if (!clientId || !accessKey || !gateway) {
    throw new Error('Integration tests require CP_CI_CLIENT_ID, CP_CI_ACCESS_KEY, and CP_CI_GATEWAY');
  }

  // 1. Start the real MCP server
  await startServer();

  // 2. Connect an MCP client via StreamableHTTP
  transport = new StreamableHTTPClientTransport(new URL(MCP_URL));
  mcpClient = new Client({ name: 'integration-test', version: '1.0.0' });
  await mcpClient.connect(transport);

  // 3. Clean slate
  await cleanupRulebase('list_chats_rules');
  await cleanupRulebase('list_ai_access_rules');
  await cleanupRulebase('list_agents_rules');
  await new Promise((r) => setTimeout(r, 2000));
}, 60_000);

afterAll(async () => {
  // Clean up rules
  await cleanupRulebase('list_chats_rules');
  await cleanupRulebase('list_ai_access_rules');
  await cleanupRulebase('list_agents_rules');

  // Disconnect MCP client
  await mcpClient?.close();

  // Kill server process
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      serverProcess.on('exit', () => resolve());
      setTimeout(resolve, 5000);
    });
  }
}, 60_000);

/* ------------------------------------------------------------------ */
/*  Tool listing via MCP protocol                                      */
/* ------------------------------------------------------------------ */

describe('MCP Protocol', () => {
  it('should list tools via MCP', async () => {
    const { tools } = await mcpClient.listTools();
    expect(tools.length).toBeGreaterThan(0);
    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toContain('list_chats_rules');
    expect(toolNames).toContain('create_chats_rule');
    expect(toolNames).toContain('delete_rule');
  }, 15_000);
});

/* ------------------------------------------------------------------ */
/*  GenAI Chats Rule CRUD                                              */
/* ------------------------------------------------------------------ */

describe('GenAI Chats Rule CRUD', () => {
  let ruleId: string;

  it('should create a chats rule', async () => {
    const data = await callTool('create_chats_rule', {
      requestBody: {
        name: 'Test DLP Rule',
        description: 'Integration test',
        order: 0,
        policy: {
          event_types: ['file_upload'],
          action: 'prevent',
          logging: 'enabled',
          services_and_application: { mode: 'all' },
          data_types: [{
            id: 'cf0523c1-537e-4a4b-8bb8-084b7b9e0b45',
            name: 'Credit Card Number',
            type: 'PRE_DEFINED',
          }],
        },
      },
    });
    ruleId = data.rule_id;
    expect(ruleId).toBeTruthy();
  }, 30_000);

  it('should read the chats rule back', async () => {
    const data = await callTool('list_chats_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeTruthy();
    expect(rule.name).toBe('Test DLP Rule');
    expect(rule.active).toBe(true);
  }, 30_000);

  it('should update rule info', async () => {
    await callTool('set_rule_info', {
      rule_id: ruleId,
      name: 'Test DLP Rule Updated',
      description: 'Updated',
    });
    const data = await callTool('list_chats_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.name).toBe('Test DLP Rule Updated');
    expect(rule.description).toBe('Updated');
  }, 30_000);

  it('should patch chats policy', async () => {
    await callTool('patch_chats_policy', {
      requestBody: {
        rule_id: ruleId,
        policy: {
          action: 'detect',
          data_types: [{
            id: 'cf0523c1-537e-4a4b-8bb8-084b7b9e0b45',
            name: 'Credit Card Number',
            type: 'PRE_DEFINED',
          }],
        },
      },
    });
    const data = await callTool('list_chats_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.policy.action).toBe('detect');
  }, 30_000);

  it('should disable the rule', async () => {
    await callTool('set_rule_active', { rule_id: ruleId, active: false });
    const data = await callTool('list_chats_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.active).toBe(false);
  }, 30_000);

  it('should delete the rule', async () => {
    await callTool('delete_rule', { rule_id: ruleId });
    const data = await callTool('list_chats_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeFalsy();
  }, 30_000);
});

/* ------------------------------------------------------------------ */
/*  AI Access Rule CRUD                                                */
/* ------------------------------------------------------------------ */

describe('AI Access Rule CRUD', () => {
  let ruleId: string;

  it('should create an access rule', async () => {
    const data = await callTool('create_ai_access_rule', {
      requestBody: {
        name: 'Test Access Rule',
        description: 'Integration test',
        order: 0,
        policy: {
          action: 'block',
          logging: 'enabled',
          services_and_application: {
            mode: 'selected',
            genai_application: [{ id: 1, mode: 'all' }],
          },
        },
      },
    });
    ruleId = data.rule_id;
    expect(ruleId).toBeTruthy();
  }, 30_000);

  it('should read the access rule back', async () => {
    const data = await callTool('list_ai_access_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeTruthy();
    expect(rule.name).toBe('Test Access Rule');
  }, 30_000);

  it('should update rule info', async () => {
    await callTool('set_rule_info', {
      rule_id: ruleId,
      name: 'Test Access Rule v2',
      description: 'v2',
    });
    const data = await callTool('list_ai_access_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.name).toBe('Test Access Rule v2');
  }, 30_000);

  it('should delete the access rule', async () => {
    await callTool('delete_rule', { rule_id: ruleId });
    const data = await callTool('list_ai_access_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeFalsy();
  }, 30_000);
});

/* ------------------------------------------------------------------ */
/*  GenAI Agents Rule CRUD                                             */
/* ------------------------------------------------------------------ */

describe('GenAI Agents Rule CRUD', () => {
  let ruleId: string;

  it('should create an agents rule', async () => {
    const data = await callTool('create_agents_rule', {
      requestBody: {
        name: 'Test Agents Rule',
        description: 'Integration test',
        order: 0,
        policy: {
          action: 'allow',
          logging: 'enabled',
          clients: { mode: 'all' },
          servers: { mcp_servers_mode: 'all' },
          tooling: { match_mode: 'tools_include' },
        },
      },
    });
    ruleId = data.rule_id;
    expect(ruleId).toBeTruthy();
  }, 30_000);

  it('should read the agents rule back', async () => {
    const data = await callTool('list_agents_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeTruthy();
    expect(rule.name).toBe('Test Agents Rule');
  }, 30_000);

  it('should delete the agents rule', async () => {
    await callTool('delete_rule', { rule_id: ruleId });
    const data = await callTool('list_agents_rules');
    const rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule).toBeFalsy();
  }, 30_000);
});

/* ------------------------------------------------------------------ */
/*  Rulebase Read                                                      */
/* ------------------------------------------------------------------ */

describe('Rulebase Read', () => {
  it('should get chats rulebase', async () => {
    const data = await callTool('list_chats_rules');
    expect(Array.isArray(data.rules)).toBe(true);
  }, 15_000);

  it('should get access rulebase', async () => {
    const data = await callTool('list_ai_access_rules');
    expect(Array.isArray(data.rules)).toBe(true);
  }, 15_000);

  it('should get agents rulebase', async () => {
    const data = await callTool('list_agents_rules');
    expect(Array.isArray(data.rules)).toBe(true);
  }, 15_000);
});

/* ------------------------------------------------------------------ */
/*  SetActive Toggle                                                   */
/* ------------------------------------------------------------------ */

describe('SetActive Toggle', () => {
  let ruleId: string;

  beforeAll(async () => {
    const data = await callTool('create_chats_rule', {
      requestBody: {
        name: 'Toggle Test Rule',
        order: 0,
        policy: {
          event_types: ['prompt'],
          action: 'detect',
          logging: 'enabled',
          services_and_application: { mode: 'all' },
          data_types: [{
            id: 'cf0523c1-537e-4a4b-8bb8-084b7b9e0b45',
            name: 'Credit Card Number',
            type: 'PRE_DEFINED',
          }],
        },
      },
    });
    ruleId = data.rule_id;
  }, 30_000);

  afterAll(async () => {
    try {
      await callTool('delete_rule', { rule_id: ruleId });
    } catch { /* ignore */ }
  }, 30_000);

  it('should disable and re-enable a rule', async () => {
    // Disable
    await callTool('set_rule_active', { rule_id: ruleId, active: false });
    let data = await callTool('list_chats_rules');
    let rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.active).toBe(false);

    // Re-enable
    await callTool('set_rule_active', { rule_id: ruleId, active: true });
    data = await callTool('list_chats_rules');
    rule = data.rules.find((r: any) => r.rule_id === ruleId);
    expect(rule.active).toBe(true);
  }, 30_000);
});
