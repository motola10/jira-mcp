import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { rollbackActionSchema, type RollbackActionInput } from '../schemas/rollback-action.schema.js';
import type { RollbackEngine } from '@/core/rollback/engine.js';

/**
 * Rollback Action Handler Factory
 * 
 * Creates a tool handler function for rollback_action tool.
 * The handler is bound to the provided RollbackEngine instance.
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * However, rollback operations themselves should not be logged as events (they create their own rollback events).
 * 
 * @param rollbackEngine - RollbackEngine instance for rollback operations
 * @returns Tool handler function
 */
export function createRollbackActionHandler(rollbackEngine: RollbackEngine): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Log tool execution with warning level (state-changing operation)
    logger.warn({
      msg: 'Rollback action tool execution started',
      toolName: 'rollback_action',
    });

    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = rollbackActionSchema.safeParse(input);
    if (!parseResult.success) {
      // This shouldn't happen if Schema Validator works correctly, but handle it anyway
      logger.error({
        msg: 'Rollback action tool validation failed',
        toolName: 'rollback_action',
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

    return rollbackAction(parseResult.data, rollbackEngine);
  };
}

/**
 * Rollback Action Tool Implementation
 * 
 * Rolls back a single AI action by event ID using the Rollback Engine.
 * Returns human-readable error messages on failure.
 * 
 * @param input - Validated rollback action input
 * @param rollbackEngine - RollbackEngine instance for rollback operations
 * @returns ToolResult with rolled_back flag on success, error on failure
 */
async function rollbackAction(
  input: RollbackActionInput,
  rollbackEngine: RollbackEngine
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.warn({
      msg: 'Rolling back action',
      actionId: input.action_id,
    });

    // Call RollbackEngine.rollbackAction(actionId)
    const result = await rollbackEngine.rollbackAction(input.action_id);

    if (result.rolled_back) {
      const executionTime = Date.now() - startTime;
      logger.warn({
        msg: 'Rollback action tool executed successfully',
        toolName: 'rollback_action',
        executionTime,
        actionId: input.action_id,
      });

      return {
        success: true,
        data: { rolled_back: true },
      };
    } else {
      const executionTime = Date.now() - startTime;
      logger.error({
        msg: 'Rollback action tool execution failed',
        toolName: 'rollback_action',
        executionTime,
        actionId: input.action_id,
        error: result.error,
      });

      return {
        success: false,
        error: {
          code: 'ROLLBACK_ERROR',
          message: result.error ?? 'Rollback operation failed',
        },
      };
    }
  } catch (error) {
    const executionTime = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);

    logger.error({
      msg: 'Rollback action tool execution failed with unexpected error',
      toolName: 'rollback_action',
      executionTime,
      actionId: input.action_id,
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
