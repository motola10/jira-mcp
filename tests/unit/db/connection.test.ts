import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Pool } from 'pg';
import { getConnectionPool, checkConnectionHealth, closeConnectionPool } from '@/db/connection.js';
import * as loggerModule from '@/utils/logger.js';
import * as configModule from '@/config/database.config.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock the database config
vi.mock('@/config/database.config.js', () => ({
  loadDatabaseConfig: vi.fn(),
}));

// Mock pg module - handle both default import and named import
vi.mock('pg', async () => {
  const MockPool = vi.fn();
  return {
    default: {
      Pool: MockPool,
    },
    Pool: MockPool,
  };
});

describe('Database Connection', () => {
  let mockPool: any;
  let mockClient: any;

  beforeEach(() => {
    vi.clearAllMocks();

    // Setup mock client
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };

    // Setup mock pool
    mockPool = {
      connect: vi.fn().mockResolvedValue(mockClient),
      end: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
    };

    // Mock Pool constructor - Pool is already mocked via vi.mock above
    vi.mocked(Pool).mockImplementation(() => mockPool);

    // Setup default config
    (configModule.loadDatabaseConfig as ReturnType<typeof vi.fn>).mockReturnValue({
      connectionString: 'postgresql://user:password@localhost:5432/jira_mcp',
      poolMin: 2,
      poolMax: 10,
      poolIdleTimeout: 30000,
    });
  });

  afterEach(async () => {
    // Clean up any existing pool
    try {
      await closeConnectionPool();
    } catch {
      // Ignore errors during cleanup
    }
  });

  describe('getConnectionPool', () => {
    it('should initialize connection pool with correct configuration', () => {
      // Arrange
      const config = {
        connectionString: 'postgresql://user:password@localhost:5432/jira_mcp',
        poolMin: 2,
        poolMax: 10,
        poolIdleTimeout: 30000,
      };
      (configModule.loadDatabaseConfig as ReturnType<typeof vi.fn>).mockReturnValue(config);

      // Act
      const pool = getConnectionPool();

      // Assert
      expect(Pool).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionString: config.connectionString,
          min: config.poolMin,
          max: config.poolMax,
          idleTimeoutMillis: config.poolIdleTimeout,
          connectionTimeoutMillis: 5000,
        })
      );
      expect(pool).toBe(mockPool);
      expect(mockPool.on).toHaveBeenCalledWith('error', expect.any(Function));
      expect(mockPool.on).toHaveBeenCalledWith('connect', expect.any(Function));
      expect(mockPool.on).toHaveBeenCalledWith('remove', expect.any(Function));
    });

    it('should return same pool instance on subsequent calls', () => {
      // Act
      const pool1 = getConnectionPool();
      const pool2 = getConnectionPool();

      // Assert
      expect(pool1).toBe(pool2);
      expect(Pool).toHaveBeenCalledTimes(1);
    });

    it('should handle pool configuration with custom values', () => {
      // Arrange
      const config = {
        connectionString: 'postgresql://user:password@localhost:5432/jira_mcp',
        poolMin: 5,
        poolMax: 20,
        poolIdleTimeout: 60000,
      };
      (configModule.loadDatabaseConfig as ReturnType<typeof vi.fn>).mockReturnValue(config);

      // Act
      getConnectionPool();

      // Assert
      expect(Pool).toHaveBeenCalledWith(
        expect.objectContaining({
          min: 5,
          max: 20,
          idleTimeoutMillis: 60000,
        })
      );
    });

    it('should throw error if configuration loading fails', () => {
      // Arrange
      const configError = new Error('Invalid DATABASE_URL');
      (configModule.loadDatabaseConfig as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw configError;
      });

      // Act & Assert
      expect(() => getConnectionPool()).toThrow('Database connection failed: Invalid DATABASE_URL');
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Failed to initialize database connection pool',
          error: 'Invalid DATABASE_URL',
        })
      );
    });
  });

  describe('checkConnectionHealth', () => {
    it('should return true when database is accessible', async () => {
      // Arrange
      mockClient.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      getConnectionPool();

      // Act
      const result = await checkConnectionHealth();

      // Assert
      expect(result).toBe(true);
      expect(mockPool.connect).toHaveBeenCalled();
      expect(mockClient.query).toHaveBeenCalledWith('SELECT 1');
      expect(mockClient.release).toHaveBeenCalled();
      expect(loggerModule.logger.debug).toHaveBeenCalledWith({
        msg: 'Database health check passed',
      });
    });

    it('should return false when database connection fails', async () => {
      // Arrange
      const connectionError = new Error('Connection refused');
      mockPool.connect.mockRejectedValue(connectionError);
      getConnectionPool();

      // Act
      const result = await checkConnectionHealth();

      // Assert
      expect(result).toBe(false);
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Database health check failed',
          error: 'Connection refused',
        })
      );
    });

    it('should return false when query execution fails', async () => {
      // Arrange
      mockClient.query.mockRejectedValue(new Error('Query failed'));
      getConnectionPool();

      // Act
      const result = await checkConnectionHealth();

      // Assert
      expect(result).toBe(false);
      expect(mockClient.release).toHaveBeenCalled(); // Should still release client
      expect(loggerModule.logger.warn).toHaveBeenCalled();
    });

    it('should always release client even if query fails', async () => {
      // Arrange
      mockClient.query.mockRejectedValue(new Error('Query failed'));
      getConnectionPool();

      // Act
      await checkConnectionHealth();

      // Assert
      expect(mockClient.release).toHaveBeenCalled();
    });
  });

  describe('closeConnectionPool', () => {
    it('should close connection pool gracefully', async () => {
      // Arrange
      getConnectionPool();

      // Act
      await closeConnectionPool();

      // Assert
      expect(mockPool.end).toHaveBeenCalled();
      expect(loggerModule.logger.info).toHaveBeenCalledWith({
        msg: 'Database connection pool closed',
      });
    });

    it('should handle case when pool is not initialized', async () => {
      // Act & Assert (should not throw)
      await expect(closeConnectionPool()).resolves.not.toThrow();
    });

    it('should throw error if pool closing fails', async () => {
      // Arrange
      const closeError = new Error('Failed to close pool');
      mockPool.end.mockRejectedValue(closeError);
      getConnectionPool();

      // Act & Assert
      await expect(closeConnectionPool()).rejects.toThrow(
        'Failed to close database connection pool: Failed to close pool'
      );
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Error closing database connection pool',
          error: 'Failed to close pool',
        })
      );
    });
  });
});
