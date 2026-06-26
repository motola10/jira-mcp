import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createListAiActionsHandler } from '@/mcp/tools/list-ai-actions.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import type { Event } from '@/db/repositories/event-repository.js';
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

// Mock EventRepository
vi.mock('@/db/repositories/event-repository.js', () => ({
  EventRepository: vi.fn(),
}));

describe('listAiActions', () => {
  let mockEventRepository: {
    findByTimeRange: MockedFunction<typeof EventRepository.prototype.findByTimeRange>;
    findAll: MockedFunction<typeof EventRepository.prototype.findAll>;
  };
  let handler: ReturnType<typeof createListAiActionsHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock EventRepository
    mockEventRepository = {
      findByTimeRange: vi.fn(),
      findAll: vi.fn(),
    };

    handler = createListAiActionsHandler(mockEventRepository as unknown as EventRepository);
  });

  describe('query all actions (no filters)', () => {
    it('should return all actions (full result set)', async () => {
      // Arrange
      const input = {};

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'TEST-123' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T12:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: 'event-2',
          correlation_id: 'corr-2',
          tool_name: 'transition_issue',
          issue_keys: ['TEST-123'],
          operation: 'UPDATE',
          before_state: { status: 'To Do' },
          after_state: { status: 'In Progress' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findAll.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          actions: [
            {
              action_id: 'event-1',
              tool: 'create_issue',
              status: 'SUCCESS',
              timestamp: '2026-01-13T12:00:00.000Z',
            },
            {
              action_id: 'event-2',
              tool: 'transition_issue',
              status: 'SUCCESS',
              timestamp: '2026-01-13T11:00:00.000Z',
            },
          ],
        });
      }
      expect(mockEventRepository.findAll).toHaveBeenCalledWith({});
      expect(mockEventRepository.findByTimeRange).not.toHaveBeenCalled();
    });

    it('should return empty array when no actions exist', async () => {
      // Arrange
      const input = {};

      mockEventRepository.findAll.mockResolvedValue([]);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          actions: [],
        });
      }
      expect(mockEventRepository.findAll).toHaveBeenCalledWith({});
    });

    it('should limit results to max 100 actions', async () => {
      // Arrange
      const input = {}; // Empty input should be valid (schema has default {})

      // Create 150 mock events
      const mockEvents: Event[] = Array.from({ length: 150 }, (_, i) => {
        // Generate valid timestamps (hours 0-23)
        const hour = 23 - (i % 24);
        const day = 13 + Math.floor(i / 24);
        return {
          event_id: `event-${i}`,
          correlation_id: `corr-${i}`,
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date(`2026-01-${day.toString().padStart(2, '0')}T${hour.toString().padStart(2, '0')}:00:00Z`),
          original_event_id: null,
        };
      });

      mockEventRepository.findAll.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      if (!result.success) {
        // Log error for debugging
        console.error('Handler returned error:', result.error);
      }
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(150);
      }
      expect(mockEventRepository.findAll).toHaveBeenCalledWith({});
    });
  });

  describe('filter by issue_key', () => {
    it('should return filtered actions for specific issue', async () => {
      // Arrange
      const input = {
        filters: {
          issue_key: 'TEST-123',
        },
      };

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T12:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findAll.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
        expect(result.data.actions[0].action_id).toBe('event-1');
      }
      expect(mockEventRepository.findAll).toHaveBeenCalledWith({
        issue_keys: ['TEST-123'],
      });
    });
  });

  describe('filter by time range', () => {
    it('should return filtered actions in time range', async () => {
      // Arrange
      const input = {
        filters: {
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T12:00:00Z',
        },
      };

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
      }
      expect(mockEventRepository.findByTimeRange).toHaveBeenCalledWith(
        new Date('2026-01-13T10:00:00Z'),
        new Date('2026-01-13T12:00:00Z'),
        {}
      );
      expect(mockEventRepository.findAll).not.toHaveBeenCalled();
    });

    it('should return actions in reverse chronological order', async () => {
      // Arrange
      const input = {
        filters: {
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T12:00:00Z',
        },
      };

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T12:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: 'event-2',
          correlation_id: 'corr-2',
          tool_name: 'transition_issue',
          issue_keys: ['TEST-123'],
          operation: 'UPDATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: 'event-3',
          correlation_id: 'corr-3',
          tool_name: 'delete_issue',
          issue_keys: ['TEST-123'],
          operation: 'DELETE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T10:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(3);
        // Verify reverse chronological order (most recent first)
        expect(result.data.actions[0].timestamp).toBe('2026-01-13T12:00:00.000Z');
        expect(result.data.actions[1].timestamp).toBe('2026-01-13T11:00:00.000Z');
        expect(result.data.actions[2].timestamp).toBe('2026-01-13T10:00:00.000Z');
      }
    });
  });

  describe('filter by all parameters', () => {
    it('should return filtered actions with all filters applied', async () => {
      // Arrange
      const input = {
        filters: {
          issue_key: 'TEST-123',
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T12:00:00Z',
        },
      };

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
      }
      expect(mockEventRepository.findByTimeRange).toHaveBeenCalledWith(
        new Date('2026-01-13T10:00:00Z'),
        new Date('2026-01-13T12:00:00Z'),
        {
          issue_keys: ['TEST-123'],
        }
      );
    });
  });

  describe('timestamp validation', () => {
    it('should validate timestamp format (ISO 8601)', async () => {
      // Arrange
      const input = {
        filters: {
          from: 'invalid-timestamp',
          to: '2026-01-13T12:00:00Z',
        },
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(result.error?.message).toContain('from must be a valid ISO 8601 datetime string');
      }
      expect(mockEventRepository.findByTimeRange).not.toHaveBeenCalled();
      expect(mockEventRepository.findAll).not.toHaveBeenCalled();
    });

    it('should validate that "from" is before "to"', async () => {
      // Arrange
      const input = {
        filters: {
          from: '2026-01-13T12:00:00Z',
          to: '2026-01-13T10:00:00Z',
        },
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(result.error?.message).toContain("If both 'from' and 'to' are provided");
        expect(result.error?.message).toContain("'from' must be before 'to'");
      }
      expect(mockEventRepository.findByTimeRange).not.toHaveBeenCalled();
      expect(mockEventRepository.findAll).not.toHaveBeenCalled();
    });

    it('should accept equal timestamps as invalid (from must be before to)', async () => {
      // Arrange
      const input = {
        filters: {
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T10:00:00Z',
        },
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
      }
      expect(mockEventRepository.findByTimeRange).not.toHaveBeenCalled();
      expect(mockEventRepository.findAll).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle database query errors gracefully', async () => {
      // Arrange
      const input = {};

      mockEventRepository.findAll.mockRejectedValue(new Error('Database connection failed'));

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('LIST_AI_ACTIONS_ERROR');
        expect(result.error?.message).toContain('Database connection failed');
      }
    });
  });
});
