import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MCPProtocolHandler } from '@/mcp/protocol/handler.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock the MCP SDK
vi.mock('@modelcontextprotocol/sdk/server/index.js', () => {
  const mockServer = {
    connect: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    setNotificationHandler: vi.fn(),
    setRequestHandler: vi.fn(),
    oninitialized: undefined,
    onerror: undefined,
    fallbackRequestHandler: undefined,
    fallbackNotificationHandler: undefined,
    getClientCapabilities: vi.fn().mockReturnValue(undefined),
    getClientVersion: vi.fn().mockReturnValue(undefined),
  };

  return {
    Server: vi.fn().mockImplementation(() => mockServer),
  };
});

vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
  StdioServerTransport: vi.fn().mockImplementation(() => ({
    close: vi.fn().mockResolvedValue(undefined),
  })),
}));

describe('MCPProtocolHandler', () => {
  const serverInfo = {
    name: 'test-server',
    version: '1.0.0',
  };
  const protocolVersion = '2024-11-05';

  let handler: MCPProtocolHandler;
  let mockServer: ReturnType<typeof Server>;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new MCPProtocolHandler(serverInfo, protocolVersion);
    mockServer = (Server as unknown as ReturnType<typeof vi.fn>).mock.results[
      (Server as unknown as ReturnType<typeof vi.fn>).mock.results.length - 1
    ].value;
  });

  afterEach(async () => {
    if (handler) {
      try {
        await handler.close();
      } catch {
        // Ignore errors during cleanup
      }
    }
  });

  describe('constructor', () => {
    it('should create Server instance with correct parameters', () => {
      expect(Server).toHaveBeenCalledWith(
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
    });

    it('should create StdioServerTransport instance', () => {
      expect(StdioServerTransport).toHaveBeenCalled();
    });

    it('should set up initialized notification handler', () => {
      expect(mockServer.setNotificationHandler).toHaveBeenCalled();
    });

    it('should set up oninitialized callback', () => {
      expect(mockServer.oninitialized).toBeDefined();
    });

    it('should set up error handler', () => {
      expect(mockServer.onerror).toBeDefined();
    });

    it('should set up fallback request handler', () => {
      expect(mockServer.fallbackRequestHandler).toBeDefined();
    });

    it('should set up fallback notification handler', () => {
      expect(mockServer.fallbackNotificationHandler).toBeDefined();
    });
  });

  describe('initialize', () => {
    it('should connect transport to server', async () => {
      await handler.initialize();

      expect(mockServer.connect).toHaveBeenCalled();
      const connectCall = (mockServer.connect as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(connectCall[0]).toBeDefined();
      expect(connectCall[0]).toHaveProperty('close');
    });

    it('should log server startup', async () => {
      await handler.initialize();

      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'MCP server started and listening on STDIO',
          serverInfo,
          protocolVersion,
        })
      );
    });

    it('should handle connection errors', async () => {
      const error = new Error('Connection failed');
      mockServer.connect.mockRejectedValueOnce(error);

      await expect(handler.initialize()).rejects.toThrow('Connection failed');
    });
  });

  describe('getServer', () => {
    it('should return the server instance', () => {
      const server = handler.getServer();
      expect(server).toBe(mockServer);
    });
  });

  describe('close', () => {
    it('should close server and transport gracefully', async () => {
      await handler.close();

      expect(mockServer.close).toHaveBeenCalled();
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'MCP server closed successfully',
        })
      );
    });

    it('should log closing message', async () => {
      await handler.close();

      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Closing MCP server connections',
        })
      );
    });

    it('should handle close errors and log them', async () => {
      const error = new Error('Close failed');
      mockServer.close.mockRejectedValueOnce(error);

      await expect(handler.close()).rejects.toThrow('Close failed');

      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Error closing MCP server',
          error: 'Close failed',
        })
      );
    });
  });

  describe('oninitialized callback', () => {
    it('should log initialization completion when called', () => {
      if (mockServer.oninitialized) {
        mockServer.oninitialized();

        expect(loggerModule.logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            msg: 'MCP initialization handshake completed',
            serverInfo,
            protocolVersion,
          })
        );
      }
    });
  });

  describe('error handling', () => {
    it('should log protocol errors when onerror is called', () => {
      const error = new Error('Protocol error');
      if (mockServer.onerror) {
        mockServer.onerror(error);

        expect(loggerModule.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            msg: 'MCP protocol error',
            error: 'Protocol error',
            stack: error.stack,
          })
        );
      }
    });

    it('should log unhandled requests in fallback handler', async () => {
      const request = {
        method: 'unknown_method',
        params: {},
      };

      if (mockServer.fallbackRequestHandler) {
        await expect(
          mockServer.fallbackRequestHandler(request as never)
        ).rejects.toThrow('Unsupported request method: unknown_method');

        expect(loggerModule.logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            msg: 'Unhandled MCP request received',
            method: 'unknown_method',
          })
        );
      }
    });

    it('should log unhandled notifications in fallback handler', async () => {
      const notification = {
        method: 'unknown_notification',
        params: {},
      };

      if (mockServer.fallbackNotificationHandler) {
        await mockServer.fallbackNotificationHandler(notification as never);

        expect(loggerModule.logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            msg: 'Unhandled MCP notification received',
            method: 'unknown_notification',
          })
        );
      }
    });
  });
});

