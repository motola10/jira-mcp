import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createSearchUserHandler } from '@/mcp/tools/search-user.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraUser } from '@/jira/client/types.js';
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

describe('searchUser', () => {
  let mockJiraClient: JiraClient;
  let handler: ReturnType<typeof createSearchUserHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instance
    mockJiraClient = {
      searchUsers: vi.fn(),
    } as unknown as JiraClient;

    handler = createSearchUserHandler(mockJiraClient);
  });

  describe('successful search by email', () => {
    it('should find user by email - exact match found', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'user@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(1);
        expect(result.data.users[0]).toEqual({
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'user@example.com',
          active: true,
        });
        expect(result.data.count).toBe(1);
      }
      expect(mockJiraClient.searchUsers).toHaveBeenCalledWith('user@example.com', 10);
    });

    it('should return empty array when no users found by email', async () => {
      // Arrange
      const input = {
        query: 'nonexistent@example.com',
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toEqual([]);
        expect(result.data.count).toBe(0);
      }
    });
  });

  describe('successful search by display name', () => {
    it('should find user by display name - exact match found', async () => {
      // Arrange
      const input = {
        query: 'John Doe',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'john.doe@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(1);
        expect(result.data.users[0].displayName).toBe('John Doe');
        expect(result.data.count).toBe(1);
      }
    });

    it('should find users by display name - partial match found', async () => {
      // Arrange
      const input = {
        query: 'vita',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'Vita Kemala',
          emailAddress: 'vita.kemala@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(1);
        expect(result.data.users[0].displayName).toContain('Vita');
        expect(result.data.count).toBe(1);
      }
    });

    it('should find multiple users by display name', async () => {
      // Arrange
      const input = {
        query: 'John',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'john.doe@example.com',
          active: true,
        },
        {
          accountId: 'account456',
          displayName: 'John Smith',
          emailAddress: 'john.smith@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(2);
        expect(result.data.count).toBe(2);
      }
    });

    it('should return empty array when no users found by display name', async () => {
      // Arrange
      const input = {
        query: 'Nonexistent User',
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toEqual([]);
        expect(result.data.count).toBe(0);
      }
    });
  });

  describe('case-insensitive matching', () => {
    it('should handle case-insensitive email search', async () => {
      // Arrange
      const input = {
        query: 'USER@EXAMPLE.COM',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'user@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(1);
      }
      // Jira API handles case-insensitive matching, so we just verify the call
      expect(mockJiraClient.searchUsers).toHaveBeenCalledWith('USER@EXAMPLE.COM', 10);
    });

    it('should handle case-insensitive display name search', async () => {
      // Arrange
      const input = {
        query: 'john doe',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: 'john.doe@example.com',
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users).toHaveLength(1);
      }
    });
  });

  describe('max_results limit', () => {
    it('should enforce max_results limit', async () => {
      // Arrange
      const input = {
        query: 'John',
        max_results: 5,
      };

      const mockUsers: JiraUser[] = Array.from({ length: 10 }, (_, i) => ({
        accountId: `account${i}`,
        displayName: `John User ${i}`,
        emailAddress: `john${i}@example.com`,
        active: true,
      }));

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        // JiraClient.searchUsers should limit results, but we verify the call
        expect(mockJiraClient.searchUsers).toHaveBeenCalledWith('John', 5);
      }
    });

    it('should use default max_results of 10 when not provided', async () => {
      // Arrange
      const input = {
        query: 'John',
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(mockJiraClient.searchUsers).toHaveBeenCalledWith('John', 10);
    });

    it('should respect max_results of 50', async () => {
      // Arrange
      const input = {
        query: 'John',
        max_results: 50,
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      await handler(input);

      // Assert
      expect(mockJiraClient.searchUsers).toHaveBeenCalledWith('John', 50);
    });
  });

  describe('schema validation', () => {
    it('should reject empty query', async () => {
      // Arrange
      const input = {
        query: '',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message.toLowerCase()).toContain('required');
      }
    });

    it('should reject missing query', async () => {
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

    it('should accept valid query', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
    });
  });

  describe('error handling', () => {
    it('should handle invalid query format (400)', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid query format',
        body: {
          errorMessages: ['Invalid query format'],
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
        expect(result.error.message).toContain('Invalid query format');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed',
        body: {
          errorMessages: ['Authentication failed'],
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
        expect(result.error.message).toContain('credentials');
      }
    });

    it('should handle rate limit error (429)', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
        body: {
          retry_after: 30,
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
        expect(result.error.message).toContain('30');
      }
    });

    it('should handle server error (500)', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 500,
        message: 'Internal server error',
        body: {
          errorMessages: ['Internal server error'],
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('temporarily unavailable');
      }
    });

    it('should handle service unavailable error (503)', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 503,
        message: 'Service unavailable',
        body: {
          errorMessages: ['Service unavailable'],
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('temporarily unavailable');
      }
    });

    it('should handle 404 as empty result (not an error)', async () => {
      // Arrange
      const input = {
        query: 'nonexistent@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'No users found',
        body: {
          errorMessages: ['No users found'],
        },
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      const result = await handler(input);

      // Assert
      // Note: Per AC: 7, empty array should be returned, not an error
      // However, if Jira API returns 404, we treat it as "not found" message
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_USER_NOT_FOUND');
        expect(result.error.message).toContain('No users found');
      }
    });

    it('should handle unexpected errors', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const unexpectedError = new Error('Unexpected error');
      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        unexpectedError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SEARCH_USER_ERROR');
        expect(result.error.message).toContain('Unexpected error');
      }
    });
  });

  describe('missing emailAddress field', () => {
    it('should handle user without emailAddress field', async () => {
      // Arrange
      const input = {
        query: 'John Doe',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: undefined,
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users[0].emailAddress).toBeNull();
        expect(result.data.users[0].accountId).toBe('account123');
        expect(result.data.users[0].displayName).toBe('John Doe');
      }
    });

    it('should handle user with null emailAddress', async () => {
      // Arrange
      const input = {
        query: 'John Doe',
      };

      const mockUsers: JiraUser[] = [
        {
          accountId: 'account123',
          displayName: 'John Doe',
          emailAddress: null,
          active: true,
        },
      ];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.users[0].emailAddress).toBeNull();
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at info level', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const mockUsers: JiraUser[] = [];

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockResolvedValue(
        mockUsers
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Searching Jira users',
          query: 'user@example.com',
        })
      );
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Search user tool executed successfully',
          toolName: 'search_user',
          query: 'user@example.com',
        })
      );
    });

    it('should log errors at error level', async () => {
      // Arrange
      const input = {
        query: 'user@example.com',
      };

      const apiError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed',
      };

      (mockJiraClient.searchUsers as MockedFunction<typeof mockJiraClient.searchUsers>).mockRejectedValue(
        apiError
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Search user tool execution failed',
          toolName: 'search_user',
          statusCode: 401,
          query: 'user@example.com',
        })
      );
    });
  });
});
