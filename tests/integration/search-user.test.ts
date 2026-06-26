/**
 * Integration tests for search_user MCP tool
 * 
 * Tests end-to-end search workflow with real Jira API (or mocked Jira API).
 * Verifies:
 * 1. Search by email with real Jira API
 * 2. Search by display name with real Jira API
 * 3. Results include accountId, displayName
 * 4. emailAddress field (may be null)
 * 5. max_results limit works
 * 6. Empty array returned when no users found
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  hasJiraTestCredentials,
  getJiraTestConfig,
} from './helpers/index.js';
import { JiraClient } from '@/jira/client/client.js';
import { createSearchUserHandler } from '@/mcp/tools/search-user.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Search User Tool Integration', () => {
  let jiraClient: JiraClient;
  let handler: ReturnType<typeof createSearchUserHandler>;
  let jiraConfig: ReturnType<typeof getJiraTestConfig>;

  beforeAll(async () => {
    // Initialize Jira client
    jiraConfig = getJiraTestConfig();
    jiraClient = new JiraClient(jiraConfig);

    // Create handler
    handler = createSearchUserHandler(jiraClient);
  });

  afterAll(async () => {
    // Cleanup if needed
  });

  describe('search by email', () => {
    it('should search for user by email with real Jira API', async () => {
      // Arrange
      // Use a known email from test environment or skip if not available
      const testEmail = process.env.JIRA_TEST_USER_EMAIL;
      if (!testEmail) {
        // Skip test if test email not configured
        return;
      }

      const input = {
        query: testEmail,
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toBeInstanceOf(Array);
        expect(result.data.count).toBeGreaterThanOrEqual(0);
        
        // If users found, verify structure
        if (result.data.users.length > 0) {
          const user = result.data.users[0];
          expect(user).toHaveProperty('accountId');
          expect(user).toHaveProperty('displayName');
          expect(user).toHaveProperty('active');
          expect(typeof user.accountId).toBe('string');
          expect(typeof user.displayName).toBe('string');
          expect(typeof user.active).toBe('boolean');
          // emailAddress may be null or undefined
          if (user.emailAddress !== null && user.emailAddress !== undefined) {
            expect(typeof user.emailAddress).toBe('string');
          }
        }
      }
    });
  });

  describe('search by display name', () => {
    it('should search for user by display name with real Jira API', async () => {
      // Arrange
      // Use a known display name from test environment or skip if not available
      const testDisplayName = process.env.JIRA_TEST_USER_DISPLAY_NAME || 'Test User';
      
      const input = {
        query: testDisplayName,
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toBeInstanceOf(Array);
        expect(result.data.count).toBeGreaterThanOrEqual(0);
        
        // If users found, verify structure
        if (result.data.users.length > 0) {
          const user = result.data.users[0];
          expect(user).toHaveProperty('accountId');
          expect(user).toHaveProperty('displayName');
          expect(user).toHaveProperty('active');
          expect(typeof user.accountId).toBe('string');
          expect(typeof user.displayName).toBe('string');
          expect(typeof user.active).toBe('boolean');
        }
      }
    });
  });

  describe('verify result structure', () => {
    it('should return results with accountId and displayName', async () => {
      // Arrange
      // Use a partial query that might match users
      const input = {
        query: 'test',
        max_results: 5,
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toBeInstanceOf(Array);
        expect(result.data.count).toBe(result.data.users.length);
        
        // Verify all users have required fields
        for (const user of result.data.users) {
          expect(user).toHaveProperty('accountId');
          expect(user).toHaveProperty('displayName');
          expect(user).toHaveProperty('active');
          expect(user.accountId).toBeTruthy();
          expect(user.displayName).toBeTruthy();
          expect(typeof user.active).toBe('boolean');
        }
      }
    });

    it('should handle emailAddress field (may be null)', async () => {
      // Arrange
      const input = {
        query: 'test',
        max_results: 5,
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success && result.data.users.length > 0) {
        // emailAddress may be null, undefined, or a string
        for (const user of result.data.users) {
          if (user.emailAddress !== null && user.emailAddress !== undefined) {
            expect(typeof user.emailAddress).toBe('string');
          }
        }
      }
    });
  });

  describe('max_results limit', () => {
    it('should respect max_results limit', async () => {
      // Arrange
      const input = {
        query: 'test',
        max_results: 3,
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users.length).toBeLessThanOrEqual(3);
        expect(result.data.count).toBeLessThanOrEqual(3);
      }
    });
  });

  describe('empty results', () => {
    it('should return empty array when no users found', async () => {
      // Arrange
      // Use a query that likely won't match any users
      const input = {
        query: 'nonexistentuser12345xyz',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toEqual([]);
        expect(result.data.count).toBe(0);
      }
    });
  });
});
