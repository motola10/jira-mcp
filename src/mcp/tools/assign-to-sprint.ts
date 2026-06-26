import { fetch } from 'undici';
import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { assignToSprintSchema, type AssignToSprintInput } from '../schemas/assign-to-sprint.schema.js';
import { createAuthHeader } from '@/jira/client/auth.js';
import type { JiraConfig } from '@/config/jira.config.js';

/**
 * Assign to Sprint Output
 */
interface AssignToSprintOutput {
  assigned: boolean;
}

/**
 * Sprint Response from Jira Agile API
 */
interface SprintResponse {
  id: number;
  state: 'active' | 'closed' | 'future';
  name: string;
  [key: string]: unknown;
}

/**
 * Sprint Assignment Request Body
 */
interface SprintAssignmentRequest {
  issues: string[];
}

/**
 * Create Assign to Sprint Handler Factory
 * 
 * Creates a tool handler function for assign_to_sprint tool.
 * The handler is bound to the provided dependencies (JiraConfig).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns Tool handler function
 */
export function createAssignToSprintHandler(jiraConfig: JiraConfig): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = assignToSprintSchema.safeParse(input);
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

    return assignToSprint(parseResult.data, jiraConfig);
  };
}

/**
 * Assign to Sprint Tool Implementation
 * 
 * Assigns a Jira issue to an active sprint.
 * Validates that the sprint exists and is active before assignment.
 * 
 * NOTE: This is a mutating operation and logs at warning level.
 * 
 * @param input - Validated assign to sprint input
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns ToolResult with assignment confirmation on success, error on failure
 */
async function assignToSprint(
  input: AssignToSprintInput,
  jiraConfig: JiraConfig
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Log at warning level for mutating operation
    logger.warn({
      msg: 'Assigning Jira issue to sprint (mutating operation)',
      issueKey: input.issue_key,
      sprintId: input.sprint_id,
    });

    // Validate sprint exists and is active
    let sprint: SprintResponse | null;
    try {
      sprint = await validateSprint(input.sprint_id, jiraConfig);
    } catch (error) {
      // Handle sprint validation errors (401, 403, 500, etc.)
      if (error instanceof SprintValidationError) {
        const executionTime = Date.now() - startTime;
        const normalizedError = handleSprintValidationError(error, input);

        logger.error({
          msg: 'Assign to sprint tool execution failed - Sprint validation error',
          toolName: 'assign_to_sprint',
          executionTime,
          issueKey: input.issue_key,
          sprintId: input.sprint_id,
          statusCode: error.statusCode,
          error: normalizedError.message,
        });

        return {
          success: false,
          error: {
            code: normalizedError.code,
            message: normalizedError.message,
          },
        };
      }

      // Re-throw unexpected errors
      throw error;
    }

    if (!sprint) {
      const executionTime = Date.now() - startTime;
      logger.error({
        msg: 'Assign to sprint tool execution failed - Sprint not found',
        toolName: 'assign_to_sprint',
        executionTime,
        issueKey: input.issue_key,
        sprintId: input.sprint_id,
      });

      return {
        success: false,
        error: {
          code: 'SPRINT_NOT_FOUND',
          message: `Sprint '${input.sprint_id}' does not exist`,
        },
      };
    }

    // Check if sprint is active
    if (sprint.state !== 'active') {
      const executionTime = Date.now() - startTime;
      logger.error({
        msg: 'Assign to sprint tool execution failed - Sprint is not active',
        toolName: 'assign_to_sprint',
        executionTime,
        issueKey: input.issue_key,
        sprintId: input.sprint_id,
        sprintState: sprint.state,
      });

      return {
        success: false,
        error: {
          code: 'SPRINT_NOT_ACTIVE',
          message: `Sprint '${input.sprint_id}' is ${sprint.state}. Only active sprints can have issues assigned.`,
        },
      };
    }

    // Assign issue to sprint via Agile API
    const baseUrl = jiraConfig.baseUrl.trim().replace(/\/$/, '');
    const url = `${baseUrl}/rest/agile/1.0/sprint/${input.sprint_id}/issue`;
    const authHeader = createAuthHeader(jiraConfig.email, jiraConfig.apiToken);

    const assignmentRequest: SprintAssignmentRequest = {
      issues: [input.issue_key],
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(assignmentRequest),
    });

    // Handle non-ok responses
    if (!response.ok) {
      const executionTime = Date.now() - startTime;
      const error = await handleAgileApiError(response, input);

      logger.error({
        msg: 'Assign to sprint tool execution failed',
        toolName: 'assign_to_sprint',
        executionTime,
        issueKey: input.issue_key,
        sprintId: input.sprint_id,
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

    // Log successful assignment at warning level
    logger.warn({
      msg: 'Assign to sprint tool executed successfully (mutating operation)',
      toolName: 'assign_to_sprint',
      executionTime,
      issueKey: input.issue_key,
      sprintId: input.sprint_id,
    });

    const output: AssignToSprintOutput = {
      assigned: true,
    };

    return {
      success: true,
      data: output,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle unexpected errors
    logger.error({
      msg: 'Assign to sprint tool execution failed with unexpected error',
      toolName: 'assign_to_sprint',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
      sprintId: input.sprint_id,
    });

    return {
      success: false,
      error: {
        code: 'ASSIGN_TO_SPRINT_ERROR',
        message: error instanceof Error ? error.message : 'Issue assignment to sprint failed',
      },
    };
  }
}

/**
 * Sprint Validation Error
 * Used to pass status code information from validateSprint to caller
 */
class SprintValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly errorBody?: unknown
  ) {
    super(message);
    this.name = 'SprintValidationError';
  }
}

