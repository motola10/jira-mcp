import { logger } from '@/utils/logger.js';
import type { EventRepository } from '@/db/repositories/event-repository.js';
import type { ExecutionEngine } from '@/core/execution/engine.js';
import { EligibilityValidator } from './eligibility.js';
import { Compensator } from './compensator.js';

/**
 * Rollback result interface
 */
export interface RollbackResult {
  rolled_back: boolean;
  error?: string;
}

/**
 * Batch rollback result interface
 */
export interface BatchRollbackResult {
  rolled_back_actions: number;
  errors?: string[];
}

/**
 * Rollback Engine
 * 
 * Implements rollback functionality for AI-executed actions. Generates compensating
 * commands based on event history and validates rollback eligibility.
 * 
 * Responsibilities:
 * - Load events from event store
 * - Validate rollback eligibility (issue exists, workflow allows reverse transition, permissions intact)
 * - Generate compensating commands based on operation type and before_state
 * - Execute compensating commands via Execution Engine
 * - Log rollback events in event store with status="SUCCESS" or "FAILED"
 */
export class RollbackEngine {
  private eventRepository: EventRepository;
  private executionEngine: ExecutionEngine;
  private eligibilityValidator: EligibilityValidator;
  private compensator: Compensator;

  constructor(
    eventRepository: EventRepository,
    executionEngine: ExecutionEngine,
    eligibilityValidator: EligibilityValidator,
    compensator: Compensator
  ) {
    this.eventRepository = eventRepository;
    this.executionEngine = executionEngine;
    this.eligibilityValidator = eligibilityValidator;
    this.compensator = compensator;
  }

