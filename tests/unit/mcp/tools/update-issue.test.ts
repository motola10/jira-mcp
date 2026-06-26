import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createUpdateIssueHandler } from '@/mcp/tools/update-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { fetch } from 'undici';
import * as loggerModule from '@/utils/logger.js';
import * as authModule from '@/jira/client/auth.js';
import type { EpicLinker } from '@/jira/epic-linking/epic-linker.js';
import * as userLookupModule from '@/jira/users/user-lookup.js';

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

// Mock user lookup
vi.mock('@/jira/users/user-lookup.js', () => ({
  findUserByEmail: vi.fn(),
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

// Mock user lookup module
vi.mock('@/jira/users/user-lookup.js', () => ({
  findUserByEmail: vi.fn(),
}));

describe('updateIssue', () => {
  const mockJiraConfig = {
    baseUrl: 'https://test.atlassian.net',
    email: 'test@example.com',
    apiToken: 'test-token',
  };

  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createUpdateIssueHandler>;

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

    handler = createUpdateIssueHandler(mockJiraClient, mockFieldNormalizer, mockJiraConfig);
  });

  describe('successful partial updates', () => {
    it('should update single field (summary)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        summary: 'Updated summary',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Original summary',
          description: null,
          priority: null,
          labels: [],
          assignee: null,
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Updated summary',
          description: null,
          priority: null,
          labels: [],
          assignee: null,
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue) // GET current issue
        .mockResolvedValueOnce(undefined) // PUT update (204 No Content)
        .mockResolvedValueOnce(mockUpdatedIssue); // GET updated issue

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          issue_key: 'TEST-1',
          updated_fields: ['summary'],
        });
      }
      expect(mockJiraClient.request).toHaveBeenCalledWith('PUT', 'issue/TEST-1', {
        fields: {
          summary: 'Updated summary',
        },
      });
    });

    it('should update multiple fields', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        summary: 'Updated summary',
        priority: 'High',
        labels: ['bug', 'urgent'],
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Original summary',
          priority: { name: 'Medium' },
          labels: ['old-label'],
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Updated summary',
          priority: { name: 'High' },
          labels: ['bug', 'urgent'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue) // GET current issue
        .mockResolvedValueOnce(undefined) // PUT update
        .mockResolvedValueOnce(mockUpdatedIssue); // GET updated issue

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValue('priority');

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data?.updated_fields).toContain('summary');
        expect(result.data?.updated_fields).toContain('priority');
        expect(result.data?.updated_fields).toContain('labels');
      }
    });

    it('should update all fields when all provided', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        summary: 'Updated summary',
        description: 'Updated description',
        priority: 'High',
        labels: ['bug', 'urgent'],
        assignee: 'user123',
        epic_key: 'TEST-10',
        parent_key: 'TEST-5',
        sprint_id: 100,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Original',
          description: null,
          priority: null,
          labels: [],
          assignee: null,
        },
      };

      const mockEpicIssue = {
        fields: {
          issuetype: { name: 'Epic' },
        },
      };

      const mockParentIssue = {
        fields: {
          issuetype: { name: 'Story' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          summary: 'Updated summary',
          description: 'Updated description',
          priority: { name: 'High' },
          labels: ['bug', 'urgent'],
          assignee: { accountId: 'user123' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue) // GET current issue
        .mockResolvedValueOnce(mockEpicIssue) // GET epic issue (validation)
        .mockResolvedValueOnce(mockParentIssue) // GET parent issue (validation)
        .mockResolvedValueOnce(undefined) // PUT update
        .mockResolvedValueOnce(mockUpdatedIssue); // GET updated issue

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValueOnce('priority');

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValueOnce('customfield_10014'); // Epic Link

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValueOnce('parent'); // Parent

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
        expect(result.data?.updated_fields.length).toBeGreaterThan(5);
      }
    });
  });

  describe('field normalization', () => {
    it('should normalize priority field name', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        priority: 'High',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          priority: { name: 'Medium' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          priority: { name: 'High' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValue('priority');

      // Act
      await handler(input);

      // Assert
      expect(mockFieldNormalizer.normalizeFieldName).toHaveBeenCalledWith('priority', 'TEST');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'PUT',
        'issue/TEST-1',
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
        issue_key: 'TEST-1',
        priority: 'High',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          priority: { name: 'Medium' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          priority: { name: 'High' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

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

    it('should prepare epic_key field using EpicLinker', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: 'TEST-10',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockEpicIssue = {
        fields: {
          issuetype: { name: 'Epic' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(mockEpicIssue) // GET epic for validation
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      await handler(input);

      // Assert
      expect(mockEpicLinker.prepareEpicLinkFields).toHaveBeenCalledWith(
        expect.any(Object),
        'TEST-10',
        'TEST'
      );
      expect(mockFieldNormalizer.normalizeFieldName).not.toHaveBeenCalledWith('epic link', 'TEST');
    });

    it('should normalize parent_key field', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        parent_key: 'TEST-5',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockParentIssue = {
        fields: {
          issuetype: { name: 'Story' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(mockParentIssue) // GET parent for validation
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      (mockFieldNormalizer.normalizeFieldName as MockedFunction<
        typeof mockFieldNormalizer.normalizeFieldName
      >).mockResolvedValue('parent');

      // Act
      await handler(input);

      // Assert
      expect(mockFieldNormalizer.normalizeFieldName).toHaveBeenCalledWith('parent', 'TEST');
    });
  });

  describe('error handling', () => {
    it('should handle 404 not found error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-999',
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
        expect(result.error.code).toBe('ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('TEST-999');
      }
    });

    it('should handle 403 permission denied error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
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
        expect(result.error.code).toBe('PERMISSION_DENIED');
        expect(result.error.message).toContain('permission');
      }
    });

    it('should handle 400 bad request error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        summary: 'Updated',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid field value',
        body: {
          errors: {
            summary: 'Summary is too long',
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('summary');
      }
    });

    it('should handle 401 authentication error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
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
        expect(result.error.message).toContain('credentials');
      }
    });

    it('should handle 429 rate limit error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
      };

      const apiError: JiraApiError = {
        statusCode: 429,
        message: 'Rate limit exceeded',
        body: {
          retryAfter: 60,
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(apiError);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(result.error.message).toContain('retry');
      }
    });

    it('should handle 500 server error', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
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
        expect(result.error.message).toContain('unavailable');
      }
    });
  });

  describe('epic key validation', () => {
    it('should validate epic exists and is Epic issue type', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: 'TEST-10',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockEpicIssue = {
        fields: {
          issuetype: { name: 'Epic' },
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(mockEpicIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
    });

    it('should reject if epic_key is not an Epic issue type', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: 'TEST-10',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockNonEpicIssue = {
        fields: {
          issuetype: { name: 'Story' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(mockNonEpicIssue);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVALID_EPIC');
      }
    });

    it('should handle epic_key removal (null)', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: null,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // EpicLinkerFactory is mocked at module level, prepareEpicLinkFields will be called

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(mockEpicLinker.getEpicLinkField).toHaveBeenCalledWith('TEST');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'PUT',
        'issue/TEST-1',
        expect.objectContaining({
          fields: expect.objectContaining({
            customfield_10014: null,
          }),
        })
      );
    });

    it('should return error when epic link field discovery fails for removal', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: null,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue);

      (mockEpicLinker.getEpicLinkField as MockedFunction<typeof mockEpicLinker.getEpicLinkField>).mockRejectedValue(
        new Error('Epic Link field not found')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('EPIC_LINK_REMOVAL_FAILED');
        expect(result.error.message).toContain('Unable to prepare epic link removal');
      }
    });

    it('should return error when epic link field discovery fails for setting', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        epic_key: 'TEST-10',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockEpicIssue = {
        fields: {
          issuetype: { name: 'Epic' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(mockEpicIssue); // GET epic for validation

      (mockEpicLinker.prepareEpicLinkFields as MockedFunction<typeof mockEpicLinker.prepareEpicLinkFields>).mockRejectedValue(
        new Error('Epic Link field not found')
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('EPIC_LINK_SET_FAILED');
        expect(result.error.message).toContain('Unable to prepare epic link');
      }
    });
  });

  describe('sprint management', () => {
    it('should assign issue to sprint when sprint_id provided', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        sprint_id: 100,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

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

    it('should move issue to backlog when sprint_id is null', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        sprint_id: null,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      const mockBacklogResponse = {
        ok: true,
        status: 204,
        headers: new Headers(),
      };
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockBacklogResponse as unknown as Response);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/rest/agile/1.0/backlog/issue'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ issues: ['TEST-1'] }),
        })
      );
    });

    it('should handle sprint assignment failure', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        sprint_id: 999,
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined);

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
        expect(result.error.message).toContain('Sprint');
      }
    });
  });

  describe('description handling', () => {
    it('should convert description to ADF format', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        description: 'Plain text description',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          description: null,
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          description: {
            version: 1,
            type: 'doc',
            content: [],
          },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'PUT',
        'issue/TEST-1',
        expect.objectContaining({
          fields: expect.objectContaining({
            description: expect.objectContaining({
              version: 1,
              type: 'doc',
            }),
          }),
        })
      );
    });
  });

  describe('assignee handling', () => {
    it('should handle assignee as account ID', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        assignee: 'user123',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          assignee: null,
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          assignee: { accountId: 'user123' },
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // Act
      await handler(input);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'PUT',
        'issue/TEST-1',
        expect.objectContaining({
          fields: expect.objectContaining({
            assignee: { accountId: 'user123' },
          }),
        })
      );
    });

    it('should handle assignee as email', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
        assignee: 'user@example.com',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {
          assignee: null,
        },
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {
          assignee: { accountId: 'user123' },
        },
      };

      // Mock findUserByEmail to return accountId
      (userLookupModule.findUserByEmail as MockedFunction<typeof userLookupModule.findUserByEmail>).mockResolvedValue('user123');

      // Mock calls: GET current issue, user search (for email lookup), PUT update
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue) // GET current issue
        .mockResolvedValueOnce([{ accountId: 'user123', emailAddress: 'user@example.com', displayName: 'Test User' }]) // User search for email lookup (findUserByEmail uses jiraClient.request)
        .mockResolvedValueOnce(undefined) // PUT update issue
        .mockResolvedValueOnce(mockUpdatedIssue); // GET updated issue (if any)

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      // Email is converted to accountId via findUserByEmail
      // Check that PUT was called (may be 2nd or 3rd call depending on whether user search happens)
      const putCalls = (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mock.calls.filter(
        (call) => call[0] === 'PUT' && call[1] === 'issue/TEST-1'
      );
      expect(putCalls.length).toBeGreaterThan(0);
      expect(putCalls[0][2]).toEqual(
        expect.objectContaining({
          fields: expect.objectContaining({
            assignee: { accountId: 'user123' },
          }),
        })
      );
    });
  });

  describe('input validation', () => {
    it('should reject invalid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'INVALID',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('should accept valid issue_key format', async () => {
      // Arrange
      const input = {
        issue_key: 'TEST-1',
      };

      const mockCurrentIssue = {
        key: 'TEST-1',
        fields: {},
      };

      const mockUpdatedIssue = {
        key: 'TEST-1',
        fields: {},
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockCurrentIssue)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(mockUpdatedIssue);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
    });
  });
});
