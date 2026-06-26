import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SchemaValidator } from '@/mcp/validator.js';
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

describe('SchemaValidator', () => {
  let validator: SchemaValidator;
  let registry: ToolRegistry;

  // Helper function to create a valid tool definition
  const createTool = (
    name: string,
    schema: ToolDefinition['inputSchema'],
  ): ToolDefinition => ({
    name,
    description: `Test tool ${name}`,
    inputSchema: schema,
    handler: async (): Promise<ToolResult> => ({
      success: true,
      data: { result: 'test' },
    }),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    registry = new ToolRegistry();
    validator = new SchemaValidator(registry);
  });

  describe('validateToolInput', () => {
    describe('valid inputs', () => {
      it('should validate valid string input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            name: {
              type: 'string',
            },
          },
          required: ['name'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { name: 'test' });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should validate valid number input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            count: {
              type: 'number',
            },
          },
          required: ['count'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { count: 42 });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should validate valid boolean input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            enabled: {
              type: 'boolean',
            },
          },
          required: ['enabled'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { enabled: true });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should validate valid array input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'string',
              },
            },
          },
          required: ['items'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          items: ['item1', 'item2'],
        });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should validate valid nested object input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            fields: {
              type: 'object',
              properties: {
                summary: {
                  type: 'string',
                },
                description: {
                  type: 'string',
                },
              },
              required: ['summary'],
            },
          },
          required: ['fields'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          fields: {
            summary: 'Test summary',
            description: 'Test description',
          },
        });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should validate optional fields', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            required: {
              type: 'string',
            },
            optional: {
              type: 'string',
            },
          },
          required: ['required'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          required: 'value',
        });

        // Assert
        expect(result.valid).toBe(true);
      });
    });

    describe('missing required fields', () => {
      it('should fail validation when required field is missing', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            issue_key: {
              type: 'string',
            },
          },
          required: ['issue_key'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {});

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].field).toBe('issue_key');
          expect(result.errors[0].code).toBe('REQUIRED');
          expect(result.errors[0].message).toContain('Missing required field');
          expect(result.errors[0].message).toContain('test_tool');
        }
      });

      it('should fail validation when multiple required fields are missing', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            field1: {
              type: 'string',
            },
            field2: {
              type: 'string',
            },
            field3: {
              type: 'number',
            },
          },
          required: ['field1', 'field2', 'field3'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {});

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors.length).toBeGreaterThanOrEqual(3);
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('field1');
          expect(fields).toContain('field2');
          expect(fields).toContain('field3');
        }
      });

      it('should fail validation when nested required field is missing', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            fields: {
              type: 'object',
              properties: {
                summary: {
                  type: 'string',
                },
              },
              required: ['summary'],
            },
          },
          required: ['fields'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          fields: {},
        });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors.length).toBeGreaterThan(0);
          const summaryError = result.errors.find((e) => e.field.includes('summary'));
          expect(summaryError).toBeDefined();
          expect(summaryError?.code).toBe('REQUIRED');
        }
      });
    });

    describe('invalid field types', () => {
      it('should fail validation when string field receives number', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            name: {
              type: 'string',
            },
          },
          required: ['name'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { name: 123 });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].field).toBe('name');
          expect(result.errors[0].code).toBe('INVALID_STRING');
          expect(result.errors[0].message).toContain('not a valid string');
          expect(result.errors[0].message).toContain('test_tool');
        }
      });

      it('should fail validation when number field receives string', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            count: {
              type: 'number',
            },
          },
          required: ['count'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { count: 'not a number' });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].field).toBe('count');
          expect(result.errors[0].code).toBe('INVALID_NUMBER');
          expect(result.errors[0].message).toContain('not a valid number');
          expect(result.errors[0].message).toContain('test_tool');
        }
      });

      it('should fail validation when boolean field receives string', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            enabled: {
              type: 'boolean',
            },
          },
          required: ['enabled'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { enabled: 'true' });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].field).toBe('enabled');
          expect(result.errors[0].code).toBe('INVALID_BOOLEAN');
        }
      });

      it('should fail validation when array field receives non-array', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'string',
              },
            },
          },
          required: ['items'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { items: 'not an array' });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].field).toBe('items');
          expect(result.errors[0].code).toBe('INVALID_ARRAY');
        }
      });

      it('should fail validation when nested field has invalid type', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            fields: {
              type: 'object',
              properties: {
                summary: {
                  type: 'string',
                },
              },
              required: ['summary'],
            },
          },
          required: ['fields'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          fields: {
            summary: 123,
          },
        });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const summaryError = result.errors.find((e) => e.field.includes('summary'));
          expect(summaryError).toBeDefined();
          expect(summaryError?.code).toBe('INVALID_STRING');
        }
      });
    });

    describe('array validation', () => {
      it('should fail validation when array items have invalid type', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'string',
              },
            },
          },
          required: ['items'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          items: ['valid', 123, 'also valid'],
        });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors.length).toBeGreaterThan(0);
        }
      });
    });

    describe('multiple validation errors', () => {
      it('should return all validation errors in single response', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            field1: {
              type: 'string',
            },
            field2: {
              type: 'number',
            },
            field3: {
              type: 'boolean',
            },
          },
          required: ['field1', 'field2', 'field3'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          field1: 123, // wrong type
          field2: 'not a number', // wrong type
          // field3 missing
        });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors.length).toBeGreaterThanOrEqual(2);
        }
      });
    });

    describe('error message formatting', () => {
      it('should format error messages to be human-readable', () => {
        // Arrange
        const tool = createTool('delete_issue', {
          type: 'object',
          properties: {
            issue_key: {
              type: 'string',
            },
          },
          required: ['issue_key'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('delete_issue', {});

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors[0].message).toContain('Missing required field');
          expect(result.errors[0].message).toContain('issue_key');
          expect(result.errors[0].message).toContain('delete_issue');
        }
      });

      it('should include field path in nested error messages', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            fields: {
              type: 'object',
              properties: {
                summary: {
                  type: 'string',
                },
              },
              required: ['summary'],
            },
          },
          required: ['fields'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {
          fields: {
            summary: 123,
          },
        });

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const summaryError = result.errors.find((e) => e.field.includes('summary'));
          expect(summaryError).toBeDefined();
          expect(summaryError?.message).toContain('fields.summary');
        }
      });
    });

    describe('tool registry integration', () => {
      it('should retrieve tool schema from registry', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            param: {
              type: 'string',
            },
          },
          required: ['param'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', { param: 'value' });

        // Assert
        expect(result.valid).toBe(true);
      });

      it('should return error when tool is not found in registry', () => {
        // Act
        const result = validator.validateToolInput('non_existent_tool', {});

        // Assert
        expect(result.valid).toBe(false);
        if (!result.valid) {
          expect(result.errors).toHaveLength(1);
          expect(result.errors[0].code).toBe('TOOL_NOT_FOUND');
          expect(result.errors[0].message).toContain('non_existent_tool');
          expect(result.errors[0].message).toContain('not found');
        }
      });
    });

    describe('edge cases', () => {
      it('should handle empty object input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            param: {
              type: 'string',
            },
          },
          required: ['param'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', {});

        // Assert
        expect(result.valid).toBe(false);
      });

      it('should handle null input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            param: {
              type: 'string',
            },
          },
          required: ['param'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', null);

        // Assert
        expect(result.valid).toBe(false);
      });

      it('should handle undefined input', () => {
        // Arrange
        const tool = createTool('test_tool', {
          type: 'object',
          properties: {
            param: {
              type: 'string',
            },
          },
          required: ['param'],
        });
        registry.registerTool(tool);

        // Act
        const result = validator.validateToolInput('test_tool', undefined);

        // Assert
        expect(result.valid).toBe(false);
      });
    });
  });
});


