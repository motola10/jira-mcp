/**
 * MCP Protocol Types
 * 
 * Type definitions for MCP protocol components including tool definitions,
 * tool results, and JSON Schema structures.
 */

/**
 * JSON Schema type for MCP tool input validation
 * 
 * Must conform to JSON Schema Draft 7 or later.
 * Used for MCP protocol tool schema specification.
 */
export type JSONSchema = {
  type: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  description?: string;
  [key: string]: unknown;
};

/**
 * Tool handler function signature
 * 
 * Async function that executes a tool with validated input arguments.
 * Returns a ToolResult indicating success or failure.
 */
export type ToolHandler = (args: unknown) => Promise<ToolResult>;

/**
 * Tool execution result
 * 
 * All MCP tool responses must use this format for consistency.
 */
export type ToolResult =
  | { success: true; data: unknown }
  | { success: false; error: { code: string; message: string } };

/**
 * Tool definition interface
 * 
 * Complete definition of an MCP tool including metadata, input schema,
 * and execution handler.
 */
export interface ToolDefinition {
  /** MCP tool name (e.g., "create_issue") */
  name: string;
  /** Human-readable tool description */
  description: string;
  /** JSON Schema for input validation (MCP format) */
  inputSchema: JSONSchema;
  /** Async function that executes the tool */
  handler: ToolHandler;
}

/**
 * Validation error details
 * 
 * Represents a single validation error with field path, message, and error code.
 */
export type ValidationError = {
  /** Field path (e.g., "issue_key" or "fields.summary") */
  field: string;
  /** Human-readable error message */
  message: string;
  /** Error code (e.g., "REQUIRED", "INVALID_TYPE") */
  code: string;
};

/**
 * Validation result
 * 
 * Result of schema validation, either valid or containing validation errors.
 */
export type ValidationResult =
  | { valid: true }
  | {
      valid: false;
      errors: ValidationError[];
    };

