import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createDeleteIssueHandler } from '@/mcp/tools/delete-issue.js';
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

describe('deleteIssue', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createDeleteIssueHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {} as unknown as FieldNormalizer;

    handler = createDeleteIssueHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('tool execution with valid issue', () => {
    it('should delete issue successfully (204 No Content)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Jira DELETE endpoint returns 204 No Content (void response)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          deleted: true,
        });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('DELETE', 'issue/TEST-123');
    });

    it('should handle successful deletion with empty response', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-456',
      };

      // Jira may return empty string or undefined for 204 responses
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        '' as unknown as void
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          deleted: true,
        });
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

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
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
        expect(result.error.message).toContain('already deleted');
      }
    });

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
      };

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'You do not have permission to delete this issue.',
        body: {
          errorMessages: ['You do not have permission to delete this issue.'],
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
        expect(result.error.message).toContain('delete');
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
        expect(result.error.code).toBe('DELETE_ISSUE_ERROR');
        expect(result.error.message).toContain('Unexpected error');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at warning level (destructive operation)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Deleting Jira issue (destructive operation)',
          issueKey: 'TEST-123',
        })
      );
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Delete issue tool executed successfully (destructive operation)',
          toolName: 'delete_issue',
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
          msg: 'Delete issue tool execution failed',
          toolName: 'delete_issue',
          statusCode: 404,
          issueKey: 'TEST-999',
        })
      );
    });
  });
});
