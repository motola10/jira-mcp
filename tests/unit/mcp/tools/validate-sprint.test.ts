import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createValidateSprintHandler } from '@/mcp/tools/validate-sprint.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraConfig } from '@/config/jira.config.js';
import type { JiraApiError, JiraSearchResponse } from '@/jira/client/types.js';
import * as loggerModule from '@/utils/logger.js';
import * as authModule from '@/jira/client/auth.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock the auth module
vi.mock('@/jira/client/auth.js', () => ({
  createAuthHeader: vi.fn(() => 'Basic dGVzdEBleGFtcGxlLmNvbTp0b2tlbg=='),
}));

// Mock undici fetch
vi.mock('undici', () => ({
  fetch: vi.fn(),
}));

import { fetch } from 'undici';

describe('validateSprint', () => {
  let mockJiraClient: JiraClient;
  let mockJiraConfig: JiraConfig;
  let handler: ReturnType<typeof createValidateSprintHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock JiraClient instance
    mockJiraClient = {
      searchIssues: vi.fn(),
    } as unknown as JiraClient;

    // Create mock Jira config
    mockJiraConfig = {
      baseUrl: 'https://test.atlassian.net',
      email: 'test@example.com',
      apiToken: 'token',
    };

    handler = createValidateSprintHandler(mockJiraClient, mockJiraConfig);
  });

  describe('sprint_id validation', () => {
    it('should accept valid sprint_id format (numeric string)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('healthy');
        expect(result.data.issues).toEqual([]);
      }
    });

    it('should reject invalid sprint_id format (non-numeric)', async () => {
      // Arrange
      const input = {
        sprint_id: 'abc123',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Sprint ID must be a numeric string');
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });

    it('should reject empty sprint_id', async () => {
      // Arrange
      const input = {
        sprint_id: '',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Sprint ID is required');
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });
  });

  describe('sprint existence validation', () => {
    it('should return status "error" when sprint does not exist (404)', async () => {
      // Arrange
      const input = {
        sprint_id: '99999',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 404,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('error');
        expect(result.data.issues).toEqual([]);
      }

      // Verify sprint validation call
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/sprint/99999',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Basic dGVzdEBleGFtcGxlLmNvbTp0b2tlbg==',
            Accept: 'application/json',
          }),
        })
      );

      // Verify JiraClient.searchIssues was NOT called (sprint doesn't exist)
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });

    it('should handle sprint validation error (401)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify({ errorMessages: ['Authentication failed'] }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }

      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });

    it('should handle sprint validation error (403)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify({ errorMessages: ['Access denied'] }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
        expect(result.error.message).toContain('Access denied');
      }
    });

    it('should handle sprint validation error (500)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify({ errorMessages: ['Server error'] }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('Jira server error');
      }
    });
  });

  describe('JQL query building', () => {
    it('should build correct JQL query with sprint_id', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      await handler(input);

      // Assert
      // escapeJqlValue returns numeric values as-is (no quotes for "12345")
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'sprint = 12345 ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'assignee', 'customfield_10016']
      );
    });
  });

  describe('health checks', () => {
    it('should detect issue without assignee', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue without assignee',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: null,
              customfield_10016: 5, // Has story points
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('warning');
        expect(result.data.issues).toEqual([
          {
            issue_key: 'TEST-1',
            problem: 'No assignee',
          },
        ]);
      }
    });

    it('should detect issue without story points', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue without story points',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: {
                accountId: 'dev_123',
                displayName: 'Developer',
              },
              customfield_10016: null, // No story points
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('warning');
        expect(result.data.issues).toEqual([
          {
            issue_key: 'TEST-1',
            problem: 'No story points',
          },
        ]);
      }
    });

    it('should handle multiple issues with different problems', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 3,
        issues: [
          {
            id: '1',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue without assignee',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: null,
              customfield_10016: 5,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
          {
            id: '2',
            key: 'TEST-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue without story points',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: {
                accountId: 'dev_123',
                displayName: 'Developer',
              },
              customfield_10016: null,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
          {
            id: '3',
            key: 'TEST-3',
            self: 'https://test.atlassian.net/rest/api/3/issue/3',
            fields: {
              summary: 'Healthy issue',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: {
                accountId: 'dev_123',
                displayName: 'Developer',
              },
              customfield_10016: 8,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('warning');
        expect(result.data.issues).toEqual([
          {
            issue_key: 'TEST-1',
            problem: 'No assignee',
          },
          {
            issue_key: 'TEST-2',
            problem: 'No story points',
          },
        ]);
      }
    });
  });

  describe('status determination', () => {
    it('should return status "healthy" when no issues found', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('healthy');
        expect(result.data.issues).toEqual([]);
      }
    });

    it('should return status "healthy" when all issues pass health checks', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Healthy issue',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: {
                accountId: 'dev_123',
                displayName: 'Developer',
              },
              customfield_10016: 5,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('healthy');
        expect(result.data.issues).toEqual([]);
      }
    });

    it('should return status "warning" when issues with problems found', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue without assignee',
              status: {
                id: '10001',
                name: 'To Do',
              },
              assignee: null,
              customfield_10016: 5,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.status).toBe('warning');
        expect(result.data.issues.length).toBeGreaterThan(0);
      }
    });
  });

  describe('pagination handling', () => {
    it('should handle pagination to fetch all issues', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // First page
      const mockSearchResponse1: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 150,
        issues: Array.from({ length: 100 }, (_, i) => ({
          id: String(i + 1),
          key: `TEST-${i + 1}`,
          self: `https://test.atlassian.net/rest/api/3/issue/${i + 1}`,
          fields: {
            summary: `Issue ${i + 1}`,
            status: {
              id: '10001',
              name: 'To Do',
            },
            assignee: {
              accountId: 'dev_123',
              displayName: 'Developer',
            },
            customfield_10016: 5,
          } as unknown as JiraSearchResponse['issues'][0]['fields'],
        })),
      };

      // Second page
      const mockSearchResponse2: JiraSearchResponse = {
        startAt: 100,
        maxResults: 100,
        total: 150,
        issues: Array.from({ length: 50 }, (_, i) => ({
          id: String(i + 101),
          key: `TEST-${i + 101}`,
          self: `https://test.atlassian.net/rest/api/3/issue/${i + 101}`,
          fields: {
            summary: `Issue ${i + 101}`,
            status: {
              id: '10001',
              name: 'To Do',
            },
            assignee: {
              accountId: 'dev_123',
              displayName: 'Developer',
            },
            customfield_10016: 5,
          } as unknown as JiraSearchResponse['issues'][0]['fields'],
        })),
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce(mockSearchResponse1)
        .mockResolvedValueOnce(mockSearchResponse2);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(mockJiraClient.searchIssues).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        1,
        'sprint = 12345 ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'assignee', 'customfield_10016']
      );
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        'sprint = 12345 ORDER BY updated DESC',
        100,
        100,
        ['key', 'summary', 'status', 'assignee', 'customfield_10016']
      );
    });
  });

  describe('error handling', () => {
    it('should handle Jira API search errors (400)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid JQL query',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
        expect(result.error.message).toContain('Invalid sprint ID format');
      }
    });

    it('should handle Jira API search errors (429)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
      }
    });
  });
});