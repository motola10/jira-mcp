import { fetch } from 'undici';
import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { removeFromSprintSchema, type RemoveFromSprintInput } from '../schemas/remove-from-sprint.schema.js';
import { createAuthHeader } from '@/jira/client/auth.js';
import type { JiraConfig } from '@/config/jira.config.js';

/**
 * Remove from Sprint Output
 */
interface RemoveFromSprintOutput {
  removed: boolean;
}

/**
 * Backlog Removal Request Body
 */
interface BacklogRemovalRequest {
  issues: string[];
}

/**
 * Create Remove from Sprint Handler Factory
 * 
 * Creates a tool handler function for remove_from_sprint tool.
 * The handler is bound to the provided dependencies (JiraConfig).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns Tool handler function
 */
export function createRemoveFromSprintHandler(jiraConfig: JiraConfig): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = removeFromSprintSchema.safeParse(input);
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

    return removeFromSprint(parseResult.data, jiraConfig);
  };
}

/**
 * Remove from Sprint Tool Implementation
 * 
 * Removes a Jira issue from its current sprint and returns it to the backlog.
 * If the issue is already in the backlog, the operation returns success (idempotent behavior).
 * 
 * NOTE: This is a mutating operation and logs at warning level.
 * 
 * @param input - Validated remove from sprint input
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns ToolResult with removal confirmation on success, error on failure
 */
async function removeFromSprint(
  input: RemoveFromSprintInput,
  jiraConfig: JiraConfig
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Log at warning level for mutating operation
    logger.warn({
      msg: 'Removing Jira issue from sprint (mutating operation)',
      issueKey: input.issue_key,
    });

    // Remove issue from sprint via Agile API
    const baseUrl = jiraConfig.baseUrl.trim().replace(/\/$/, '');
    const url = `${baseUrl}/rest/agile/1.0/backlog/issue`;
    const authHeader = createAuthHeader(jiraConfig.email, jiraConfig.apiToken);

    const removalRequest: BacklogRemovalRequest = {
      issues: [input.issue_key],
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(removalRequest),
    });

    // Handle non-ok responses
    if (!response.ok) {
      const executionTime = Date.now() - startTime;
      const error = await handleAgileApiError(response, input);

      logger.error({
        msg: 'Remove from sprint tool execution failed',
        toolName: 'remove_from_sprint',
        executionTime,
        issueKey: input.issue_key,
        statusCode: response.status,
        error: error.message,
      });

      return {
        success: false,
        error: {
          code: error.code,
          message: error.message,
        },
      };
    }

    const executionTime = Date.now() - startTime;

    // Log successful removal at warning level
    logger.warn({
      msg: 'Remove from sprint tool executed successfully (mutating operation)',
      toolName: 'remove_from_sprint',
      executionTime,
      issueKey: input.issue_key,
    });

    const output: RemoveFromSprintOutput = {
      removed: true,
    };

    return {
      success: true,
      data: output,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle unexpected errors
    logger.error({
      msg: 'Remove from sprint tool execution failed with unexpected error',
      toolName: 'remove_from_sprint',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
    });

    return {
      success: false,
      error: {
        code: 'REMOVE_FROM_SPRINT_ERROR',
        message: error instanceof Error ? error.message : 'Issue removal from sprint failed',
      },
    };
  }
}

/**
 * Handle Agile API error responses
 * 
 * Normalizes Jira Agile API errors to human-readable messages.
 * 
 * @param response - Fetch Response object
 * @param input - Remove from sprint input (for context)
 * @returns Normalized error with code and message
 */
async function handleAgileApiError(
  response: Awaited<ReturnType<typeof fetch>>,
  input: RemoveFromSprintInput
): Promise<{ code: string; message: string }> {
  const statusCode = response.status;

  // Try to parse error body
  let errorBody: unknown;
  try {
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      errorBody = await response.json();
    } else {
      errorBody = await response.text();
    }
  } catch {
    errorBody = {};
  }

  // Handle specific error codes
  if (statusCode === 404) {
    // Issue doesn't exist
    let message = `Issue '${input.issue_key}' does not exist`;
    if (errorBody && typeof errorBody === 'object' && errorBody !== null) {
      const body = errorBody as Record<string, unknown>;
      if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
        const errorMsg = String(body.errorMessages[0]);
        // Always include issue key in the message for clarity
        if (errorMsg.toLowerCase().includes('issue')) {
          message = `${errorMsg} (Issue: ${input.issue_key})`;
        } else {
          message = `${errorMsg} (Issue: ${input.issue_key})`;
        }
      }
    }
    return {
      code: 'JIRA_NOT_FOUND',
      message,
    };
  }

  if (statusCode === 400) {
    // Try to extract more specific error message from body
    let message = 'Invalid request to remove issue from sprint';
    if (errorBody && typeof errorBody === 'object' && errorBody !== null) {
      const body = errorBody as Record<string, unknown>;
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

    return {
      code: 'VALIDATION_ERROR',
      message: message || 'Invalid request parameters',
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied. You don't have permission to remove issue '${input.issue_key}' from sprint`,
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

  // Extract message from error body if available
  let message = `HTTP ${statusCode} error`;
  if (errorBody && typeof errorBody === 'object' && errorBody !== null) {
    const body = errorBody as Record<string, unknown>;
    if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
      message = String(body.errorMessages[0]);
    } else if (typeof body.message === 'string') {
      message = body.message;
    }
  }

  return {
    code: 'JIRA_API_ERROR',
    message,
  };
}
