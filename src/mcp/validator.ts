import { z } from 'zod';
import { logger } from '@/utils/logger.js';
import type { ToolRegistry } from './registry.js';
import type { JSONSchema, ValidationResult, ValidationError } from '@/types/mcp.js';

/**
 * Schema Validator
 * 
 * Validates all MCP tool inputs against their JSON schemas before execution.
 * Returns human-readable error messages for invalid inputs.
 * 
 * Responsibilities:
 * - Validate tool inputs against JSON schemas
 * - Convert JSON Schema to Zod schema for validation
 * - Return human-readable error messages
 * - Support nested objects and arrays
 */
export class SchemaValidator {
  private registry: ToolRegistry;

  constructor(registry: ToolRegistry) {
    this.registry = registry;
  }

  /**
   * Validate tool input against its schema
   * 
   * Retrieves the tool schema from the registry, converts it to a Zod schema,
   * and validates the input. Returns validation result with errors if invalid.
   * 
   * @param toolName - Name of the tool to validate input for
   * @param input - Input to validate (unknown type)
   * @returns ValidationResult indicating success or failure with errors
   */
  validateToolInput(toolName: string, input: unknown): ValidationResult {
    // Retrieve tool schema from registry
    const tool = this.registry.getTool(toolName);
    if (!tool) {
      return {
        valid: false,
        errors: [
          {
            field: '',
            message: `Tool '${toolName}' not found in registry`,
            code: 'TOOL_NOT_FOUND',
          },
        ],
      };
    }

    // Convert JSON Schema to Zod schema
    const zodSchema = this.jsonSchemaToZod(tool.inputSchema);

    // Validate input against Zod schema
    const result = zodSchema.safeParse(input);

    if (result.success) {
      logger.debug({
        msg: 'Tool input validation succeeded',
        toolName,
      });
      return { valid: true };
    }

    // Format Zod errors into ValidationError array
    const errors = this.formatZodErrors(result.error, toolName, tool.inputSchema);

    logger.debug({
      msg: 'Tool input validation failed',
      toolName,
      errorCount: errors.length,
    });

    return {
      valid: false,
      errors,
    };
  }

  /**
   * Convert JSON Schema to Zod schema
   * 
   * Converts a JSON Schema (from Tool Registry) to a Zod schema for validation.
   * Supports basic types (string, number, boolean, array, object) and nested structures.
   * 
   * @param schema - JSON Schema to convert
   * @returns Zod schema for validation
   */
  private jsonSchemaToZod(schema: JSONSchema): z.ZodTypeAny {
    const schemaType = schema.type;

    if (schemaType === 'string') {
      return z.string();
    }

    if (schemaType === 'number') {
      return z.number();
    }

    if (schemaType === 'boolean') {
      return z.boolean();
    }

    if (schemaType === 'array') {
      // Get items schema (default to any if not specified)
      const itemsSchema = (schema as { items?: JSONSchema }).items;
      if (itemsSchema) {
        return z.array(this.jsonSchemaToZod(itemsSchema));
      }
      return z.array(z.unknown());
    }

    if (schemaType === 'object') {
      const properties = schema.properties ?? {};
      const required = schema.required ?? [];

      // Build Zod object schema from properties
      const zodObject: Record<string, z.ZodTypeAny> = {};

      for (const [key, propSchema] of Object.entries(properties)) {
        const zodProp = this.jsonSchemaToZod(propSchema);
        // Make optional if not in required array
        zodObject[key] = required.includes(key) ? zodProp : zodProp.optional();
      }

      return z.object(zodObject);
    }

    // Fallback for unknown types
    return z.unknown();
  }