/**
 * Validate sprint exists and return sprint details
 * 
 * @param sprintId - Sprint ID to validate
 * @param jiraConfig - Jira configuration
 * @returns Sprint details if found, null if not found
 * @throws SprintValidationError if API call fails (with status code information)
 */
async function validateSprint(
  sprintId: string,
  jiraConfig: JiraConfig
): Promise<SprintResponse | null> {
  const baseUrl = jiraConfig.baseUrl.trim().replace(/\/$/, '');
  const url = `${baseUrl}/rest/agile/1.0/sprint/${sprintId}`;
  const authHeader = createAuthHeader(jiraConfig.email, jiraConfig.apiToken);

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': authHeader,
      'Accept': 'application/json',
    },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    // Extract error body for context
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

    // Throw SprintValidationError with status code information
    throw new SprintValidationError(
      `Failed to validate sprint: HTTP ${response.status}`,
      response.status,
      errorBody
    );
  }

  return (await response.json()) as SprintResponse;
}

/**
 * Handle Agile API error responses
 * 
 * Normalizes Jira Agile API errors to human-readable messages.
 * 
 * @param response - Fetch Response object
 * @param input - Assign to sprint input (for context)
 * @returns Normalized error with code and message
 */
async function handleAgileApiError(
  response: Awaited<ReturnType<typeof fetch>>,
  input: AssignToSprintInput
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
    // Could be sprint not found or issue not found
    let message = `Sprint '${input.sprint_id}' or issue '${input.issue_key}' does not exist`;
    if (errorBody && typeof errorBody === 'object' && errorBody !== null) {
      const body = errorBody as Record<string, unknown>;
      if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
        const errorMsg = String(body.errorMessages[0]);
        // Always include issue key in the message for clarity
        if (errorMsg.toLowerCase().includes('issue')) {
          message = `${errorMsg} (Issue: ${input.issue_key})`;
        } else {
          // If error message doesn't mention issue, include both sprint and issue in message
          message = `${errorMsg} (Sprint: ${input.sprint_id}, Issue: ${input.issue_key})`;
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
    let message = 'Invalid sprint assignment request';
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

    // Check for common error messages
    if (message.toLowerCase().includes('closed') || message.toLowerCase().includes('sprint')) {
      return {
        code: 'SPRINT_NOT_ACTIVE',
        message: message || `Cannot assign issue to sprint '${input.sprint_id}'`,
      };
    }

    return {
      code: 'VALIDATION_ERROR',
      message: message || 'Invalid sprint assignment parameters',
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied. You don't have permission to assign issues to sprint '${input.sprint_id}'`,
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

/**
 * Handle sprint validation errors
 * 
 * Normalizes sprint validation errors (from validateSprint) to human-readable messages.
 * 
 * @param error - SprintValidationError from validateSprint
 * @param input - Assign to sprint input (for context)
 * @returns Normalized error with code and message
 */
function handleSprintValidationError(
  error: SprintValidationError,
  input: AssignToSprintInput
): { code: string; message: string } {
  const statusCode = error.statusCode;

  if (statusCode === 401) {
    return {
      code: 'JIRA_AUTHENTICATION_ERROR',
      message: 'Authentication failed. Please check your Jira credentials.',
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied. You don't have permission to view sprint '${input.sprint_id}'`,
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
  let message = `Failed to validate sprint: HTTP ${statusCode}`;
  if (error.errorBody && typeof error.errorBody === 'object' && error.errorBody !== null) {
    const body = error.errorBody as Record<string, unknown>;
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
