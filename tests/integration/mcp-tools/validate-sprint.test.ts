import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createValidateSprintHandler } from '@/mcp/tools/validate-sprint.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraConfig } from '@/config/jira.config.js';
import type { JiraSearchResponse } from '@/jira/client/types.js';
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

describe('Validate Sprint Integration', () => {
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

  describe('real JQL queries and Jira API response format', () => {
    it('should handle real Jira sprint validation with active sprint', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
        startDate: '2024-01-01T00:00:00.000Z',
        endDate: '2024-01-14T23:59:59.000Z',
        goal: 'Complete epic features',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const mockSearchResponse: JiraSearchResponse = {
        expand: 'names,schema',
        startAt: 0,
        maxResults: 100,
        total: 3,
        issues: [
          {
            id: '10001',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Story 1',
              status: {
                id: '3',
                name: 'In Progress',
                statusCategory: {
                  id: 4,
                  key: 'indeterminate',
                  name: 'In Progress',
                },
              },
              assignee: {
                accountId: '557058:abc123def456',
                displayName: 'John Doe',
                emailAddress: 'john.doe@example.com',
              },
              customfield_10016: 5,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
          {
            id: '10002',
            key: 'TEST-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/10002',
            fields: {
              summary: 'Task 1',
              status: {
                id: '1',
                name: 'To Do',
                statusCategory: {
                  id: 2,
                  key: 'new',
                  name: 'To Do',
                },
              },
              assignee: {
                accountId: '557058:xyz789ghi012',
                displayName: 'Jane Smith',
                emailAddress: 'jane.smith@example.com',
              },
              customfield_10016: 8,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
          {
            id: '10003',
            key: 'TEST-3',
            self: 'https://test.atlassian.net/rest/api/3/issue/10003',
            fields: {
              summary: 'Story 2',
              status: {
                id: '3',
                name: 'In Progress',
                statusCategory: {
                  id: 4,
                  key: 'indeterminate',
                  name: 'In Progress',
                },
              },
              assignee: null,
              customfield_10016: 3,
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
            issue_key: 'TEST-3',
            problem: 'No assignee',
          },
        ]);
      }

      // Verify sprint validation call
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/sprint/12345',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Basic dGVzdEBleGFtcGxlLmNvbTp0b2tlbg==',
            Accept: 'application/json',
          }),
        })
      );

      // Verify JQL query was built correctly
      const jqlCall = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jqlCall).toBe('sprint = 12345 ORDER BY updated DESC');
    });

    it('should handle real Jira API response with issues missing story points', async () => {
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
        expand: 'names,schema',
        startAt: 0,
        maxResults: 100,
        total: 2,
        issues: [
          {
            id: '10001',
            key: 'TEST-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Story with assignee and story points',
              status: {
                id: '3',
                name: 'In Progress',
                statusCategory: {
                  id: 4,
                  key: 'indeterminate',
                  name: 'In Progress',
                },
              },
              assignee: {
                accountId: '557058:abc123def456',
                displayName: 'John Doe',
              },
              customfield_10016: 5,
            } as unknown as JiraSearchResponse['issues'][0]['fields'],
          },
          {
            id: '10002',
            key: 'TEST-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/10002',
            fields: {
              summary: 'Task without story points',
              status: {
                id: '1',
                name: 'To Do',
                statusCategory: {
                  id: 2,
                  key: 'new',
                  name: 'To Do',
                },
              },
              assignee: {
                accountId: '557058:xyz789ghi012',
                displayName: 'Jane Smith',
              },
              customfield_10016: null,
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
            issue_key: 'TEST-2',
            problem: 'No story points',
          },
        ]);
      }
    });

    it('should handle empty sprint (sprint exists but has no issues)', async () => {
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
        expand: 'names,schema',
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
  });

  describe('error scenarios', () => {
    it('should handle sprint not found (404)', async () => {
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

      // Verify JiraClient.searchIssues was NOT called
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Authentication failed. Login required.'],
          }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }
    });

    it('should handle access denied error (403)', async () => {
      // Arrange
      const input = {
        sprint_id: '12345',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['You do not have permission to view this sprint.'],
          }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }
        )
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

    it('should handle rate limit error (429)', async () => {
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

      // Mock JiraClient to throw rate limit error
      const rateLimitError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        rateLimitError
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