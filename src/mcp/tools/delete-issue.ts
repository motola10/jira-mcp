import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { deleteIssueSchema, type DeleteIssueInput } from '../schemas/delete-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';

/**
 * Delete Issue Output
 */
interface DeleteIssueOutput {
  deleted: boolean;
}

/**
 * Create Delete Issue Handler Factory
 * 
 * Creates a tool handler function for delete_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, FieldNormalizer).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * NOTE: FieldNormalizer is not needed for delete operations (delete endpoint doesn't use field normalization).
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param _fieldNormalizer - FieldNormalizer instance (unused for delete operations)
 * @returns Tool handler function
 */
export function createDeleteIssueHandler(
  jiraClient: JiraClient,
  _fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = deleteIssueSchema.safeParse(input);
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

    return deleteIssue(parseResult.data, jiraClient);
  };
}

/**
 * Delete Issue Tool Implementation
 * 
 * Deletes or archives a Jira issue. Behavior depends on Jira configuration.
 * Jira returns 204 No Content for both delete and archive operations.
 * 
 * NOTE: This is a destructive operation and logs at warning level.
 * 
 * @param input - Validated delete issue input
 * @param jiraClient - JiraClient instance for API calls
 * @returns ToolResult with deletion confirmation on success, error on failure
 */
async function deleteIssue(
  input: DeleteIssueInput,
  jiraClient: JiraClient
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Log at warning level for destructive operation
    logger.warn({
      msg: 'Deleting Jira issue (destructive operation)',
      issueKey: input.issue_key,
    });

    // Delete issue from Jira API
    // Jira DELETE endpoint returns 204 No Content for both delete and archive
    await jiraClient.request<void>(
      'DELETE',
      `issue/${input.issue_key}`
    );

    const executionTime = Date.now() - startTime;

    // Log successful deletion at warning level
    logger.warn({
      msg: 'Delete issue tool executed successfully (destructive operation)',
      toolName: 'delete_issue',
      executionTime,
      issueKey: input.issue_key,
    });

    const output: DeleteIssueOutput = {
      deleted: true,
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
      const normalizedError = normalizeJiraError(apiError, input.issue_key);

      logger.error({
        msg: 'Delete issue tool execution failed',
        toolName: 'delete_issue',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        issueKey: input.issue_key,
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
      msg: 'Delete issue tool execution failed with unexpected error',
      toolName: 'delete_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
    });

    return {
      success: false,
      error: {
        code: 'DELETE_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Issue deletion failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * Handles delete-specific error scenarios (issue not found, already deleted, access denied).
 * 
 * @param apiError - Jira API error
 * @param issueKey - Issue key (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  issueKey: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue '${issueKey}' does not exist, is already deleted, or you don't have permission to access it`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to issue '${issueKey}'. You don't have permission to delete this issue`,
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
