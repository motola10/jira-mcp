import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { listAiActionsSchema, type ListAiActionsInput } from '../schemas/list-ai-actions.schema.js';
import type { EventRepository } from '@/db/repositories/event-repository.js';
import type { EventFilters } from '@/db/repositories/event-repository.js';

/**
 * List AI Actions Output
 */
interface ListAiActionsOutput {
  actions: Array<{
    action_id: string;
    tool: string;
    status: string;
    timestamp: string;
  }>;
}

/**
 * Create List AI Actions Handler Factory
 * 
 * Creates a tool handler function for list_ai_actions tool.
 * The handler is bound to the provided EventRepository instance.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * @param eventRepository - EventRepository instance for querying events
 * @returns Tool handler function
 */
export function createListAiActionsHandler(eventRepository: EventRepository): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = listAiActionsSchema.safeParse(input);
    if (!parseResult.success) {
      // This shouldn't happen if Schema Validator works correctly, but handle it anyway
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid input: ${parseResult.error.errors.map((e) => e.message).join(', ')}`,
        },
      };
    }

    return listAiActions(parseResult.data, eventRepository);
  };
}

/**
 * List AI Actions Tool Implementation
 * 
 * Queries the audit trail (event store) to retrieve actions executed by AI tools.
 * Supports optional filtering by issue_key and time range.
 * Returns actions in reverse chronological order (most recent first).
 * Limits results to max 100 actions to prevent overwhelming responses.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine or Event Logger.
 * 
 * @param input - Validated list AI actions input
 * @param eventRepository - EventRepository instance for querying events
 * @returns ToolResult with actions array on success, error on failure
 */
async function listAiActions(
  input: ListAiActionsInput,
  eventRepository: EventRepository
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Handle default empty object from schema
    const normalizedInput = input || {};
    const filters = normalizedInput.filters || {};
    const { issue_key, from, to } = filters;

    logger.info({
      msg: 'Listing AI actions',
      toolName: 'list_ai_actions',
      filters: {
        issue_key,
        from,
        to,
      },
    });

    // Build EventFilters object
    const eventFilters: EventFilters = {};
    if (issue_key) {
      eventFilters.issue_keys = [issue_key];
    }

    let events;

    // Query events based on whether time range is provided
    if (from && to) {
      // Convert ISO 8601 datetime strings to Date objects
      const fromDate = new Date(from);
      const toDate = new Date(to);

      // Validate timestamp format (should already be validated by schema, but double-check)
      if (isNaN(fromDate.getTime())) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Invalid 'from' timestamp format: '${from}'. Expected ISO 8601 datetime string.`,
          },
        };
      }

      if (isNaN(toDate.getTime())) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Invalid 'to' timestamp format: '${to}'. Expected ISO 8601 datetime string.`,
          },
        };
      }

      // Validate that "from" is before "to" (should already be validated by schema, but double-check)
      if (fromDate >= toDate) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Invalid time range: 'from' timestamp (${from}) must be before 'to' timestamp (${to}).`,
          },
        };
      }

      // Query events by time range
      events = await eventRepository.findByTimeRange(fromDate, toDate, eventFilters);
    } else {
      // Query all events (no time range provided)
      events = await eventRepository.findAll(eventFilters);
    }

    // Map Event objects to response format (full result set; no cap)
    const actions: ListAiActionsOutput['actions'] = events.map((event) => ({
      action_id: event.event_id,
      tool: event.tool_name,
      status: event.status,
      timestamp: event.timestamp.toISOString(),
    }));

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'List AI actions tool executed successfully',
      toolName: 'list_ai_actions',
      executionTime,
      resultCount: actions.length,
      filters: {
        issue_key,
        from,
        to,
      },
    });

    return {
      success: true,
      data: {
        actions,
      },
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle database errors
    logger.error({
      msg: 'List AI actions tool execution failed',
      toolName: 'list_ai_actions',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });

    return {
      success: false,
      error: {
        code: 'LIST_AI_ACTIONS_ERROR',
        message: error instanceof Error ? error.message : 'Failed to query audit trail',
      },
    };
  }
}
