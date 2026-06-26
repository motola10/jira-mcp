import { describe, it, expect, beforeEach, vi } from 'vitest';
import { healthCheck } from '@/mcp/tools/health-check.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { healthCheckSchemaToJSON } from '@/mcp/schemas/health-check.schema.js';
import * as loggerModule from '@/utils/logger.js';
import * as fsModule from 'fs';
import * as processModule from 'process';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock fs module
vi.mock('fs', () => ({
  readFileSync: vi.fn(),
}));

describe('healthCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset process.uptime mock
    vi.spyOn(process, 'uptime').mockReturnValue(12345);
    vi.spyOn(process, 'version', 'get').mockReturnValue('v20.11.1');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  });

  describe('tool handler execution', () => {
    it('should return healthy status with correct structure', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('status');
        expect(result.data.status).toBe('healthy');
        expect(result.data).toHaveProperty('version');
        expect(result.data).toHaveProperty('uptime');
        expect(result.data).toHaveProperty('timestamp');
        expect(result.data).toHaveProperty('server_info');
      }
    });

    it('should include version information from package.json', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '1.2.3' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.version).toBe('1.2.3');
      }
    });

    it('should include server information (uptime, timestamp, node version, platform)', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);
      const mockUptime = 12345;
      vi.spyOn(process, 'uptime').mockReturnValue(mockUptime);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.uptime).toBe(Math.floor(mockUptime));
        expect(result.data.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(result.data.server_info).toBeDefined();
        expect(result.data.server_info?.node_version).toBe('v20.11.1');
        expect(result.data.server_info?.platform).toBe('darwin');
      }
    });

    it('should accept empty input (no parameters)', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(true);
    });

    it('should return ToolResult format correctly', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result).toHaveProperty('success');
      expect(typeof result.success).toBe('boolean');
      if (result.success) {
        expect(result).toHaveProperty('data');
        expect(typeof result.data).toBe('object');
      } else {
        expect(result).toHaveProperty('error');
        expect(result.error).toHaveProperty('code');
        expect(result.error).toHaveProperty('message');
      }
    });

    it('should log tool execution at info level', async () => {
      // Arrange
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      await healthCheck({});

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Health check tool executed',
          toolName: 'health_check',
          status: 'healthy',
        })
      );
      expect(loggerModule.logger.info).toHaveBeenCalledTimes(1);
    });

    it('should handle errors gracefully and use fallback version', async () => {
      // Arrange
      vi.spyOn(fsModule, 'readFileSync').mockImplementation(() => {
        throw new Error('File read error');
      });
      const originalEnv = process.env.npm_package_version;
      delete process.env.npm_package_version;

      // Act
      const result = await healthCheck({});

      // Assert
      // Health check should still succeed even if package.json read fails
      // It will use fallback version '0.0.0'
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.version).toBe('0.0.0');
        expect(result.data.status).toBe('healthy');
      }
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Health check tool executed',
          toolName: 'health_check',
          status: 'healthy',
        })
      );

      // Cleanup
      if (originalEnv) {
        process.env.npm_package_version = originalEnv;
      }
    });

    it('should fallback to process.env.npm_package_version if package.json read fails', async () => {
      // Arrange
      vi.spyOn(fsModule, 'readFileSync').mockImplementation(() => {
        throw new Error('File not found');
      });
      const originalEnv = process.env.npm_package_version;
      process.env.npm_package_version = '2.0.0';

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.version).toBe('2.0.0');
      }

      // Cleanup
      if (originalEnv) {
        process.env.npm_package_version = originalEnv;
      } else {
        delete process.env.npm_package_version;
      }
    });

    it('should return error ToolResult if handler throws unexpected error', async () => {
      // Arrange - Mock process.uptime to throw an error
      vi.spyOn(process, 'uptime').mockImplementation(() => {
        throw new Error('Unexpected process error');
      });
      const mockPackageJson = JSON.stringify({ version: '0.1.0' });
      vi.spyOn(fsModule, 'readFileSync').mockReturnValue(mockPackageJson);

      // Act
      const result = await healthCheck({});

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('HEALTH_CHECK_ERROR');
        expect(result.error.message).toBe('Unexpected process error');
      }
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Health check tool execution failed',
          toolName: 'health_check',
        })
      );
    });
  });

  describe('tool registration', () => {
    it('should register health check tool in Tool Registry', () => {
      // Arrange
      const registry = new ToolRegistry();
      const schema = healthCheckSchemaToJSON();

      // Act
      registry.registerTool({
        name: 'health_check',
        description: 'Check the health status of the MCP server.',
        inputSchema: schema,
        handler: healthCheck,
      });

      // Assert
      const tool = registry.getTool('health_check');
      expect(tool).not.toBeNull();
      expect(tool?.name).toBe('health_check');
      expect(tool?.description).toContain('health status');
    });

    it('should appear in list_tools response', () => {
      // Arrange
      const registry = new ToolRegistry();
      const schema = healthCheckSchemaToJSON();

      // Act
      registry.registerTool({
        name: 'health_check',
        description: 'Check the health status of the MCP server.',
        inputSchema: schema,
        handler: healthCheck,
      });

      // Assert
      const tools = registry.listAllTools();
      expect(tools).toHaveLength(1);
      expect(tools[0].name).toBe('health_check');
    });
  });

  describe('tool schema', () => {
    it('should have empty object schema (no required parameters)', () => {
      // Arrange & Act
      const schema = healthCheckSchemaToJSON();

      // Assert
      expect(schema.type).toBe('object');
      expect(schema.properties).toEqual({});
      expect(schema.required).toEqual([]);
    });
  });
});


