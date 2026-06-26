import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { IdempotencyManager } from '@/core/idempotency/manager.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import type { Event } from '@/db/repositories/event-repository.js';

// Mock Event Repository
vi.mock('@/db/repositories/event-repository.js', () => ({
  EventRepository: vi.fn(),
}));

// Mock logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('IdempotencyManager', () => {
  let idempotencyManager: IdempotencyManager;
  let mockEventRepository: {
    findByCorrelationId: MockedFunction<typeof EventRepository.prototype.findByCorrelationId>;
  };

  beforeEach(() => {
    // Create mock Event Repository
    mockEventRepository = {
      findByCorrelationId: vi.fn(),
    };

    // Create IdempotencyManager with mocked EventRepository
    idempotencyManager = new IdempotencyManager(mockEventRepository as unknown as EventRepository);
  });

  describe('checkIdempotency', () => {
    it('should return cached result for SUCCESS events', async () => {
      // Arrange
      const correlationId = 'req-123';
      const mockEvent: Event = {
        event_id: 'event-456',
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-132',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockEventRepository.findByCorrelationId.mockResolvedValue(mockEvent);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      expect(result?.data).toEqual({
        issue_key: 'BMAD-132',
      });
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });

    it('should return null for FAILED events (allows retry)', async () => {
      // Arrange
      const correlationId = 'req-456';
      const mockEvent: Event = {
        event_id: 'event-789',
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: [],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid input',
          },
        },
        status: 'FAILED',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockEventRepository.findByCorrelationId.mockResolvedValue(mockEvent);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).toBeNull();
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });

    it('should return null when no event found', async () => {
      // Arrange
      const correlationId = 'req-789';
      mockEventRepository.findByCorrelationId.mockResolvedValue(null);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).toBeNull();
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });

    it('should return null for ROLLED_BACK events (allows retry)', async () => {
      // Arrange
      const correlationId = 'req-999';
      const mockEvent: Event = {
        event_id: 'event-111',
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: ['BMAD-133'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-133',
        },
        status: 'ROLLED_BACK',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockEventRepository.findByCorrelationId.mockResolvedValue(mockEvent);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).toBeNull();
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });

    it('should return null and log warning if database query fails (fail open)', async () => {
      // Arrange
      const correlationId = 'req-error';
      const dbError = new Error('Database connection failed');
      mockEventRepository.findByCorrelationId.mockRejectedValue(dbError);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).toBeNull();
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });

    it('should extract result data from after_state for successful operations', async () => {
      // Arrange
      const correlationId = 'req-complex';
      const mockEvent: Event = {
        event_id: 'event-complex',
        correlation_id: correlationId,
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-134'],
        operation: 'TRANSITION',
        before_state: {
          issue_key: 'BMAD-134',
          status: 'To Do',
        },
        after_state: {
          issue_key: 'BMAD-134',
          status: 'In Progress',
          transitioned: true,
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockEventRepository.findByCorrelationId.mockResolvedValue(mockEvent);

      // Act
      const result = await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      expect(result?.data).toEqual({
        issue_key: 'BMAD-134',
        status: 'In Progress',
        transitioned: true,
      });
    });

    it('should use EventRepository.findByCorrelationId for database lookup', async () => {
      // Arrange
      const correlationId = 'req-lookup';
      mockEventRepository.findByCorrelationId.mockResolvedValue(null);

      // Act
      await idempotencyManager.checkIdempotency(correlationId);

      // Assert
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledWith(correlationId);
      expect(mockEventRepository.findByCorrelationId).toHaveBeenCalledTimes(1);
    });
  });
});
