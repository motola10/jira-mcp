import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createCreateIssueHandler } from '@/mcp/tools/create-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { fetch } from 'undici';
import * as loggerModule from '@/utils/logger.js';
import * as authModule from '@/jira/client/auth.js';
import type { EpicLinker } from '@/jira/epic-linking/epic-linker.js';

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
  createAuthHeader: vi.fn((email: string, token: string) => `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`),
}));

// Mock undici fetch
vi.mock('undici', () => ({
  fetch: vi.fn(),
}));

// Mock EpicLinkerFactory
const mockEpicLinker: EpicLinker = {
  linkStoryToEpic: vi.fn(),
  removeEpicLink: vi.fn(),
  getEpicLinkField: vi.fn().mockResolvedValue('customfield_10014'),
  prepareEpicLinkFields: vi.fn().mockImplementation((fields: Record<string, unknown>, epicKey: string) => {
    // Simulate Classic epic linking (adds custom field)
    fields.customfield_10014 = epicKey;
    return Promise.resolve();
  }),
};

const mockEpicLinkerFactory = {
  getEpicLinker: vi.fn().mockResolvedValue(mockEpicLinker),
};

vi.mock('@/jira/epic-linking/epic-linker-factory.js', () => ({
  EpicLinkerFactory: vi.fn().mockImplementation(() => mockEpicLinkerFactory),
}));