  /**
   * Format Zod validation errors into ValidationError array
   * 
   * Converts Zod's error format into human-readable ValidationError objects
   * with field paths, messages, and error codes.
   * 
   * @param zodError - Zod validation error
   * @param toolName - Tool name for error messages
   * @param schema - JSON Schema to check for required fields and types
   * @returns Array of ValidationError objects
   */
  private formatZodErrors(
    zodError: z.ZodError,
    toolName: string,
    schema: JSONSchema,
  ): ValidationError[] {
    const errors: ValidationError[] = [];

    for (const issue of zodError.issues) {
      const field = issue.path.length > 0 ? issue.path.join('.') : '';
      let message = '';
      let code = 'VALIDATION_ERROR';

      // Check if this is a missing required field
      // Zod returns invalid_type with received: "undefined" for missing required fields
      const isMissingRequired = this.isMissingRequiredField(issue, schema, issue.path);

      if (isMissingRequired) {
        code = 'REQUIRED';
        message = `Missing required field '${field}' for ${toolName} tool`;
      } else if (issue.code === z.ZodIssueCode.invalid_type) {
        // Check if expected type is array to use INVALID_ARRAY code
        const expectedType = this.getExpectedTypeForField(schema, issue.path);
        if (expectedType === 'array') {
          code = 'INVALID_ARRAY';
          message = `Field '${field}' is not a valid array for ${toolName} tool`;
        } else if (expectedType === 'string') {
          code = 'INVALID_STRING';
          message = `Field '${field}' is not a valid string for ${toolName} tool`;
        } else if (expectedType === 'number') {
          code = 'INVALID_NUMBER';
          message = `Field '${field}' is not a valid number for ${toolName} tool`;
        } else if (expectedType === 'boolean') {
          code = 'INVALID_BOOLEAN';
          message = `Field '${field}' is not a valid boolean for ${toolName} tool`;
        } else if (expectedType === 'object') {
          code = 'INVALID_OBJECT';
          message = `Field '${field}' is not a valid object for ${toolName} tool`;
        } else {
          code = 'INVALID_TYPE';
          const expected = issue.expected;
          const received = issue.received;
          message = `Field '${field}' expected ${expected}, received ${received} for ${toolName} tool`;
        }
      } else {
        // Generic error message
        message = issue.message || `Validation failed for field '${field}' in ${toolName} tool`;
      }

      errors.push({
        field,
        message,
        code,
      });
    }

    return errors;
  }

  /**
   * Check if a validation error represents a missing required field
   * 
   * Zod returns invalid_type with received: "undefined" for missing required fields.
   * This method checks if the field was actually required in the schema.
   * 
   * @param issue - Zod validation issue
   * @param schema - JSON Schema to check
   * @param path - Field path in the schema
   * @returns True if this is a missing required field
   */
  private isMissingRequiredField(
    issue: z.ZodIssue,
    schema: JSONSchema,
    path: (string | number)[],
  ): boolean {
    // Check if this is an invalid_type error with received: "undefined"
    if (
      issue.code === z.ZodIssueCode.invalid_type &&
      issue.received === 'undefined'
    ) {
      // Navigate to the field in the schema
      const fieldSchema = this.getFieldSchema(schema, path);
      if (fieldSchema) {
        // Check if the field is in the required array of its parent
        const parentPath = path.slice(0, -1);
        const parentSchema = this.getFieldSchema(schema, parentPath);
        if (parentSchema && parentSchema.type === 'object' && parentSchema.required) {
          const fieldName = String(path[path.length - 1]);
          return parentSchema.required.includes(fieldName);
        }
      }
    }
    return false;
  }

  /**
   * Get the expected type for a field in the schema
   * 
   * @param schema - JSON Schema
   * @param path - Field path
   * @returns Expected type or null
   */
  private getExpectedTypeForField(
    schema: JSONSchema,
    path: (string | number)[],
  ): string | null {
    const fieldSchema = this.getFieldSchema(schema, path);
    return fieldSchema?.type ?? null;
  }

  /**
   * Navigate to a field schema using a path
   * 
   * @param schema - Root JSON Schema
   * @param path - Path to the field (e.g., ['fields', 'summary'])
   * @returns Field schema or null if not found
   */
  private getFieldSchema(
    schema: JSONSchema,
    path: (string | number)[],
  ): JSONSchema | null {
    let current: JSONSchema | undefined = schema;

    for (const segment of path) {
      if (current?.type === 'object' && current.properties) {
        current = current.properties[String(segment)];
      } else if (current?.type === 'array') {
        // For arrays, the path segment is the index, so we use the items schema
        const arraySchema = current as { items?: JSONSchema };
        const itemsSchema: JSONSchema | undefined = arraySchema.items;
        if (itemsSchema) {
          current = itemsSchema;
        } else {
          return null;
        }
      } else {
        return null;
      }
    }

    return current ?? null;
  }
}
