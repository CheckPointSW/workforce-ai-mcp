import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildRequest, buildResult, buildErrorResult } from '../src/executer/executer.js';
import { McpToolDefinition } from '../src/types/types.js';
import { AxiosResponse } from 'axios';
import { z } from 'zod';

vi.mock('../src/core/session.js', () => ({
  sessionManager: {
    get baseUrl() {
      return 'https://gw.example.com';
    },
    get authToken() {
      return 'test-jwt';
    },
  },
}));

function makeDef(overrides: Partial<McpToolDefinition> = {}): McpToolDefinition {
  return {
    name: 'test-tool',
    description: '',
    inputSchema: {},
    method: 'get',
    pathTemplate: '/app/genai-protect-policy/mcp/v1/policy/chats/rulebase',
    executionParameters: [],
    requestBodyContentType: undefined,
    securityRequirements: [],
    zodValidationSchema: z.object({}),
    ...overrides,
  };
}

describe('buildRequest', () => {
  const originalPrefix = process.env.REMOVE_CI_PREFIX;

  afterEach(() => {
    if (originalPrefix === undefined) {
      delete process.env.REMOVE_CI_PREFIX;
    } else {
      process.env.REMOVE_CI_PREFIX = originalPrefix;
    }
  });

  // --- basic request building ---

  it('builds GET request with correct URL and auth header', () => {
    delete process.env.REMOVE_CI_PREFIX;
    const req = buildRequest(makeDef(), {});
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://gw.example.com/app/genai-protect-policy/mcp/v1/policy/chats/rulebase',
    );
    expect(req.headers?.['Authorization']).toBe('Bearer test-jwt');
    expect(req.headers?.['Accept']).toBe('application/json');
    expect(req.headers?.['x-api-source']).toBe('mcp');
  });

  it('uppercases the HTTP method', () => {
    const req = buildRequest(makeDef({ method: 'post' }), {});
    expect(req.method).toBe('POST');
  });

  // --- path parameters ---

  it('replaces path parameters and encodes them', () => {
    delete process.env.REMOVE_CI_PREFIX;
    const def = makeDef({
      pathTemplate: '/api/{groupId}/items/{itemId}',
      executionParameters: [
        { name: 'groupId', in: 'path' },
        { name: 'itemId', in: 'path' },
      ],
    });
    const req = buildRequest(def, { groupId: 'a/b', itemId: 'c d' });
    expect(req.url).toBe('https://gw.example.com/api/a%2Fb/items/c%20d');
  });

  it('throws when path parameters are unresolved', () => {
    const def = makeDef({
      pathTemplate: '/api/{missing}',
      executionParameters: [{ name: 'missing', in: 'path' }],
    });
    expect(() => buildRequest(def, {})).toThrow('Failed to resolve path parameters');
  });

  // --- query parameters ---

  it('passes query parameters', () => {
    const def = makeDef({
      pathTemplate: '/api/items',
      executionParameters: [
        { name: 'page', in: 'query' },
        { name: 'limit', in: 'query' },
      ],
    });
    const req = buildRequest(def, { page: 1, limit: 20 });
    expect(req.params).toEqual({ page: 1, limit: 20 });
  });

  it('omits undefined/null query parameters', () => {
    const def = makeDef({
      pathTemplate: '/api/items',
      executionParameters: [
        { name: 'page', in: 'query' },
        { name: 'filter', in: 'query' },
      ],
    });
    const req = buildRequest(def, { page: 1 });
    expect(req.params).toEqual({ page: 1 });
  });

  // --- header parameters ---

  it('injects header parameters with lowercased keys', () => {
    const def = makeDef({
      pathTemplate: '/api/items',
      executionParameters: [{ name: 'X-Custom-Header', in: 'header' }],
    });
    const req = buildRequest(def, { 'X-Custom-Header': 'hello' });
    expect(req.headers?.['x-custom-header']).toBe('hello');
  });

  // --- request body ---

  it('includes request body and content-type when defined', () => {
    const def = makeDef({
      pathTemplate: '/api/items',
      requestBodyContentType: 'application/json',
    });
    const body = { name: 'test', value: 42 };
    const req = buildRequest(def, { requestBody: body });
    expect(req.data).toEqual(body);
    expect(req.headers?.['content-type']).toBe('application/json');
  });

  it('omits data when requestBody arg is missing', () => {
    const def = makeDef({
      pathTemplate: '/api/items',
      requestBodyContentType: 'application/json',
    });
    const req = buildRequest(def, {});
    expect(req.data).toBeUndefined();
  });

  // --- REMOVE_CI_PREFIX ---

  it('strips matching prefix from path', () => {
    process.env.REMOVE_CI_PREFIX = '/app/genai-protect-policy';
    const req = buildRequest(makeDef(), {});
    expect(req.url).toBe('https://gw.example.com/mcp/v1/policy/chats/rulebase');
  });

  it('leaves path unchanged when prefix does not match', () => {
    process.env.REMOVE_CI_PREFIX = '/other/prefix';
    const req = buildRequest(makeDef(), {});
    expect(req.url).toBe(
      'https://gw.example.com/app/genai-protect-policy/mcp/v1/policy/chats/rulebase',
    );
  });

  it('leaves path unchanged when env var is not set', () => {
    delete process.env.REMOVE_CI_PREFIX;
    const req = buildRequest(makeDef(), {});
    expect(req.url).toBe(
      'https://gw.example.com/app/genai-protect-policy/mcp/v1/policy/chats/rulebase',
    );
  });

  it('strips prefix after path parameter resolution', () => {
    process.env.REMOVE_CI_PREFIX = '/app/genai-protect-policy';
    const def = makeDef({
      pathTemplate: '/app/genai-protect-policy/mcp/v1/policy/{policyId}/rules',
      executionParameters: [{ name: 'policyId', in: 'path' }],
    });
    const req = buildRequest(def, { policyId: '42' });
    expect(req.url).toBe('https://gw.example.com/mcp/v1/policy/42/rules');
  });
});

describe('buildResult', () => {
  it('formats a JSON response', () => {
    const response = { status: 200, data: { id: 1, name: 'test' } } as AxiosResponse;
    const result = buildResult(response);
    const text = (result.content[0] as any).text;
    expect(text).toContain('Status: 200');
    expect(text).toContain('"id": 1');
    expect(text).toContain('"name": "test"');
  });

  it('handles empty response body', () => {
    const response = { status: 204, data: null } as AxiosResponse;
    const result = buildResult(response);
    const text = (result.content[0] as any).text;
    expect(text).toContain('Status: 204');
    expect(text).toContain('No body content');
  });

  it('handles undefined data', () => {
    const response = { status: 204, data: undefined } as AxiosResponse;
    const result = buildResult(response);
    const text = (result.content[0] as any).text;
    expect(text).toContain('No body content');
  });

  it('handles string response data', () => {
    const response = { status: 200, data: 'plain text response' } as AxiosResponse;
    const result = buildResult(response);
    const text = (result.content[0] as any).text;
    expect(text).toContain('plain text response');
  });
});

describe('buildErrorResult', () => {
  it('handles plain Error', () => {
    const result = buildErrorResult(new Error('something broke'));
    const text = (result.content[0] as any).text;
    expect(text).toBe('something broke');
  });

  it('handles non-Error values', () => {
    const result = buildErrorResult('string error');
    const text = (result.content[0] as any).text;
    expect(text).toBe('Unexpected error: string error');
  });

  it('handles numeric error', () => {
    const result = buildErrorResult(42);
    const text = (result.content[0] as any).text;
    expect(text).toBe('Unexpected error: 42');
  });
});
