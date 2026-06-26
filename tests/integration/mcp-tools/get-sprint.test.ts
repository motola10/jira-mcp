/**
 * Integration tests for get_sprint MCP tool
 *
 * Covers get_sprint by sprint_id and by sprint_name + board_id with stubbed Jira Agile API.
 * Regression for validate_sprint, assign_to_sprint, list_issues is covered by existing
 * integration tests and by mcp-test/test-story-10.5.js (real server).
 */

import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createGetSprintHandler } from '@/mcp/tools/get-sprint.js';
import type { JiraClient } from '@/jira/client/client.js';
import type { AgileSprintResponse } from '@/jira/client/types.js';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('get_sprint integration', () => {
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

  describe('by sprint_id', () => {
    it('returns full metadata (name, state, dates, goal, origin_board_id)', async () => {
      const agileSprint: AgileSprintResponse = {
        id: 42,
        self: 'https://example.com/rest/agile/1.0/sprint/42',
        state: 'active',
        name: 'Sprint 2',
        startDate: '2025-01-01T00:00:00.000Z',
        endDate: '2025-01-14T23:59:59.000Z',
        goal: 'Ship feature X',
        originBoardId: 1,
        completeDate: null,
      };
      mockJiraClient.getSprint.mockResolvedValue(agileSprint);

      const result = await handler({ sprint_id: 42 });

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
    });

    it('closed sprint includes complete_date', async () => {
      mockJiraClient.getSprint.mockResolvedValue({
        id: 10,
        self: '',
        state: 'closed',
        name: 'Sprint 1',
        startDate: '2024-12-01',
        endDate: '2024-12-14',
        completeDate: '2024-12-14T18:00:00.000Z',
        originBoardId: 1,
        goal: 'Done',
      });

      const result = await handler({ sprint_id: 10 });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.state).toBe('closed');
        expect(result.data.complete_date).toBe('2024-12-14T18:00:00.000Z');
      }
    });

    it('404 returns SPRINT_NOT_FOUND', async () => {
      mockJiraClient.getSprint.mockRejectedValue({ statusCode: 404, message: 'Not Found' });

      const result = await handler({ sprint_id: 99999 });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_FOUND');
      }
    });
  });

  describe('by sprint_name + board_id', () => {
    it('resolves name and returns metadata', async () => {
      mockJiraClient.listSprintsForBoard.mockResolvedValue({
        values: [
          {
            id: 20,
            self: '',
            state: 'active',
            name: 'Sprint Alpha',
            startDate: '2025-02-01',
            endDate: '2025-02-14',
          },
        ],
      });
      mockJiraClient.getSprint.mockResolvedValue({
        id: 20,
        self: '',
        state: 'active',
        name: 'Sprint Alpha',
        startDate: '2025-02-01',
        endDate: '2025-02-14',
        goal: 'Goal A',
        originBoardId: 5,
        completeDate: null,
      });

      const result = await handler({ sprint_name: 'Sprint Alpha', board_id: 5 });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.sprint_id).toBe(20);
        expect(result.data.name).toBe('Sprint Alpha');
      }
      expect(mockJiraClient.listSprintsForBoard).toHaveBeenCalledWith(5);
      expect(mockJiraClient.getSprint).toHaveBeenCalledWith(20);
    });

    it('no match returns SPRINT_NOT_FOUND', async () => {
      mockJiraClient.listSprintsForBoard.mockResolvedValue({ values: [] });

      const result = await handler({ sprint_name: 'Nonexistent', board_id: 1 });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('SPRINT_NOT_FOUND');
      }
      expect(mockJiraClient.getSprint).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it('exactly one of sprint_id or (sprint_name + board_id) required', async () => {
      const result = await handler({});
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');

      const result2 = await handler({ sprint_name: 'Sprint 1' });
      expect(result2.success).toBe(false);
      if (!result2.success) expect(result2.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
