import { logger } from '@/utils/logger.js';
import { EventLogger } from '@/core/events/logger.js';
import type { ToolRegistry } from '@/mcp/registry.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { createCommand } from './command.js';
import type { ExecutionResult } from './result.js';
import { toolResultToExecutionResult } from './result.js';
import type { JiraClient } from '@/jira/client/client.js';
import type { PoolClient } from 'pg';
import { getConnectionPool } from '@/db/connection.js';
import { IdempotencyManager } from '@/core/idempotency/manager.js';

/**
 * Execution Engine
 * 
 * Orchestrates tool execution lifecycle: validates idempotency, logs PRE-event,
 * executes tool handler, logs POST-event, normalizes errors. Central coordination
 * point for all mutating operations.
 * 
 * Responsibilities:
 * - Execute tools with event logging
 * - Log PRE-event before Jira API call
 * - Log POST-event after Jira API call (success or failure)
 * - Extract before_state from Jira issue (for UPDATE/DELETE/TRANSITION operations)
 * - Extract after_state from Jira API response or error details
 * - Handle event logging failures separately (don't prevent operation execution)
 * - Use database transactions for atomic PRE/POST event logging
 */
export class ExecutionEngine {
  private eventLogger: EventLogger;
  private jiraClient: JiraClient;
  private idempotencyManager: IdempotencyManager | null;
  private originalHandlers: Map<string, ToolHandler> = new Map();

  constructor(
    eventLogger: EventLogger,
    _toolRegistry: ToolRegistry,
    jiraClient: JiraClient,
    idempotencyManager?: IdempotencyManager
  ) {
    this.eventLogger = eventLogger;
    this.jiraClient = jiraClient;
    this.idempotencyManager = idempotencyManager ?? null;
  }

  /**
   * Register original tool handler (before wrapping)
   * 
   * Stores the original handler so Execution Engine can call it directly,
   * avoiding circular dependency with wrapped handlers.
   * 
   * @param toolName - Tool name
   * @param handler - Original tool handler
   */
  registerOriginalHandler(toolName: string, handler: ToolHandler): void {
    this.originalHandlers.set(toolName, handler);
  }

