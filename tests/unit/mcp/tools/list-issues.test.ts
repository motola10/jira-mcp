import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createListIssuesHandler } from '@/mcp/tools/list-issues.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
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

describe('listIssues', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createListIssuesHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      searchIssues: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      discoverSprintField: vi.fn().mockResolvedValue('customfield_10020'),
    } as unknown as FieldNormalizer;

    handler = createListIssuesHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('filter combinations', () => {
    it('should query with project_key only', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              issuetype: { name: 'Story' },
              assignee: null,
              priority: { name: 'High' },
              customfield_10020: null,
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: { id: '10002', name: 'In Progress' },
              issuetype: { name: 'Task' },
              assignee: { displayName: 'Jane', accountId: 'u2' },
              priority: null,
              customfield_10020: [{ id: 10, name: 'Sprint 1' }],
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
        expect(result.data.total).toBe(2);
        expect(result.data.total).toBe(result.data.issues.length);
        expect(result.data.issues[0]).toMatchObject({
          issue_key: 'BMAD-1',
          issue_type: 'Story',
          status: 'To Do',
          assignee: null,
          priority: 'High',
          sprint_id: null,
          summary: 'Issue 1',
        });
        expect(result.data.issues[1]).toMatchObject({
          issue_key: 'BMAD-2',
          issue_type: 'Task',
          status: 'In Progress',
          assignee: 'Jane',
          priority: null,
          sprint_id: 10,
          summary: 'Issue 2',
        });
      }
      expect(mockFieldNormalizer.discoverSprintField).toHaveBeenCalledWith('BMAD');
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'project = BMAD',
        1000,
        0,
        expect.arrayContaining(['key', 'summary', 'status', 'issuetype', 'assignee', 'priority', 'customfield_10020']),
        undefined
      );
    });

    it('should query with issue_types filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        issue_types: ['Story', 'Task'],
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Story issue',
              status: { id: '10001', name: 'To Do' },
              issuetype: { name: 'Story' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            } as Record<string, unknown>,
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
        expect.stringContaining('project = BMAD'),
        1000,
        0,
        expect.any(Array),
        undefined
      );
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.stringContaining('issueType IN'),
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });

    it('should query with sprint_id filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        sprint_id: '12345',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sprint issue',
              status: {
                id: '10001',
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
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.stringContaining('sprint = 12345'),
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });

    it('should query with backlog_only filter', async () => {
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
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Backlog issue',
              status: {
                id: '10001',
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
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });

    it('should query with assignee_id filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        assignee_id: 'dev_123',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Assigned issue',
              status: {
                id: '10001',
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
      expect(jqlCall).toContain('assignee = dev_123');
    });

    it('should query with status filter', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        status: 'In Progress',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'In progress issue',
              status: {
                id: '10001',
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
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.stringContaining('status = "In Progress"'),
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });

    it('should query with multiple filters', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
        issue_types: ['Story'],
        status: 'In Progress',
        assignee_id: 'dev_123',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Filtered issue',
              status: {
                id: '10001',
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
    });
  });

  describe('full result set', () => {
    it('should use page size 1000 and fetch all pages', async () => {
      const input = { project_key: 'BMAD' };
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 1000,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              issuetype: { name: 'Story' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: { id: '10002', name: 'In Progress' },
              issuetype: { name: 'Task' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      await handler(input);

      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.any(String),
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });
  });

  describe('empty result handling', () => {
    it('should return empty array when no issues match filters', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const mockSearchResponse: JiraSearchResponse = {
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
        expect(result.data.issues).toEqual([]);
        expect(result.data.total).toBe(0);
        expect(result.data.total).toBe(result.data.issues.length);
      }
    });
  });

  describe('response shape', () => {
    it('should return issues and total only (no page/limit)', async () => {
      const input = { project_key: 'BMAD' };
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 1000,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: { id: '10001', name: 'To Do' },
              issuetype: { name: 'Story' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: { id: '10002', name: 'In Progress' },
              issuetype: { name: 'Task' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.total).toBe(2);
        expect(result.data.issues).toHaveLength(2);
        expect(result.data.total).toBe(result.data.issues.length);
        expect(result.data).not.toHaveProperty('page');
        expect(result.data).not.toHaveProperty('limit');
      }
    });
  });

  describe('status normalization', () => {
    it('should use status.name not status.id', async () => {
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
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Test issue',
              status: {
                id: '10001', // Status ID should not be used
                name: 'In Progress', // Status name should be used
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

  describe('schema validation', () => {
    it('should reject invalid project_key format', async () => {
      // Arrange
      const input = {
        project_key: 'invalid',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Project key must be uppercase');
      }
    });

    it('should reject missing project_key', async () => {
      // Arrange
      const input = {};

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message.toLowerCase()).toContain('required');
      }
    });

    it('should accept valid project_key format', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const mockSearchResponse: JiraSearchResponse = {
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
    });
  });

  describe('error handling', () => {
    it('should handle invalid JQL query (400)', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid JQL query',
        body: {
          errorMessages: ['Invalid JQL query'],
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

    it('should handle project not found (404)', async () => {
      // Arrange
      const input = {
        project_key: 'INVALID',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Project does not exist',
        body: {
          errorMessages: ['Project does not exist'],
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

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'Access denied',
        body: {
          errorMessages: ['Access denied'],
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
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
        expect(result.error.message).toContain('Access denied');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed',
        body: {
          errorMessages: ['Authentication failed'],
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
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }
    });

    it('should handle rate limit error (429)', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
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

    it('should handle server error (500)', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 500,
        message: 'Internal server error',
        body: {
          errorMessages: ['Internal server error'],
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
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('server error');
      }
    });

    it('should handle unexpected errors', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const unexpectedError = new Error('Unexpected error');
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        unexpectedError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('LIST_ISSUES_ERROR');
        expect(result.error.message).toContain('Unexpected error');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at info level', async () => {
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
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Test issue',
              status: {
                id: '10001',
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
      await handler(input);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Listing Jira issues (full result set)',
          projectKey: 'BMAD',
        })
      );
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'List issues tool executed successfully',
          toolName: 'list_issues',
          projectKey: 'BMAD',
          resultCount: 1,
        })
      );
    });

    it('should log errors at error level', async () => {
      // Arrange
      const input = {
        project_key: 'BMAD',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Project does not exist',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'List issues tool execution failed',
          toolName: 'list_issues',
          statusCode: 404,
          projectKey: 'BMAD',
        })
      );
    });
  });
});