  /**
   * Rollback a single action by event ID
   * 
   * Main entry point for rollback operations. Orchestrates the complete rollback lifecycle:
   * 1. Load event from EventRepository.findById(actionId)
   * 2. Validate event exists and has status="SUCCESS" (cannot rollback failed operations)
   * 3. Check if event is already rolled back by querying for ROLLBACK events with original_event_id = event_id
   * 4. Call EligibilityValidator.validateEligibility(event) to check rollback eligibility
   * 5. Call Compensator.generateCompensatingCommand(event) to generate compensating command
   * 6. Call ExecutionEngine.executeTool() to execute compensating command with unique correlation_id
   * 7. Log rollback event with operation="ROLLBACK" and original_event_id reference
   * 
   * @param actionId - Event ID (UUID) of the action to rollback
   * @returns Promise that resolves to RollbackResult with rolled_back flag and error message if failed
   */
  async rollbackAction(actionId: string): Promise<RollbackResult> {
    try {
      logger.warn({
        msg: 'Rollback action requested',
        actionId,
      });

      // Validate actionId is valid UUID format (basic validation)
      if (!this.isValidUUID(actionId)) {
        return {
          rolled_back: false,
          error: `Invalid action ID format: '${actionId}'. Expected UUID format.`,
        };
      }

      // Load event from event store
      const event = await this.eventRepository.findById(actionId);
      if (!event) {
        return {
          rolled_back: false,
          error: `Action with ID '${actionId}' not found.`,
        };
      }

      // Validate event has status="SUCCESS" (cannot rollback failed operations)
      if (event.status !== 'SUCCESS') {
        return {
          rolled_back: false,
          error: `Cannot rollback action with status '${event.status}'. Only actions with status 'SUCCESS' can be rolled back.`,
        };
      }

      // Check if event is already rolled back by querying for ROLLBACK events with original_event_id = event_id
      const existingRollback = await this.eventRepository.findRollbackByOriginalEventId(actionId);
      if (existingRollback) {
        return {
          rolled_back: false,
          error: `Action '${actionId}' has already been rolled back.`,
        };
      }

      // Validate rollback eligibility
      const eligibilityResult = await this.eligibilityValidator.validateEligibility(event);
      if (!eligibilityResult.eligible) {
        return {
          rolled_back: false,
          error: eligibilityResult.error ?? 'Rollback is not eligible for this action.',
        };
      }

      // Generate compensating command
      const compensatingCommand = this.compensator.generateCompensatingCommand(event);

      // Generate unique correlation_id for rollback operation (e.g., "rollback-{actionId}")
      const correlationId = `rollback-${actionId}`;

      // Execute compensating command via Execution Engine
      // Note: Execution Engine will log PRE/POST events for the rollback operation
      // We need to ensure the rollback event has operation="ROLLBACK" and original_event_id reference
      // However, Execution Engine logs events based on tool name, so we need to handle this differently
      // For now, we'll execute the command and then manually log the rollback event
      const toolResult = await this.executionEngine.executeTool(
        compensatingCommand.toolName,
        compensatingCommand.args,
        correlationId
      );

      // Log rollback event with operation="ROLLBACK" and original_event_id reference
      // Note: The compensating command execution already logged PRE/POST events via Execution Engine
      // We need to create a separate rollback event that references the original event
      // However, since Execution Engine already logged events, we need to track the rollback status differently
      // For now, we'll create a rollback event that references the original event
      // The rollback event status is "SUCCESS" if compensating command succeeded, "FAILED" if it failed
      if (toolResult.success) {
        // Rollback succeeded - log rollback event with status="SUCCESS"
        await this.eventRepository.insertEvent({
          correlation_id: correlationId,
          tool_name: 'rollback_action',
          issue_keys: event.issue_keys,
          operation: 'ROLLBACK',
          before_state: event.after_state, // Before rollback state (current state)
          after_state: (toolResult.data as Record<string, unknown>) ?? {}, // After rollback state (compensated state)
          status: 'SUCCESS',
          original_event_id: actionId,
        });

        logger.warn({
          msg: 'Rollback action completed successfully',
          actionId,
          correlationId,
        });

        return {
          rolled_back: true,
        };
      } else {
        // Rollback failed - log rollback event with status="FAILED"
        await this.eventRepository.insertEvent({
          correlation_id: correlationId,
          tool_name: 'rollback_action',
          issue_keys: event.issue_keys,
          operation: 'ROLLBACK',
          before_state: event.after_state, // Before rollback state (current state)
          after_state: {
            error: toolResult.error,
          },
          status: 'FAILED',
          original_event_id: actionId,
        });

        logger.error({
          msg: 'Rollback action failed',
          actionId,
          correlationId,
          error: toolResult.error,
        });

        return {
          rolled_back: false,
          error: toolResult.error?.message ?? 'Rollback operation failed.',
        };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Rollback action error',
        actionId,
        error: errorMessage,
      });

      return {
        rolled_back: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Rollback multiple actions within a time range
   * 
   * Processes events in reverse chronological order (most recent first) and rolls back
   * each eligible event. Continues processing even if some rollbacks fail (partial success allowed).
   * 
   * @param from - Start date (inclusive) of time range
   * @param to - End date (inclusive) of time range
   * @returns Promise that resolves to BatchRollbackResult with count of rolled-back actions and errors
   */
  async rollbackBatch(from: Date, to: Date): Promise<BatchRollbackResult> {
    try {
      logger.warn({
        msg: 'Rollback batch requested',
        from: from.toISOString(),
        to: to.toISOString(),
      });

      // Query EventRepository.findByTimeRange(from, to, { status: "SUCCESS" })
      // Events are already returned in reverse chronological order (timestamp DESC)
      const events = await this.eventRepository.findByTimeRange(from, to, {
        status: 'SUCCESS',
      });

      if (events.length === 0) {
        logger.info({
          msg: 'No events found in time range for batch rollback',
          from: from.toISOString(),
          to: to.toISOString(),
        });

        return {
          rolled_back_actions: 0,
        };
      }

      logger.info({
        msg: 'Found events for batch rollback',
        count: events.length,
        from: from.toISOString(),
        to: to.toISOString(),
      });

      let rolledBackCount = 0;
      const errors: string[] = [];

      // Process events in reverse chronological order (most recent first)
      // Events are already sorted by timestamp DESC from findByTimeRange
      for (const event of events) {
        try {
          // Check if event is already rolled back
          const existingRollback = await this.eventRepository.findRollbackByOriginalEventId(
            event.event_id
          );
          if (existingRollback) {
            logger.debug({
              msg: 'Event already rolled back, skipping',
              eventId: event.event_id,
            });
            continue;
          }

          // Validate rollback eligibility
          const eligibilityResult = await this.eligibilityValidator.validateEligibility(event);
          if (!eligibilityResult.eligible) {
            logger.debug({
              msg: 'Event not eligible for rollback, skipping',
              eventId: event.event_id,
              error: eligibilityResult.error,
            });
            // Collect error but continue processing
            errors.push(
              `Event ${event.event_id}: ${eligibilityResult.error ?? 'Rollback not eligible'}`
            );
            continue;
          }

          // Call existing rollbackAction() method (reuse single rollback logic)
          const rollbackResult = await this.rollbackAction(event.event_id);

          if (rollbackResult.rolled_back) {
            rolledBackCount++;
            logger.debug({
              msg: 'Event rolled back successfully in batch',
              eventId: event.event_id,
            });
          } else {
            // Collect error but continue processing
            errors.push(`Event ${event.event_id}: ${rollbackResult.error ?? 'Rollback failed'}`);
            logger.warn({
              msg: 'Event rollback failed in batch, continuing',
              eventId: event.event_id,
              error: rollbackResult.error,
            });
          }
        } catch (error) {
          // Collect error but continue processing
          const errorMessage = error instanceof Error ? error.message : String(error);
          errors.push(`Event ${event.event_id}: ${errorMessage}`);
          logger.error({
            msg: 'Error processing event in batch rollback, continuing',
            eventId: event.event_id,
            error: errorMessage,
          });
        }
      }

      logger.warn({
        msg: 'Rollback batch completed',
        from: from.toISOString(),
        to: to.toISOString(),
        rolledBackCount,
        totalEvents: events.length,
        errorsCount: errors.length,
      });

      return {
        rolled_back_actions: rolledBackCount,
        errors: errors.length > 0 ? errors : undefined,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Rollback batch error',
        from: from.toISOString(),
        to: to.toISOString(),
        error: errorMessage,
      });

      return {
        rolled_back_actions: 0,
        errors: [errorMessage],
      };
    }
  }

  /**
   * Validate UUID format (basic validation)
   * 
   * @param uuid - UUID string to validate
   * @returns true if valid UUID format, false otherwise
   */
  private isValidUUID(uuid: string): boolean {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(uuid);
  }
}
