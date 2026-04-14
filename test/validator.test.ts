import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { validateLLMArgs } from '../src/executer/validator.js';
import { McpToolDefinition } from '../src/types/types.js';

function makeDef(schema: z.ZodTypeAny): McpToolDefinition {
  return {
    name: 'test-tool',
    description: '',
    inputSchema: {},
    method: 'get',
    pathTemplate: '/api/test',
    executionParameters: [],
    requestBodyContentType: undefined,
    securityRequirements: [],
    zodValidationSchema: schema,
  };
}

describe('validateLLMArgs', () => {
  it('returns validated args for valid input', async () => {
    const schema = z.object({ name: z.string() });
    const result = await validateLLMArgs('tool', makeDef(schema), { name: 'hello' });
    expect(result).toEqual({ name: 'hello' });
  });

  it('strips unknown keys (zod default behavior)', async () => {
    const schema = z.object({ name: z.string() });
    const result = await validateLLMArgs('tool', makeDef(schema), {
      name: 'hello',
      extra: 'field',
    });
    expect(result).toEqual({ name: 'hello' });
  });

  it('throws with field path on validation error', async () => {
    const schema = z.object({ age: z.number().min(0) });
    await expect(validateLLMArgs('myTool', makeDef(schema), { age: -5 })).rejects.toThrow(
      /Invalid arguments for tool 'myTool'/,
    );
    await expect(validateLLMArgs('myTool', makeDef(schema), { age: -5 })).rejects.toThrow(/age/);
  });

  it('throws with multiple field errors', async () => {
    const schema = z.object({ name: z.string(), age: z.number() });
    await expect(validateLLMArgs('t', makeDef(schema), {})).rejects.toThrow(
      /Invalid arguments for tool 't'/,
    );
  });

  it('treats null args as empty object', async () => {
    const schema = z.object({ name: z.string().optional() });
    const result = await validateLLMArgs('tool', makeDef(schema), null as any);
    expect(result).toEqual({});
  });

  it('treats non-object args as empty object', async () => {
    const schema = z.object({ name: z.string().optional() });
    const result = await validateLLMArgs('tool', makeDef(schema), 'bad' as any);
    expect(result).toEqual({});
  });

  it('passes through empty object for empty schema', async () => {
    const schema = z.object({});
    const result = await validateLLMArgs('tool', makeDef(schema), {});
    expect(result).toEqual({});
  });
});
