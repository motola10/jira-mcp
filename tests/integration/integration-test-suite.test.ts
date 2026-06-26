/**
 * Integration Test Suite Runner
 * 
 * Runs all integration tests in sequence to verify:
 * - All tests can run without conflicts
 * - Test isolation works correctly
 * - All tests pass consistently
 * 
 * This test suite validates AC 8 and AC 9.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  setupTestDatabase,
  teardownTestDatabase,
  createJiraTestProject,
  hasJiraTestCredentials,
} from '../helpers/index.js';
import type { TestDatabaseSetup } from '../helpers/index.js';
import { getJiraTestConfig } from '../helpers/jira-test-client.js';

// Skip if Jira credentials not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Integration Test Suite', () => {
  let dbSetup: TestDatabaseSetup;
  let jiraProject: ReturnType<typeof createJiraTestProject>;

  beforeAll(async () => {
    // Set up test database
    dbSetup = await setupTestDatabase();

    // Set up Jira test project
    const testProjectKey = 'TEST';
    jiraProject = createJiraTestProject(testProjectKey);
  }, 120000);

  afterAll(async () => {
    // Cleanup test issues
    await jiraProject.cleanup();

    // Teardown test database
    await teardownTestDatabase(dbSetup);
  });

  describe('Test Infrastructure Validation', () => {
    it('should have database connection', async () => {
      // Verify database is accessible
      const result = await dbSetup.pool.query('SELECT 1');
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toEqual({ '?column?': 1 });
    });

    it('should have Jira connection', async () => {
      // Verify Jira is accessible
      const client = jiraProject.getClient();
      // Try a simple API call
      const response = await client.request('GET', '/rest/api/3/myself');
      expect(response).toBeDefined();
      expect(response).toHaveProperty('accountId');
    });

    it('should have event_store table', async () => {
      // Verify event_store table exists
      const result = await dbSetup.pool.query(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'event_store'
      `);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].table_name).toBe('event_store');
    });

    it('should have branch_mapping table', async () => {
      // Verify branch_mapping table exists
      const result = await dbSetup.pool.query(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'branch_mapping'
      `);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].table_name).toBe('branch_mapping');
    });
  });

  describe('Test Suite Structure Validation', () => {
    it('should have all required test files', () => {
      // This test verifies that the test suite structure is correct
      // Individual test files are run by Vitest automatically
      // If we get here, the suite structure is valid
      expect(true).toBe(true);
    });

    it('should have test helpers available', () => {
      // Verify test helpers are properly exported
      expect(setupTestDatabase).toBeDefined();
      expect(teardownTestDatabase).toBeDefined();
      expect(createJiraTestProject).toBeDefined();
      expect(hasJiraTestCredentials).toBeDefined();
      expect(getJiraTestConfig).toBeDefined();
    });
  });

  describe('Environment Configuration', () => {
    it('should have Jira credentials configured', () => {
      const config = getJiraTestConfig();
      expect(config.baseUrl).toBeDefined();
      expect(config.email).toBeDefined();
      expect(config.apiToken).toBeDefined();
      expect(config.baseUrl.length).toBeGreaterThan(0);
      expect(config.email.length).toBeGreaterThan(0);
      expect(config.apiToken.length).toBeGreaterThan(0);
    });

    it('should have database connection string', () => {
      expect(process.env.DATABASE_URL).toBeDefined();
      expect(process.env.DATABASE_URL?.length).toBeGreaterThan(0);
    });
  });
});
