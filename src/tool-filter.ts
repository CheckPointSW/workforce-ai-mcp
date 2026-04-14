/**
 * Filters MCP tools based on access mode (read/write).
 *
 * Uses x-access-mode from the OpenAPI spec at generation time.
 * At runtime, this module removes write tools from the toolDefinitionMap
 * unless WRITE_MODE=true.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { McpToolDefinition } from './types/types.js';

interface SpecOperation {
  'x-tool-name'?: string;
  'x-access-mode'?: string;
  [key: string]: unknown;
}

/**
 * Loads the access mode map from the OpenAPI spec.
 * Returns a Set of tool names that have x-access-mode = "write".
 */
function loadWriteToolNames(): Set<string> {
  const writeTools = new Set<string>();

  try {
    const specPath = resolve(import.meta.dirname, '..', 'specs', 'openapi-mcp.json');
    const spec = JSON.parse(readFileSync(specPath, 'utf-8'));

    for (const methods of Object.values(spec.paths as Record<string, Record<string, SpecOperation>>)) {
      for (const operation of Object.values(methods)) {
        if (typeof operation !== 'object' || !operation) continue;
        const accessMode = operation['x-access-mode'] ?? 'read';
        const toolName = operation['x-tool-name'];
        if (accessMode === 'write' && toolName) {
          writeTools.add(toolName);
        }
      }
    }
  } catch (err) {
    console.error('[filter] Warning: Could not load OpenAPI spec for tool filtering:', err);
  }

  return writeTools;
}

/**
 * Filters the tool definition map in-place, removing write tools if not enabled.
 */
export function filterTools(
  toolMap: Map<string, McpToolDefinition>,
  enableWrite: boolean,
): void {
  if (enableWrite) {
    console.error(`[filter] Write tools ENABLED — all ${toolMap.size} tools available`);
    return;
  }

  const writeToolNames = loadWriteToolNames();
  let removedCount = 0;

  for (const toolName of writeToolNames) {
    if (toolMap.has(toolName)) {
      toolMap.delete(toolName);
      console.error(`[filter] Excluded WRITE tool: ${toolName}`);
      removedCount++;
    }
  }

  console.error(`[filter] ${toolMap.size} tools available, excluded ${removedCount} WRITE tools`);
}
