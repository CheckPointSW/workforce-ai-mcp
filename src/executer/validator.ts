import { ZodError } from 'zod';
import { JsonObject, McpToolDefinition } from '../types/types.js';

/**
 * Validates arguments provided to a tool against its Zod schema
 */
export async function validateLLMArgs(
  toolName: string,
  definition: McpToolDefinition,
  toolArgs: JsonObject,
): Promise<JsonObject> {
  try {
    const zodSchema = definition.zodValidationSchema;
    const argsToParse = typeof toolArgs === 'object' && toolArgs !== null ? toolArgs : {};
    return zodSchema.parse(argsToParse);
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      const validationErrorMessage = `Invalid arguments for tool '${toolName}': ${error.errors.map((e) => `${e.path.join('.')} (${e.code}): ${e.message}`).join(', ')}`;
      throw new Error(validationErrorMessage);
    }

    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new Error(`Internal error during validation setup: ${errorMessage}`);
  }
}
