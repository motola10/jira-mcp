import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { listIssuesSchema, type ListIssuesInput } from '../schemas/list-issues.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { buildJqlQuery } from '@/jira/utils/jql-builder.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { buildStandardIssueFields, extractSprintIdFromField } from '@/jira/fields/standard-fields.js';

/**
 * List Issues Output (full result set; no pagination)
 */
interface ListIssuesOutput {
  issues: Array<{
    issue_key: string;
    issue_type: string;
    status: string;
    assignee: string | null;
    priority: string | null;
    sprint_id: number | null;
    summary: string;
  }>;
  total: number;
}

/**
 * Create List Issues Handler Factory
 *
 * Creates a tool handler function for list_issues tool.
 * The handler is bound to the provided JiraClient and FieldNormalizer.
 *
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 *
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer for sprint field resolution
 * @returns Tool handler function
 */
export function createListIssuesHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = listIssuesSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid input: ${parseResult.error.errors.map((e) => e.message).join(', ')}`,
        },
      };
    }

    return listIssues(parseResult.data, jiraClient, fieldNormalizer);
  };
}

/**
 * List Issues Tool Implementation
 *
 * Queries Jira issues using filters and returns the standard field set plus summary.
 * Requests issuetype, assignee, priority, sprint via Field Normalizer and maps to standard set.
 *
 * @param input - Validated list issues input
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer for sprint field ID
 * @returns ToolResult with issues array on success, error on failure
 */
async function listIssues(
  input: ListIssuesInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): Promise<ToolResult> {
  const startTime = Date.now();
  const SEARCH_PAGE_SIZE = 1000;

  try {
    logger.info({
      msg: 'Listing Jira issues (full result set)',
      projectKey: input.project_key,
      filters: {
        issue_types: input.issue_types,
        sprint_id: input.sprint_id,
        backlog_only: input.backlog_only,
        assignee_id: input.assignee_id,
        status: input.status,
      },
    });

    const jql = buildJqlQuery(input);

    logger.debug({
      msg: 'JQL query generated',
      jql,
    });

    const sprintFieldId = await fieldNormalizer.discoverSprintField(input.project_key);
    const fields = [
      'key',
      'summary',
      'status',
      'issuetype',
      'assignee',
      'priority',
      sprintFieldId,
    ];

    const allIssues: JiraIssue[] = [];
    let nextToken: string | undefined;
    do {
      const searchResponse = await jiraClient.searchIssues(
        jql,
        SEARCH_PAGE_SIZE,
        0,
        fields,
        nextToken
      );
      allIssues.push(...searchResponse.issues);
      nextToken = searchResponse.nextPageToken;
    } while (nextToken);

    const issues = allIssues.map((issue: JiraIssue) => {
      const f = issue.fields as unknown as {
        summary: string;
        status: { name: string };
        issuetype?: { name: string };
        assignee?: { displayName?: string; accountId?: string } | null;
        priority?: { name?: string } | null;
        [key: string]: unknown;
      };
      const standard = buildStandardIssueFields(
        issue.key,
        f,
        extractSprintIdFromField(f[sprintFieldId])
      );
      return {
        ...standard,
        summary: f.summary,
      };
    });

    const total = issues.length;
    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'List issues tool executed successfully',
      toolName: 'list_issues',
      executionTime,
      projectKey: input.project_key,
      resultCount: total,
      totalAvailable: total,
    });

    return {
      success: true,
      data: {
        issues,
        total,
      } as ListIssuesOutput,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.project_key);

      logger.error({
        msg: 'List issues tool execution failed',
        toolName: 'list_issues',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
        projectKey: input.project_key,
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
      msg: 'List issues tool execution failed with unexpected error',
      toolName: 'list_issues',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      projectKey: input.project_key,
    });

    return {
      success: false,
      error: {
        code: 'LIST_ISSUES_ERROR',
        message: error instanceof Error ? error.message : 'Issue search failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * @param apiError - Jira API error
 * @param projectKey - Project key (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  projectKey: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: `Invalid JQL query or filter parameters. Please check your filters and try again.`,
    };
  }

  if (statusCode === 404) {
    return {
      code: 'JIRA_PROJECT_NOT_FOUND',
      message: `Project '${projectKey}' does not exist or you don't have permission to access it`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to project '${projectKey}'. You don't have permission to view issues in this project`,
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
