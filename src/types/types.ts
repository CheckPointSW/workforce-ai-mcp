import { z } from 'zod';

/**
 * Interface for MCP Tool Definition
 */
export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: any;
  method: string;
  pathTemplate: string;
  executionParameters: { name: string; in: string }[];
  requestBodyContentType?: string;
  securityRequirements: any[];
  zodValidationSchema: z.ZodTypeAny;
}

/**
 * Type definition for JSON objects
 */
export type JsonObject = Record<string, any>;

/**
 * Enum for MCP transport modes
 */
export enum McpTransportMode {
  HTTP = 'http',
  STDIO = 'stdio',
}

/**
 * OpenAPI spec types used for tool filtering
 */
export interface ToolOperation {
  'x-tool-name'?: string;
  'x-tool-description'?: string;
  'x-access-mode'?: string;
  operationId?: string;
  summary?: string;
  parameters?: unknown[];
  requestBody?: unknown;
  [key: string]: unknown;
}

export interface OpenApiSpec {
  paths: Record<string, Record<string, ToolOperation>>;
  [key: string]: unknown;
}
