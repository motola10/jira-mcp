import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  InitializedNotificationSchema,
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { logger } from '@/utils/logger.js';
import type { SchemaValidator } from '../validator.js';
import type { ToolRegistry } from '../registry.js';
import type { ValidationResult } from '@/types/mcp.js';

/**
 * Configures an MCP Server with tool list and tool call handlers using the given registry and validator.
 * Shared by stdio and HTTP+SSE transports so tool behaviour is identical.
 */
export function configureServerWithTools(
  server: Server,
  toolRegistry: ToolRegistry,
  schemaValidator: SchemaValidator
): void {
  server.setRequestHandler(ListToolsRequestSchema, () => {
    const tools = toolRegistry.listAllTools();
    return Promise.resolve({
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    });
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const toolInput = request.params.arguments ?? {};

    const tool = toolRegistry.getTool(toolName);
    if (!tool) {
      throw new Error(`Tool '${toolName}' not found`);
    }

    const validationResult = schemaValidator.validateToolInput(toolName, toolInput);
    if (!validationResult.valid) {
      throw new Error(
        `Tool input validation failed: ${(validationResult.errors ?? []).map((e) => e.message).join(', ')}`
      );
    }

    const result = await tool.handler(toolInput);

    if (result.success) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result.data),
          },
        ],
      };
    }
    throw new Error(result.error.message);
  });
}

/**
 * MCP Protocol Handler
 * 
 * Manages MCP protocol communication via STDIO transport.
 * Handles protocol handshake, message serialization/deserialization,
 * and routing tool calls to the appropriate handlers.
 */
export class MCPProtocolHandler {
  private server: Server;
  private transport: StdioServerTransport;
  private serverInfo: {
    name: string;
    version: string;
  };
  private protocolVersion: string;
  private validator: SchemaValidator | null = null;
  private toolRegistry: ToolRegistry | null = null;

  constructor(serverInfo: { name: string; version: string }, protocolVersion = '2024-11-05') {
    this.serverInfo = serverInfo;
    this.protocolVersion = protocolVersion;
    
    // Create MCP server instance
    // The Server class automatically handles initialization handshake
    this.server = new Server(
      {
        name: serverInfo.name,
        version: serverInfo.version,
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    // Configure STDIO transport
    this.transport = new StdioServerTransport();

    // Set up initialized notification handler
    this.server.setNotificationHandler(InitializedNotificationSchema, (): void => {
      logger.info({
        msg: 'MCP client initialized notification received',
      });
    });

    // Set up callback for when initialization completes
    this.server.oninitialized = (): void => {
      logger.info({
        msg: 'MCP initialization handshake completed',
        serverInfo: this.serverInfo,
        protocolVersion: this.protocolVersion,
      });
    };

    // Set up error handler for protocol-level errors
    this.server.onerror = (error: Error): void => {
      logger.error({
        msg: 'MCP protocol error',
        error: error.message,
        stack: error.stack,
      });
    };

    // Set up fallback request handler for unhandled requests
    // This catches invalid protocol messages and returns appropriate errors
    this.server.fallbackRequestHandler = (request): Promise<never> => {
      logger.warn({
        msg: 'Unhandled MCP request received',
        method: request.method,
      });

      // Return error response following MCP error format
      return Promise.reject(new Error(`Unsupported request method: ${request.method}`));
    };

    // Set up fallback notification handler for unhandled notifications
    this.server.fallbackNotificationHandler = (notification): Promise<void> => {
      logger.warn({
        msg: 'Unhandled MCP notification received',
        method: notification.method,
      });
      return Promise.resolve();
    };
  }

  /**
   * Initialize the MCP server and connect transport
   */
  async initialize(): Promise<void> {
    // Connect transport to server
    // The Server class will automatically handle the initialization handshake
    await this.server.connect(this.transport);

    logger.info({
      msg: 'MCP server started and listening on STDIO',
      serverInfo: this.serverInfo,
      protocolVersion: this.protocolVersion,
    });
  }

  /**
   * Set the Tool Registry instance
   * 
   * This must be called before tool registration to enable tool discovery and execution.
   * Sets up handlers for tools/list and tools/call MCP requests.
   * 
   * @param registry - Tool Registry instance
   */
  setToolRegistry(registry: ToolRegistry): void {
    this.toolRegistry = registry;
    if (this.validator) {
      configureServerWithTools(this.server, registry, this.validator);
    }
    logger.debug({
      msg: 'Tool Registry set on Protocol Handler',
      toolCount: this.toolRegistry.listAllTools().length,
    });
  }

  /**
   * Set the Schema Validator instance
   * 
   * This must be called before tool execution to enable input validation.
   * Validation will happen before idempotency check and tool execution.
   * 
   * @param validator - Schema Validator instance
   */
  setValidator(validator: SchemaValidator): void {
    this.validator = validator;
    if (this.toolRegistry) {
      configureServerWithTools(this.server, this.toolRegistry, validator);
    }
    logger.debug({
      msg: 'Schema Validator set on Protocol Handler',
    });
  }

  /**
   * Validate tool input before execution
   * 
   * This method should be called before tool execution to validate inputs.
   * Returns validation result with errors if invalid. Validation happens before
   * idempotency check (don't waste cache lookup on invalid inputs).
   * 
   * @param toolName - Name of the tool to validate input for
   * @param input - Input to validate
   * @returns ValidationResult indicating success or failure with errors
   */
  validateToolInput(toolName: string, input: unknown): ValidationResult {
    if (!this.validator) {
      // If validator is not set, return valid (backward compatibility)
      // In production, validator should always be set
      logger.warn({
        msg: 'Tool input validation skipped - validator not set',
        toolName,
      });
      return { valid: true };
    }

    const result = this.validator.validateToolInput(toolName, input);

    if (!result.valid) {
      logger.debug({
        msg: 'Tool input validation failed',
        toolName,
        errorCount: result.errors.length,
      });
    }

    return result;
  }

  /**
   * Get the underlying server instance (for future tool registration)
   */
  getServer(): Server {
    return this.server;
  }

  /**
   * Close the server and transport gracefully
   */
  async close(): Promise<void> {
    logger.info({
      msg: 'Closing MCP server connections',
    });

    try {
      await this.server.close();
      await this.transport.close();
      logger.info({
        msg: 'MCP server closed successfully',
      });
    } catch (error) {
      logger.error({
        msg: 'Error closing MCP server',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }
}

