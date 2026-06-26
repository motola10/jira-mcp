import { logger } from '@/utils/logger.js';
import { EventRepository } from '@/db/repositories/event-repository.js';

/**
 * Cached result from idempotency check
 * 
 * Represents a cached result from a previous successful operation.
 * Matches the ToolResult format for consistency.
 */
export interface CachedResult {
  success: true;
  data: Record<string, unknown>;
}

/**
 * Idempotency Manager
 * 
 * Checks for existing operations with matching correlation IDs and returns
 * cached results for successful operations. Failed operations are not cached
 * to allow retries.
 * 
 * Responsibilities:
 * - Check event store for existing events with matching correlation_id
 * - Return cached result if event found with status="SUCCESS" (extract from after_state)
 * - Return null if event found with status="FAILED" (allow retry)
 * - Return null if no event found (new operation)
 * - Use database index on correlation_id for efficient lookup (O(1) performance)
 * 
 * Design:
 * - Pure function/service - no state, uses EventRepository for database queries
 * - Idempotency check happens BEFORE PRE-event logging in Execution Engine
 * - Only successful operations are cached (FAILED operations allow retry)
 */
export class IdempotencyManager {
  private eventRepository: EventRepository;

  constructor(eventRepository: EventRepository) {
    this.eventRepository = eventRepository;
  }

  /**
   * Check idempotency for a correlation ID
   * 
   * Queries the event store for an existing event with the given correlation ID.
   * Returns cached result if event found with status="SUCCESS", null otherwise.
   * 
   * @param correlationId - Correlation ID to check
   * @returns Promise that resolves to CachedResult if cached result found, null otherwise
   * @throws Error if database query fails
   */
  async checkIdempotency(correlationId: string): Promise<CachedResult | null> {
    try {
      logger.debug({
        msg: 'Checking idempotency',
        correlationId,
      });

      // Query EventRepository for existing event with matching correlation_id
      // EventRepository.findByCorrelationId() uses database index for efficient lookup
      const event = await this.eventRepository.findByCorrelationId(correlationId);

      if (!event) {
        // No event found - new operation
        logger.debug({
          msg: 'No cached event found, proceeding with new operation',
          correlationId,
        });
        return null;
      }

      // Event found - check status
      if (event.status === 'SUCCESS') {
        // Successful operation - return cached result
        logger.info({
          msg: 'Cached result found for successful operation',
          correlationId,
          eventId: event.event_id,
          toolName: event.tool_name,
        });

        // Extract result data from event.after_state
        // after_state contains the operation result data (e.g., { issue_key: "BMAD-132" })
        const cachedData =
          typeof event.after_state === 'object' && event.after_state !== null
            ? event.after_state
            : {};

        // Return cached result matching ToolResult format
        return {
          success: true,
          data: cachedData,
        };
      } else if (event.status === 'FAILED') {
        // Failed operation - allow retry (don't cache failures)
        logger.info({
          msg: 'Cached event found with FAILED status, allowing retry',
          correlationId,
          eventId: event.event_id,
          toolName: event.tool_name,
        });
        return null;
      } else {
        // Unknown status (e.g., ROLLED_BACK) - allow retry
        logger.warn({
          msg: 'Cached event found with unknown status, allowing retry',
          correlationId,
          eventId: event.event_id,
          status: event.status,
          toolName: event.tool_name,
        });
        return null;
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to check idempotency',
        correlationId,
        error: errorMessage,
      });

      // If idempotency check fails, we should proceed with execution (fail open)
      // This ensures that idempotency failures don't prevent operations
      logger.warn({
        msg: 'Idempotency check failed, proceeding with execution (fail open)',
        correlationId,
        error: errorMessage,
      });

      // Return null to allow execution to proceed
      return null;
    }
  }
}
