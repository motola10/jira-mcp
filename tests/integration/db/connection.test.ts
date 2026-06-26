import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { getConnectionPool, checkConnectionHealth, closeConnectionPool } from '@/db/connection.js';

describe('Database Connection Integration', () => {
  let container: Awaited<ReturnType<typeof GenericContainer.prototype.start>>;
  let originalDatabaseUrl: string | undefined;

  beforeAll(async () => {
    // Start PostgreSQL container
    container = await new GenericContainer('postgres:15.5-alpine')
      .withEnvironment({
        POSTGRES_DB: 'jira_mcp',
        POSTGRES_USER: 'jira_mcp_user',
        POSTGRES_PASSWORD: 'test_password',
      })
      .withExposedPorts(5432)
      .start();

    // Set DATABASE_URL for connection tests
    const host = container.getHost();
    const port = container.getMappedPort(5432);
    originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `postgresql://jira_mcp_user:test_password@${host}:${port}/jira_mcp`;
  }, 60000); // 60 second timeout for container startup

  afterAll(async () => {
    await closeConnectionPool();
    await container.stop();
    if (originalDatabaseUrl) {
      process.env.DATABASE_URL = originalDatabaseUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
  });

  describe('Connection Pool Initialization', () => {
    it('should initialize connection pool with real database (AC: 5)', async () => {
      // Act
      const pool = getConnectionPool();

      // Assert
      expect(pool).toBeDefined();
      expect(pool.totalCount).toBeGreaterThanOrEqual(0);
    });

    it('should configure connection pool with correct settings (AC: 5)', async () => {
      // Act
      const pool = getConnectionPool();

      // Assert - Pool should be configured (we can't directly access config, but we can verify it works)
      const client = await pool.connect();
      try {
        const result = await client.query('SELECT 1 as test');
        expect(result.rows[0].test).toBe(1);
      } finally {
        client.release();
      }
    });
  });

  describe('Connection Health Check', () => {
    it('should return true when database is available (AC: 6)', async () => {
      // Act
      const isHealthy = await checkConnectionHealth();

      // Assert
      expect(isHealthy).toBe(true);
    });
  });

  describe('Connection Error Handling', () => {
    it('should handle connection errors gracefully (AC: 6)', async () => {
      // Arrange - Set invalid connection string
      const invalidUrl = 'postgresql://invalid:invalid@localhost:5432/nonexistent';
      process.env.DATABASE_URL = invalidUrl;

      // Close existing pool
      await closeConnectionPool();

      // Act & Assert
      await expect(checkConnectionHealth()).resolves.toBe(false);

      // Restore valid connection
      const host = container.getHost();
      const port = container.getMappedPort(5432);
      process.env.DATABASE_URL = `postgresql://jira_mcp_user:test_password@${host}:${port}/jira_mcp`;
      await closeConnectionPool(); // Reset for next test
    });
  });
});
