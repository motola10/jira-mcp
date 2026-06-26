import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createGetSubtasksHandler } from '@/mcp/tools/get-subtasks.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError, JiraSearchResponse, JiraIssue } from '@/jira/client/types.js';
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

describe('getSubtasks', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createGetSubtasksHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
      searchIssues: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      discoverEpicLinkField: vi.fn(),
      discoverSprintField: vi.fn().mockResolvedValue('customfield_10020'),
    } as unknown as FieldNormalizer;

    handler = createGetSubtasksHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('querying subtasks of a story', () => {
    it('should return subtasks for a story', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      // Mock issue type detection (Story)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      });

      // Mock subtask search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Subtask 1',
              status: {
                id: '10001',
                name: 'To Do',
              },
              issuetype: {
                name: 'Sub-task',
              },
            } as unknown as JiraIssue['fields'],
          },
          {
            id: '2',
            key: 'BMAD-102',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Subtask 2',
              status: {
                id: '10002',
                name: 'In Progress',
              },
              issuetype: {
                name: 'Subtask',
              },
            } as unknown as JiraIssue['fields'],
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
        expect(result.data.issues).toEqual([
          { issue_key: 'BMAD-101', summary: 'Subtask 1', status: 'To Do', issue_type: 'Sub-task' },
          { issue_key: 'BMAD-102', summary: 'Subtask 2', status: 'In Progress', issue_type: 'Subtask' },
        ]);
        expect(result.data.total).toBe(2);
        expect(result.data.total).toBe(result.data.issues.length);
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/BMAD-100?fields=issuetype');
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'parent = BMAD-100 ORDER BY created ASC',
        1000,
        0,
        ['key', 'summary', 'status', 'issuetype'],
        undefined
      );
    });

    it('should return empty array when story has no subtasks', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      // Mock issue type detection (Story)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      });

      // Mock empty search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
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

    it('should filter out non-subtask issues', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      // Mock issue type detection (Story)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      });

      // Mock search response with mixed issue types
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Subtask 1',
              status: {
                id: '10001',
                name: 'To Do',
              },
              issuetype: {
                name: 'Sub-task',
              },
            } as unknown as JiraIssue['fields'],
          },
          {
            id: '2',
            key: 'BMAD-102',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Regular Task',
              status: {
                id: '10002',
                name: 'In Progress',
              },
              issuetype: {
                name: 'Task',
              },
            } as unknown as JiraIssue['fields'],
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
        // Should only return the subtask, not the regular task
        expect(result.data.issues).toHaveLength(1);
        expect(result.data.issues[0].issue_key).toBe('BMAD-101');
      }
    });

    it('should return total and limit in response (pagination metadata)', async () => {
      const input = { issue_key: 'BMAD-100' };
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: { issuetype: { name: 'Story' } },
      });
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 3,
        issues: [
          { id: '1', key: 'BMAD-101', self: '', fields: { summary: 'S1', status: { name: 'To Do' }, issuetype: { name: 'Sub-task' } } as unknown as JiraIssue['fields'] },
          { id: '2', key: 'BMAD-102', self: '', fields: { summary: 'S2', status: { name: 'To Do' }, issuetype: { name: 'Sub-task' } } as unknown as JiraIssue['fields'] },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(mockSearchResponse);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.total).toBe(2);
        expect(result.data.total).toBe(result.data.issues.length);
        expect(result.data.total).toBe(result.data.issues.length);
      }
    });
  });

  describe('querying stories in an epic', () => {
    it('should return stories linked to an epic', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-1',
      };

      // Mock issue type detection (Epic)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-1',
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      });

      // Mock Epic Link field discovery
      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue('customfield_10014');

      // Mock epic children search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 2,
        issues: [
          {
            id: '1',
            key: 'BMAD-10',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Story 1',
              status: {
                id: '10001',
                name: 'To Do',
              },
              issuetype: {
                name: 'Story',
              },
            } as unknown as JiraIssue['fields'],
          },
          {
            id: '2',
            key: 'BMAD-11',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Story 2',
              status: {
                id: '10002',
                name: 'In Progress',
              },
              issuetype: {
                name: 'Story',
              },
            } as unknown as JiraIssue['fields'],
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
        expect(result.data.issues).toEqual([
          { issue_key: 'BMAD-10', summary: 'Story 1', status: 'To Do', issue_type: 'Story' },
          { issue_key: 'BMAD-11', summary: 'Story 2', status: 'In Progress', issue_type: 'Story' },
        ]);
        expect(result.data.total).toBe(2);
        expect(result.data.total).toBe(result.data.issues.length);
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/BMAD-1?fields=issuetype');
      expect(mockFieldNormalizer.discoverEpicLinkField).toHaveBeenCalled();
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        '"customfield_10014" = BMAD-1 ORDER BY created ASC',
        1000,
        0,
        ['key', 'summary', 'status', 'issuetype'],
        undefined
      );
    });

    it('should return empty array when epic has no linked stories', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-1',
      };

      // Mock issue type detection (Epic)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-1',
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      });

      // Mock Epic Link field discovery
      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue('customfield_10014');

      // Mock empty search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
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

  describe('handling invalid issue keys', () => {
    it('should handle 404 error (issue not found)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-999',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Issue does not exist',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('BMAD-999');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should handle 403 error (access denied)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'Access denied',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
        expect(result.error.message).toContain('permission');
        expect(result.error.message).toContain('BMAD-100');
      }
    });

    it('should handle 400 error from Jira API', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-999',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid request',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
        expect(result.error.message).toContain('Invalid issue key format');
      }
    });

    it('should handle 401 error (authentication failed)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      const apiError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }
    });

    it('should handle 429 error (rate limit exceeded)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
        retryAfter: 60,
      } as JiraApiError;

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
        expect(result.error.message).toContain('60');
      }
    });

    it('should handle 500 error (server error)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-100',
      };

      const apiError: JiraApiError = {
        statusCode: 500,
        message: 'Internal server error',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('temporarily unavailable');
      }
    });
  });

  describe('handling issues without relationships', () => {
    it('should return empty array for Task with no subtasks', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-200',
      };

      // Mock issue type detection (Task)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-200',
        fields: {
          issuetype: {
            name: 'Task',
          },
        },
      });

      // Mock empty search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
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
      }
    });

    it('should return empty array for Bug with no subtasks', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-300',
      };

      // Mock issue type detection (Bug)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-300',
        fields: {
          issuetype: {
            name: 'Bug',
          },
        },
      });

      // Mock empty search response
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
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
      }
    });

    it('should return empty array for unsupported issue types', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-400',
      };

      // Mock issue type detection (Other type)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-400',
        fields: {
          issuetype: {
            name: 'Improvement',
          },
        },
      });

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues).toEqual([]);
      }
      // Should not call searchIssues for unsupported types
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });
  });

  describe('input validation', () => {
    it('should reject invalid issue key format', async () => {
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
      }
    });

    it('should reject empty issue key', async () => {
      // Arrange
      const input = {
        issue_key: '',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('include_standard_fields (Story 10.1)', () => {
    it('should return minimal shape when include_standard_fields is omitted (backward compatible)', async () => {
      // Arrange: no include_standard_fields
      const input = { issue_key: 'BMAD-100' };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: { issuetype: { name: 'Story' } },
      });

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sub',
              status: { id: '1', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
            } as unknown as JiraIssue['fields'],
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      // Act
      const result = await handler(input);

      // Assert: minimal shape only (no assignee, priority)
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues).toHaveLength(1);
        expect(result.data.issues[0]).toEqual({
          issue_key: 'BMAD-101',
          summary: 'Sub',
          status: 'To Do',
          issue_type: 'Sub-task',
        });
        expect(result.data.issues[0]).not.toHaveProperty('assignee');
      }
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'parent = BMAD-100 ORDER BY created ASC',
        1000,
        0,
        ['key', 'summary', 'status', 'issuetype'],
        undefined
      );
      expect(mockFieldNormalizer.discoverSprintField).not.toHaveBeenCalled();
    });

    it('should return assignee, priority, and sprint_id when include_standard_fields is true', async () => {
      // Arrange
      const input = { issue_key: 'BMAD-100', include_standard_fields: true };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: { issuetype: { name: 'Story' } },
      });

      (mockFieldNormalizer.discoverSprintField as MockedFunction<
        (typeof mockFieldNormalizer)['discoverSprintField']
      >).mockResolvedValue('customfield_10020');

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sub',
              status: { id: '1', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
              assignee: { displayName: 'Jane Doe', accountId: 'user-1' },
              priority: { name: 'High' },
              customfield_10020: [{ id: 42, name: 'Sprint 2' }],
            } as unknown as JiraIssue['fields'],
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
        expect(result.data.issues[0]).toMatchObject({
          issue_key: 'BMAD-101',
          summary: 'Sub',
          status: 'To Do',
          issue_type: 'Sub-task',
          assignee: 'Jane Doe',
          priority: 'High',
          sprint_id: 42,
        });
      }
      expect(mockFieldNormalizer.discoverSprintField).toHaveBeenCalledWith('BMAD');
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'parent = BMAD-100 ORDER BY created ASC',
        1000,
        0,
        expect.arrayContaining(['key', 'summary', 'status', 'issuetype', 'assignee', 'priority', 'customfield_10020']),
        undefined
      );
    });

    it('should use accountId when assignee has no displayName', async () => {
      const input = { issue_key: 'BMAD-100', include_standard_fields: true };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: { issuetype: { name: 'Story' } },
      });

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sub',
              status: { id: '1', name: 'Done' },
              issuetype: { name: 'Sub-task' },
              assignee: { accountId: '557058:abc' },
              priority: null,
            } as unknown as JiraIssue['fields'],
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues[0]).toMatchObject({
          assignee: '557058:abc',
          priority: null,
        });
      }
    });

    it('should return assignee null when issue has no assignee', async () => {
      const input = { issue_key: 'BMAD-100', include_standard_fields: true };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValueOnce({
        key: 'BMAD-100',
        fields: { issuetype: { name: 'Story' } },
      });

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 200,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sub',
              status: { id: '1', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
              assignee: null,
              priority: { name: 'Medium' },
            } as unknown as JiraIssue['fields'],
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues[0]).toMatchObject({
          assignee: null,
          priority: 'Medium',
        });
      }
    });
  });
});
