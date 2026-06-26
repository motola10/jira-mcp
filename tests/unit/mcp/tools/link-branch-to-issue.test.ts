import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createLinkBranchToIssueHandler } from '@/mcp/tools/link-branch-to-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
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

describe('linkBranchToIssue', () => {
  let mockJiraClient: JiraClient;
  let mockBranchRepository: BranchRepository;
  let handler: ReturnType<typeof createLinkBranchToIssueHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockBranchRepository = {
      createBranchMapping: vi.fn(),
    } as unknown as BranchRepository;

    handler = createLinkBranchToIssueHandler(mockJiraClient, mockBranchRepository);
  });

  describe('successful branch linking', () => {
    it('should successfully link branch to issue', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      const mockBranchMapping = {
        id: 'mapping-id',
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
        timestamp: new Date(),
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );
      (mockBranchRepository.createBranchMapping as MockedFunction<
        typeof mockBranchRepository.createBranchMapping
      >).mockResolvedValue(mockBranchMapping);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ linked: true });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/BMAD-132');
      expect(mockBranchRepository.createBranchMapping).toHaveBeenCalledWith(
        'BMAD-132',
        'backend-api',
        'feature/BMAD-132-reset-password'
      );
    });
  });

  describe('issue validation', () => {
    it('should return error if issue does not exist (404)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-999',
        repo: 'backend-api',
        branch: 'feature/BMAD-999-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('BMAD-999');
        expect(result.error.message).toContain('does not exist');
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/BMAD-999');
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 403,
        message: 'Access denied',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
        expect(result.error.message).toContain('Access denied');
      }
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if authentication fails (401)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 401,
        message: 'Authentication failed',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if rate limit exceeded (429)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
      }
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if server error (500+)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 500,
        message: 'Internal server error',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_SERVER_ERROR');
        expect(result.error.message).toContain('Jira server error');
      }
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });
  });

  describe('input validation', () => {
    it('should return error if issue_key is missing', async () => {
      // Arrange
      const input = {
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      } as unknown as { issue_key: string; repo: string; branch: string };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Invalid input');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if repo is missing', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        branch: 'feature/BMAD-132-fix',
      } as unknown as { issue_key: string; repo: string; branch: string };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Invalid input');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if branch is missing', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
      } as unknown as { issue_key: string; repo: string; branch: string };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Invalid input');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });

    it('should return error if issue_key is empty string', async () => {
      // Arrange
      const input = {
        issue_key: '',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Invalid input');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
      expect(mockBranchRepository.createBranchMapping).not.toHaveBeenCalled();
    });
  });

  describe('duplicate mapping handling', () => {
    it('should update timestamp if branch already linked (UPSERT)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      const mockBranchMapping = {
        id: 'mapping-id',
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
        timestamp: new Date(),
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );
      (mockBranchRepository.createBranchMapping as MockedFunction<
        typeof mockBranchRepository.createBranchMapping
      >).mockResolvedValue(mockBranchMapping);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ linked: true });
      }
      // Repository handles UPSERT internally, so timestamp update is transparent
      expect(mockBranchRepository.createBranchMapping).toHaveBeenCalledWith(
        'BMAD-132',
        'backend-api',
        'feature/BMAD-132-reset-password'
      );
    });
  });

  describe('database error handling', () => {
    it('should return error if database constraint violation', async () => {
      // Arrange
      const input = {
        issue_key: 'INVALID-FORMAT',
        repo: 'backend-api',
        branch: 'feature/INVALID-FORMAT-fix',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'INVALID-FORMAT',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      const dbError = new Error("violates check constraint 'issue_key_format'");
      (mockBranchRepository.createBranchMapping as MockedFunction<
        typeof mockBranchRepository.createBranchMapping
      >).mockRejectedValue(dbError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('DATABASE_ERROR');
        expect(result.error.message).toBeTruthy();
      }
    });

    it('should return error if database connection fails', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      const dbError = new Error('Database connection failed. Please check database configuration.');
      (mockBranchRepository.createBranchMapping as MockedFunction<
        typeof mockBranchRepository.createBranchMapping
      >).mockRejectedValue(dbError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('DATABASE_ERROR');
        expect(result.error.message).toContain('Database connection failed');
      }
    });
  });

  describe('error message format', () => {
    it('should return human-readable error messages', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-999',
        repo: 'backend-api',
        branch: 'feature/BMAD-999-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        // Error message should be human-readable
        expect(result.error.message).toBeTruthy();
        expect(result.error.message).not.toContain('statusCode');
        expect(result.error.message).not.toContain('404');
        expect(result.error.message).toContain('BMAD-999');
      }
    });
  });
});
