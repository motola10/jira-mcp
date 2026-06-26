import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createGetSubtasksBatchHandler } from '@/mcp/tools/get-subtasks-batch.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError, JiraSearchResponse } from '@/jira/client/types.js';
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('getSubtasksBatch', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createGetSubtasksBatchHandler>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockJiraClient = {
      request: vi.fn(),
      searchIssues: vi.fn(),
    } as unknown as JiraClient;
    mockFieldNormalizer = {
      discoverEpicLinkField: vi.fn(),
      discoverSprintField: vi.fn().mockResolvedValue('customfield_10020'),
    } as unknown as FieldNormalizer;
    handler = createGetSubtasksBatchHandler(mockJiraClient, mockFieldNormalizer);
  });

  describe('multiple parents returning grouped subtasks', () => {
    it('should return subtasks grouped by parent key', async () => {
      // Arrange: two parents (Story and Story)
      const input = { parent_keys: ['PROJ-1', 'PROJ-2'] };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 2,
          total: 2,
          issues: [
            { key: 'PROJ-1', fields: { issuetype: { name: 'Story' } } },
            { key: 'PROJ-2', fields: { issuetype: { name: 'Story' } } },
          ],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 200,
          total: 2,
          issues: [
            {
              key: 'PROJ-101',
              fields: {
                summary: 'Sub 1',
                status: { name: 'To Do' },
                issuetype: { name: 'Sub-task' },
                parent: { key: 'PROJ-1' },
              },
            },
            {
              key: 'PROJ-102',
              fields: {
                summary: 'Sub 2',
                status: { name: 'Done' },
                issuetype: { name: 'Sub-task' },
                parent: { key: 'PROJ-2' },
              },
            },
          ],
        });

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(data.pagination).toEqual({ total: 2 });
        const parentKeys = Object.keys(data).filter((k) => k !== 'pagination').sort();
        expect(parentKeys).toEqual(['PROJ-1', 'PROJ-2']);
        expect((data['PROJ-1'] as unknown[])).toHaveLength(1);
        expect((data['PROJ-1'] as unknown[])[0]).toMatchObject({
          issue_key: 'PROJ-101',
          summary: 'Sub 1',
          status: 'To Do',
          issue_type: 'Sub-task',
        });
        expect((data['PROJ-2'] as unknown[])).toHaveLength(1);
        expect((data['PROJ-2'] as unknown[])[0]).toMatchObject({
          issue_key: 'PROJ-102',
          summary: 'Sub 2',
          status: 'Done',
          issue_type: 'Sub-task',
        });
      }
      expect(mockJiraClient.searchIssues).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        1,
        'key in (PROJ-1, PROJ-2)',
        2,
        0,
        ['issuetype']
      );
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        'parent in (PROJ-1, PROJ-2) ORDER BY created ASC',
        1000,
        0,
        expect.arrayContaining(['key', 'summary', 'status', 'issuetype', 'parent']),
        undefined
      );
    });

    it('should include pagination.total in response', async () => {
      const input = { parent_keys: ['A-1', 'A-2'] };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 2,
          total: 2,
          issues: [
            { key: 'A-1', fields: { issuetype: { name: 'Story' } } },
            { key: 'A-2', fields: { issuetype: { name: 'Story' } } },
          ],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 400,
          total: 3,
          issues: [
            { key: 'A-10', fields: { summary: 'S1', status: { name: 'To Do' }, issuetype: { name: 'Sub-task' }, parent: { key: 'A-1' } } },
            { key: 'A-11', fields: { summary: 'S2', status: { name: 'To Do' }, issuetype: { name: 'Sub-task' }, parent: { key: 'A-1' } } },
            { key: 'A-20', fields: { summary: 'S3', status: { name: 'Done' }, issuetype: { name: 'Sub-task' }, parent: { key: 'A-2' } } },
          ],
        });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown>;
        expect(data.pagination).toEqual({ total: 3 });
        const sum = ((data['A-1'] as unknown[])?.length ?? 0) + ((data['A-2'] as unknown[])?.length ?? 0);
        expect((data.pagination as { total: number }).total).toBe(sum);
      }
    });
  });

  describe('single parent', () => {
    it('should return single key with subtasks', async () => {
      const input = { parent_keys: ['BMAD-100'] };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 1,
          total: 1,
          issues: [{ key: 'BMAD-100', fields: { issuetype: { name: 'Story' } } }],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 200,
          total: 1,
          issues: [
            {
              key: 'BMAD-101',
              fields: {
                summary: 'Only subtask',
                status: { name: 'In Progress' },
                issuetype: { name: 'Sub-task' },
                parent: { key: 'BMAD-100' },
              },
            },
          ],
        });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown[]>;
        expect(data['BMAD-100']).toHaveLength(1);
        expect(data['BMAD-100'][0]).toMatchObject({
          issue_key: 'BMAD-101',
          summary: 'Only subtask',
          status: 'In Progress',
          issue_type: 'Sub-task',
        });
      }
    });
  });

  describe('empty subtasks for some parents', () => {
    it('should return empty arrays for parents with no subtasks', async () => {
      const input = { parent_keys: ['PROJ-1', 'PROJ-2', 'PROJ-3'] };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 3,
          total: 3,
          issues: [
            { key: 'PROJ-1', fields: { issuetype: { name: 'Story' } } },
            { key: 'PROJ-2', fields: { issuetype: { name: 'Story' } } },
            { key: 'PROJ-3', fields: { issuetype: { name: 'Story' } } },
          ],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 200,
          total: 0,
          issues: [],
        });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown[]>;
        expect(data['PROJ-1']).toEqual([]);
        expect(data['PROJ-2']).toEqual([]);
        expect(data['PROJ-3']).toEqual([]);
      }
    });
  });

  describe('input validation', () => {
    it('should reject invalid parent key format', async () => {
      const input = { parent_keys: ['PROJ-1', 'badkey'] };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('should reject empty parent_keys array', async () => {
      const input = { parent_keys: [] };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('include_standard_fields', () => {
    it('should request assignee, priority, and sprint_id when include_standard_fields is true', async () => {
      const input = { parent_keys: ['PROJ-1'], include_standard_fields: true };

      (mockFieldNormalizer.discoverSprintField as MockedFunction<
        (typeof mockFieldNormalizer)['discoverSprintField']
      >).mockResolvedValue('customfield_10020');

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 1,
          total: 1,
          issues: [{ key: 'PROJ-1', fields: { issuetype: { name: 'Story' } } }],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 200,
          total: 1,
          issues: [
            {
              key: 'PROJ-101',
              fields: {
                summary: 'Sub',
                status: { name: 'To Do' },
                issuetype: { name: 'Sub-task' },
                parent: { key: 'PROJ-1' },
                assignee: { displayName: 'Alice', accountId: 'a1' },
                priority: { name: 'High' },
                customfield_10020: [{ id: 5, name: 'Sprint 5' }],
              },
            },
          ],
        });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, Array<Record<string, unknown>>>;
        expect(data['PROJ-1'][0]).toMatchObject({
          assignee: 'Alice',
          priority: 'High',
          sprint_id: 5,
        });
      }
      expect(mockFieldNormalizer.discoverSprintField).toHaveBeenCalled();
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        expect.any(String),
        1000,
        0,
        expect.arrayContaining(['assignee', 'priority', 'customfield_10020']),
        undefined
      );
    });
  });

  describe('epic children', () => {
    it('should query epic children for Epic parent keys', async () => {
      const input = { parent_keys: ['EPIC-1'] };

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue('customfield_10014');

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 1,
          total: 1,
          issues: [{ key: 'EPIC-1', fields: { issuetype: { name: 'Epic' } } }],
        })
        .mockResolvedValueOnce({
          startAt: 0,
          maxResults: 200,
          total: 1,
          issues: [
            {
              key: 'EPIC-10',
              fields: {
                summary: 'Story in epic',
                status: { name: 'To Do' },
                issuetype: { name: 'Story' },
                customfield_10014: 'EPIC-1',
              },
            },
          ],
        });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown[]>;
        expect(data['EPIC-1']).toHaveLength(1);
        expect(data['EPIC-1'][0]).toMatchObject({
          issue_key: 'EPIC-10',
          summary: 'Story in epic',
          status: 'To Do',
          issue_type: 'Story',
        });
      }
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        '"customfield_10014" in (EPIC-1) ORDER BY created ASC',
        1000,
        0,
        expect.arrayContaining(['key', 'summary', 'status', 'issuetype', 'customfield_10014']),
        undefined
      );
    });
  });

  describe('error handling', () => {
    it('should return error when type-resolution search fails (e.g. 403)', async () => {
      const input = { parent_keys: ['PROJ-1'] };
      const apiError: JiraApiError = {
        statusCode: 403,
        message: 'Forbidden',
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
      }
    });

    it('should return error when type-resolution search returns 404', async () => {
      const input = { parent_keys: ['PROJ-999'] };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue({
        statusCode: 404,
        message: 'Not found',
      } as JiraApiError);

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_NOT_FOUND');
      }
    });
  });
});
