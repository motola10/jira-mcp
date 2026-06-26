import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createTransitionIssueHandler } from '@/mcp/tools/transition-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { TransitionMapperError } from '@/jira/transitions/types.js';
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

describe('transitionIssue', () => {
  let mockJiraClient: JiraClient;
  let mockTransitionMapper: TransitionMapper;
  let handler: ReturnType<typeof createTransitionIssueHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockTransitionMapper = {
      resolveTransition: vi.fn(),
    } as unknown as TransitionMapper;

    handler = createTransitionIssueHandler(mockJiraClient, mockTransitionMapper);
  });

  describe('tool execution with valid issue and status', () => {
    it('should transition issue successfully (204 No Content)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      // TransitionMapper resolves status to transition ID
      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      // Jira POST endpoint returns 204 No Content (void response)
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          transitioned: true,
        });
      }
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledWith('TEST-123', 'In Progress');
      expect(mockJiraClient.request).toHaveBeenCalledWith('POST', 'issue/TEST-123/transitions', {
        transition: { id: 21 },
      });
    });

    it('should transition issue with correlation_id', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-456',
        target_status: 'Done',
        correlation_id: 'corr-123',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(31);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          transitioned: true,
        });
      }
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledWith('PROJ-456', 'Done');
      expect(mockJiraClient.request).toHaveBeenCalledWith('POST', 'issue/PROJ-456/transitions', {
        transition: { id: 31 },
      });
    });
  });

  describe('schema validation', () => {
    it('should reject invalid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'invalid',
        target_status: 'In Progress',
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
      const input = {
        target_status: 'In Progress',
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

    it('should reject missing target_status', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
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

    it('should accept valid input', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-123',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
    });
  });

  describe('TransitionMapper integration', () => {
    it('should call TransitionMapper.resolveTransition with correct parameters', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Done',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(31);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await handler(input);

      // Assert
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledTimes(1);
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledWith('TEST-123', 'Done');
    });

    it('should use transition ID returned by TransitionMapper', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      const transitionId = 42;
      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(transitionId);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await handler(input);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith('POST', 'issue/TEST-123/transitions', {
        transition: { id: transitionId },
      });
    });
  });

  describe('transition validation (illegal transitions)', () => {
    it('should handle TransitionMapperError for invalid status name', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Invalid Status',
      };

      const mapperError = new TransitionMapperError(
        "Status 'Invalid Status' is not available from current state 'Done'. Available statuses: Closed",
        'TEST-123',
        'Invalid Status',
        'Done'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('TRANSITION_MAPPER_ERROR');
        expect(result.error.message).toContain('Invalid Status');
        expect(result.error.message).toContain('not available');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });

    it('should handle TransitionMapperError for illegal transition', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      const mapperError = new TransitionMapperError(
        "Cannot transition from 'Done' to 'In Progress'",
        'TEST-123',
        'In Progress',
        'Done'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('TRANSITION_MAPPER_ERROR');
        expect(result.error.message).toContain('Cannot transition');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });

  describe('ambiguous status name handling', () => {
    it('should handle TransitionMapperError for ambiguous status names', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Done',
      };

      const mapperError = new TransitionMapperError(
        "Multiple transitions to 'Done' available. Please specify transition ID: [31, 32]",
        'TEST-123',
        'Done',
        'In Progress'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('TRANSITION_MAPPER_ERROR');
        expect(result.error.message).toContain('Multiple transitions');
        expect(result.error.message).toContain('Done');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle issue not found (404)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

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

    it('should handle invalid transition (400 Bad Request)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Cannot transition from current status.',
        body: {
          errorMessages: ['Cannot transition from current status.'],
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
        expect(result.error.code).toBe('INVALID_TRANSITION');
        expect(result.error.message).toContain('Cannot transition');
      }
    });

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'You do not have permission to transition this issue.',
        body: {
          errorMessages: ['You do not have permission to transition this issue.'],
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
        expect(result.error.message).toContain('transition');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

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
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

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
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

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
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      const unexpectedError = new Error('Unexpected error');
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        unexpectedError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('TRANSITION_ISSUE_ERROR');
        expect(result.error.message).toContain('Unexpected error');
      }
    });

    it('should handle unexpected TransitionMapper errors', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      const unexpectedError = new Error('Unexpected TransitionMapper error');
      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(unexpectedError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('TRANSITION_ISSUE_ERROR');
        expect(result.error.message).toContain('Unexpected TransitionMapper error');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });

  describe('human-readable error messages', () => {
    it('should return human-readable error for invalid status', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Invalid Status',
      };

      const mapperError = new TransitionMapperError(
        "Status 'Invalid Status' is not available from current state 'Done'. Available statuses: Closed",
        'TEST-123',
        'Invalid Status',
        'Done'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('Invalid Status');
        expect(result.error.message).toContain('not available');
        expect(result.error.message).toContain('Available statuses');
      }
    });

    it('should return human-readable error for ambiguous status', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Done',
      };

      const mapperError = new TransitionMapperError(
        "Multiple transitions to 'Done' available. Please specify transition ID: [31, 32]",
        'TEST-123',
        'Done',
        'In Progress'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('Multiple transitions');
        expect(result.error.message).toContain('Please specify transition ID');
        expect(result.error.message).toContain('[31, 32]');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at warning level (mutating operation)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Transitioning Jira issue (mutating operation)',
          issueKey: 'TEST-123',
          targetStatus: 'In Progress',
        })
      );
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Transition issue tool executed successfully (mutating operation)',
          toolName: 'transition_issue',
          issueKey: 'TEST-123',
          targetStatus: 'In Progress',
          transitionId: 21,
        })
      );
    });

    it('should log TransitionMapper errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        target_status: 'Invalid Status',
      };

      const mapperError = new TransitionMapperError(
        "Status 'Invalid Status' is not available",
        'TEST-123',
        'Invalid Status',
        'Done'
      );

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockRejectedValue(mapperError);

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Transition issue tool execution failed - TransitionMapper error',
          toolName: 'transition_issue',
          issueKey: 'TEST-123',
          targetStatus: 'Invalid Status',
          error: "Status 'Invalid Status' is not available",
        })
      );
    });

    it('should log API errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);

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
          msg: 'Transition issue tool execution failed',
          toolName: 'transition_issue',
          statusCode: 404,
          issueKey: 'TEST-999',
          targetStatus: 'In Progress',
        })
      );
    });
  });
});
