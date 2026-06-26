import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createRemoveFromSprintHandler } from '@/mcp/tools/remove-from-sprint.js';
import type { JiraConfig } from '@/config/jira.config.js';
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

describe('removeFromSprint', () => {
  let mockJiraConfig: JiraConfig;
  let handler: ReturnType<typeof createRemoveFromSprintHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Jira config
    mockJiraConfig = {
      baseUrl: 'https://test.atlassian.net',
      email: 'test@example.com',
      apiToken: 'token',
    };

    handler = createRemoveFromSprintHandler(mockJiraConfig);
  });

  describe('tool execution with valid issue', () => {
    it('should remove issue from sprint successfully (204 No Content)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Mock backlog removal (POST /rest/agile/1.0/backlog/issue)
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          removed: true,
        });
      }

      // Verify backlog removal call
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/backlog/issue',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Basic dGVzdEBleGFtcGxlLmNvbTp0b2tlbg==',
            'Content-Type': 'application/json',
            Accept: 'application/json',
          }),
          body: JSON.stringify({
            issues: ['TEST-123'],
          }),
        })
      );
    });

    it('should remove issue from sprint with correlation_id', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-456',
        correlation_id: 'corr-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          removed: true,
        });
      }
    });

    it('should handle issue already in backlog (idempotent behavior - 204)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Jira API returns 204 even if issue is already in backlog (idempotent)
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          removed: true,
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

    it('should accept valid input', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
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

      // Mock backlog removal returns 404
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Issue does not exist or you do not have permission to see it.'],
          }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_NOT_FOUND');
        expect(result.error.message).toContain('TEST-999');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should handle invalid removal (400 Bad Request)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Mock backlog removal returns 400
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Issue cannot be removed from sprint.'],
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Issue cannot be removed from sprint');
      }
    });

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Mock backlog removal returns 403
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['You do not have permission to remove issues from sprint.'],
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
        expect(result.error.message).toContain('TEST-123');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Mock backlog removal returns 401
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Authentication failed.'],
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

    it('should handle rate limit error (429)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      // Mock backlog removal returns 429
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Rate limit exceeded.'],
          }),
          {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          }
        )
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

      // Mock backlog removal returns 500
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Internal server error.'],
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }
        )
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

      // Mock backlog removal throws unexpected error
      (fetch as MockedFunction<typeof fetch>).mockRejectedValueOnce(
        new Error('Unexpected network error')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('REMOVE_FROM_SPRINT_ERROR');
        expect(result.error.message).toContain('Unexpected network error');
      }
    });
  });

  describe('human-readable error messages', () => {
    it('should return human-readable error for issue not found', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Issue does not exist.'],
          }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('TEST-999');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should return human-readable error for permission denied', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['You do not have permission to remove this issue from sprint.'],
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
        expect(result.error.message).toContain('Access denied');
        expect(result.error.message).toContain('TEST-123');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at warning level (mutating operation)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Removing Jira issue from sprint (mutating operation)',
          issueKey: 'TEST-123',
        })
      );
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Remove from sprint tool executed successfully (mutating operation)',
          toolName: 'remove_from_sprint',
          issueKey: 'TEST-123',
        })
      );
    });

    it('should log removal errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Issue does not exist.'],
          }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Remove from sprint tool execution failed',
          toolName: 'remove_from_sprint',
          issueKey: 'TEST-123',
          statusCode: 404,
        })
      );
    });

    it('should log unexpected errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
      };

      (fetch as MockedFunction<typeof fetch>).mockRejectedValueOnce(
        new Error('Unexpected network error')
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Remove from sprint tool execution failed with unexpected error',
          toolName: 'remove_from_sprint',
          issueKey: 'TEST-123',
        })
      );
    });
  });
});
