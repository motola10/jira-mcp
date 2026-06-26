import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createListIssuesHandler } from '@/mcp/tools/list-issues.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraSearchResponse } from '@/jira/client/types.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('List Issues Integration', () => {
  let mockJiraClient: JiraClient;
  let handler: ReturnType<typeof createListIssuesHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instance
    mockJiraClient = {
      searchIssues: vi.fn(),
    } as unknown as JiraClient;

    handler = createListIssuesHandler(mockJiraClient);
  });

  describe('real JQL queries and Jira API response format', () => {
    it('should handle real Jira search response format with multiple issues', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        issue_types: ['Story', 'Task'],
        status: 'In Progress',
      };

      const mockSearchResponse: JiraSearchResponse = {
        expand: 'names,schema',
        startAt: 0,
        maxResults: 50,
        total: 3,
        issues: [
          {
            id: '10001',
            key: 'BMAD-1',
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
            },
          },
          {
            id: '10002',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/10002',
            fields: {
              summary: 'Task 1',
              status: {
                id: '3',
                name: 'In Progress',
                statusCategory: {
                  id: 4,
                  key: 'indeterminate',
                  name: 'In Progress',
                },
              },
            },
          },
          {
            id: '10003',
            key: 'BMAD-3',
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
            },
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
        expect(result.data).toEqual({
          issues: [
            { issue_key: 'BMAD-1', summary: 'Story 1', status: 'In Progress' },
            { issue_key: 'BMAD-2', summary: 'Task 1', status: 'In Progress' },
            { issue_key: 'BMAD-3', summary: 'Story 2', status: 'In Progress' },
          ],
        });
      }

      // Verify JQL query was built correctly
      const jqlCall = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jqlCall).toContain('project = BMAD');
      expect(jqlCall).toContain('issueType IN');
      expect(jqlCall).toContain('status = "In Progress"');
    });

    it('should handle empty result set from Jira API', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        sprint_id: '99999', // Non-existent sprint
      };

      const mockSearchResponse: JiraSearchResponse = {
        expand: 'names,schema',
        startAt: 0,
        maxResults: 50,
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
        expect(result.data).toEqual({
          issues: [],
        });
      }
    });

    it('should handle large result set with limit enforcement', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        limit: 100, // Max limit
      };

      // Simulate Jira returning 100 issues (max allowed)
      const issues = Array.from({ length: 100 }, (_, i) => ({
        id: `1000${i}`,
        key: `BMAD-${i + 1}`,
        self: `https://test.atlassian.net/rest/api/3/issue/1000${i}`,
        fields: {
          summary: `Issue ${i + 1}`,
          status: {
            id: '1',
            name: 'To Do',
          },
        },
      }));

      const mockSearchResponse: JiraSearchResponse = {
        expand: 'names,schema',
        startAt: 0,
        maxResults: 100,
        total: 250, // More issues available but limited to 100
        issues,
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues).toHaveLength(100);
        expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
          expect.any(String),
          100,
          0
        );
      }
    });
  });

  describe('status normalization with real Jira response format', () => {
    it('should normalize status.name from Jira response', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '10001',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Test issue',
              status: {
                id: '10001', // Status ID (should not be used)
                name: 'In Progress', // Status name (should be used)
                statusCategory: {
                  id: 4,
                  key: 'indeterminate',
                  name: 'In Progress',
                },
              },
            },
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
        const issues = (result.data as { issues: Array<{ status: string }> }).issues;
        expect(issues[0].status).toBe('In Progress');
        expect(issues[0].status).not.toBe('10001');
      }
    });
  });

  describe('error scenarios with real Jira API error format', () => {
    it('should handle 400 Bad Request for invalid JQL', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        sprint_id: 'invalid-sprint-id',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'The value \'invalid-sprint-id\' does not exist for the field \'sprint\'.',
        body: {
          errorMessages: [],
          errors: {
            sprint: 'The value \'invalid-sprint-id\' does not exist for the field \'sprint\'.',
          },
        },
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
        expect(result.error.message).toContain('Invalid JQL query');
      }
    });

    it('should handle 404 Not Found for invalid project', async () => {
      // Arrange
      const input = {
        project_key: 'INVALID',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'The project \'INVALID\' does not exist or you do not have permission to view it.',
        body: {
          errorMessages: ['The project \'INVALID\' does not exist or you do not have permission to view it.'],
        },
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_PROJECT_NOT_FOUND');
        expect(result.error.message).toContain('INVALID');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should handle 429 Rate Limit with retry-after', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded. Please retry after 60 seconds.',
        body: {
          errorMessages: ['Rate limit exceeded'],
        },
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

  describe('filter combinations with stubbed Jira API', () => {
    it('should handle project_key with sprint_id filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        sprint_id: '12345',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 2,
        issues: [
          {
            id: '10001',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Sprint issue 1',
              status: {
                id: '3',
                name: 'In Progress',
              },
            },
          },
          {
            id: '10002',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/10002',
            fields: {
              summary: 'Sprint issue 2',
              status: {
                id: '1',
                name: 'To Do',
              },
            },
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
        expect(result.data.issues).toHaveLength(2);
      }
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.stringContaining('sprint = 12345'),
        50,
        0
      );
    });

    it('should handle project_key with backlog_only filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        backlog_only: true,
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '10001',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Backlog issue',
              status: {
                id: '1',
                name: 'To Do',
              },
            },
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
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.stringContaining('sprint IS EMPTY'),
        50,
        0
      );
    });

    it('should handle complex filter combination', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        issue_types: ['Story'],
        status: 'In Progress',
        assignee_id: 'dev_123',
        limit: 25,
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 25,
        total: 1,
        issues: [
          {
            id: '10001',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/10001',
            fields: {
              summary: 'Complex filtered issue',
              status: {
                id: '3',
                name: 'In Progress',
              },
            },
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
      const jqlCall = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jqlCall).toContain('project = BMAD');
      expect(jqlCall).toContain('issueType IN');
      expect(jqlCall).toContain('status = "In Progress"');
      // Assignee ID should be unquoted
      expect(jqlCall).toMatch(/assignee = dev_123/);
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.any(String),
        25,
        0
      );
    });
  });
});
