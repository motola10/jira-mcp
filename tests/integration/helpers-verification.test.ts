/**
 * Verification test for integration test helpers
 * 
 * This test verifies that the test helper utilities work correctly:
 * - Testcontainers database setup/teardown
 * - Jira test client creation
 * - Database schema creation
 * 
 * This is a smoke test to ensure the infrastructure is ready for integration tests.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  setupTestDatabase,
  teardownTestDatabase,
  cleanupTestDatabase,
  createJiraTestClient,
  hasJiraTestCredentials,
  getJiraTestConfig,
} from '../helpers/index.js';
import type { TestDatabaseSetup } from '../helpers/index.js';

describe('Integration Test Helpers Verification', () => {
  let dbSetup: TestDatabaseSetup;

  beforeAll(async () => {
    dbSetup = await setupTestDatabase();
  }, 60000); // 60 second timeout for container startup

  afterAll(async () => {
    await teardownTestDatabase(dbSetup);
  });

  describe('Testcontainers Database Setup', () => {
    it('should create database schema with event_store table', async () => {
      const result = await dbSetup.pool.query(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'event_store'
      `);

      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].table_name).toBe('event_store');
    });

    it('should create database schema with branch_mapping table', async () => {
      const result = await dbSetup.pool.query(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'branch_mapping'
      `);

      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].table_name).toBe('branch_mapping');
    });

    it('should create indexes on event_store table', async () => {
      const result = await dbSetup.pool.query(`
        SELECT indexname 
        FROM pg_indexes 
        WHERE tablename = 'event_store' 
        AND indexname LIKE 'idx_event_store_%'
      `);

      expect(result.rows.length).toBeGreaterThan(0);
      const indexNames = result.rows.map((row) => row.indexname);
      expect(indexNames).toContain('idx_event_store_correlation_id');
      expect(indexNames).toContain('idx_event_store_timestamp');
    });

    it('should allow database cleanup', async () => {
      // Insert a test event
      await dbSetup.pool.query(`
        INSERT INTO event_store (
          correlation_id, tool_name, issue_keys, operation, status
        ) VALUES (
          'test-correlation-id', 'test_tool', ARRAY['TEST-1'], 'CREATE', 'SUCCESS'
        )
      `);

      // Verify event exists
      const beforeCleanup = await dbSetup.pool.query(
        'SELECT COUNT(*) as count FROM event_store'
      );
      expect(parseInt(beforeCleanup.rows[0].count)).toBe(1);

      // Cleanup
      await cleanupTestDatabase(dbSetup.pool);

      // Verify event is gone
      const afterCleanup = await dbSetup.pool.query(
        'SELECT COUNT(*) as count FROM event_store'
      );
      expect(parseInt(afterCleanup.rows[0].count)).toBe(0);
    });
  });

  describe('Jira Test Client', () => {
    it('should create JiraClient with default test values', () => {
      const client = createJiraTestClient();
      expect(client).toBeDefined();
    });

    it('should create JiraClient with custom configuration', () => {
      const client = createJiraTestClient({
        baseUrl: 'https://custom.atlassian.net',
        email: 'custom@example.com',
        apiToken: 'custom-token',
      });
      expect(client).toBeDefined();
    });

    it('should check for Jira test credentials', () => {
      // This will return false if env vars are not set (which is expected in CI)
      const hasCredentials = hasJiraTestCredentials();
      expect(typeof hasCredentials).toBe('boolean');
    });

    it('should get Jira test config from environment variables or throw', () => {
      if (hasJiraTestCredentials()) {
        const config = getJiraTestConfig();
        expect(config.baseUrl).toBeDefined();
        expect(config.email).toBeDefined();
        expect(config.apiToken).toBeDefined();
      } else {
        // If credentials are not set, expect an error
        expect(() => getJiraTestConfig()).toThrow();
      }
    });
  });
});
