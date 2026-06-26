import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createAnalyzeUserActivityHandler } from '@/mcp/tools/analyze-user-activity.js';
import { JiraClient } from '@/jira/client/client.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import type { JiraApiError, JiraSearchResponse } from '@/jira/client/types.js';
import { StatusCategory } from '@/jira/status-mapping/types.js';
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

describe('analyzeUserActivity', () => {
  let mockJiraClient: JiraClient;
  let mockStatusMappingService: StatusMappingService;
  let handler: ReturnType<typeof createAnalyzeUserActivityHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock JiraClient instance
    mockJiraClient = {
      searchIssues: vi.fn(),
    } as unknown as JiraClient;

    // Create mock StatusMappingService instance
    mockStatusMappingService = {
      getCategory: vi.fn(),
    } as unknown as StatusMappingService;

    handler = createAnalyzeUserActivityHandler(mockJiraClient, mockStatusMappingService);
  });

  describe('user_id validation', () => {
    it('should accept valid user_id format (alphanumeric)', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
      // escapeJqlValue returns simple identifiers as-is (no quotes for "dev_123")
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'assignee = dev_123 ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'project']
      );
    });

    it('should accept valid user_id format (Jira account ID)', async () => {
      // Arrange
      const input = {
        user_id: '557058:abc123def456',
      };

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
      // escapeJqlValue quotes values starting with numbers (account IDs like "557058:abc123def456")
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'assignee = "557058:abc123def456" ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'project']
      );
    });

    it('should reject empty user_id', async () => {
      // Arrange
      const input = {
        user_id: '',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('User ID is required');
      }
      expect(mockJiraClient.searchIssues).not.toHaveBeenCalled();
    });
  });

  describe('JQL query building', () => {
    it('should build correct JQL query with user_id', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
      // escapeJqlValue returns simple identifiers as-is (no quotes for "dev_123")
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        'assignee = dev_123 ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'project']
      );
    });
  });

  describe('status-to-category mapping', () => {
    it('should call StatusMappingService.getCategory with correct parameters', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10001',
                name: 'To Do',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.NOT_STARTED
      );

      // Act
      await handler(input);

      // Assert
      expect(mockStatusMappingService.getCategory).toHaveBeenCalledWith('BMAD', 'To Do');
    });

    it('should handle missing project key (use null for global mapping)', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10001',
                name: 'To Do',
              },
              // No project field
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.NOT_STARTED
      );

      // Act
      await handler(input);

      // Assert
      expect(mockStatusMappingService.getCategory).toHaveBeenCalledWith(null, 'To Do');
    });
  });

  describe('issue grouping by category', () => {
    it('should group issues into not_started category', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10001',
                name: 'To Do',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: {
                id: '10002',
                name: 'Backlog',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.NOT_STARTED
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.not_started).toEqual(['BMAD-1', 'BMAD-2']);
        expect(result.data.in_progress).toEqual([]);
        expect(result.data.blocked_or_pending).toEqual([]);
      }
    });

    it('should group issues into in_progress category', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10003',
                name: 'In Progress',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: {
                id: '10004',
                name: 'In Review',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.IN_PROGRESS
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.not_started).toEqual([]);
        expect(result.data.in_progress).toEqual(['BMAD-1', 'BMAD-2']);
        expect(result.data.blocked_or_pending).toEqual([]);
      }
    });

    it('should group issues into blocked_or_pending category', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10005',
                name: 'Blocked',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: {
                id: '10006',
                name: 'Pending',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.BLOCKED_OR_PENDING
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.not_started).toEqual([]);
        expect(result.data.in_progress).toEqual([]);
        expect(result.data.blocked_or_pending).toEqual(['BMAD-1', 'BMAD-2']);
      }
    });

    it('should group issues into multiple categories', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 3,
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Issue 1',
              status: {
                id: '10001',
                name: 'To Do',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Issue 2',
              status: {
                id: '10003',
                name: 'In Progress',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
          {
            id: '3',
            key: 'BMAD-3',
            self: 'https://test.atlassian.net/rest/api/3/issue/3',
            fields: {
              summary: 'Issue 3',
              status: {
                id: '10005',
                name: 'Blocked',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>)
        .mockReturnValueOnce(StatusCategory.NOT_STARTED)
        .mockReturnValueOnce(StatusCategory.IN_PROGRESS)
        .mockReturnValueOnce(StatusCategory.BLOCKED_OR_PENDING);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.not_started).toEqual(['BMAD-1']);
        expect(result.data.in_progress).toEqual(['BMAD-2']);
        expect(result.data.blocked_or_pending).toEqual(['BMAD-3']);
      }
    });
  });

  describe('response format', () => {
    it('should return correct response structure with user_id and category arrays', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
              status: {
                id: '10001',
                name: 'To Do',
              },
              project: {
                id: '10000',
                key: 'BMAD',
                name: 'BMAD Project',
              },
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.NOT_STARTED
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          user_id: 'dev_123',
          not_started: ['BMAD-1'],
          in_progress: [],
          blocked_or_pending: [],
        });
      }
    });
  });

  describe('empty result handling', () => {
    it('should return empty arrays for all categories when user has no assigned issues', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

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
        expect(result.data).toEqual({
          user_id: 'dev_123',
          not_started: [],
          in_progress: [],
          blocked_or_pending: [],
        });
      }
      expect(mockStatusMappingService.getCategory).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle Jira API 400 error (invalid user_id)', async () => {
      // Arrange
      const input = {
        user_id: 'invalid_user',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid JQL query',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
        expect(result.error.message).toContain('Invalid user ID format');
      }
    });

    it('should handle Jira API 404 error (user not found)', async () => {
      // Arrange
      const input = {
        user_id: 'nonexistent_user',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'User not found',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_USER_NOT_FOUND');
        expect(result.error.message).toContain('not found or has no assigned issues');
      }
    });

    it('should handle Jira API 429 error (rate limit)', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
      }
    });

    it('should handle unexpected errors', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        new Error('Unexpected error')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('ANALYZE_USER_ACTIVITY_ERROR');
        expect(result.error.message).toBe('Unexpected error');
      }
    });
  });

  describe('pagination handling', () => {
    it('should handle pagination when user has more than 100 issues', async () => {
      // Arrange
      const input = {
        user_id: 'dev_123',
      };

      // First page (100 issues)
      const mockSearchResponse1: JiraSearchResponse = {
        startAt: 0,
        maxResults: 100,
        total: 150,
        issues: Array.from({ length: 100 }, (_, i) => ({
          id: `${i + 1}`,
          key: `BMAD-${i + 1}`,
          self: `https://test.atlassian.net/rest/api/3/issue/${i + 1}`,
          fields: {
            summary: `Issue ${i + 1}`,
            status: {
              id: '10001',
              name: 'To Do',
            },
            project: {
              id: '10000',
              key: 'BMAD',
              name: 'BMAD Project',
            },
          },
        })),
      };

      // Second page (50 issues)
      const mockSearchResponse2: JiraSearchResponse = {
        startAt: 100,
        maxResults: 100,
        total: 150,
        issues: Array.from({ length: 50 }, (_, i) => ({
          id: `${i + 101}`,
          key: `BMAD-${i + 101}`,
          self: `https://test.atlassian.net/rest/api/3/issue/${i + 101}`,
          fields: {
            summary: `Issue ${i + 101}`,
            status: {
              id: '10001',
              name: 'To Do',
            },
            project: {
              id: '10000',
              key: 'BMAD',
              name: 'BMAD Project',
            },
          },
        })),
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce(mockSearchResponse1)
        .mockResolvedValueOnce(mockSearchResponse2);

      (mockStatusMappingService.getCategory as MockedFunction<typeof mockStatusMappingService.getCategory>).mockReturnValue(
        StatusCategory.NOT_STARTED
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(mockJiraClient.searchIssues).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        1,
        'assignee = dev_123 ORDER BY updated DESC',
        100,
        0,
        ['key', 'summary', 'status', 'project']
      );
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        'assignee = dev_123 ORDER BY updated DESC',
        100,
        100,
        ['key', 'summary', 'status', 'project']
      );
      if (result.success) {
        expect(result.data.not_started).toHaveLength(150);
      }
    });
  });
});