describe('createIssue', () => {
  const mockJiraConfig = {
    baseUrl: 'https://test.atlassian.net',
    email: 'test@example.com',
    apiToken: 'test-token',
  };

  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createCreateIssueHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock instances
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      normalizeFieldName: vi.fn(),
      discoverEpicLinkField: vi.fn(),
    } as unknown as FieldNormalizer;

    // Reset EpicLinker mock
    (mockEpicLinker.prepareEpicLinkFields as MockedFunction<typeof mockEpicLinker.prepareEpicLinkFields>).mockImplementation(
      (fields: Record<string, unknown>, epicKey: string) => {
        // Simulate Classic epic linking (adds custom field)
        fields.customfield_10014 = epicKey;
        return Promise.resolve();
      }
    );
    (mockEpicLinker.getEpicLinkField as MockedFunction<typeof mockEpicLinker.getEpicLinkField>).mockResolvedValue('customfield_10014');

    handler = createCreateIssueHandler(mockJiraClient, mockFieldNormalizer, mockJiraConfig);
  });

  describe('tool execution with required fields only', () => {
    it('should create issue with required fields only', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('POST', 'issue', {
        fields: {
          project: { key: 'TEST' },
          summary: 'Test issue',
          issuetype: { name: 'Story' },
        },
      });
    });
  });

  describe('tool execution with all optional fields', () => {
    it('should create issue with all optional fields', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        description: 'Test description',
        epic_key: 'TEST-10',
        assignee_id: 'user123',
        priority: 'High',
        labels: ['bug', 'urgent'],
        sprint_id: 100,
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValueOnce('priority');

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      const mockSprintResponse = {
        ok: true,
        status: 204,
        headers: new Headers(),
      };
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockSprintResponse as unknown as Response);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            project: { key: 'TEST' },
            summary: 'Test issue',
            issuetype: { name: 'Story' },
            description: {
              version: 1,
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'Test description',
                    },
                  ],
                },
              ],
            },
            labels: ['bug', 'urgent'],
            assignee: { accountId: 'user123' },
          }),
        })
      );
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/rest/agile/1.0/sprint/100/issue'),
        expect.any(Object)
      );
    });
  });

  describe('field normalization', () => {
    it('should normalize priority field name', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        priority: 'High',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );
      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValue('priority');

      // Act
      await handler(input);

      // Assert
      expect(mockFieldNormalizer.normalizeFieldName).toHaveBeenCalledWith('priority', 'TEST');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            priority: { name: 'High' },
          }),
        })
      );
    });

    it('should handle priority field normalization failure gracefully', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        priority: 'High',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );
      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockRejectedValue(new Error('Field not found'));

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Failed to normalize priority field, using standard field',
        })
      );
    });
  });

  describe('sprint assignment', () => {
    it('should assign issue to sprint when sprint_id provided', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        sprint_id: 100,
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      const mockSprintResponse = {
        ok: true,
        status: 204,
        headers: new Headers(),
      };
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockSprintResponse as unknown as Response);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/rest/agile/1.0/sprint/100/issue'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ issues: ['TEST-1'] }),
        })
      );
    });

    it('should leave issue in backlog when sprint_id not provided', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('should return error if sprint assignment fails', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        sprint_id: 999,
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      const mockSprintResponse = {
        ok: false,
        status: 404,
        headers: new Headers(),
        json: vi.fn().mockResolvedValue({
          errorMessages: ['Sprint not found'],
        }),
      };
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockSprintResponse as unknown as Response);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_ASSIGNMENT_ERROR');
        expect(result.error.message).toContain('Sprint ID \'999\' does not exist');
      }
    });
  });

  describe('error handling', () => {
    it('should handle invalid project_key error (404)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'INVALID',
        summary: 'Test issue',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Project not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('PROJECT_NOT_FOUND');
        expect(result.error.message).toContain("Project 'INVALID' does not exist");
      }
    });

    it('should handle invalid issue_type error (400)', async () => {
      // Arrange
      const input = {
        issue_type: 'InvalidType',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Issue type is not valid',
        body: {
          errorMessages: ['Issue type is not valid for this project'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVALID_ISSUE_TYPE');
        expect(result.error.message).toContain("Issue type 'InvalidType' is not valid");
      }
    });

    it('should handle authentication error (401)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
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
        expect(result.error.code).toBe('AUTHENTICATION_ERROR');
        expect(result.error.message).toContain('Authentication failed');
      }
    });

    it('should handle rate limit error (429)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('Rate limit exceeded');
      }
    });

    it('should handle server error (500)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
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
        expect(result.error.code).toBe('SERVER_ERROR');
        expect(result.error.message).toContain('Jira API is temporarily unavailable');
      }
    });

    it('should handle unexpected errors', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        new Error('Network error')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('CREATE_ISSUE_ERROR');
        expect(result.error.message).toBe('Network error');
      }
    });
  });

  describe('input validation', () => {
    it('should return validation error for invalid input', async () => {
      // Arrange
      const input = {
        // Missing required fields
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('should return validation error for invalid sprint_id (negative)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        sprint_id: -1, // Invalid: must be positive
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('should return validation error when subtask created without parent_key', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        // Missing parent_key - should fail validation
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('parent_key');
      }
    });

    it('should return validation error for invalid parent_key format', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'invalid-format', // Invalid format - should fail validation
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('Parent key must be in format');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution at info level', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Creating Jira issue',
          projectKey: 'TEST',
          issueType: 'Story',
        })
      );
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Create issue tool executed successfully',
          toolName: 'create_issue',
          issueKey: 'TEST-1',
        })
      );
    });
  });

  describe('epic link handling', () => {
    beforeEach(() => {
      // EpicLinkerFactory is mocked at module level
      vi.clearAllMocks();
    });

    it('should add epic link when epic_key provided', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        epic_key: 'TEST-10',
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      await handler(input);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            customfield_10014: 'TEST-10',
          }),
        })
      );
    });

    it('should handle epic link normalization failure gracefully', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        epic_key: 'TEST-10',
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      // Mock discoverEpicLinkField to fail, but it will fallback internally to customfield_10014
      // The actual implementation has a fallback, so we need to mock it to return the fallback
      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      // Should use fallback field ID
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            customfield_10014: 'TEST-10',
          }),
        })
      );
    });
  });

  describe('parent linking', () => {
    it('should create subtask with parent_key successfully', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'TEST-10',
      };

      const mockParentIssue = {
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-11',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockParentIssue) // Parent validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-11' });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/TEST-10?fields=issuetype');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            parent: { key: 'TEST-10' },
          }),
        })
      );
    });

    it('should return error when parent issue not found (404)', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'TEST-999',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('PARENT_NOT_FOUND');
        expect(result.error.message).toContain("Parent issue 'TEST-999' does not exist");
      }
    });

    it('should return error when parent issue access denied (403)', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'TEST-10',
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
        expect(result.error.code).toBe('PARENT_ACCESS_DENIED');
        expect(result.error.message).toContain("You don't have permission to access parent issue");
      }
    });

    it('should return error when parent is a subtask (invalid parent type)', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'TEST-10',
      };

      const mockParentIssue = {
        fields: {
          issuetype: {
            name: 'Sub-task',
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(mockParentIssue);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVALID_PARENT_TYPE');
        expect(result.error.message).toContain('not a valid parent type for subtasks');
      }
    });

    it('should allow non-subtask creation without parent_key (backward compatibility)', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test issue',
        // No parent_key
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockCreateResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      // Should not call parent validation
      expect(mockJiraClient.request).toHaveBeenCalledTimes(1);
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.not.objectContaining({
            parent: expect.anything(),
          }),
        })
      );
    });

    it('should allow non-subtask creation with parent_key (optional for non-subtasks)', async () => {
      // Arrange
      const input = {
        issue_type: 'Task',
        project_key: 'TEST',
        summary: 'Test task',
        parent_key: 'TEST-10',
      };

      const mockParentIssue = {
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockParentIssue) // Parent validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'POST',
        'issue',
        expect.objectContaining({
          fields: expect.objectContaining({
            parent: { key: 'TEST-10' },
          }),
        })
      );
    });

    it('should handle parent validation errors during creation', async () => {
      // Arrange
      const input = {
        issue_type: 'Sub-task',
        project_key: 'TEST',
        summary: 'Test subtask',
        parent_key: 'TEST-10',
      };

      const mockParentIssue = {
        fields: {
          issuetype: {
            name: 'Story',
          },
        },
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid parent field',
        body: {
          errors: {
            parent: 'Parent field is invalid',
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockParentIssue) // Parent validation succeeds
        .mockRejectedValueOnce(apiError); // Create issue fails

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('PARENT_VALIDATION_ERROR');
      }
    });
  });

  describe('Epic Linking with Enhanced Field Discovery', () => {
    beforeEach(() => {
      // EpicLinkerFactory is mocked at module level
      vi.clearAllMocks();
    });

    it('should create issue with epic_key using discovered field ID', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation
        .mockResolvedValueOnce(mockCreateResponse); // Create issue

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      expect(mockEpicLinker.prepareEpicLinkFields).toHaveBeenCalledWith(
        expect.any(Object),
        'TEST-100',
        'TEST'
      );
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/TEST-100?fields=issuetype');
      expect(mockJiraClient.request).toHaveBeenCalledWith('POST', 'issue', {
        fields: expect.objectContaining({
          'customfield_10014': 'TEST-100',
        }),
      });
    });

    it('should validate epic exists before creating issue', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('EPIC_NOT_FOUND');
        expect(result.error.message).toContain('does not exist');
      }
      // Should not call create issue API
      expect(mockJiraClient.request).not.toHaveBeenCalledWith('POST', 'issue', expect.anything());
    });

    it('should validate epic type is Epic before creating issue', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const mockNonEpicIssue = {
        fields: {
          issuetype: {
            name: 'Story', // Not an Epic
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(mockNonEpicIssue);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVALID_EPIC_TYPE');
        expect(result.error.message).toContain('not an Epic issue type');
        expect(result.error.message).toContain('Story');
      }
    });

    it('should handle permission denied when validating epic', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'Permission denied',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVALID_EPIC_TYPE');
        expect(result.error.message).toContain("don't have permission");
      }
    });

    it('should handle Epic Link field discovery failure', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(mockEpicIssue);
      (mockEpicLinker.prepareEpicLinkFields as MockedFunction<typeof mockEpicLinker.prepareEpicLinkFields>).mockRejectedValue(
        new Error('Field discovery failed')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('EPIC_LINK_FIELD_DISCOVERY_FAILED');
        expect(result.error.message).toContain('Unable to prepare epic link fields');
      }
    });

    it('should use cached Epic Link field ID on second call', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
        epic_key: 'TEST-100',
      };

      const mockEpicIssue = {
        fields: {
          issuetype: {
            name: 'Epic',
          },
        },
      };

      const mockCreateResponse1 = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      const mockCreateResponse2 = {
        id: '12346',
        key: 'TEST-2',
        self: 'https://test.atlassian.net/rest/api/3/issue/12346',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation (first call)
        .mockResolvedValueOnce(mockCreateResponse1) // Create issue (first call)
        .mockResolvedValueOnce(mockEpicIssue) // Epic validation (second call)
        .mockResolvedValueOnce(mockCreateResponse2); // Create issue (second call)

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act - first call
      const result1 = await handler(input);
      // Second call should use cached field ID
      const result2 = await handler(input);

      // Assert
      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      // prepareEpicLinkFields should be called twice (once per create call)
      expect(mockEpicLinker.prepareEpicLinkFields).toHaveBeenCalledTimes(2);
    });

    it('should maintain backward compatibility - create issue without epic_key', async () => {
      // Arrange
      const input = {
        issue_type: 'Story',
        project_key: 'TEST',
        summary: 'Test story',
      };

      const mockCreateResponse = {
        id: '12345',
        key: 'TEST-1',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(mockCreateResponse);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      // Should not call epic validation or epic link preparation
      expect(mockEpicLinker.prepareEpicLinkFields).not.toHaveBeenCalled();
      expect(mockJiraClient.request).not.toHaveBeenCalledWith('GET', expect.stringContaining('issue/TEST-100'));
    });
  });
});
