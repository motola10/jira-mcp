import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createAssignToSprintHandler } from '@/mcp/tools/assign-to-sprint.js';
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

describe('assignToSprint', () => {
  let mockJiraConfig: JiraConfig;
  let handler: ReturnType<typeof createAssignToSprintHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Jira config
    mockJiraConfig = {
      baseUrl: 'https://test.atlassian.net',
      email: 'test@example.com',
      apiToken: 'token',
    };

    handler = createAssignToSprintHandler(mockJiraConfig);
  });

  describe('tool execution with valid issue and sprint', () => {
    it('should assign issue to sprint successfully (204 No Content)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      // Mock sprint validation (GET /rest/agile/1.0/sprint/{sprintId})
      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock sprint assignment (POST /rest/agile/1.0/sprint/{sprintId}/issue)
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
          assigned: true,
        });
      }

      // Verify sprint validation call
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/sprint/12345',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Basic dGVzdEBleGFtcGxlLmNvbTp0b2tlbg==',
            Accept: 'application/json',
          }),
        })
      );

      // Verify sprint assignment call
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/sprint/12345/issue',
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

    it('should assign issue to sprint with correlation_id', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-456',
        sprint_id: '67890',
        correlation_id: 'corr-123',
      };

      const mockSprintResponse = {
        id: 67890,
        state: 'active',
        name: 'Sprint 2',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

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
          assigned: true,
        });
      }
    });

    it('should handle issue already in different sprint (moves to new sprint)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Jira automatically moves issue from old sprint to new sprint (204 response)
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
          assigned: true,
        });
      }
    });
  });

  describe('schema validation', () => {
    it('should reject invalid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'invalid',
        sprint_id: '12345',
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
        sprint_id: '12345',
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

    it('should reject missing sprint_id', async () => {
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

    it('should reject invalid sprint_id format (non-numeric)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: 'invalid-sprint',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Sprint ID must be a numeric string');
      }
    });

    it('should accept valid input', async () => {
      // Arrange
      const input = {
        issue_key: 'PROJ-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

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

  describe('sprint validation', () => {
    it('should validate sprint exists and is active before assignment', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 204,
        })
      );

      // Act
      await handler(input);

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/agile/1.0/sprint/12345',
        expect.any(Object)
      );
    });

    it('should reject sprint that does not exist (404)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '99999',
      };

      // Mock sprint validation returns 404
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 404,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_FOUND');
        expect(result.error.message).toContain('99999');
        expect(result.error.message).toContain('does not exist');
      }

      // Verify assignment was not attempted
      expect(fetch).toHaveBeenCalledTimes(1); // Only sprint validation call
    });

    it('should reject sprint that is closed', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'closed',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_ACTIVE');
        expect(result.error.message).toContain('12345');
        expect(result.error.message).toContain('closed');
        expect(result.error.message).toContain('Only active sprints');
      }

      // Verify assignment was not attempted
      expect(fetch).toHaveBeenCalledTimes(1); // Only sprint validation call
    });

    it('should reject sprint that is future', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'future',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_ACTIVE');
        expect(result.error.message).toContain('12345');
        expect(result.error.message).toContain('future');
        expect(result.error.message).toContain('Only active sprints');
      }
    });
  });

  describe('error handling', () => {
    it('should handle issue not found (404 on assignment)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment returns 404 (issue not found)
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

    it('should handle invalid assignment (400 Bad Request)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment returns 400
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['Sprint is closed and cannot have issues assigned.'],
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
        expect(result.error.code).toBe('SPRINT_NOT_ACTIVE');
        expect(result.error.message).toContain('closed');
      }
    });

    it('should handle access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment returns 403
      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorMessages: ['You do not have permission to assign issues to this sprint.'],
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
        expect(result.error.message).toContain('12345');
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      // Mock sprint validation returns 401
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
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment returns 429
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
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment returns 500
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
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Mock assignment throws unexpected error
      (fetch as MockedFunction<typeof fetch>).mockRejectedValueOnce(
        new Error('Unexpected network error')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('ASSIGN_TO_SPRINT_ERROR');
        expect(result.error.message).toContain('Unexpected network error');
      }
    });
  });

  describe('human-readable error messages', () => {
    it('should return human-readable error for sprint not found', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '99999',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 404,
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('99999');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should return human-readable error for closed sprint', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'closed',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('12345');
        expect(result.error.message).toContain('closed');
        expect(result.error.message).toContain('Only active sprints');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at warning level (mutating operation)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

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
          msg: 'Assigning Jira issue to sprint (mutating operation)',
          issueKey: 'TEST-123',
          sprintId: '12345',
        })
      );
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Assign to sprint tool executed successfully (mutating operation)',
          toolName: 'assign_to_sprint',
          issueKey: 'TEST-123',
          sprintId: '12345',
        })
      );
    });

    it('should log sprint validation errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '99999',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(null, {
          status: 404,
        })
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Assign to sprint tool execution failed - Sprint not found',
          toolName: 'assign_to_sprint',
          issueKey: 'TEST-123',
          sprintId: '99999',
        })
      );
    });

    it('should log assignment errors at error level', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-123',
        sprint_id: '12345',
      };

      const mockSprintResponse = {
        id: 12345,
        state: 'active',
        name: 'Sprint 1',
      };

      (fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
        new Response(JSON.stringify(mockSprintResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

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
          msg: 'Assign to sprint tool execution failed',
          toolName: 'assign_to_sprint',
          issueKey: 'TEST-123',
          sprintId: '12345',
          statusCode: 404,
        })
      );
    });
  });
});
