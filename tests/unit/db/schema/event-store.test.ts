import { describe, it, expect } from 'vitest';
import type {
  EventStoreTable,
  EventOperation,
  EventStatus,
} from '@/db/schema/event-store.js';
import type { Database } from '@/db/schema/index.js';

describe('Event Store Schema', () => {
  describe('EventStoreTable type definition', () => {
    it('should have all required fields with correct types', () => {
      // Arrange & Act - Type checking is done at compile time
      // This test validates that the type definition matches the expected schema
      const sampleEvent: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174000',
        correlation_id: 'correlation-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: 'BMAD-132' },
        status: 'SUCCESS',
        timestamp: new Date('2025-01-27T12:00:00Z'),
        original_event_id: null,
      };

      // Assert - TypeScript will fail at compile time if types don't match
      expect(sampleEvent.event_id).toBe('123e4567-e89b-12d3-a456-426614174000');
      expect(sampleEvent.correlation_id).toBe('correlation-123');
      expect(sampleEvent.tool_name).toBe('create_issue');
      expect(sampleEvent.issue_keys).toEqual(['BMAD-132']);
      expect(sampleEvent.operation).toBe('CREATE');
      expect(sampleEvent.before_state).toEqual({});
      expect(sampleEvent.after_state).toEqual({ issue_key: 'BMAD-132' });
      expect(sampleEvent.status).toBe('SUCCESS');
      expect(sampleEvent.timestamp).toBeInstanceOf(Date);
      expect(sampleEvent.original_event_id).toBeNull();
    });

    it('should allow all valid operation types', () => {
      // Arrange & Act - Type checking validates enum values
      const operations: EventOperation[] = [
        'CREATE',
        'UPDATE',
        'DELETE',
        'TRANSITION',
        'ASSIGN_SPRINT',
        'REMOVE_SPRINT',
        'ROLLBACK',
      ];

      // Assert
      operations.forEach((operation) => {
        const event: EventStoreTable = {
          event_id: '123e4567-e89b-12d3-a456-426614174000',
          correlation_id: 'correlation-123',
          tool_name: 'test_tool',
          issue_keys: [],
          operation,
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
          timestamp: new Date(),
          original_event_id: null,
        };
        expect(event.operation).toBe(operation);
      });
    });

    it('should allow all valid status types', () => {
      // Arrange & Act - Type checking validates enum values
      const statuses: EventStatus[] = ['SUCCESS', 'FAILED', 'ROLLED_BACK'];

      // Assert
      statuses.forEach((status) => {
        const event: EventStoreTable = {
          event_id: '123e4567-e89b-12d3-a456-426614174000',
          correlation_id: 'correlation-123',
          tool_name: 'test_tool',
          issue_keys: [],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status,
          timestamp: new Date(),
          original_event_id: null,
        };
        expect(event.status).toBe(status);
      });
    });

    it('should allow multiple issue keys in array', () => {
      // Arrange & Act
      const event: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174000',
        correlation_id: 'correlation-123',
        tool_name: 'test_tool',
        issue_keys: ['BMAD-132', 'BMAD-133', 'BMAD-134'],
        operation: 'UPDATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Assert
      expect(event.issue_keys).toHaveLength(3);
      expect(event.issue_keys).toEqual(['BMAD-132', 'BMAD-133', 'BMAD-134']);
    });

    it('should allow empty issue keys array', () => {
      // Arrange & Act
      const event: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174000',
        correlation_id: 'correlation-123',
        tool_name: 'test_tool',
        issue_keys: [],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Assert
      expect(event.issue_keys).toEqual([]);
    });

    it('should allow original_event_id for ROLLBACK operations', () => {
      // Arrange & Act
      const event: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174001',
        correlation_id: 'correlation-124',
        tool_name: 'rollback_action',
        issue_keys: ['BMAD-132'],
        operation: 'ROLLBACK',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: '123e4567-e89b-12d3-a456-426614174000',
      };

      // Assert
      expect(event.operation).toBe('ROLLBACK');
      expect(event.original_event_id).toBe('123e4567-e89b-12d3-a456-426614174000');
    });

    it('should allow null original_event_id for non-ROLLBACK operations', () => {
      // Arrange & Act
      const event: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174000',
        correlation_id: 'correlation-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Assert
      expect(event.operation).toBe('CREATE');
      expect(event.original_event_id).toBeNull();
    });

    it('should allow JSONB state fields with nested objects', () => {
      // Arrange & Act
      const event: EventStoreTable = {
        event_id: '123e4567-e89b-12d3-a456-426614174000',
        correlation_id: 'correlation-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-132',
          fields: {
            summary: 'Test issue',
            description: 'Test description',
            status: { name: 'To Do', id: '1' },
          },
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Assert
      expect(event.after_state).toEqual({
        issue_key: 'BMAD-132',
        fields: {
          summary: 'Test issue',
          description: 'Test description',
          status: { name: 'To Do', id: '1' },
        },
      });
    });
  });

  describe('Database type definition', () => {
    it('should include event_store table in Database type', () => {
      // Arrange & Act - Type checking validates that Database includes event_store
      const database: Database = {
        event_store: {} as EventStoreTable,
      };

      // Assert - TypeScript will fail at compile time if event_store is missing
      expect(database.event_store).toBeDefined();
    });
  });
});
