import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { transitionIssueSchema, type TransitionIssueInput } from '../schemas/transition-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { TransitionMapperError } from '@/jira/transitions/types.js';

/**
 * Transition Issue Output
 */
interface TransitionIssueOutput {
  transitioned: boolean;
}

/**
 * Jira API Transition Request Body
 */
interface TransitionRequest {
  transition: {
    id: number;
  };
}

/**
 * Create Transition Issue Handler Factory
 * 
 * Creates a tool handler function for transition_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, TransitionMapper).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param transitionMapper - TransitionMapper instance for status-to-transition resolution
 * @returns Tool handler function
 */
export function createTransitionIssueHandler(
  jiraClient: JiraClient,
  transitionMapper: TransitionMapper
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = transitionIssueSchema.safeParse(input);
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

    return transitionIssue(parseResult.data, jiraClient, transitionMapper);
  };
}

/**
 * Transition Issue Tool Implementation
 * 
 * Transitions a Jira issue through workflow states using human-readable status names.
 * Uses TransitionMapper to resolve status name to transition ID and validate transition legality.
 * 
 * NOTE: This is a mutating operation and logs at warning level.
 * 
 * @param input - Validated transition issue input
 * @param jiraClient - JiraClient instance for API calls
 * @param transitionMapper - TransitionMapper instance for status-to-transition resolution
 * @returns ToolResult with transition confirmation on success, error on failure
 */
async function transitionIssue(
  input: TransitionIssueInput,
  jiraClient: JiraClient,
  transitionMapper: TransitionMapper
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Log at warning level for mutating operation
    logger.warn({
      msg: 'Transitioning Jira issue (mutating operation)',
      issueKey: input.issue_key,
      targetStatus: input.target_status,
    });

    // Use TransitionMapper to resolve target_status to transition ID
    // TransitionMapper handles:
    // - Querying available transitions from Jira API
    // - Validating transition legality from current issue state
    // - Handling ambiguous status names (multiple transitions to same status)
    // - Returning human-readable errors for invalid status names
    let transitionId: number;
    try {
      transitionId = await transitionMapper.resolveTransition(input.issue_key, input.target_status);
    } catch (error) {
      // Handle TransitionMapper errors (invalid status, ambiguous status, etc.)
      if (error instanceof TransitionMapperError) {
        const executionTime = Date.now() - startTime;
        logger.error({
          msg: 'Transition issue tool execution failed - TransitionMapper error',
          toolName: 'transition_issue',
          executionTime,
          issueKey: input.issue_key,
          targetStatus: input.target_status,
          error: error.message,
        });

        return {
          success: false,
          error: {
            code: 'TRANSITION_MAPPER_ERROR',
            message: error.message,
          },
        };
      }

      // Re-throw unexpected errors
      throw error;
    }

    // Execute transition via Jira API
    const transitionRequest: TransitionRequest = {
      transition: {
        id: transitionId,
      },
    };

    // Jira POST /rest/api/3/issue/{key}/transitions returns 204 No Content on success
    await jiraClient.request<void>(
      'POST',
      `issue/${input.issue_key}/transitions`,
      transitionRequest
    );

    const executionTime = Date.now() - startTime;

    // Log successful transition at warning level
    logger.warn({
      msg: 'Transition issue tool executed successfully (mutating operation)',
      toolName: 'transition_issue',
      executionTime,
      issueKey: input.issue_key,
      targetStatus: input.target_status,
      transitionId,
    });

    const output: TransitionIssueOutput = {
      transitioned: true,
    };

    return {
      success: true,
      data: output,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input);

      logger.error({
        msg: 'Transition issue tool execution failed',
        toolName: 'transition_issue',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        issueKey: input.issue_key,
        targetStatus: input.target_status,
      });

      return {
        success: false,
        error: {
          code: normalizedError.code,
          message: normalizedError.message,
        },
      };
    }

    // Handle unexpected errors
    logger.error({
      msg: 'Transition issue tool execution failed with unexpected error',
      toolName: 'transition_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
      targetStatus: input.target_status,
    });

    return {
      success: false,
      error: {
        code: 'TRANSITION_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Issue transition failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * Handles transition-specific error scenarios (invalid transition, issue not found, access denied).
 * 
 * @param apiError - Jira API error
 * @param input - Transition issue input (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  input: TransitionIssueInput
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue '${input.issue_key}' does not exist or you don't have permission to access it`,
    };
  }

  if (statusCode === 400) {
    // Try to extract more specific error message from body
    let message = apiError.message;
    if (apiError.body && typeof apiError.body === 'object' && apiError.body !== null) {
      const body = apiError.body as Record<string, unknown>;
      if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
        message = String(body.errorMessages[0]);
      } else if (typeof body.errors === 'object' && body.errors !== null) {
        const errors = body.errors as Record<string, unknown>;
        const firstErrorKey = Object.keys(errors)[0];
        if (firstErrorKey && typeof errors[firstErrorKey] === 'string') {
          message = String(errors[firstErrorKey]);
        }
      }
    }

    // Check for common error messages
    if (message.toLowerCase().includes('transition') || message.toLowerCase().includes('cannot')) {
      return {
        code: 'INVALID_TRANSITION',
        message: message || `Cannot transition issue '${input.issue_key}' to '${input.target_status}'`,
      };
    }

    return {
      code: 'VALIDATION_ERROR',
      message: message || 'Invalid transition parameters',
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to issue '${input.issue_key}'. You don't have permission to transition this issue`,
    };
  }

  if (statusCode === 401) {
    return {
      code: 'JIRA_AUTHENTICATION_ERROR',
      message: 'Authentication failed. Please check your Jira credentials.',
    };
  }

  if (statusCode === 429) {
    return {
      code: 'JIRA_RATE_LIMIT_EXCEEDED',
      message: 'Rate limit exceeded. Please retry after a few seconds.',
    };
  }

  if (statusCode >= 500) {
    return {
      code: 'JIRA_SERVER_ERROR',
      message: 'Jira server error. Please retry later.',
    };
  }

  return {
    code: 'JIRA_API_ERROR',
    message: apiError.message || `HTTP ${statusCode} error`,
  };
}
