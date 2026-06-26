import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createGetSprintHandler } from '@/mcp/tools/get-sprint.js';
import type { JiraClient } from '@/jira/client/client.js';
import type { AgileSprintResponse } from '@/jira/client/types.js';
import '@/utils/logger.js';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('get_sprint', () => {
  let mockJiraClient: {
    getSprint: MockedFunction<JiraClient['getSprint']>;
    listSprintsForBoard: MockedFunction<JiraClient['listSprintsForBoard']>;
  };
  let handler: ReturnType<typeof createGetSprintHandler>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockJiraClient = {
      getSprint: vi.fn(),
      listSprintsForBoard: vi.fn(),
    } as unknown as {
      getSprint: MockedFunction<JiraClient['getSprint']>;
      listSprintsForBoard: MockedFunction<JiraClient['listSprintsForBoard']>;
    };
    handler = createGetSprintHandler(mockJiraClient as unknown as JiraClient);
  });

  describe('lookup by sprint_id', () => {
    it('returns full metadata when sprint_id is provided and sprint exists', async () => {
      const input = { sprint_id: 42 };
      const agileSprint: AgileSprintResponse = {
        id: 42,
        self: 'https://example.com/sprint/42',
        state: 'active',
        name: 'Sprint 2',
        startDate: '2025-01-01T00:00:00.000Z',
        endDate: '2025-01-14T23:59:59.000Z',
        goal: 'Ship feature X',
        originBoardId: 1,
        completeDate: null,
      };
      mockJiraClient.getSprint.mockResolvedValue(agileSprint);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toMatchObject({
          sprint_id: 42,
          name: 'Sprint 2',
          state: 'active',
          start_date: '2025-01-01T00:00:00.000Z',
          end_date: '2025-01-14T23:59:59.000Z',
          goal: 'Ship feature X',
          origin_board_id: 1,
          complete_date: null,
        });
      }
      expect(mockJiraClient.getSprint).toHaveBeenCalledWith(42);
      expect(mockJiraClient.listSprintsForBoard).not.toHaveBeenCalled();
    });

    it('accepts sprint_id as numeric string', async () => {
      const input = { sprint_id: '99' };
      mockJiraClient.getSprint.mockResolvedValue({
        id: 99,
        self: '',
        state: 'closed',
        name: 'Sprint 99',
        startDate: '2025-01-01',
        endDate: '2025-01-14',
        completeDate: '2025-01-14T12:00:00.000Z',
        originBoardId: 1,
        goal: null,
      });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.sprint_id).toBe(99);
        expect(result.data.complete_date).toBe('2025-01-14T12:00:00.000Z');
      }
      expect(mockJiraClient.getSprint).toHaveBeenCalledWith(99);
    });

    it('returns SPRINT_NOT_FOUND when GET sprint returns 404', async () => {
      const input = { sprint_id: 99999 };
      const err = { statusCode: 404, message: 'Not Found' };
      mockJiraClient.getSprint.mockRejectedValue(err);

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_FOUND');
        expect(result.error.message).toContain('99999');
      }
    });

    it('validation error when sprint_id is invalid (non-numeric string)', async () => {
      const input = { sprint_id: 'abc' };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
      expect(mockJiraClient.getSprint).not.toHaveBeenCalled();
    });

    it('validation error when neither sprint_id nor (sprint_name + board_id) provided', async () => {
      const result = await handler({});

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toMatch(/exactly one|sprint_id|sprint_name/);
      }
    });
  });

  describe('lookup by sprint_name + board_id', () => {
    it('resolves name and returns metadata when single match', async () => {
      const input = { sprint_name: 'Sprint Alpha', board_id: 5 };
      mockJiraClient.listSprintsForBoard.mockResolvedValue({
        values: [
          {
            id: 10,
            self: '',
            state: 'active',
            name: 'Sprint Alpha',
            startDate: '2025-02-01',
            endDate: '2025-02-14',
          },
        ],
      });
      mockJiraClient.getSprint.mockResolvedValue({
        id: 10,
        self: '',
        state: 'active',
        name: 'Sprint Alpha',
        startDate: '2025-02-01',
        endDate: '2025-02-14',
        goal: 'Goal A',
        originBoardId: 5,
        completeDate: null,
      });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.sprint_id).toBe(10);
        expect(result.data.name).toBe('Sprint Alpha');
        expect(result.data.origin_board_id).toBe(5);
      }
      expect(mockJiraClient.listSprintsForBoard).toHaveBeenCalledWith(5);
      expect(mockJiraClient.getSprint).toHaveBeenCalledWith(10);
    });

    it('returns SPRINT_NOT_FOUND when no sprint matches name', async () => {
      const input = { sprint_name: 'Nonexistent Sprint', board_id: 5 };
      mockJiraClient.listSprintsForBoard.mockResolvedValue({ values: [] });

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_FOUND');
        expect(result.error.message).toContain('Nonexistent Sprint');
      }
      expect(mockJiraClient.getSprint).not.toHaveBeenCalled();
    });

    it('uses first match when multiple exact name matches', async () => {
      const input = { sprint_name: 'Sprint 1', board_id: 1 };
      mockJiraClient.listSprintsForBoard.mockResolvedValue({
        values: [
          { id: 101, self: '', state: 'closed', name: 'Sprint 1', startDate: null, endDate: null },
          { id: 102, self: '', state: 'active', name: 'Sprint 1', startDate: null, endDate: null },
        ],
      });
      mockJiraClient.getSprint.mockResolvedValue({
        id: 101,
        self: '',
        state: 'closed',
        name: 'Sprint 1',
        startDate: null,
        endDate: null,
        originBoardId: 1,
        goal: null,
        completeDate: '2025-01-01T00:00:00.000Z',
      });

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.sprint_id).toBe(101);
      }
      expect(mockJiraClient.getSprint).toHaveBeenCalledWith(101);
    });

    it('validation error when sprint_name provided without board_id', async () => {
      const result = await handler({ sprint_name: 'Sprint 1' });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
      expect(mockJiraClient.listSprintsForBoard).not.toHaveBeenCalled();
    });

    it('validation error when both sprint_id and (sprint_name + board_id) provided', async () => {
      const result = await handler({
        sprint_id: 1,
        sprint_name: 'Sprint 1',
        board_id: 1,
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('error handling', () => {
    it('normalizes 401 to JIRA_AUTHENTICATION_ERROR', async () => {
      mockJiraClient.getSprint.mockRejectedValue({
        statusCode: 401,
        message: 'Unauthorized',
      });

      const result = await handler({ sprint_id: 1 });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_AUTHENTICATION_ERROR');
      }
    });

    it('normalizes 403 to JIRA_ACCESS_DENIED', async () => {
      mockJiraClient.getSprint.mockRejectedValue({
        statusCode: 403,
        message: 'Forbidden',
      });

      const result = await handler({ sprint_id: 1 });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
      }
    });
  });
});
