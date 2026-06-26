import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createDescribeIssuesHandler } from '@/mcp/tools/describe-issues.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { DESCRIBE_ISSUES_BATCH_LIMIT } from '@/mcp/schemas/describe-issues.schema.js';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('describeIssues', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createDescribeIssuesHandler>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;
    mockFieldNormalizer = {} as unknown as FieldNormalizer;
    handler = createDescribeIssuesHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('multiple keys returning mixed success/error', () => {
    it('should return batch results keyed by issue_key with one success and one 404', async () => {
      const input = { issue_keys: ['PROJ-1', 'PROJ-2'] };
      const mockIssueResponse = {
        id: '1',
        key: 'PROJ-1',
        self: 'https://test/issue/1',
        fields: {
          summary: 'Summary 1',
          description: null,
          issuetype: { id: '1', name: 'Story' },
          status: { id: '1', name: 'To Do' },
          assignee: null,
          priority: { id: '1', name: 'High' },
          labels: [],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockIssueResponse)
        .mockRejectedValueOnce({ statusCode: 404, message: 'Not found' } as JiraApiError);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(data['PROJ-1']).toMatchObject({
          issue_key: 'PROJ-1',
          issue_type: 'Story',
          summary: 'Summary 1',
          status: 'To Do',
          labels: [],
          linked_branches: [],
        });
        expect(data['PROJ-2']).toEqual({
          error: {
            code: 'JIRA_ISSUE_NOT_FOUND',
            message: expect.stringContaining('PROJ-2'),
          },
        });
      }
      expect(mockJiraClient.request).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.request).toHaveBeenNthCalledWith(1, 'GET', 'issue/PROJ-1');
      expect(mockJiraClient.request).toHaveBeenNthCalledWith(2, 'GET', 'issue/PROJ-2');
    });
  });

  describe('single key', () => {
    it('should return single issue in batch shape', async () => {
      const input = { issue_keys: ['TEST-123'] };
      const mockIssueResponse = {
        id: '12345',
        key: 'TEST-123',
        self: 'https://test/issue/12345',
        fields: {
          summary: 'Single issue',
          description: 'Desc',
          issuetype: { id: '1', name: 'Task' },
          status: { id: '2', name: 'In Progress' },
          assignee: { accountId: 'u1', displayName: 'Alice' },
          priority: { id: '1', name: 'Medium' },
          labels: ['a', 'b'],
        },
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(Object.keys(data)).toEqual(['TEST-123']);
        expect(data['TEST-123']).toMatchObject({
          issue_key: 'TEST-123',
          issue_type: 'Task',
          summary: 'Single issue',
          description: 'Desc',
          status: 'In Progress',
          assignee: 'Alice',
          priority: 'Medium',
          labels: ['a', 'b'],
          linked_branches: [],
        });
      }
    });
  });

  describe('batch size limit', () => {
    it('should return validation error when issue_keys exceeds limit', async () => {
      const keys = Array.from({ length: DESCRIBE_ISSUES_BATCH_LIMIT + 1 }, (_, i) => `PROJ-${i + 1}`);
      const input = { issue_keys: keys };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain(String(DESCRIBE_ISSUES_BATCH_LIMIT));
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });

  describe('invalid key format', () => {
    it('should reject invalid issue key format', async () => {
      const input = { issue_keys: ['invalid-key', 'PROJ-1'] };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });

    it('should reject empty issue_keys', async () => {
      const input = { issue_keys: [] };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message.toLowerCase()).toContain('at least one');
      }
    });
  });

  describe('all 404 partial results', () => {
    it('should return success with error entry per key', async () => {
      const input = { issue_keys: ['PROJ-1', 'PROJ-2'] };
      const err404 = { statusCode: 404, message: 'Not found' } as JiraApiError;

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockRejectedValueOnce(err404)
        .mockRejectedValueOnce(err404);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(data['PROJ-1']).toEqual({
          error: {
            code: 'JIRA_ISSUE_NOT_FOUND',
            message: expect.stringContaining('PROJ-1'),
          },
        });
        expect(data['PROJ-2']).toEqual({
          error: {
            code: 'JIRA_ISSUE_NOT_FOUND',
            message: expect.stringContaining('PROJ-2'),
          },
        });
      }
    });
  });

  describe('403 access denied', () => {
    it('should store JIRA_ACCESS_DENIED error for that key', async () => {
      const input = { issue_keys: ['PROJ-1'] };
      const err403 = { statusCode: 403, message: 'Forbidden' } as JiraApiError;

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        err403
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(data['PROJ-1']).toMatchObject({
          error: { code: 'JIRA_ACCESS_DENIED' },
        });
      }
    });
  });
});
