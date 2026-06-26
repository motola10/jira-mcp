import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { RollbackEngine } from '@/core/rollback/engine.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { EligibilityValidator } from '@/core/rollback/eligibility.js';
import { Compensator } from '@/core/rollback/compensator.js';
import type { Event } from '@/db/repositories/event-repository.js';
import type { ToolResult } from '@/types/mcp.js';

// Mock Event Repository
vi.mock('@/db/repositories/event-repository.js', () => ({
  EventRepository: vi.fn(),
}));

// Mock Execution Engine
vi.mock('@/core/execution/engine.js', () => ({
  ExecutionEngine: vi.fn(),
}));

// Mock Eligibility Validator
vi.mock('@/core/rollback/eligibility.js', () => ({
  EligibilityValidator: vi.fn(),
}));

// Mock Compensator
vi.mock('@/core/rollback/compensator.js', () => ({
  Compensator: vi.fn(),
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

describe('RollbackEngine', () => {
  let rollbackEngine: RollbackEngine;
  let mockEventRepository: {
    findById: MockedFunction<typeof EventRepository.prototype.findById>;
    findRollbackByOriginalEventId: MockedFunction<
      typeof EventRepository.prototype.findRollbackByOriginalEventId
    >;
    insertEvent: MockedFunction<typeof EventRepository.prototype.insertEvent>;
    findByTimeRange: MockedFunction<typeof EventRepository.prototype.findByTimeRange>;
  };
  let mockExecutionEngine: {
    executeTool: MockedFunction<typeof ExecutionEngine.prototype.executeTool>;
  };
  let mockEligibilityValidator: {
    validateEligibility: MockedFunction<typeof EligibilityValidator.prototype.validateEligibility>;
  };
  let mockCompensator: {
    generateCompensatingCommand: MockedFunction<typeof Compensator.prototype.generateCompensatingCommand>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Event Repository
    mockEventRepository = {
      findById: vi.fn(),
      findRollbackByOriginalEventId: vi.fn(),
      insertEvent: vi.fn(),
      findByTimeRange: vi.fn(),
    };

    // Create mock Execution Engine
    mockExecutionEngine = {
      executeTool: vi.fn(),
    };

    // Create mock Eligibility Validator
    mockEligibilityValidator = {
      validateEligibility: vi.fn(),
    };

    // Create mock Compensator
    mockCompensator = {
      generateCompensatingCommand: vi.fn(),
    };

    (EventRepository as unknown as MockedFunction<typeof EventRepository>).mockImplementation(
      () => mockEventRepository as unknown as EventRepository
    );

    (ExecutionEngine as unknown as MockedFunction<typeof ExecutionEngine>).mockImplementation(
      () => mockExecutionEngine as unknown as ExecutionEngine
    );

    (EligibilityValidator as unknown as MockedFunction<typeof EligibilityValidator>).mockImplementation(
      () => mockEligibilityValidator as unknown as EligibilityValidator
    );

    (Compensator as unknown as MockedFunction<typeof Compensator>).mockImplementation(
      () => mockCompensator as unknown as Compensator
    );

    // Create RollbackEngine with mocked dependencies
    rollbackEngine = new RollbackEngine(
      mockEventRepository as unknown as EventRepository,
      mockExecutionEngine as unknown as ExecutionEngine,
      mockEligibilityValidator as unknown as EligibilityValidator,
      mockCompensator as unknown as Compensator
    );
  });

  describe('rollbackAction', () => {
    it('should rollback action with valid action_id and return success', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      const mockEvent: Event = {
        event_id: actionId,
        correlation_id: 'corr-123',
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

      const mockCompensatingCommand = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: {
          issue_key: 'BMAD-132',
        },
      };

      const mockToolResult: ToolResult = {
        success: true,
        data: { deleted: true },
      };

      mockEventRepository.findById.mockResolvedValue(mockEvent);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      mockEligibilityValidator.validateEligibility.mockResolvedValue({ eligible: true });
      mockCompensator.generateCompensatingCommand.mockReturnValue(mockCompensatingCommand);
      mockExecutionEngine.executeTool.mockResolvedValue(mockToolResult);
      mockEventRepository.insertEvent.mockResolvedValue('rollback-event-id');

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(true);
      expect(result.error).toBeUndefined();
      expect(mockEventRepository.findById).toHaveBeenCalledWith(actionId);
      expect(mockEventRepository.findRollbackByOriginalEventId).toHaveBeenCalledWith(actionId);
      expect(mockEligibilityValidator.validateEligibility).toHaveBeenCalledWith(mockEvent);
      expect(mockCompensator.generateCompensatingCommand).toHaveBeenCalledWith(mockEvent);
      expect(mockExecutionEngine.executeTool).toHaveBeenCalledWith(
        'delete_issue',
        { issue_key: 'BMAD-132' },
        `rollback-${actionId}`
      );
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'ROLLBACK',
          original_event_id: actionId,
          status: 'SUCCESS',
        })
      );
    });

    it('should return error for invalid UUID format', async () => {
      // Arrange
      const invalidActionId = 'not-a-uuid';

      // Act
      const result = await rollbackEngine.rollbackAction(invalidActionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toContain('Invalid action ID format');
      expect(mockEventRepository.findById).not.toHaveBeenCalled();
    });

    it('should return error for non-existent action_id', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      mockEventRepository.findById.mockResolvedValue(null);

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toContain('not found');
      expect(mockEventRepository.findById).toHaveBeenCalledWith(actionId);
    });

    it('should return error for failed event (cannot rollback failed operations)', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      const mockEvent: Event = {
        event_id: actionId,
        correlation_id: 'corr-123',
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

      mockEventRepository.findById.mockResolvedValue(mockEvent);

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toContain('Cannot rollback action with status');
      expect(mockEventRepository.findById).toHaveBeenCalledWith(actionId);
      expect(mockEventRepository.findRollbackByOriginalEventId).not.toHaveBeenCalled();
    });

    it('should return error for already rolled back event', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      const mockEvent: Event = {
        event_id: actionId,
        correlation_id: 'corr-123',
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

      const mockRollbackEvent: Event = {
        event_id: 'rollback-event-id',
        correlation_id: 'rollback-correlation-id',
        tool_name: 'rollback_action',
        issue_keys: ['BMAD-132'],
        operation: 'ROLLBACK',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: actionId,
      };

      mockEventRepository.findById.mockResolvedValue(mockEvent);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(mockRollbackEvent);

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toContain('already been rolled back');
      expect(mockEventRepository.findById).toHaveBeenCalledWith(actionId);
      expect(mockEventRepository.findRollbackByOriginalEventId).toHaveBeenCalledWith(actionId);
    });

    it('should return error when eligibility validation fails', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      const mockEvent: Event = {
        event_id: actionId,
        correlation_id: 'corr-123',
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

      mockEventRepository.findById.mockResolvedValue(mockEvent);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      mockEligibilityValidator.validateEligibility.mockResolvedValue({
        eligible: false,
        error: 'Issue no longer exists',
      });

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toBe('Issue no longer exists');
      expect(mockEligibilityValidator.validateEligibility).toHaveBeenCalledWith(mockEvent);
      expect(mockCompensator.generateCompensatingCommand).not.toHaveBeenCalled();
    });

    it('should return error when compensating command execution fails', async () => {
      // Arrange
      const actionId = '123e4567-e89b-12d3-a456-426614174000';
      const mockEvent: Event = {
        event_id: actionId,
        correlation_id: 'corr-123',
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

      const mockCompensatingCommand = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: {
          issue_key: 'BMAD-132',
        },
      };

      const mockToolResult: ToolResult = {
        success: false,
        error: {
          code: 'DELETE_ERROR',
          message: 'Failed to delete issue',
        },
      };

      mockEventRepository.findById.mockResolvedValue(mockEvent);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      mockEligibilityValidator.validateEligibility.mockResolvedValue({ eligible: true });
      mockCompensator.generateCompensatingCommand.mockReturnValue(mockCompensatingCommand);
      mockExecutionEngine.executeTool.mockResolvedValue(mockToolResult);
      mockEventRepository.insertEvent.mockResolvedValue('rollback-event-id');

      // Act
      const result = await rollbackEngine.rollbackAction(actionId);

      // Assert
      expect(result.rolled_back).toBe(false);
      expect(result.error).toBe('Failed to delete issue');
      expect(mockEventRepository.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'ROLLBACK',
          original_event_id: actionId,
          status: 'FAILED',
        })
      );
    });
  });

  describe('rollbackBatch', () => {
    it('should rollback multiple events in time range and return correct count', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const eventId1 = '123e4567-e89b-12d3-a456-426614174000';
      const eventId2 = '223e4567-e89b-12d3-a456-426614174001';

      const mockEvents: Event[] = [
        {
          event_id: eventId1,
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: eventId2,
          correlation_id: 'corr-2',
          tool_name: 'transition_issue',
          issue_keys: ['BMAD-133'],
          operation: 'TRANSITION',
          before_state: { status: 'To Do' },
          after_state: { status: 'In Progress' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T10:30:00Z'),
          original_event_id: null,
        },
      ];

      const mockCompensatingCommand1 = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: { issue_key: 'BMAD-132' },
      };

      const mockCompensatingCommand2 = {
        toolName: 'transition_issue',
        operation: 'TRANSITION' as const,
        issueKeys: ['BMAD-133'],
        args: { issue_key: 'BMAD-133', status: 'To Do' },
      };

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      // Mock findRollbackByOriginalEventId to return null for both events (not already rolled back)
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      // Mock findById to return the correct event for each event_id (called by rollbackAction)
      mockEventRepository.findById
        .mockResolvedValueOnce(mockEvents[0]) // For eventId1
        .mockResolvedValueOnce(mockEvents[1]); // For eventId2
      // Mock eligibility validator (called by rollbackBatch for each event, then by rollbackAction)
      mockEligibilityValidator.validateEligibility
        .mockResolvedValueOnce({ eligible: true }) // For rollbackBatch check on eventId1
        .mockResolvedValueOnce({ eligible: true }) // For rollbackAction on eventId1
        .mockResolvedValueOnce({ eligible: true }) // For rollbackBatch check on eventId2
        .mockResolvedValueOnce({ eligible: true }); // For rollbackAction on eventId2
      // Mock compensator (called by rollbackAction for each event)
      mockCompensator.generateCompensatingCommand
        .mockReturnValueOnce(mockCompensatingCommand1)
        .mockReturnValueOnce(mockCompensatingCommand2);
      // Mock execution engine (called by rollbackAction for each event)
      mockExecutionEngine.executeTool
        .mockResolvedValueOnce({ success: true, data: { deleted: true } })
        .mockResolvedValueOnce({ success: true, data: { transitioned: true } });
      // Mock insertEvent (called by rollbackAction for each event)
      mockEventRepository.insertEvent
        .mockResolvedValueOnce('rollback-event-1')
        .mockResolvedValueOnce('rollback-event-2');

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(2);
      expect(result.errors).toBeUndefined();
      expect(mockEventRepository.findByTimeRange).toHaveBeenCalledWith(from, to, {
        status: 'SUCCESS',
      });
      expect(mockEventRepository.findById).toHaveBeenCalledWith(eventId1);
      expect(mockEventRepository.findById).toHaveBeenCalledWith(eventId2);
    });

    it('should process events in reverse chronological order', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const eventId1 = '123e4567-e89b-12d3-a456-426614174000';
      const eventId2 = '223e4567-e89b-12d3-a456-426614174001';

      const mockEvents: Event[] = [
        {
          event_id: eventId1,
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'), // More recent
          original_event_id: null,
        },
        {
          event_id: eventId2,
          correlation_id: 'corr-2',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-133'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-133' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T10:30:00Z'), // Less recent
          original_event_id: null,
        },
      ];

      const mockCompensatingCommand = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: { issue_key: 'BMAD-132' },
      };

      const processedEventIds: string[] = [];

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      mockEligibilityValidator.validateEligibility.mockResolvedValue({ eligible: true });
      mockCompensator.generateCompensatingCommand.mockReturnValue(mockCompensatingCommand);
      mockExecutionEngine.executeTool.mockResolvedValue({ success: true, data: {} });
      mockEventRepository.insertEvent.mockResolvedValue('rollback-event-id');
      mockEventRepository.findById.mockImplementation(async (eventId: string) => {
        processedEventIds.push(eventId);
        return mockEvents.find((e) => e.event_id === eventId) ?? null;
      });

      // Act
      await rollbackEngine.rollbackBatch(from, to);

      // Assert
      // Events should be processed in reverse chronological order (most recent first)
      expect(processedEventIds[0]).toBe(eventId1); // More recent first
      expect(processedEventIds[1]).toBe(eventId2); // Less recent second
    });

    it('should skip ineligible events and continue processing', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const eventId1 = '123e4567-e89b-12d3-a456-426614174000';
      const eventId2 = '223e4567-e89b-12d3-a456-426614174001';

      const mockEvents: Event[] = [
        {
          event_id: eventId1,
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: eventId2,
          correlation_id: 'corr-2',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-133'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-133' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T10:30:00Z'),
          original_event_id: null,
        },
      ];

      const mockCompensatingCommand = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: { issue_key: 'BMAD-132' },
      };

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      // First event is eligible (called by rollbackBatch), then called again by rollbackAction
      // Second event is ineligible (called by rollbackBatch only, then skipped)
      mockEligibilityValidator.validateEligibility
        .mockResolvedValueOnce({ eligible: true }) // rollbackBatch check for eventId1
        .mockResolvedValueOnce({ eligible: true }) // rollbackAction check for eventId1
        .mockResolvedValueOnce({ eligible: false, error: 'Issue no longer exists' }); // rollbackBatch check for eventId2
      mockCompensator.generateCompensatingCommand.mockReturnValue(mockCompensatingCommand);
      mockExecutionEngine.executeTool.mockResolvedValue({ success: true, data: {} });
      mockEventRepository.insertEvent.mockResolvedValue('rollback-event-id');
      mockEventRepository.findById.mockResolvedValue(mockEvents[0]); // Only called for eventId1

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors?.[0]).toContain(eventId2);
      expect(result.errors?.[0]).toContain('Issue no longer exists');
    });

    it('should return count=0 when no events found in time range', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      mockEventRepository.findByTimeRange.mockResolvedValue([]);

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(0);
      expect(result.errors).toBeUndefined();
      expect(mockEventRepository.findByTimeRange).toHaveBeenCalledWith(from, to, {
        status: 'SUCCESS',
      });
      expect(mockEventRepository.findById).not.toHaveBeenCalled();
    });

    it('should return count=0 when all events are ineligible', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const eventId1 = '123e4567-e89b-12d3-a456-426614174000';

      const mockEvents: Event[] = [
        {
          event_id: eventId1,
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
      ];

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      mockEligibilityValidator.validateEligibility.mockResolvedValue({
        eligible: false,
        error: 'Issue no longer exists',
      });

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors?.[0]).toContain(eventId1);
    });

    it('should handle partial failures and continue processing', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const eventId1 = '123e4567-e89b-12d3-a456-426614174000';
      const eventId2 = '223e4567-e89b-12d3-a456-426614174001';

      const mockEvents: Event[] = [
        {
          event_id: eventId1,
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: eventId2,
          correlation_id: 'corr-2',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-133'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-133' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T10:30:00Z'),
          original_event_id: null,
        },
      ];

      const mockCompensatingCommand = {
        toolName: 'delete_issue',
        operation: 'DELETE' as const,
        issueKeys: ['BMAD-132'],
        args: { issue_key: 'BMAD-132' },
      };

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(null);
      // Both events are eligible (called by rollbackBatch, then by rollbackAction for each)
      mockEligibilityValidator.validateEligibility.mockResolvedValue({ eligible: true });
      mockCompensator.generateCompensatingCommand.mockReturnValue(mockCompensatingCommand);
      mockExecutionEngine.executeTool
        .mockResolvedValueOnce({ success: true, data: {} }) // eventId1 succeeds
        .mockResolvedValueOnce({
          success: false,
          error: { code: 'DELETE_ERROR', message: 'Failed to delete issue' },
        }); // eventId2 fails
      mockEventRepository.insertEvent
        .mockResolvedValueOnce('rollback-event-1') // eventId1
        .mockResolvedValueOnce('rollback-event-2'); // eventId2
      mockEventRepository.findById
        .mockResolvedValueOnce(mockEvents[0]) // For eventId1
        .mockResolvedValueOnce(mockEvents[1]); // For eventId2

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors?.[0]).toContain(eventId2);
      expect(result.errors?.[0]).toContain('Failed to delete issue');
    });

    it('should skip events that are already rolled back', async () => {
      // Arrange
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      const mockEvents: Event[] = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2026-01-13T11:00:00Z'),
          original_event_id: null,
        },
      ];

      const mockRollbackEvent: Event = {
        event_id: 'rollback-event-id',
        correlation_id: 'rollback-correlation-id',
        tool_name: 'rollback_action',
        issue_keys: ['BMAD-132'],
        operation: 'ROLLBACK',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: 'event-1',
      };

      mockEventRepository.findByTimeRange.mockResolvedValue(mockEvents);
      mockEventRepository.findRollbackByOriginalEventId.mockResolvedValue(mockRollbackEvent);

      // Act
      const result = await rollbackEngine.rollbackBatch(from, to);

      // Assert
      expect(result.rolled_back_actions).toBe(0);
      expect(mockEventRepository.findRollbackByOriginalEventId).toHaveBeenCalledWith('event-1');
      expect(mockEligibilityValidator.validateEligibility).not.toHaveBeenCalled();
    });
  });
});
