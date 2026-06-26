import { logger } from '@/utils/logger.js';
import type { ToolDefinition, JSONSchema } from '@/types/mcp.js';

/**
 * Tool Registry
 * 
 * Central registry of all MCP tools. Maintains tool metadata (name, description,
 * input schema) and maps tool names to handler functions.
 * 
 * Responsibilities:
 * - Register tools with their schemas and handlers
 * - Validate tool name uniqueness on registration
 * - Provide tool discovery via listAllTools()
 * - Provide tool retrieval via getTool()
 */
export class ToolRegistry {
  private tools: Map<string, ToolDefinition>;

  constructor() {
    this.tools = new Map<string, ToolDefinition>();
  }

  /**
   * Register a tool with the registry
   * 
   * Validates tool name uniqueness and required fields before registration.
   * Throws error if tool name is already registered or if tool definition is invalid.
   * 
   * @param tool - Tool definition to register
   * @throws {Error} If tool name is already registered
   * @throws {Error} If tool definition is invalid (missing required fields)
   */
  registerTool(tool: ToolDefinition): void {
    // Validate required fields
    if (!tool.name || typeof tool.name !== 'string') {
      throw new Error('Tool definition must have a valid name');
    }

    if (!tool.description || typeof tool.description !== 'string') {
      throw new Error('Tool definition must have a valid description');
    }

    if (!tool.inputSchema || typeof tool.inputSchema !== 'object') {
      throw new Error('Tool definition must have a valid inputSchema');
    }

    if (!tool.handler || typeof tool.handler !== 'function') {
      throw new Error('Tool definition must have a valid handler function');
    }

    // Validate JSON Schema structure (basic validation)
    this.validateSchemaStructure(tool.inputSchema);

    // Check for duplicate tool name
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool '${tool.name}' is already registered`);
    }

    // Register the tool
    this.tools.set(tool.name, tool);

    logger.debug({
      msg: 'Tool registered successfully',
      toolName: tool.name,
    });
  }

  /**
   * List all registered tools
   * 
   * Returns all registered tools in array format, suitable for MCP protocol
   * `tools/list` response.
   * 
   * @returns Array of all registered tool definitions
   */
  listAllTools(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }

  /**
   * Retrieve a tool by name
   * 
   * Returns the tool definition if found, or null if the tool does not exist.
   * This allows callers to handle missing tools gracefully.
   * 
   * @param name - Tool name to retrieve
   * @returns Tool definition if found, null otherwise
   */
  getTool(name: string): ToolDefinition | null {
    if (!name || typeof name !== 'string') {
      return null;
    }

    return this.tools.get(name) ?? null;
  }

  /**
   * Validate JSON Schema structure (basic validation)
   * 
   * Performs basic validation to ensure schema has required structure.
   * Full validation will be performed by Schema Validator (Story 1.4).
   * 
   * @param schema - JSON Schema to validate
   * @throws {Error} If schema structure is invalid
   */
  private validateSchemaStructure(schema: JSONSchema): void {
    if (!schema.type || typeof schema.type !== 'string') {
      throw new Error('JSON Schema must have a valid type field');
    }

    // If schema has properties, ensure it's an object
    if (schema.properties !== undefined) {
      if (typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
        throw new Error('JSON Schema properties must be an object');
      }
    }

    // If schema has required fields, ensure it's an array of strings
    if (schema.required !== undefined) {
      if (!Array.isArray(schema.required)) {
        throw new Error('JSON Schema required must be an array');
      }

      for (const field of schema.required) {
        if (typeof field !== 'string') {
          throw new Error('JSON Schema required array must contain only strings');
        }
      }
    }
  }
}
