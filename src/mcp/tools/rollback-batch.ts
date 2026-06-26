import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { rollbackBatchSchema, type RollbackBatchInput } from '../schemas/rollback-batch.schema.js';
import type { RollbackEngine } from '@/core/rollback/engine.js';

/**
 * Rollback Batch Handler Factory
 * 
 * Creates a tool handler function for rollback_batch tool.
 * The handler is bound to the provided RollbackEngine instance.
 * 
 * The handler is NOT wrapped by Execution Engine (rollback operations create their own rollback events).
 * 
 * @param rollbackEngine - RollbackEngine instance for batch rollback operations
 * @returns Tool handler function
 */
export function createRollbackBatchHandler(rollbackEngine: RollbackEngine): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Log tool execution with warning level (state-changing operation)
    logger.warn({
      msg: 'Rollback batch tool execution started',
      toolName: 'rollback_batch',
    });

    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = rollbackBatchSchema.safeParse(input);
    if (!parseResult.success) {
      // This shouldn't happen if Schema Validator works correctly, but handle it anyway
      logger.error({
        msg: 'Rollback batch tool validation failed',
        toolName: 'rollback_batch',
        errors: parseResult.error.errors,
      });
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid input: ${parseResult.error.errors.map((e) => e.message).join(', ')}`,
        },
      };
    }

    return rollbackBatch(parseResult.data, rollbackEngine);
  };
}

/**
 * Rollback Batch Tool Implementation
 * 
 * Rolls back multiple AI actions within a time range using the Rollback Engine.
 * Validates timestamp format and that "from" is before "to".
 * Returns human-readable error messages on failure.
 * 
 * @param input - Validated rollback batch input
 * @param rollbackEngine - RollbackEngine instance for batch rollback operations
 * @returns ToolResult with rolled_back_actions count on success, error on failure
 */
async function rollbackBatch(
  input: RollbackBatchInput,
  rollbackEngine: RollbackEngine
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Convert ISO 8601 datetime strings to Date objects
    const fromDate = new Date(input.from);
    const toDate = new Date(input.to);

    // Validate timestamp format (ISO 8601 datetime strings)
    if (isNaN(fromDate.getTime())) {
      logger.error({
        msg: 'Invalid from timestamp format',
        from: input.from,
      });
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid 'from' timestamp format: '${input.from}'. Expected ISO 8601 datetime string.`,
        },
      };
    }

    if (isNaN(toDate.getTime())) {
      logger.error({
        msg: 'Invalid to timestamp format',
        to: input.to,
      });
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid 'to' timestamp format: '${input.to}'. Expected ISO 8601 datetime string.`,
        },
      };
    }

    // Validate that "from" timestamp is before "to" timestamp
    if (fromDate >= toDate) {
      logger.error({
        msg: 'Invalid time range: from must be before to',
        from: input.from,
        to: input.to,
      });
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid time range: 'from' timestamp (${input.from}) must be before 'to' timestamp (${input.to}).`,
        },
      };
    }

    logger.warn({
      msg: 'Rolling back batch of actions',
      from: input.from,
      to: input.to,
    });

    // Call RollbackEngine.rollbackBatch(fromDate, toDate)
    const result = await rollbackEngine.rollbackBatch(fromDate, toDate);

    if (result.rolled_back_actions >= 0) {
      const executionTime = Date.now() - startTime;
      logger.warn({
        msg: 'Rollback batch tool executed successfully',
        toolName: 'rollback_batch',
        executionTime,
        from: input.from,
        to: input.to,
        rolledBackCount: result.rolled_back_actions,
      });

      return {
        success: true,
        data: {
          rolled_back_actions: result.rolled_back_actions,
        },
      };
    } else {
      // This shouldn't happen, but handle it gracefully
      const executionTime = Date.now() - startTime;
      logger.error({
        msg: 'Rollback batch tool execution failed',
        toolName: 'rollback_batch',
        executionTime,
        from: input.from,
        to: input.to,
        errors: result.errors,
      });

      return {
        success: false,
        error: {
          code: 'ROLLBACK_ERROR',
          message: result.errors?.join(', ') ?? 'Batch rollback operation failed',
        },
      };
    }
  } catch (error) {
    const executionTime = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);

    logger.error({
      msg: 'Rollback batch tool execution failed with unexpected error',
      toolName: 'rollback_batch',
      executionTime,
      from: input.from,
      to: input.to,
      error: errorMessage,
      stack: error instanceof Error ? error.stack : undefined,
    });

    return {
      success: false,
      error: {
        code: 'ROLLBACK_ERROR',
        message: errorMessage,
      },
    };
  }
}
