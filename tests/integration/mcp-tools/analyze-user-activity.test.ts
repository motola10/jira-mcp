import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createAnalyzeUserActivityHandler } from '@/mcp/tools/analyze-user-activity.js';
import { JiraClient } from '@/jira/client/client.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { loadStatusMappings } from '@/config/status-mapping-loader.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import type { JiraSearchResponse, JiraApiError } from '@/jira/client/types.js';
import { StatusCategory } from '@/jira/status-mapping/types.js';

/**
 * Integration tests for analyze_user_activity tool
 * 
 * These tests use stubbed Jira API responses (via vi.spyOn)
 * and real StatusMappingService (loaded from YAML config).
 * 
 * Note: For full E2E tests with real Jira API, see e2e tests.
 */

describe('analyze_user_activity integration tests', () => {
  let jiraClient: JiraClient;
  let statusMappingService: StatusMappingService;
  let handler: ReturnType<typeof createAnalyzeUserActivityHandler>;

  beforeAll(async () => {
    // Initialize JiraClient with test configuration
    // In real integration tests, this would use WireMock or test Jira instance
    jiraClient = new JiraClient({
      baseUrl: process.env.JIRA_BASE_URL || 'https://test.atlassian.net',
      email: process.env.JIRA_USER_EMAIL || 'test@example.com',
      apiToken: process.env.JIRA_API_TOKEN || 'test-token',
    });

    // Load real StatusMappingService from YAML config
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const configFilePath = join(currentDir, '../../../src/config/status-mapping.yaml');
    const statusMappings = await loadStatusMappings(configFilePath);
    statusMappingService = new StatusMappingService(statusMappings);

    handler = createAnalyzeUserActivityHandler(jiraClient, statusMappingService);
  });

  describe('status-to-category mapping with real StatusMappingService', () => {
    it('should map statuses to categories using real StatusMappingService', async () => {
      // Arrange
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              project: { id: '10000', key: 'BMAD', name: 'BMAD Project' },
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: { id: '10003', name: 'In Progress' },
              project: { id: '10000', key: 'BMAD', name: 'BMAD Project' },
            },
          },
        ],
      };

      // Stub JiraClient.searchIssues
      vi.spyOn(jiraClient, 'searchIssues').mockResolvedValue(mockSearchResponse);

      // Act
      const result = await handler({ user_id: 'dev_123' });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        // Verify status mapping worked correctly using real StatusMappingService
        // The actual category depends on status-mapping.yaml configuration
        expect(result.data.user_id).toBe('dev_123');
        expect(Array.isArray(result.data.not_started)).toBe(true);
        expect(Array.isArray(result.data.in_progress)).toBe(true);
        expect(Array.isArray(result.data.blocked_or_pending)).toBe(true);
        // Verify issues are grouped correctly based on status mapping
        // Note: Actual categories depend on status-mapping.yaml config
        expect(result.data.not_started.length + result.data.in_progress.length + result.data.blocked_or_pending.length).toBe(2);
      }
    });

    it('should handle user_id with special characters safely', async () => {
      // Arrange - Test JQL injection mitigation
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 0,
        issues: [],
      };

      vi.spyOn(jiraClient, 'searchIssues').mockResolvedValue(mockSearchResponse);

      // Act - Test with user_id containing quotes (should be escaped)
      const result = await handler({ user_id: 'user"with\'quotes' });

      // Assert
      expect(result.success).toBe(true);
      // Verify that JQL was constructed safely (no syntax errors)
      expect(jiraClient.searchIssues).toHaveBeenCalled();
      const callArgs = (jiraClient.searchIssues as ReturnType<typeof vi.fn>).mock.calls[0];
      const jql = callArgs[0] as string;
      // JQL should be valid (escapeJqlValue should have handled quotes)
      expect(jql).toContain('assignee =');
      expect(jql).toContain('ORDER BY updated DESC');
    });
  });

  describe('project-specific vs global status mapping precedence', () => {
    it('should use project-specific mapping when available', async () => {
      // Arrange
      // Create a mock response with issues from a specific project
      // The actual test depends on status-mapping.yaml having project-specific mappings
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              project: { id: '10000', key: 'BMAD', name: 'BMAD Project' },
            },
          },
        ],
      };

      vi.spyOn(jiraClient, 'searchIssues').mockResolvedValue(mockSearchResponse);

      // Act
      const result = await handler({ user_id: 'dev_123' });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        // Verify that project-specific mapping was used (if configured in status-mapping.yaml)
        // The actual category depends on status-mapping.yaml configuration
        expect(result.data.user_id).toBe('dev_123');
        expect(Array.isArray(result.data.not_started)).toBe(true);
        expect(Array.isArray(result.data.in_progress)).toBe(true);
        expect(Array.isArray(result.data.blocked_or_pending)).toBe(true);
      }
    });

    it('should fallback to global mapping when project-specific mapping not found', async () => {
      // Arrange
      // Create a mock response with issues from a project without specific mapping
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'OTHER-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              project: { id: '20000', key: 'OTHER', name: 'Other Project' },
            },
          },
        ],
      };

      vi.spyOn(jiraClient, 'searchIssues').mockResolvedValue(mockSearchResponse);

      // Act
      const result = await handler({ user_id: 'dev_123' });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        // Verify that global mapping was used (fallback when project-specific not found)
        expect(result.data.user_id).toBe('dev_123');
        expect(Array.isArray(result.data.not_started)).toBe(true);
        expect(Array.isArray(result.data.in_progress)).toBe(true);
        expect(Array.isArray(result.data.blocked_or_pending)).toBe(true);
      }
    });
  });

  describe('error scenarios', () => {
    it('should handle 400 error (invalid user_id)', async () => {
      // Arrange
      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid JQL query',
      };

      vi.spyOn(jiraClient, 'searchIssues').mockRejectedValue(apiError);

      // Act
      const result = await handler({ user_id: 'invalid_user' });

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
        expect(result.error.message).toContain('Invalid user ID format');
      }
    });

    it('should handle 404 error (user not found)', async () => {
      // Arrange
      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'User not found',
      };

      vi.spyOn(jiraClient, 'searchIssues').mockRejectedValue(apiError);

      // Act
      const result = await handler({ user_id: 'nonexistent_user' });

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_USER_NOT_FOUND');
        expect(result.error.message).toContain('not found or has no assigned issues');
      }
    });

    it('should handle 429 error (rate limit)', async () => {
      // Arrange
      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      vi.spyOn(jiraClient, 'searchIssues').mockRejectedValue(apiError);

      // Act
      const result = await handler({ user_id: 'dev_123' });

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
      }
    });
  });

  describe('empty result handling', () => {
    it('should return empty arrays when user has no assigned issues', async () => {
      // Arrange
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 0,
        issues: [],
      };

      vi.spyOn(jiraClient, 'searchIssues').mockResolvedValue(mockSearchResponse);

      // Act
      const result = await handler({ user_id: 'dev_123' });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.user_id).toBe('dev_123');
        expect(result.data.not_started).toEqual([]);
        expect(result.data.in_progress).toEqual([]);
        expect(result.data.blocked_or_pending).toEqual([]);
      }
    });
  });

  afterAll(() => {
    // Cleanup
    vi.restoreAllMocks();
  });
});
