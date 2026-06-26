import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createDescribeIssueHandler } from '@/mcp/tools/describe-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError } from '@/jira/client/types.js';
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

describe('describeIssue', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createDescribeIssueHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {} as unknown as FieldNormalizer;

    handler = createDescribeIssueHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('tool execution with valid issue', () => {
    it('should retrieve issue with all fields', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue summary',
          description: 'Test issue description',
          issuetype: {
            id: '10001',
            name: 'Story',
            iconUrl: 'https://test.atlassian.net/icons/story.png',
          },
          status: {
            id: '10001',
            name: 'In Progress',
            statusCategory: {
              id: 4,
              key: 'indeterminate',
              name: 'In Progress',
            },
          },
          assignee: {
            accountId: 'user123',
            displayName: 'John Doe',
            emailAddress: 'john.doe@example.com',
          },
          priority: {
            id: '1',
            name: 'High',
          },
          labels: ['bug', 'urgent'],
          customfield_10020: [
            {
              id: 100,
              name: 'Sprint 1',
            },
          ],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          issue_key: 'TEST-123',
          issue_type: 'Story',
          summary: 'Test issue summary',
          description: 'Test issue description',
          status: 'In Progress',
          assignee: 'John Doe',
          priority: 'High',
          sprint: {
            id: 100,
            name: 'Sprint 1',
          },
          sprint_id: 100,
          labels: ['bug', 'urgent'],
          linked_branches: [],
        });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/TEST-123');
    });

    it('should retrieve issue with minimal fields (no optional fields)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue summary',
          description: null,
          issuetype: {
            id: '10001',
            name: 'Task',
          },
          status: {
            id: '10001',
            name: 'To Do',
          },
          assignee: null,
          priority: null,
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toMatchObject({
          issue_key: 'TEST-123',
          issue_type: 'Task',
          summary: 'Test issue summary',
          status: 'To Do',
          labels: [],
          linked_branches: [],
          sprint_id: null,
        });
        expect((result.data as { description?: unknown }).description).toBeUndefined();
        expect((result.data as { assignee?: unknown }).assignee).toBeUndefined();
        expect((result.data as { priority?: unknown }).priority).toBeUndefined();
        expect((result.data as { sprint?: unknown }).sprint).toBeUndefined();
      }
    });

    it('should use status.name not status.id', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue',
          issuetype: {
            id: '10001',
            name: 'Story',
          },
          status: {
            id: '10001', // Status ID should not be used
            name: 'In Progress', // Status name should be used
          },
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.data as { status: string }).status).toBe('In Progress');
        expect((result.data as { status: string }).status).not.toBe('10001');
      }
    });

    it('should return empty linked_branches array', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue',
          issuetype: {
            id: '10001',
            name: 'Story',
          },
          status: {
            id: '10001',
            name: 'To Do',
          },
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.data as { linked_branches: string[] }).linked_branches).toEqual([]);
      }
    });

    it('should extract sprint from customfield_10020', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue',
          issuetype: {
            id: '10001',
            name: 'Story',
          },
          status: {
            id: '10001',
            name: 'In Progress',
          },
          labels: [],
          customfield_10020: [
            {
              id: 100,
              name: 'Sprint 1',
            },
          ],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.data as { sprint?: { id: number; name: string } }).sprint).toEqual({
          id: 100,
          name: 'Sprint 1',
        });
        expect((result.data as { sprint_id: number | null }).sprint_id).toBe(100);
      }
    });
  });

  describe('schema validation', () => {
    it('should reject invalid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'invalid',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Issue key must match pattern');
      }
    });

    it('should reject missing issue_key', async () => {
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

    it('should accept valid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'PROJ-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue',
          issuetype: {
            id: '10001',
            name: 'Story',
          },
          status: {
            id: '10001',
            name: 'To Do',
          },
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
    });
  });

  describe('error handling', () => {
    it('should handle issue not found (404)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Issue does not exist or you do not have permission to see it.',
        body: {
          errorMessages: ['Issue does not exist or you do not have permission to see it.'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('TEST-999');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
      };

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'You do not have permission to view this issue.',
        body: {
          errorMessages: ['You do not have permission to view this issue.'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
        expect(result.error.message).toContain('Access denied');
        expect(result.error.message).toContain('TEST-999');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const apiError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed.',
        body: {
          errorMessages: ['Authentication failed.'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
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
        issue_key: 'TEST-123',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded.',
        body: {
          errorMessages: ['Rate limit exceeded.'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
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
        issue_key: 'TEST-123',
      };

      const apiError: JiraApiError = {
        statusCode: 500,
        message: 'Internal server error.',
        body: {
          errorMessages: ['Internal server error.'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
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
        issue_key: 'TEST-123',
      };

      const unexpectedError = new Error('Unexpected error');
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        unexpectedError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('DESCRIBE_ISSUE_ERROR');
        expect(result.error.message).toContain('Unexpected error');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at info level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
        fields: {
          summary: 'Test issue',
          issuetype: {
            id: '10001',
            name: 'Story',
          },
          status: {
            id: '10001',
            name: 'To Do',
          },
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Describing Jira issue',
          issueKey: 'TEST-123',
        })
      );
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Describe issue tool executed successfully',
          toolName: 'describe_issue',
          issueKey: 'TEST-123',
        })
      );
    });

    it('should log errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Issue does not exist',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        apiError
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Describe issue tool execution failed',
          toolName: 'describe_issue',
          statusCode: 404,
          issueKey: 'TEST-999',
        })
      );
    });
  });
});
