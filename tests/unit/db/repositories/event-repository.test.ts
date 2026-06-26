import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { getDatabase } from '@/db/kysely.js';
import type { Kysely } from 'kysely';
import type { Database } from '@/db/schema/index.js';

// Mock Kysely database
vi.mock('@/db/kysely.js', () => ({
  getDatabase: vi.fn(),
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

describe('EventRepository', () => {
  let eventRepository: EventRepository;
  let mockDb: Kysely<Database>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Kysely database instance
    mockDb = {
      insertInto: vi.fn().mockReturnThis(),
      selectFrom: vi.fn().mockReturnThis(),
      updateTable: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      selectAll: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      returning: vi.fn().mockReturnThis(),
      execute: vi.fn(),
      executeTakeFirst: vi.fn(),
      executeTakeFirstOrThrow: vi.fn(),
    } as unknown as Kysely<Database>;

    (getDatabase as MockedFunction<typeof getDatabase>).mockReturnValue(mockDb);

    eventRepository = new EventRepository();
  });

  describe('insertEvent', () => {
    it('should insert event with valid event data', async () => {
      // Arrange
      const event = {
        correlation_id: 'test-correlation-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE' as const,
        before_state: {},
        after_state: { issue_key: 'BMAD-132' },
        status: 'SUCCESS' as const,
      };

      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({ event_id: mockEventId }),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.insertEvent(event);

      // Assert
      expect(result).toBe(mockEventId);
      expect(mockDb.insertInto).toHaveBeenCalledWith('event_store');
      expect(mockQueryBuilder.values).toHaveBeenCalledWith({
        correlation_id: event.correlation_id,
        tool_name: event.tool_name,
        issue_keys: event.issue_keys,
        operation: event.operation,
        before_state: event.before_state,
        after_state: event.after_state,
        status: event.status,
        original_event_id: null,
      });
    });

    it('should insert event with database transaction support', async () => {
      // Arrange
      const event = {
        correlation_id: 'test-correlation-456',
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-133'],
        operation: 'TRANSITION' as const,
        before_state: { status: 'To Do' },
        after_state: { status: 'In Progress' },
        status: 'SUCCESS' as const,
      };

      const mockEventId = '660e8400-e29b-41d4-a716-446655440001';
      const mockTransaction = {
        insertInto: vi.fn().mockReturnThis(),
        values: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({ event_id: mockEventId }),
      } as any;

      // Act
      const result = await eventRepository.insertEvent(event, mockTransaction);

      // Assert
      expect(result).toBe(mockEventId);
      expect(mockTransaction.insertInto).toHaveBeenCalledWith('event_store');
    });

    it('should handle database errors gracefully', async () => {
      // Arrange
      const event = {
        correlation_id: 'test-correlation-789',
        tool_name: 'create_issue',
        issue_keys: [],
        operation: 'CREATE' as const,
        before_state: {},
        after_state: {},
        status: 'SUCCESS' as const,
      };

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockRejectedValue(
          new Error('violates unique constraint')
        ),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(eventRepository.insertEvent(event)).rejects.toThrow(
        "Event with correlation ID 'test-correlation-789' already exists"
      );
    });

    it('should handle connection errors with human-readable message', async () => {
      // Arrange
      const event = {
        correlation_id: 'test-correlation-999',
        tool_name: 'create_issue',
        issue_keys: [],
        operation: 'CREATE' as const,
        before_state: {},
        after_state: {},
        status: 'SUCCESS' as const,
      };

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockRejectedValue(
          new Error('connection failed')
        ),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(eventRepository.insertEvent(event)).rejects.toThrow(
        'Database connection failed. Please check database configuration.'
      );
    });
  });

  describe('findByCorrelationId', () => {
    it('should find event by existing correlation ID', async () => {
      // Arrange
      const correlationId = 'test-correlation-123';
      const mockEvent = {
        event_id: '550e8400-e29b-41d4-a716-446655440000',
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: 'BMAD-132' },
        status: 'SUCCESS',
        timestamp: new Date('2025-01-27T10:00:00Z'),
        original_event_id: null,
      };

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(mockEvent),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findByCorrelationId(correlationId);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.correlation_id).toBe(correlationId);
      expect(result?.event_id).toBe(mockEvent.event_id);
      expect(mockDb.selectFrom).toHaveBeenCalledWith('event_store');
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('correlation_id', '=', correlationId);
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
    });

    it('should return null for non-existing correlation ID', async () => {
      // Arrange
      const correlationId = 'non-existing-correlation';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findByCorrelationId(correlationId);

      // Assert
      expect(result).toBeNull();
    });

    it('should handle database errors gracefully', async () => {
      // Arrange
      const correlationId = 'test-correlation-error';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockRejectedValue(new Error('connection failed')),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(eventRepository.findByCorrelationId(correlationId)).rejects.toThrow(
        'Database connection failed. Please check database configuration.'
      );
    });
  });

  describe('findById', () => {
    it('should find event by valid event ID', async () => {
      // Arrange
      const eventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockEvent = {
        event_id: eventId,
        correlation_id: 'test-correlation-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: 'BMAD-132' },
        status: 'SUCCESS',
        timestamp: new Date('2025-01-27T10:00:00Z'),
        original_event_id: null,
      };

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(mockEvent),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findById(eventId);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.event_id).toBe(eventId);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('event_id', '=', eventId);
    });

    it('should return null for invalid event ID', async () => {
      // Arrange
      const eventId = 'invalid-event-id';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findById(eventId);

      // Assert
      expect(result).toBeNull();
    });
  });

  describe('findByTimeRange', () => {
    it('should find events in time range', async () => {
      // Arrange
      const from = new Date('2025-01-27T00:00:00Z');
      const to = new Date('2025-01-27T23:59:59Z');
      const mockEvents = [
        {
          event_id: '550e8400-e29b-41d4-a716-446655440000',
          correlation_id: 'test-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2025-01-27T10:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: '660e8400-e29b-41d4-a716-446655440001',
          correlation_id: 'test-2',
          tool_name: 'transition_issue',
          issue_keys: ['BMAD-133'],
          operation: 'TRANSITION',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date('2025-01-27T11:00:00Z'),
          original_event_id: null,
        },
      ];

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockEvents),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findByTimeRange(from, to);

      // Assert
      expect(result).toHaveLength(2);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('timestamp', '>=', from);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('timestamp', '<=', to);
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
    });

    it('should apply optional filters', async () => {
      // Arrange
      const from = new Date('2025-01-27T00:00:00Z');
      const to = new Date('2025-01-27T23:59:59Z');
      const filters = {
        issue_keys: ['BMAD-132', 'BMAD-133'],
        status: 'SUCCESS' as const,
        tool_name: 'create_issue',
        operation: 'CREATE' as const,
      };

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue([]),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      await eventRepository.findByTimeRange(from, to, filters);

      // Assert
      // Check that timestamp filters are applied first
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('timestamp', '>=', from);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('timestamp', '<=', to);
      
      // Check that optional filters are applied
      // Note: issue_keys filter uses sql template tag, so it won't match exact where() call
      // Instead, we verify that where was called the expected number of times
      // (2 for timestamp + 1 for issue_keys sql template + 3 for other filters = 6 total)
      const whereCalls = (mockQueryBuilder.where as MockedFunction<unknown>).mock.calls;
      expect(whereCalls.length).toBeGreaterThanOrEqual(5); // At least timestamp + other filters
      
      // Verify the simple filters that can be checked exactly
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('status', '=', filters.status);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('tool_name', '=', filters.tool_name);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('operation', '=', filters.operation);
      
      // Verify issue_keys filter was applied (it uses sql template, so check for sql object in calls)
      const hasIssueKeysFilter = whereCalls.some((call: unknown[]) => 
        Array.isArray(call) && call.length > 0 && 
        (typeof call[0] === 'object' && call[0] !== null && !(call[0] instanceof Date) && !(call[0] instanceof String))
      );
      expect(hasIssueKeysFilter).toBe(true); // issue_keys uses sql template which creates an object
    });

    it('should return events in reverse chronological order', async () => {
      // Arrange
      const from = new Date('2025-01-27T00:00:00Z');
      const to = new Date('2025-01-27T23:59:59Z');

      const mockEvents = [
        {
          event_id: 'event-1',
          correlation_id: 'corr-1',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-132'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-132' },
          status: 'SUCCESS',
          timestamp: new Date('2025-01-27T11:00:00Z'),
          original_event_id: null,
        },
        {
          event_id: 'event-2',
          correlation_id: 'corr-2',
          tool_name: 'create_issue',
          issue_keys: ['BMAD-133'],
          operation: 'CREATE',
          before_state: {},
          after_state: { issue_key: 'BMAD-133' },
          status: 'SUCCESS',
          timestamp: new Date('2025-01-27T10:00:00Z'),
          original_event_id: null,
        },
      ];

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockEvents),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findByTimeRange(from, to);

      // Assert
      expect(result).toHaveLength(2);
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
      // Events should be in reverse chronological order (most recent first)
      expect(result[0].event_id).toBe('event-1'); // More recent first
      expect(result[1].event_id).toBe('event-2'); // Less recent second
    });

    it('should return empty array when no events match filters', async () => {
      // Arrange
      const from = new Date('2025-01-27T00:00:00Z');
      const to = new Date('2025-01-27T23:59:59Z');
      const filters = {
        status: 'SUCCESS' as const,
      };

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue([]),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await eventRepository.findByTimeRange(from, to, filters);

      // Assert
      expect(result).toHaveLength(0);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('status', '=', filters.status);
    });
  });

  describe('updateEvent', () => {
    it('should update event with POST-event data', async () => {
      // Arrange
      const eventId = '550e8400-e29b-41d4-a716-446655440000';
      const updates = {
        after_state: { issue_key: 'BMAD-132', status: 'In Progress' },
        status: 'SUCCESS' as const,
      };

      const mockQueryBuilder = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue({ event_id: eventId }),
      };

      (mockDb.updateTable as MockedFunction<typeof mockDb.updateTable>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      await eventRepository.updateEvent(eventId, updates);

      // Assert
      expect(mockDb.updateTable).toHaveBeenCalledWith('event_store');
      expect(mockQueryBuilder.set).toHaveBeenCalledWith({
        after_state: updates.after_state,
        status: updates.status,
      });
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('event_id', '=', eventId);
    });

    it('should throw error if event not found', async () => {
      // Arrange
      const eventId = 'non-existing-event-id';
      const updates = {
        after_state: {},
        status: 'SUCCESS' as const,
      };

      const mockQueryBuilder = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.updateTable as MockedFunction<typeof mockDb.updateTable>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(eventRepository.updateEvent(eventId, updates)).rejects.toThrow(
        `Event with ID '${eventId}' not found`
      );
    });
  });
});
