import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { EventLogger } from '@/core/events/logger.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import type { Command } from '@/core/execution/command.js';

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

describe('EventLogger', () => {
  let eventLogger: EventLogger;
  let mockEventRepository: {
    insertEvent: MockedFunction<typeof EventRepository.prototype.insertEvent>;
    updateEvent: MockedFunction<typeof EventRepository.prototype.updateEvent>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Event Repository
    mockEventRepository = {
      insertEvent: vi.fn(),
      updateEvent: vi.fn(),
    };

    (EventRepository as unknown as MockedFunction<typeof EventRepository>).mockImplementation(
      () => mockEventRepository as unknown as EventRepository
    );

    eventLogger = new EventLogger(mockEventRepository as unknown as EventRepository);
  });

  describe('logPreEvent', () => {
    it('should log PRE-event with CREATE operation (empty before_state)', async () => {
      // Arrange
      const command: Command = {
        toolName: 'create_issue',
        operation: 'CREATE',
        issueKeys: [],
        args: { project_key: 'TEST', issue_type: 'Story', summary: 'Test' },
      };
      const beforeState = {};
      const correlationId = 'test-correlation-123';
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      const result = await eventLogger.logPreEvent(command, beforeState, correlationId);

      // Assert
      expect(result).toBe(mockEventId);
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          correlation_id: correlationId,
          tool_name: 'create_issue',
          issue_keys: [],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
        }),
        undefined
      );
    });

    it('should log PRE-event with UPDATE operation (non-empty before_state)', async () => {
      // Arrange
      const command: Command = {
        toolName: 'transition_issue',
        operation: 'TRANSITION',
        issueKeys: ['BMAD-132'],
        args: { issue_key: 'BMAD-132', target_status: 'In Progress' },
      };
      const beforeState = {
        issue_key: 'BMAD-132',
        status: 'To Do',
      };
      const correlationId = 'test-correlation-456';
      const mockEventId = '660e8400-e29b-41d4-a716-446655440001';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      const result = await eventLogger.logPreEvent(command, beforeState, correlationId);

      // Assert
      expect(result).toBe(mockEventId);
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          correlation_id: correlationId,
          tool_name: 'transition_issue',
          issue_keys: ['BMAD-132'],
          operation: 'TRANSITION',
          before_state: beforeState,
          after_state: {},
          status: 'SUCCESS',
        }),
        undefined
      );
    });

    it('should generate correlation ID if not provided', async () => {
      // Arrange
      const command: Command = {
        toolName: 'create_issue',
        operation: 'CREATE',
        issueKeys: [],
        args: {},
      };
      const beforeState = {};
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      const result = await eventLogger.logPreEvent(command, beforeState);

      // Assert
      expect(result).toBe(mockEventId);
      expect(mockEventRepository.insertEvent).toHaveBeenCalled();
      const callArgs = mockEventRepository.insertEvent.mock.calls[0][0];
      expect(callArgs.correlation_id).toBeDefined();
      expect(typeof callArgs.correlation_id).toBe('string');
      expect(callArgs.correlation_id.length).toBeGreaterThan(0);
    });

    it('should extract issue_keys from command', async () => {
      // Arrange
      const command: Command = {
        toolName: 'delete_issue',
        operation: 'DELETE',
        issueKeys: ['BMAD-132', 'BMAD-133'],
        args: { issue_key: 'BMAD-132' },
      };
      const beforeState = {};
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      await eventLogger.logPreEvent(command, beforeState);

      // Assert
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          issue_keys: ['BMAD-132', 'BMAD-133'],
        }),
        undefined
      );
    });

    it('should handle event logging failures separately (log error but throw)', async () => {
      // Arrange
      const command: Command = {
        toolName: 'create_issue',
        operation: 'CREATE',
        issueKeys: [],
        args: {},
      };
      const beforeState = {};

      mockEventRepository.insertEvent.mockRejectedValue(new Error('Database connection failed'));

      // Act & Assert
      await expect(eventLogger.logPreEvent(command, beforeState)).rejects.toThrow();
    });
  });

  describe('logPostEvent', () => {
    it('should log POST-event with successful operation (status=SUCCESS)', async () => {
      // Arrange
      const eventId = '550e8400-e29b-41d4-a716-446655440000';
      const result = {
        success: true,
        data: { issue_key: 'BMAD-132' },
      };
      const afterState = {
        issue_key: 'BMAD-132',
        status: 'To Do',
      };

      mockEventRepository.updateEvent.mockResolvedValue(undefined);

      // Act
      await eventLogger.logPostEvent(eventId, result, afterState);

      // Assert
      expect(mockEventRepository.updateEvent).toHaveBeenCalledWith(
        eventId,
        {
          after_state: afterState,
          status: 'SUCCESS',
        },
        undefined
      );
    });

    it('should log POST-event with failed operation (status=FAILED, error in after_state)', async () => {
      // Arrange
      const eventId = '550e8400-e29b-41d4-a716-446655440000';
      const result = {
        success: false,
        error: {
          code: 'ISSUE_NOT_FOUND',
          message: 'Issue BMAD-999 does not exist',
        },
      };
      const afterState = {};

      mockEventRepository.updateEvent.mockResolvedValue(undefined);

      // Act
      await eventLogger.logPostEvent(eventId, result, afterState);

      // Assert
      expect(mockEventRepository.updateEvent).toHaveBeenCalledWith(
        eventId,
        {
          after_state: {
            ...afterState,
            error: result.error,
          },
          status: 'FAILED',
        },
        undefined
      );
    });

    it('should handle event logging failure without throwing', async () => {
      // Arrange
      const eventId = '550e8400-e29b-41d4-a716-446655440000';
      const result = {
        success: true,
        data: {},
      };
      const afterState = {};

      mockEventRepository.updateEvent.mockRejectedValue(new Error('Database error'));

      // Act - Should not throw
      await eventLogger.logPostEvent(eventId, result, afterState);

      // Assert - Error was logged but operation continued
      expect(mockEventRepository.updateEvent).toHaveBeenCalled();
    });
  });

  describe('operation type extraction', () => {
    it('should handle CREATE operation', async () => {
      // Arrange
      const command: Command = {
        toolName: 'create_issue',
        operation: 'CREATE',
        issueKeys: [],
        args: {},
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      await eventLogger.logPreEvent(command, {});

      // Assert
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'CREATE',
        }),
        undefined
      );
    });

    it('should handle TRANSITION operation', async () => {
      // Arrange
      const command: Command = {
        toolName: 'transition_issue',
        operation: 'TRANSITION',
        issueKeys: ['BMAD-132'],
        args: {},
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      await eventLogger.logPreEvent(command, {});

      // Assert
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'TRANSITION',
        }),
        undefined
      );
    });

    it('should handle ASSIGN_SPRINT operation', async () => {
      // Arrange
      const command: Command = {
        toolName: 'assign_to_sprint',
        operation: 'ASSIGN_SPRINT',
        issueKeys: ['BMAD-132'],
        args: {},
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';

      mockEventRepository.insertEvent.mockResolvedValue(mockEventId);

      // Act
      await eventLogger.logPreEvent(command, {});

      // Assert
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'ASSIGN_SPRINT',
        }),
        undefined
      );
    });
  });
});
