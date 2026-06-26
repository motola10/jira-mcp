import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ToolRegistry } from '@/mcp/registry.js';
import type { ToolDefinition, ToolResult } from '@/types/mcp.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('ToolRegistry', () => {
  let registry: ToolRegistry;

  // Helper function to create a valid tool definition
  const createValidTool = (name: string): ToolDefinition => ({
    name,
    description: `Test tool ${name}`,
    inputSchema: {
      type: 'object',
      properties: {
        param1: {
          type: 'string',
          description: 'Test parameter',
        },
      },
      required: ['param1'],
    },
    handler: async (): Promise<ToolResult> => ({
      success: true,
      data: { result: 'test' },
    }),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    registry = new ToolRegistry();
  });

  describe('registerTool', () => {
    it('should register a single tool successfully', () => {
      // Arrange
      const tool = createValidTool('test_tool');

      // Act
      registry.registerTool(tool);

      // Assert
      const retrieved = registry.getTool('test_tool');
      expect(retrieved).toBeDefined();
      expect(retrieved?.name).toBe('test_tool');
      expect(retrieved?.description).toBe('Test tool test_tool');
      expect(loggerModule.logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Tool registered successfully',
          toolName: 'test_tool',
        })
      );
    });

    it('should register multiple tools successfully', () => {
      // Arrange
      const tool1 = createValidTool('tool1');
      const tool2 = createValidTool('tool2');
      const tool3 = createValidTool('tool3');

      // Act
      registry.registerTool(tool1);
      registry.registerTool(tool2);
      registry.registerTool(tool3);

      // Assert
      expect(registry.getTool('tool1')).toBeDefined();
      expect(registry.getTool('tool2')).toBeDefined();
      expect(registry.getTool('tool3')).toBeDefined();
      expect(registry.listAllTools()).toHaveLength(3);
    });

    it('should throw error when registering duplicate tool name', () => {
      // Arrange
      const tool1 = createValidTool('duplicate_tool');
      const tool2 = createValidTool('duplicate_tool');

      // Act
      registry.registerTool(tool1);

      // Assert
      expect(() => registry.registerTool(tool2)).toThrow(
        "Tool 'duplicate_tool' is already registered"
      );
    });

    it('should throw error when tool name is missing', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      delete (tool as { name?: string }).name;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid name'
      );
    });

    it('should throw error when tool name is not a string', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool as { name: unknown }).name = 123;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid name'
      );
    });

    it('should throw error when tool description is missing', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      delete (tool as { description?: string }).description;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid description'
      );
    });

    it('should throw error when tool description is not a string', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool as { description: unknown }).description = 123;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid description'
      );
    });

    it('should throw error when inputSchema is missing', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      delete (tool as { inputSchema?: unknown }).inputSchema;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid inputSchema'
      );
    });

    it('should throw error when inputSchema is not an object', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool as { inputSchema: unknown }).inputSchema = 'not an object';

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid inputSchema'
      );
    });

    it('should throw error when handler is missing', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      delete (tool as { handler?: unknown }).handler;

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid handler function'
      );
    });

    it('should throw error when handler is not a function', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool as { handler: unknown }).handler = 'not a function';

      // Act & Assert
      expect(() => registry.registerTool(tool as ToolDefinition)).toThrow(
        'Tool definition must have a valid handler function'
      );
    });

    it('should throw error when JSON Schema type is missing', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      delete (tool.inputSchema as { type?: string }).type;

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema must have a valid type field'
      );
    });

    it('should throw error when JSON Schema type is not a string', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool.inputSchema as { type: unknown }).type = 123;

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema must have a valid type field'
      );
    });

    it('should throw error when JSON Schema properties is not an object', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool.inputSchema as { properties: unknown }).properties = 'not an object';

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema properties must be an object'
      );
    });

    it('should throw error when JSON Schema properties is an array', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool.inputSchema as { properties: unknown }).properties = ['not', 'an', 'object'];

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema properties must be an object'
      );
    });

    it('should throw error when JSON Schema required is not an array', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool.inputSchema as { required: unknown }).required = 'not an array';

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema required must be an array'
      );
    });

    it('should throw error when JSON Schema required contains non-string values', () => {
      // Arrange
      const tool = createValidTool('test_tool');
      (tool.inputSchema as { required: unknown }).required = ['param1', 123, 'param2'];

      // Act & Assert
      expect(() => registry.registerTool(tool)).toThrow(
        'JSON Schema required array must contain only strings'
      );
    });

    it('should register tool with valid JSON Schema without properties', () => {
      // Arrange
      const tool: ToolDefinition = {
        name: 'simple_tool',
        description: 'Simple tool without properties',
        inputSchema: {
          type: 'object',
        },
        handler: async (): Promise<ToolResult> => ({
          success: true,
          data: {},
        }),
      };

      // Act
      registry.registerTool(tool);

      // Assert
      expect(registry.getTool('simple_tool')).toBeDefined();
    });

    it('should register tool with valid JSON Schema without required fields', () => {
      // Arrange
      const tool: ToolDefinition = {
        name: 'optional_tool',
        description: 'Tool with optional parameters',
        inputSchema: {
          type: 'object',
          properties: {
            param1: {
              type: 'string',
            },
          },
        },
        handler: async (): Promise<ToolResult> => ({
          success: true,
          data: {},
        }),
      };

      // Act
      registry.registerTool(tool);

      // Assert
      expect(registry.getTool('optional_tool')).toBeDefined();
    });
  });

  describe('listAllTools', () => {
    it('should return empty array when no tools are registered', () => {
      // Act
      const tools = registry.listAllTools();

      // Assert
      expect(tools).toEqual([]);
      expect(tools).toHaveLength(0);
    });

    it('should return all registered tools', () => {
      // Arrange
      const tool1 = createValidTool('tool1');
      const tool2 = createValidTool('tool2');
      const tool3 = createValidTool('tool3');

      registry.registerTool(tool1);
      registry.registerTool(tool2);
      registry.registerTool(tool3);

      // Act
      const tools = registry.listAllTools();

      // Assert
      expect(tools).toHaveLength(3);
      expect(tools.map((t) => t.name)).toContain('tool1');
      expect(tools.map((t) => t.name)).toContain('tool2');
      expect(tools.map((t) => t.name)).toContain('tool3');
    });

    it('should return tools in array format suitable for MCP protocol', () => {
      // Arrange
      const tool = createValidTool('mcp_tool');
      registry.registerTool(tool);

      // Act
      const tools = registry.listAllTools();

      // Assert
      expect(Array.isArray(tools)).toBe(true);
      expect(tools[0]).toHaveProperty('name');
      expect(tools[0]).toHaveProperty('description');
      expect(tools[0]).toHaveProperty('inputSchema');
      expect(tools[0]).toHaveProperty('handler');
    });
  });

  describe('getTool', () => {
    it('should retrieve tool by name when tool exists', () => {
      // Arrange
      const tool = createValidTool('retrievable_tool');
      registry.registerTool(tool);

      // Act
      const retrieved = registry.getTool('retrievable_tool');

      // Assert
      expect(retrieved).toBeDefined();
      expect(retrieved?.name).toBe('retrievable_tool');
      expect(retrieved?.description).toBe('Test tool retrievable_tool');
      expect(retrieved?.inputSchema).toBeDefined();
      expect(retrieved?.handler).toBeDefined();
    });

    it('should return null when tool does not exist', () => {
      // Act
      const retrieved = registry.getTool('non_existent_tool');

      // Assert
      expect(retrieved).toBeNull();
    });

    it('should return null when tool name is empty string', () => {
      // Act
      const retrieved = registry.getTool('');

      // Assert
      expect(retrieved).toBeNull();
    });

    it('should return null when tool name is not a string', () => {
      // Act
      const retrieved = registry.getTool(123 as unknown as string);

      // Assert
      expect(retrieved).toBeNull();
    });

    it('should return correct tool when multiple tools are registered', () => {
      // Arrange
      const tool1 = createValidTool('tool1');
      const tool2 = createValidTool('tool2');
      const tool3 = createValidTool('tool3');

      registry.registerTool(tool1);
      registry.registerTool(tool2);
      registry.registerTool(tool3);

      // Act
      const retrieved = registry.getTool('tool2');

      // Assert
      expect(retrieved).toBeDefined();
      expect(retrieved?.name).toBe('tool2');
      expect(retrieved).not.toBe(tool1);
      expect(retrieved).not.toBe(tool3);
    });

    it('should return tool with handler that can be executed', async () => {
      // Arrange
      const mockHandler = vi.fn().mockResolvedValue({
        success: true,
        data: { result: 'test' },
      });

      const tool: ToolDefinition = {
        name: 'executable_tool',
        description: 'Tool with executable handler',
        inputSchema: {
          type: 'object',
          properties: {},
        },
        handler: mockHandler,
      };

      registry.registerTool(tool);

      // Act
      const retrieved = registry.getTool('executable_tool');
      const result = await retrieved?.handler({});

      // Assert
      expect(retrieved).toBeDefined();
      expect(retrieved?.handler).toBe(mockHandler);
      expect(mockHandler).toHaveBeenCalledWith({});
      expect(result).toEqual({
        success: true,
        data: { result: 'test' },
      });
    });
  });

  describe('schema storage and retrieval', () => {
    it('should store and retrieve complete schema structure', () => {
      // Arrange
      const complexSchema = {
        type: 'object',
        properties: {
          param1: {
            type: 'string',
            description: 'First parameter',
          },
          param2: {
            type: 'number',
            description: 'Second parameter',
          },
        },
        required: ['param1', 'param2'],
        additionalProperties: false,
      };

      const tool: ToolDefinition = {
        name: 'complex_tool',
        description: 'Tool with complex schema',
        inputSchema: complexSchema,
        handler: async (): Promise<ToolResult> => ({
          success: true,
          data: {},
        }),
      };

      // Act
      registry.registerTool(tool);
      const retrieved = registry.getTool('complex_tool');

      // Assert
      expect(retrieved?.inputSchema).toEqual(complexSchema);
      expect(retrieved?.inputSchema.properties?.param1).toBeDefined();
      expect(retrieved?.inputSchema.properties?.param2).toBeDefined();
      expect(retrieved?.inputSchema.required).toEqual(['param1', 'param2']);
    });
  });
});



