import { describe, it, expect, vi, beforeEach } from 'vitest';
import { McpToolDefinition } from '../src/types/types.js';
import { z } from 'zod';

function makeToolMap(names: string[]): Map<string, McpToolDefinition> {
  const map = new Map<string, McpToolDefinition>();
  for (const name of names) {
    map.set(name, {
      name,
      description: '',
      inputSchema: {},
      method: 'get',
      pathTemplate: `/api/${name}`,
      executionParameters: [],
      requestBodyContentType: undefined,
      securityRequirements: [],
      zodValidationSchema: z.object({}),
    });
  }
  return map;
}

// Mock readFileSync before importing filterTools
vi.mock('fs', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    readFileSync: vi.fn().mockReturnValue(
      JSON.stringify({
        paths: {
          '/api/read-tool': {
            get: { 'x-tool-name': 'read-tool', 'x-access-mode': 'read' },
          },
          '/api/write-tool': {
            post: { 'x-tool-name': 'write-tool', 'x-access-mode': 'write' },
          },
          '/api/another-write': {
            put: { 'x-tool-name': 'another-write', 'x-access-mode': 'write' },
          },
          '/api/no-mode': {
            get: { 'x-tool-name': 'no-mode-tool' },
          },
        },
      }),
    ),
  };
});

describe('filterTools', () => {
  let filterTools: typeof import('../src/tool-filter.js').filterTools;

  beforeEach(async () => {
    const mod = await import('../src/tool-filter.js');
    filterTools = mod.filterTools;
  });

  it('keeps all tools when enableWrite is true', () => {
    const map = makeToolMap(['read-tool', 'write-tool', 'another-write', 'no-mode-tool']);
    filterTools(map, true);
    expect(map.size).toBe(4);
  });

  it('removes write tools when enableWrite is false', () => {
    const map = makeToolMap(['read-tool', 'write-tool', 'another-write', 'no-mode-tool']);
    filterTools(map, false);
    expect(map.has('read-tool')).toBe(true);
    expect(map.has('no-mode-tool')).toBe(true);
    expect(map.has('write-tool')).toBe(false);
    expect(map.has('another-write')).toBe(false);
  });

  it('handles map with no write tools gracefully', () => {
    const map = makeToolMap(['read-tool', 'no-mode-tool']);
    filterTools(map, false);
    expect(map.size).toBe(2);
  });

  it('handles empty map', () => {
    const map = makeToolMap([]);
    filterTools(map, false);
    expect(map.size).toBe(0);
  });
});
