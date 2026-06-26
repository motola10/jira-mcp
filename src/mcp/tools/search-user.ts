import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { searchUserSchema, type SearchUserInput } from '../schemas/search-user.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraUser } from '@/jira/client/types.js';

/**
 * Search User Output
 */
interface SearchUserOutput {
  users: Array<{
    accountId: string;
    displayName: string;
    emailAddress?: string | null;
    active: boolean;
  }>;
  count: number;
}

/**
 * Create Search User Handler Factory
 * 
 * Creates a tool handler function for search_user tool.
 * The handler is bound to the provided JiraClient dependency.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @returns Tool handler function
 */
export function createSearchUserHandler(jiraClient: JiraClient): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = searchUserSchema.safeParse(input);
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

    return searchUser(parseResult.data, jiraClient);
  };
}

/**
 * Search User Tool Implementation
 * 
 * Searches for Jira users by email address or display name.
 * Returns array of user objects with accountId, displayName, emailAddress, and active status.
 * 
 * @param input - Validated search user input
 * @param jiraClient - JiraClient instance for API calls
 * @returns ToolResult with users array on success, error on failure
 */
async function searchUser(
  input: SearchUserInput,
  jiraClient: JiraClient
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    // Set default max_results to 10 if not provided
    const maxResults = input.max_results ?? 10;

    logger.info({
      msg: 'Searching Jira users',
      query: input.query,
      maxResults,
    });

    // Search users using JiraClient
    const users = await jiraClient.searchUsers(input.query, maxResults);

    // Map Jira API response to output format
    const mappedUsers = users.map((user: JiraUser) => ({
      accountId: user.accountId,
      displayName: user.displayName,
      emailAddress: user.emailAddress ?? null,
      active: user.active,
    }));

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'Search user tool executed successfully',
      toolName: 'search_user',
      executionTime,
      query: input.query,
      resultCount: mappedUsers.length,
    });

    return {
      success: true,
      data: {
        users: mappedUsers,
        count: mappedUsers.length,
      } as SearchUserOutput,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.query);

      logger.error({
        msg: 'Search user tool execution failed',
        toolName: 'search_user',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        query: input.query,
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
      msg: 'Search user tool execution failed with unexpected error',
      toolName: 'search_user',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      query: input.query,
    });

    return {
      success: false,
      error: {
        code: 'SEARCH_USER_ERROR',
        message: error instanceof Error ? error.message : 'User search failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * @param apiError - Jira API error
 * @param query - Search query (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  query: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: 'Invalid query format. Query must be a non-empty string.',
    };
  }

  if (statusCode === 401) {
    return {
      code: 'JIRA_AUTHENTICATION_ERROR',
      message: 'Authentication failed. Please check Jira credentials.',
    };
  }

  if (statusCode === 429) {
    // Extract retry_after from error body if available
    const retryAfter = extractRetryAfter(apiError);
    return {
      code: 'JIRA_RATE_LIMIT_EXCEEDED',
      message: `Rate limit exceeded. Please retry after ${retryAfter} seconds.`,
    };
  }

  if (statusCode === 500 || statusCode === 503) {
    return {
      code: 'JIRA_SERVER_ERROR',
      message: 'Jira API is temporarily unavailable. Please retry.',
    };
  }

  // Handle 404 as empty result (not an error per AC: 7)
  if (statusCode === 404) {
    return {
      code: 'JIRA_USER_NOT_FOUND',
      message: `No users found matching query '${query}'`,
    };
  }

  return {
    code: 'JIRA_API_ERROR',
    message: apiError.message || `HTTP ${statusCode} error`,
  };
}

/**
 * Extract retry_after value from error response
 * 
 * @param apiError - Jira API error
 * @returns Retry after value in seconds (default: 60)
 */
function extractRetryAfter(apiError: JiraApiError): number {
  if (apiError.body && typeof apiError.body === 'object' && apiError.body !== null) {
    const body = apiError.body as Record<string, unknown>;
    if (typeof body.retry_after === 'number') {
      return body.retry_after;
    }
    if (typeof body.retryAfter === 'number') {
      return body.retryAfter;
    }
  }
  return 60; // Default to 60 seconds
}
