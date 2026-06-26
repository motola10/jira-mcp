import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Compensator } from '@/core/rollback/compensator.js';
import type { Event } from '@/db/repositories/event-repository.js';

// Mock logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('Compensator', () => {
  let compensator: Compensator;

  beforeEach(() => {
    compensator = new Compensator();
  });

  describe('generateCompensatingCommand', () => {
    it('should generate DELETE command for CREATE operation', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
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

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('delete_issue');
      expect(command.operation).toBe('DELETE');
      expect(command.issueKeys).toEqual(['BMAD-132']);
      expect(command.args).toEqual({
        issue_key: 'BMAD-132',
      });
    });

    it('should generate CREATE command for DELETE operation', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'delete_issue',
        issue_keys: ['BMAD-132'],
        operation: 'DELETE',
        before_state: {
          project_key: 'BMAD',
          issue_type: 'Story',
          summary: 'Test issue',
          description: 'Test description',
          priority: 'High',
          labels: ['test'],
        },
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('create_issue');
      expect(command.operation).toBe('CREATE');
      expect(command.issueKeys).toEqual([]);
      expect(command.args).toEqual({
        project_key: 'BMAD',
        issue_type: 'Story',
        summary: 'Test issue',
        description: 'Test description',
        priority: 'High',
        labels: ['test'],
      });
    });

    it('should generate TRANSITION command for TRANSITION operation', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-132'],
        operation: 'TRANSITION',
        before_state: {
          status: 'To Do',
        },
        after_state: {
          status: 'In Progress',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('transition_issue');
      expect(command.operation).toBe('TRANSITION');
      expect(command.issueKeys).toEqual(['BMAD-132']);
      expect(command.args).toEqual({
        issue_key: 'BMAD-132',
        target_status: 'To Do',
      });
    });

    it('should generate REMOVE_SPRINT command for ASSIGN_SPRINT operation', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'assign_to_sprint',
        issue_keys: ['BMAD-132'],
        operation: 'ASSIGN_SPRINT',
        before_state: {},
        after_state: {
          sprint_id: 123,
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('remove_from_sprint');
      expect(command.operation).toBe('REMOVE_SPRINT');
      expect(command.issueKeys).toEqual(['BMAD-132']);
      expect(command.args).toEqual({
        issue_key: 'BMAD-132',
      });
    });

    it('should generate ASSIGN_SPRINT command for REMOVE_SPRINT operation', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'remove_from_sprint',
        issue_keys: ['BMAD-132'],
        operation: 'REMOVE_SPRINT',
        before_state: {
          sprint_id: 123,
        },
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('assign_to_sprint');
      expect(command.operation).toBe('ASSIGN_SPRINT');
      expect(command.issueKeys).toEqual(['BMAD-132']);
      expect(command.args).toEqual({
        issue_key: 'BMAD-132',
        sprint_id: 123,
      });
    });

    it('should generate UPDATE command for UPDATE operation (rollback)', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'update_issue',
        issue_keys: ['BMAD-132'],
        operation: 'UPDATE',
        before_state: {
          summary: 'Old summary',
          description: 'Old description',
          priority: 'Low',
        },
        after_state: {
          summary: 'New summary',
          description: 'New description',
          priority: 'High',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const command = compensator.generateCompensatingCommand(mockEvent);

      // Assert
      expect(command.toolName).toBe('update_issue');
      expect(command.operation).toBe('UPDATE');
      expect(command.issueKeys).toEqual(['BMAD-132']);
      expect(command.args).toEqual({
        issue_key: 'BMAD-132',
        summary: 'Old summary',
        description: 'Old description',
        priority: 'Low',
      });
    });

    it('should throw error for unsupported operation type', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'unknown_tool',
        issue_keys: ['BMAD-132'],
        operation: 'ROLLBACK' as any, // Invalid operation for compensation
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act & Assert
      expect(() => compensator.generateCompensatingCommand(mockEvent)).toThrow(
        'Unsupported operation type for rollback'
      );
    });

    it('should throw error for CREATE operation when issue_key is missing', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'create_issue',
        issue_keys: [],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act & Assert
      expect(() => compensator.generateCompensatingCommand(mockEvent)).toThrow(
        'issue_key not found'
      );
    });

    it('should throw error for DELETE operation when required fields are missing', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'delete_issue',
        issue_keys: ['BMAD-132'],
        operation: 'DELETE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act & Assert
      expect(() => compensator.generateCompensatingCommand(mockEvent)).toThrow(
        'before_state is empty or missing'
      );
    });

    it('should throw error for TRANSITION operation when before_state.status is missing', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-132'],
        operation: 'TRANSITION',
        before_state: {},
        after_state: {
          status: 'In Progress',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act & Assert
      expect(() => compensator.generateCompensatingCommand(mockEvent)).toThrow(
        'before_state.status is missing'
      );
    });

    it('should throw error for REMOVE_SPRINT operation when sprint_id is missing', () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'remove_from_sprint',
        issue_keys: ['BMAD-132'],
        operation: 'REMOVE_SPRINT',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act & Assert
      expect(() => compensator.generateCompensatingCommand(mockEvent)).toThrow(
        'before_state.sprint_id is missing'
      );
    });
  });
});
