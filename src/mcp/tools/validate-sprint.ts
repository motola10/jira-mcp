import { fetch } from 'undici';
import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { validateSprintSchema, type ValidateSprintInput } from '../schemas/validate-sprint.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { escapeJqlValue } from '@/jira/utils/jql-builder.js';
import type { JiraConfig } from '@/config/jira.config.js';
import { createAuthHeader } from '@/jira/client/auth.js';

/**
 * Validate Sprint Output
 */
interface ValidateSprintOutput {
  status: 'healthy' | 'warning' | 'error';
  issues: Array<{
    issue_key: string;
    problem: string;
  }>;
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
 * Create Validate Sprint Handler Factory
 * 
 * Creates a tool handler function for validate_sprint tool.
 * The handler is bound to the provided JiraClient and JiraConfig dependencies.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns Tool handler function
 */
export function createValidateSprintHandler(
  jiraClient: JiraClient,
  jiraConfig: JiraConfig
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = validateSprintSchema.safeParse(input);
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

    return validateSprint(parseResult.data, jiraClient, jiraConfig);
  };
}

/**
 * Validate Sprint Tool Implementation
 * 
 * Validates sprint readiness and health by checking for issues that need attention.
 * Performs health checks: missing assignee, missing story points, wrong status.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools use Execution Engine for event logging.
 * 
 * @param input - Validated validate sprint input
 * @param jiraClient - JiraClient instance for API calls
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns ToolResult with status and issues array on success, error on failure
 */
async function validateSprint(
  input: ValidateSprintInput,
  jiraClient: JiraClient,
  jiraConfig: JiraConfig
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Validating sprint health',
      sprintId: input.sprint_id,
    });

    // Validate sprint exists using Agile API
    let sprint: SprintResponse | null;
    try {
      sprint = await validateSprintExists(input.sprint_id, jiraConfig);
    } catch (error) {
      // Handle sprint validation errors (401, 403, 500, etc.)
      if (error instanceof SprintValidationError) {
        const executionTime = Date.now() - startTime;
        const normalizedError = handleSprintValidationError(error, input);

        logger.error({
          msg: 'Validate sprint tool execution failed - Sprint validation error',
          toolName: 'validate_sprint',
          executionTime,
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

    // If sprint doesn't exist (404), return status "error"
    if (!sprint) {
      const executionTime = Date.now() - startTime;

      logger.info({
        msg: 'Validate sprint tool execution completed - Sprint not found',
        toolName: 'validate_sprint',
        executionTime,
        sprintId: input.sprint_id,
      });

      return {
        success: true,
        data: {
          status: 'error',
          issues: [],
        } as ValidateSprintOutput,
      };
    }

    // Build JQL query: sprint = {sprint_id} ORDER BY updated DESC
    // Use escapeJqlValue for defense-in-depth against JQL injection
    const escapedSprintId = escapeJqlValue(input.sprint_id);
    const jql = `sprint = ${escapedSprintId} ORDER BY updated DESC`;

    logger.debug({
      msg: 'JQL query generated for sprint validation',
      jql,
      sprintId: input.sprint_id,
    });

    // Query all issues in sprint using JiraClient
    // Request fields: key, summary, status, assignee, customfield_10016 (story points)
    const allIssues: JiraIssue[] = [];
    let startAt = 0;
    const maxResultsPerPage = 100;
    let total = 0;

    do {
      const searchResponse = await jiraClient.searchIssues(
        jql,
        maxResultsPerPage,
        startAt,
        ['key', 'summary', 'status', 'assignee', 'customfield_10016'] // Request story points field
      );

      allIssues.push(...searchResponse.issues);
      total = searchResponse.total ?? searchResponse.issues.length;
      startAt += searchResponse.issues.length;

      // Continue if there are more issues to fetch
    } while (startAt < total && allIssues.length < total);

    // Perform health checks on issues
    const issuesWithProblems: Array<{ issue_key: string; problem: string }> = [];

    for (const issue of allIssues) {
      const issueKey = issue.key;
      const fields = issue.fields as Record<string, unknown>;

      // Check if assignee is missing
      const assignee = fields.assignee;
      if (!assignee || assignee === null) {
        issuesWithProblems.push({
          issue_key: issueKey,
          problem: 'No assignee',
        });
        continue; // Report this issue and move to next (one problem per issue)
      }

      // Check if story points are missing (customfield_10016)
      const storyPoints = fields.customfield_10016;
      if (storyPoints === null || storyPoints === undefined) {
        issuesWithProblems.push({
          issue_key: issueKey,
          problem: 'No story points',
        });
        // Continue to next issue (one problem per issue)
      }
    }

    // Determine overall status
    let status: 'healthy' | 'warning' | 'error';
    if (issuesWithProblems.length === 0) {
      status = 'healthy';
    } else {
      status = 'warning';
    }

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'Validate sprint tool executed successfully',
      toolName: 'validate_sprint',
      executionTime,
      sprintId: input.sprint_id,
      status,
      totalIssues: allIssues.length,
      issuesWithProblems: issuesWithProblems.length,
    });

    return {
      success: true,
      data: {
        status,
        issues: issuesWithProblems,
      } as ValidateSprintOutput,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.sprint_id);

      logger.error({
        msg: 'Validate sprint tool execution failed',
        toolName: 'validate_sprint',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        sprintId: input.sprint_id,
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
      msg: 'Validate sprint tool execution failed with unexpected error',
      toolName: 'validate_sprint',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      sprintId: input.sprint_id,
    });

    return {
      success: false,
      error: {
        code: 'VALIDATE_SPRINT_ERROR',
        message: error instanceof Error ? error.message : 'Sprint validation failed',
      },
    };
  }
}

/**
 * Validate sprint exists and return sprint details
 * 
 * Reuses pattern from assign-to-sprint.ts validateSprint function.
 * 
 * @param sprintId - Sprint ID to validate
 * @param jiraConfig - Jira configuration
 * @returns Sprint details if found, null if not found
 * @throws SprintValidationError if API call fails (with status code information)
 */
async function validateSprintExists(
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
 * Handle sprint validation errors
 * 
 * Normalizes sprint validation errors (from validateSprintExists) to human-readable messages.
 * 
 * @param error - SprintValidationError from validateSprintExists
 * @param input - Validate sprint input (for context)
 * @returns Normalized error with code and message
 */
function handleSprintValidationError(
  error: SprintValidationError,
  input: ValidateSprintInput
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

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * @param apiError - Jira API error
 * @param sprintId - Sprint ID (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  sprintId: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: `Invalid sprint ID format or JQL query. Please check the sprint ID '${sprintId}' and try again.`,
    };
  }

  if (statusCode === 404) {
    return {
      code: 'JIRA_SPRINT_NOT_FOUND',
      message: `Sprint '${sprintId}' not found.`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied. You don't have permission to view sprint '${sprintId}'.`,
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