  /**
   * Execute a tool with event logging
   * 
   * Main entry point for tool execution. Orchestrates the complete lifecycle:
   * 1. Create command from tool name and arguments
   * 2. Log PRE-event (with before_state)
   * 3. Execute tool handler
   * 4. Log POST-event (with after_state and status)
   * 
   * @param toolName - Tool name (e.g., "create_issue")
   * @param args - Tool arguments
   * @param correlationId - Optional correlation ID for idempotency
   * @returns Promise that resolves to ToolResult
   */
  async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    correlationId?: string
  ): Promise<ToolResult> {
    try {
      // Create command from tool name and arguments
      const command = createCommand(toolName, args);

      // Execute with safety (event logging)
      const result = await this.executeWithSafety(command, correlationId);

      // Convert ExecutionResult to ToolResult
      if (result.success) {
        return {
          success: true,
          data: result.data,
        };
      } else {
        return {
          success: false,
          error: result.error ?? {
            code: 'EXECUTION_ERROR',
            message: 'Tool execution failed',
          },
        };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Execution engine error',
        toolName,
        error: errorMessage,
      });

      return {
        success: false,
        error: {
          code: 'EXECUTION_ERROR',
          message: errorMessage,
        },
      };
    }
  }

  /**
   * Execute command with safety (event logging)
   * 
   * Internal execution method with event logging. Handles:
   * - Before_state extraction (empty for CREATE, current state for others)
   * - PRE-event logging
   * - Tool handler execution
   * - After_state extraction (Jira API response or error details)
   * - POST-event logging
   * 
   * @param command - Command to execute
   * @param correlationId - Optional correlation ID for idempotency
   * @returns Promise that resolves to ExecutionResult
   */
  async executeWithSafety(
    command: { toolName: string; operation: string; issueKeys: string[]; args: Record<string, unknown> },
    correlationId?: string
  ): Promise<ExecutionResult> {
    // Generate correlation ID if not provided
    const finalCorrelationId = correlationId ?? this.generateCorrelationId();

    // Check idempotency BEFORE PRE-event logging (if IdempotencyManager is available)
    if (this.idempotencyManager && finalCorrelationId) {
      try {
        const cachedResult = await this.idempotencyManager.checkIdempotency(finalCorrelationId);
        if (cachedResult) {
          // Cache hit - return cached result immediately without executing tool handler or logging events
          logger.info({
            msg: 'Idempotency cache hit, returning cached result',
            toolName: command.toolName,
            correlationId: finalCorrelationId,
          });

          // Convert CachedResult to ExecutionResult
          return {
            success: true,
            data: cachedResult.data,
          };
        }
        // Cache miss - proceed with normal execution flow
        logger.debug({
          msg: 'Idempotency cache miss, proceeding with execution',
          toolName: command.toolName,
          correlationId: finalCorrelationId,
        });
      } catch (error) {
        // If idempotency check fails, log warning and proceed with execution (fail open)
        logger.warn({
          msg: 'Idempotency check failed, proceeding with execution (fail open)',
          toolName: command.toolName,
          correlationId: finalCorrelationId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    let eventId: string | undefined;
    let beforeState: Record<string, unknown> = {};
    let afterState: Record<string, unknown> = {};
    let transactionClient: PoolClient | null = null;
    let transactionCommitted = false;

    try {
      // Extract before_state based on operation type
      if (command.operation === 'CREATE') {
        // Empty before_state for CREATE operations
        beforeState = {};
      } else if (command.toolName === 'transition_issues' && command.issueKeys.length > 0) {
        // Batch transition_issues: before_state = { "KEY-1": { status }, "KEY-2": { status }, ... }
        try {
          const keyedBefore: Record<string, { status: string }> = {};
          for (const issueKey of command.issueKeys) {
            try {
              const issue = await this.jiraClient.request<{
                key: string;
                fields: { status?: { name: string } };
              }>('GET', `issue/${issueKey}?fields=status`);
              keyedBefore[issue.key] = {
                status: issue.fields?.status?.name ?? 'Unknown',
              };
            } catch (err) {
              logger.warn({
                msg: 'Failed to get before_state for issue in batch',
                issueKey,
                error: err instanceof Error ? err.message : String(err),
              });
              keyedBefore[issueKey] = { status: 'Unknown' };
            }
          }
          beforeState = keyedBefore;
        } catch (error) {
          logger.warn({
            msg: 'Failed to get before_state for transition_issues batch',
            error: error instanceof Error ? error.message : String(error),
          });
          beforeState = {};
        }
      } else {
        // For UPDATE/DELETE/TRANSITION (single-issue), get current state from Jira
        if (command.issueKeys.length > 0) {
          try {
            const issueKey = command.issueKeys[0];
            // For UPDATE operations, fetch all fields that might be updated for rollback support
            // For other operations, only fetch status
            const fieldsToFetch = command.operation === 'UPDATE'
              ? 'summary,description,priority,labels,assignee,status'
              : 'status';
            const issue = await this.jiraClient.request<{
              key: string;
              fields: {
                summary?: string;
                description?: unknown;
                priority?: { name: string } | null;
                labels?: string[];
                assignee?: { accountId?: string; emailAddress?: string } | null;
                status?: { name: string };
                [key: string]: unknown;
              };
            }>('GET', `issue/${issueKey}?fields=${fieldsToFetch}`);

            // Build before_state with all relevant fields for rollback
            beforeState = {
              issue_key: issue.key,
              status: issue.fields?.status?.name ?? 'Unknown',
            };

            // For UPDATE operations, include all fields that can be rolled back
            if (command.operation === 'UPDATE') {
              if (issue.fields.summary !== undefined) {
                beforeState.summary = issue.fields.summary;
              }
              if (issue.fields.description !== undefined) {
                beforeState.description = issue.fields.description;
              }
              if (issue.fields.priority !== undefined && issue.fields.priority !== null) {
                beforeState.priority = issue.fields.priority.name;
              }
              if (issue.fields.labels !== undefined) {
                beforeState.labels = issue.fields.labels;
              }
              if (issue.fields.assignee !== undefined && issue.fields.assignee !== null) {
                beforeState.assignee = issue.fields.assignee.accountId || issue.fields.assignee.emailAddress;
              }
            }
          } catch (error) {
            // If we can't get before_state, use empty object
            logger.warn({
              msg: 'Failed to get before_state for event logging',
              issueKey: command.issueKeys[0],
              error: error instanceof Error ? error.message : String(error),
            });
            beforeState = {};
          }
        }
      }

      // Log PRE-event within transaction (will be committed after POST-event)
      // Use database transaction to ensure atomicity of PRE/POST event logging (AC5)
      // Note: finalCorrelationId was already generated/validated above in idempotency check
      
      try {
        // Get a connection from the pool for transaction management
        const pool = getConnectionPool();
        transactionClient = await pool.connect();
        
        // Start transaction
        await transactionClient.query('BEGIN');
        
        // Log PRE-event within transaction using raw SQL
        const preEventId = await this.logPreEventWithClientTransaction(
          command,
          beforeState,
          finalCorrelationId,
          transactionClient
        );
        
        eventId = preEventId;
      } catch (error) {
        // Rollback transaction on error
        if (transactionClient) {
          try {
            await transactionClient.query('ROLLBACK');
          } catch (rollbackError) {
            logger.error({
              msg: 'Failed to rollback transaction after PRE-event error',
              error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
            });
          } finally {
            transactionClient.release();
            transactionClient = null;
          }
        }
        
        // Event logging failure shouldn't prevent operation execution
        logger.error({
          msg: 'PRE-event logging failed, continuing with operation',
          toolName: command.toolName,
          error: error instanceof Error ? error.message : String(error),
        });
        eventId = undefined;
      }

      // Execute original tool handler (not wrapped handler to avoid circular dependency)
      const originalHandler = this.originalHandlers.get(command.toolName);
      if (!originalHandler) {
        throw new Error(`Original handler for tool '${command.toolName}' not found`);
      }

      const toolResult = await originalHandler(command.args);
      const executionResult = toolResultToExecutionResult(toolResult);

      // Extract after_state from result
      if (executionResult.success) {
        // For successful operations, after_state is the result data
        afterState = executionResult.data ?? {};
        
        // For CREATE operations, extract issue_key from result
        if (command.operation === 'CREATE' && executionResult.data?.issue_key) {
          command.issueKeys = [executionResult.data.issue_key as string];
        }
      } else {
        // For failed operations, after_state includes error details
        afterState = {
          error: executionResult.error,
        };
      }

      // Log POST-event within the same transaction as PRE-event for atomicity (AC5)
      if (eventId && transactionClient) {
        try {
          // Update event with POST-event data using the same transaction
          await this.logPostEventWithClientTransaction(
            eventId,
            executionResult,
            afterState,
            transactionClient,
            command
          );
          
          // Commit transaction (both PRE and POST events are now committed atomically)
          await transactionClient.query('COMMIT');
          transactionCommitted = true;
        } catch (error) {
          // Rollback transaction if POST-event logging fails
          try {
            await transactionClient.query('ROLLBACK');
            logger.warn({
              msg: 'POST-event logging failed, transaction rolled back (PRE-event not committed)',
              eventId,
              toolName: command.toolName,
              error: error instanceof Error ? error.message : String(error),
            });
          } catch (rollbackError) {
            logger.error({
              msg: 'Failed to rollback transaction after POST-event error',
              error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
            });
          }
        } finally {
          // Release transaction client
          if (transactionClient) {
            transactionClient.release();
            transactionClient = null;
          }
        }
      } else if (eventId) {
        // If we have eventId but no transaction, log POST-event without transaction
        // This shouldn't happen in normal flow, but handle gracefully
        try {
          await this.eventLogger.logPostEvent(eventId, executionResult, afterState);
        } catch (error) {
          logger.error({
            msg: 'POST-event logging failed, operation completed successfully',
            eventId,
            toolName: command.toolName,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return executionResult;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      // Log POST-event with failure status within the same transaction
      if (eventId && transactionClient) {
        try {
          await this.logPostEventWithClientTransaction(
            eventId,
            {
              success: false,
              error: {
                code: 'EXECUTION_ERROR',
                message: errorMessage,
              },
            },
            {
              error: {
                code: 'EXECUTION_ERROR',
                message: errorMessage,
              },
            },
            transactionClient
          );
          
          // Commit transaction even for failed operations (POST-event with FAILED status)
          await transactionClient.query('COMMIT');
          transactionCommitted = true;
        } catch (logError) {
          // Rollback if POST-event logging fails
          try {
            await transactionClient.query('ROLLBACK');
            logger.warn({
              msg: 'POST-event logging failed for failed operation, transaction rolled back',
              eventId,
              error: logError instanceof Error ? logError.message : String(logError),
            });
          } catch (rollbackError) {
            logger.error({
              msg: 'Failed to rollback transaction after POST-event error',
              error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
            });
          }
        } finally {
          // Release transaction client
          if (transactionClient) {
            transactionClient.release();
            transactionClient = null;
          }
        }
      } else if (eventId) {
        // Fallback: log POST-event without transaction
        try {
          await this.eventLogger.logPostEvent(
            eventId,
            {
              success: false,
              error: {
                code: 'EXECUTION_ERROR',
                message: errorMessage,
              },
            },
            {
              error: {
                code: 'EXECUTION_ERROR',
                message: errorMessage,
              },
            }
          );
        } catch (logError) {
          logger.error({
            msg: 'POST-event logging failed for failed operation',
            eventId,
            error: logError instanceof Error ? logError.message : String(logError),
          });
        }
      }

      return {
        success: false,
        error: {
          code: 'EXECUTION_ERROR',
          message: errorMessage,
        },
      };
    } finally {
      // Ensure transaction client is released if not already released
      if (transactionClient && !transactionCommitted) {
        try {
          // Transaction not committed, rollback
          await transactionClient.query('ROLLBACK');
        } catch (rollbackError) {
          logger.error({
            msg: 'Failed to rollback transaction in finally block',
            error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
          });
        } finally {
          transactionClient.release();
        }
      }
    }
  }

  /**
   * Log PRE-event using raw SQL within a client transaction
   * 
   * Uses the provided pg client to log PRE-event within an existing transaction.
   * 
   * @param command - Command being executed
   * @param beforeState - Before state snapshot
   * @param correlationId - Correlation ID
   * @param client - PostgreSQL client with active transaction
   * @returns Promise that resolves to event_id
   */
  private async logPreEventWithClientTransaction(
    command: { toolName: string; operation: string; issueKeys: string[] },
    beforeState: Record<string, unknown>,
    correlationId: string,
    client: PoolClient
  ): Promise<string> {
    // Insert PRE-event using raw SQL within the transaction
    const result = await client.query<{ event_id: string }>(
      `INSERT INTO event_store (
        correlation_id, tool_name, issue_keys, operation, 
        before_state, after_state, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING event_id`,
      [
        correlationId,
        command.toolName,
        command.issueKeys,
        command.operation,
        JSON.stringify(beforeState),
        JSON.stringify({}),
        'SUCCESS',
      ]
    );
    const row = result.rows[0];
    if (!row) throw new Error('PRE-event insert did not return event_id');
    return row.event_id;
  }

  /**
   * Log POST-event using raw SQL within a client transaction
   * 
   * Uses the provided pg client to update the event with POST-event data.
   * 
   * @param eventId - Event ID from PRE-event
   * @param result - Execution result
   * @param afterState - After state snapshot
   * @param client - PostgreSQL client with active transaction
   * @returns Promise that resolves when POST-event is logged
   */
  private async logPostEventWithClientTransaction(
    eventId: string,
    result: ExecutionResult,
    afterState: Record<string, unknown>,
    client: PoolClient,
    command?: { operation: string; issueKeys: string[] }
  ): Promise<void> {
    const status = result.success ? 'SUCCESS' : 'FAILED';
    const finalAfterState = result.success
      ? afterState
      : {
          ...afterState,
          error: result.error,
        };

    // Update event with POST-event data using raw SQL within the transaction
    // For CREATE operations, also update issue_keys if they were extracted from the result
    const finalIssueKeys = command && command.issueKeys.length > 0 
      ? command.issueKeys 
      : (result.success && result.data?.issue_key ? [result.data.issue_key as string] : null);
    
    if (finalIssueKeys && finalIssueKeys.length > 0) {
      // Update including issue_keys
      await client.query(
        `UPDATE event_store 
         SET after_state = $1, status = $2, issue_keys = $3
         WHERE event_id = $4`,
        [JSON.stringify(finalAfterState), status, finalIssueKeys, eventId]
      );
    } else {
      // Update without issue_keys (they were already set in PRE-event)
      await client.query(
        `UPDATE event_store 
         SET after_state = $1, status = $2
         WHERE event_id = $3`,
        [JSON.stringify(finalAfterState), status, eventId]
      );
    }
  }

  /**
   * Generate correlation ID if not provided
   * 
   * @returns Generated correlation ID
   */
  private generateCorrelationId(): string {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}
