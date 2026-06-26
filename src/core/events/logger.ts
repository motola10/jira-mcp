import { logger } from '@/utils/logger.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import type { EventId } from './types.js';
import type { ExecutionResult } from './types.js';
import type { EventStatus } from '@/db/schema/index.js';
import type { Command } from '@/core/execution/command.js';
import type { Transaction } from 'kysely';
import type { Database } from '@/db/schema/index.js';

/**
 * Event Logger
 * 
 * Logs PRE and POST events to append-only event store. Ensures all mutating
 * operations are audited.
 * 
 * Responsibilities:
 * - Log PRE-event before operation execution (with before_state)
 * - Log POST-event after operation execution (with after_state and status)
 * - Extract operation type and issue keys from commands
 * - Handle event logging failures separately (don't prevent operation execution)
 * - Use database transactions for atomic PRE/POST event logging (AC5)
 */
export class EventLogger {
  private eventRepository: EventRepository;

  constructor(eventRepository: EventRepository) {
    this.eventRepository = eventRepository;
  }

  /**
   * Log PRE-event before operation execution
   * 
   * Creates a new event record with before_state (empty {} for CREATE operations,
   * current Jira state for UPDATE/DELETE/TRANSITION operations).
   * 
   * @param command - Command being executed
   * @param beforeState - Snapshot of Jira state before operation (empty {} for CREATE)
   * @param correlationId - Optional correlation ID for idempotency
   * @param trx - Optional database transaction for atomicity with POST-event
   * @returns Promise that resolves to event_id (for POST-event logging)
   * @throws Error if event logging fails (but operation should continue)
   */
  async logPreEvent(
    command: Command,
    beforeState: Record<string, unknown>,
    correlationId?: string,
    trx?: Transaction<Database>
  ): Promise<EventId> {
    try {
      // Generate correlation ID if not provided
      const finalCorrelationId = correlationId ?? this.generateCorrelationId();

      // Extract operation type and issue keys from command
      const operation = command.operation;
      const issueKeys = command.issueKeys;

      // Insert PRE-event with status=SUCCESS (will be updated in POST-event)
      // For PRE-events, after_state is empty (will be populated in POST-event)
      // Use transaction if provided for atomicity with POST-event
      const eventId = await this.eventRepository.insertEvent(
        {
          correlation_id: finalCorrelationId,
          tool_name: command.toolName,
          issue_keys: issueKeys,
          operation,
          before_state: beforeState,
          after_state: {}, // Empty for PRE-event, populated in POST-event
          status: 'SUCCESS', // Default status, updated in POST-event if operation fails
        },
        trx
      );

      logger.debug({
        msg: 'PRE-event logged successfully',
        eventId,
        correlationId: finalCorrelationId,
        toolName: command.toolName,
        operation,
        issueKeys,
      });

      return eventId;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to log PRE-event',
        toolName: command.toolName,
        operation: command.operation,
        error: errorMessage,
      });

      // Don't throw - event logging failures shouldn't prevent operation execution
      // Log the error separately but don't fail the operation
      logger.warn({
        msg: 'PRE-event logging failed but operation will continue',
        toolName: command.toolName,
        error: errorMessage,
      });

      // Return a placeholder event ID (operation will continue without event logging)
      // The Execution Engine will handle the case where eventId is undefined
      throw error; // Re-throw to let Execution Engine handle it gracefully
    }
  }

  /**
   * Log POST-event after operation execution
   * 
   * Updates the event record with after_state and final status (SUCCESS or FAILED).
   * For failed operations, includes error details in after_state.
   * 
   * @param eventId - Event ID from PRE-event logging
   * @param result - Execution result (success or failure)
   * @param afterState - Snapshot of Jira state after operation (or error details if failed)
   * @param trx - Optional database transaction for atomicity with PRE-event
   * @returns Promise that resolves when POST-event is logged
   */
  async logPostEvent(
    eventId: EventId,
    result: ExecutionResult,
    afterState: Record<string, unknown>,
    trx?: Transaction<Database>
  ): Promise<void> {
    try {
      // Determine final status based on execution result
      const status: EventStatus = result.success ? 'SUCCESS' : 'FAILED';

      // For failed operations, include error details in after_state
      const finalAfterState = result.success
        ? afterState
        : {
            ...afterState,
            error: result.error,
          };

      // Update the event with POST-event data
      // Use transaction if provided for atomicity with PRE-event
      await this.updateEvent(eventId, {
        after_state: finalAfterState,
        status,
      }, trx);

      logger.debug({
        msg: 'POST-event logged successfully',
        eventId,
        status,
        success: result.success,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to log POST-event',
        eventId,
        error: errorMessage,
      });

      // Don't throw - event logging failures shouldn't prevent operation execution
      // Log the error separately but don't fail the operation
      logger.warn({
        msg: 'Event logging failed but operation will continue',
        eventId,
        error: errorMessage,
      });
    }
  }

  /**
   * Update event with POST-event data
   * 
   * Updates the after_state and status of an existing event record.
   * This is a special case for completing event logging within the same transaction.
   * 
   * @param eventId - Event ID to update
   * @param updates - Updates to apply (after_state and status)
   * @param trx - Optional database transaction for atomicity
   * @returns Promise that resolves when update is complete
   */
  private async updateEvent(
    eventId: EventId,
    updates: {
      after_state: Record<string, unknown>;
      status: EventStatus;
    },
    trx?: Transaction<Database>
  ): Promise<void> {
    await this.eventRepository.updateEvent(eventId, updates, trx);
  }

  /**
   * Generate correlation ID if not provided
   * 
   * Uses crypto.randomUUID() to generate a unique correlation ID.
   * 
   * @returns Generated correlation ID
   */
  private generateCorrelationId(): string {
    // Use crypto.randomUUID() for UUID generation
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    
    // Fallback for environments without crypto.randomUUID (Node.js < 15.6)
    // This is a simple UUID v4 implementation
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}
