import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { analyzeUserActivitySchema, type AnalyzeUserActivityInput } from '../schemas/analyze-user-activity.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { StatusCategory } from '@/jira/status-mapping/types.js';
import { escapeJqlValue } from '@/jira/utils/jql-builder.js';

/**
 * Analyze User Activity Output
 */
interface AnalyzeUserActivityOutput {
  user_id: string;
  not_started: string[];
  in_progress: string[];
  blocked_or_pending: string[];
}

/**
 * Create Analyze User Activity Handler Factory
 * 
 * Creates a tool handler function for analyze_user_activity tool.
 * The handler is bound to the provided JiraClient and StatusMappingService dependencies.
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param statusMappingService - StatusMappingService instance for status-to-category mapping
 * @returns Tool handler function
 */
export function createAnalyzeUserActivityHandler(
  jiraClient: JiraClient,
  statusMappingService: StatusMappingService
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = analyzeUserActivitySchema.safeParse(input);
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

    return analyzeUserActivity(parseResult.data, jiraClient, statusMappingService);
  };
}

/**
 * Analyze User Activity Tool Implementation
 * 
 * Queries Jira for all issues assigned to a user and groups them by workflow-derived categories.
 * Handles JQL query building, status-to-category mapping, and error handling.
 * 
 * @param input - Validated analyze user activity input
 * @param jiraClient - JiraClient instance for API calls
 * @param statusMappingService - StatusMappingService instance for status-to-category mapping
 * @returns ToolResult with categorized issues on success, error on failure
 */
async function analyzeUserActivity(
  input: AnalyzeUserActivityInput,
  jiraClient: JiraClient,
  statusMappingService: StatusMappingService
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Analyzing user activity',
      userId: input.user_id,
    });

    // Build JQL query: assignee = {user_id} ORDER BY updated DESC
    // Use escapeJqlValue for defense-in-depth against JQL injection
    const escapedUserId = escapeJqlValue(input.user_id);
    const jql = `assignee = ${escapedUserId} ORDER BY updated DESC`;

    logger.debug({
      msg: 'JQL query generated for user activity analysis',
      jql,
      userId: input.user_id,
    });

    // Search issues using JiraClient
    // Request project field for project-specific status mapping
    // Handle pagination to get all issues (Jira API max is 100 per request)
    const allIssues: JiraIssue[] = [];
    let startAt = 0;
    const maxResultsPerPage = 100;
    let total = 0;

    do {
      const searchResponse = await jiraClient.searchIssues(
        jql,
        maxResultsPerPage,
        startAt,
        ['key', 'summary', 'status', 'project'] // Request project field for project-specific mapping
      );

      allIssues.push(...searchResponse.issues);
      total = searchResponse.total ?? searchResponse.issues.length;
      startAt += searchResponse.issues.length;

      // Continue if there are more issues to fetch
    } while (startAt < total && allIssues.length < total);

    // Handle empty results (user has no assigned issues)
    if (allIssues.length === 0) {
      const executionTime = Date.now() - startTime;

      logger.info({
        msg: 'User activity analysis completed - no assigned issues',
        toolName: 'analyze_user_activity',
        executionTime,
        userId: input.user_id,
      });

      return {
        success: true,
        data: {
          user_id: input.user_id,
          not_started: [],
          in_progress: [],
          blocked_or_pending: [],
        } as AnalyzeUserActivityOutput,
      };
    }

    // Initialize category arrays
    const notStarted: string[] = [];
    const inProgress: string[] = [];
    const blockedOrPending: string[] = [];

    // Process each issue and group by category
    for (const issue of allIssues) {
      const issueKey = issue.key;
      const projectKey = issue.fields.project?.key ?? null;
      const statusName = issue.fields.status.name;

      // Get category from StatusMappingService
      const category = statusMappingService.getCategory(projectKey, statusName);

      // Group issue into appropriate category array
      switch (category) {
        case StatusCategory.NOT_STARTED:
          notStarted.push(issueKey);
          break;
        case StatusCategory.IN_PROGRESS:
          inProgress.push(issueKey);
          break;
        case StatusCategory.BLOCKED_OR_PENDING:
          blockedOrPending.push(issueKey);
          break;
        default:
          // Should not happen, but handle gracefully
          logger.warn({
            msg: 'Unknown status category encountered',
            issueKey,
            category,
            statusName,
            projectKey,
          });
          blockedOrPending.push(issueKey);
      }
    }

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'User activity analysis completed successfully',
      toolName: 'analyze_user_activity',
      executionTime,
      userId: input.user_id,
      totalIssues: allIssues.length,
      notStarted: notStarted.length,
      inProgress: inProgress.length,
      blockedOrPending: blockedOrPending.length,
    });

    return {
      success: true,
      data: {
        user_id: input.user_id,
        not_started: notStarted,
        in_progress: inProgress,
        blocked_or_pending: blockedOrPending,
      } as AnalyzeUserActivityOutput,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.user_id);

      logger.error({
        msg: 'User activity analysis failed',
        toolName: 'analyze_user_activity',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        userId: input.user_id,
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
      msg: 'User activity analysis failed with unexpected error',
      toolName: 'analyze_user_activity',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      userId: input.user_id,
    });

    return {
      success: false,
      error: {
        code: 'ANALYZE_USER_ACTIVITY_ERROR',
        message: error instanceof Error ? error.message : 'User activity analysis failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * @param apiError - Jira API error
 * @param userId - User ID (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  userId: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: `Invalid user ID format or JQL query. Please check the user ID '${userId}' and try again.`,
    };
  }

  if (statusCode === 404) {
    return {
      code: 'JIRA_USER_NOT_FOUND',
      message: `User '${userId}' not found or has no assigned issues.`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied. You don't have permission to view issues assigned to user '${userId}'.`,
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
