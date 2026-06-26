import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createTransitionIssuesHandler } from '@/mcp/tools/transition-issues.js';
import { JiraClient } from '@/jira/client/client.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { TransitionMapperError } from '@/jira/transitions/types.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { TRANSITION_ISSUES_BATCH_LIMIT } from '@/mcp/schemas/transition-issues.schema.js';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('transitionIssues', () => {
  let mockJiraClient: JiraClient;
  let mockTransitionMapper: TransitionMapper;
  let handler: ReturnType<typeof createTransitionIssuesHandler>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;
    mockTransitionMapper = {
      resolveTransition: vi.fn(),
    } as unknown as TransitionMapper;
    handler = createTransitionIssuesHandler(mockJiraClient, mockTransitionMapper);
  });

  describe('multiple issues all succeed', () => {
    it('should transition all issues and return results per key', async () => {
      const input = {
        issue_keys: ['PROJ-1', 'PROJ-2'],
        target_status: 'In Progress',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>)
        .mockResolvedValueOnce(21)
        .mockResolvedValueOnce(21);
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as { results: Record<string, unknown> };
        expect(data.results['PROJ-1']).toEqual({ transitioned: true, status: 'In Progress' });
        expect(data.results['PROJ-2']).toEqual({ transitioned: true, status: 'In Progress' });
      }
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledWith('PROJ-1', 'In Progress');
      expect(mockTransitionMapper.resolveTransition).toHaveBeenCalledWith('PROJ-2', 'In Progress');
      expect(mockJiraClient.request).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.request).toHaveBeenNthCalledWith(1, 'POST', 'issue/PROJ-1/transitions', {
        transition: { id: 21 },
      });
      expect(mockJiraClient.request).toHaveBeenNthCalledWith(2, 'POST', 'issue/PROJ-2/transitions', {
        transition: { id: 21 },
      });
    });
  });

  describe('partial success', () => {
    it('should return success with mixed transitioned and error per issue', async () => {
      const input = {
        issue_keys: ['PROJ-1', 'PROJ-2'],
        target_status: 'Done',
      };

      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>)
        .mockResolvedValueOnce(31)
        .mockRejectedValueOnce(new TransitionMapperError('No valid transition from current state'));
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as { results: Record<string, unknown> };
        expect(data.results['PROJ-1']).toEqual({ transitioned: true, status: 'Done' });
        expect(data.results['PROJ-2']).toMatchObject({
          error: { code: 'TRANSITION_MAPPER_ERROR' },
        });
      }
      expect(mockJiraClient.request).toHaveBeenCalledTimes(1);
    });
  });

  describe('batch size limit', () => {
    it('should return validation error when issue_keys exceeds limit', async () => {
      const keys = Array.from(
        { length: TRANSITION_ISSUES_BATCH_LIMIT + 1 },
        (_, i) => `PROJ-${i + 1}`
      );
      const input = { issue_keys: keys, target_status: 'In Progress' };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain(String(TRANSITION_ISSUES_BATCH_LIMIT));
      }
      expect(mockTransitionMapper.resolveTransition).not.toHaveBeenCalled();
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });

  describe('invalid key format', () => {
    it('should reject invalid issue key format', async () => {
      const input = {
        issue_keys: ['bad-key', 'PROJ-1'],
        target_status: 'In Progress',
      };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
      expect(mockTransitionMapper.resolveTransition).not.toHaveBeenCalled();
    });

    it('should reject missing target_status', async () => {
      const input = { issue_keys: ['PROJ-1'] };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('Jira API errors', () => {
    it('should store per-issue error on 404', async () => {
      const input = { issue_keys: ['PROJ-1'], target_status: 'In Progress' };
      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue({
        statusCode: 404,
        message: 'Not found',
      } as JiraApiError);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as { results: Record<string, unknown> };
        expect(data.results['PROJ-1']).toMatchObject({
          error: { code: 'JIRA_ISSUE_NOT_FOUND' },
        });
      }
    });
  });

  describe('correlation_id', () => {
    it('should accept optional correlation_id (handler does not use it; engine does)', async () => {
      const input = {
        issue_keys: ['PROJ-1'],
        target_status: 'In Progress',
        correlation_id: 'corr-abc',
      };
      (mockTransitionMapper.resolveTransition as MockedFunction<typeof mockTransitionMapper.resolveTransition>).mockResolvedValue(21);
      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.data as { results: Record<string, unknown> }).results['PROJ-1']).toEqual({
          transitioned: true,
          status: 'In Progress',
        });
      }
    });
  });
});
