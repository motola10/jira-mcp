import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import {
  listSubtasksSchema,
  type ListSubtasksInput,
  type ListSubtasksResponse,
} from '../schemas/list-subtasks.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { escapeJqlValue } from '@/jira/utils/jql-builder.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { buildStandardIssueFields, extractSprintIdFromField } from '@/jira/fields/standard-fields.js';

const MAX_PARENT_KEYS_FOR_SPRINT = 1000;

/**
 * Build JQL for list_subtasks: subtask issue type AND project = X, plus optional filters.
 * Jira instances may use "Sub-task" (hyphen) or "Subtask" (no hyphen); match both.
 * When parentKeys is provided (sprint flow), use "parent IN (key1, key2, ...)" instead of sprint.
 * Uses parameterized/sanitized values via escapeJqlValue to avoid JQL injection.
 */
function buildListSubtasksJql(
  input: ListSubtasksInput,
  parentKeys?: string[]
): string {
  const conditions: string[] = [];

  conditions.push(`(issueType = ${escapeJqlValue('Sub-task')} OR issueType = ${escapeJqlValue('Subtask')})`);
  conditions.push(`project = ${escapeJqlValue(input.project_key)}`);

  if (parentKeys && parentKeys.length > 0) {
    const keysClause = parentKeys.map((k) => escapeJqlValue(k)).join(', ');
    conditions.push(`parent in (${keysClause})`);
  } else if (input.parent_key) {
    conditions.push(`parent = ${escapeJqlValue(input.parent_key)}`);
  }
  if (input.sprint_id != null && !parentKeys) {
    conditions.push(`sprint = ${escapeJqlValue(String(input.sprint_id))}`);
  }
  if (input.status) {
    conditions.push(`status = ${escapeJqlValue(input.status)}`);
  }
  if (input.assignee_id) {
    conditions.push(`assignee = ${escapeJqlValue(input.assignee_id)}`);
  }

  return conditions.join(' AND ');
}

/**
 * Create List Subtasks Handler Factory
 *
 * Creates a tool handler for list_subtasks. Non-mutating (read-only); no event logging.
 *
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer for sprint field resolution
 * @returns Tool handler function
 */
export function createListSubtasksHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = listSubtasksSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid input: ${parseResult.error.errors.map((e) => e.message).join(', ')}`,
        },
      };
    }

    return listSubtasks(parseResult.data, jiraClient, fieldNormalizer);
  };
}

const SEARCH_PAGE_SIZE = 1000;

/**
 * List Subtasks Tool Implementation
 *
 * Queries Jira for subtasks in a project with optional filters (sprint, status, assignee, parent).
 * Returns the full result set in one response (no limit/pagination) so AI/MCP is not affected by truncation.
 * Fetches all pages via nextPageToken until no more results.
 *
 * @param input - Validated list subtasks input
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer for sprint field ID
 * @returns ToolResult with subtasks and total (total === subtasks.length)
 */
async function listSubtasks(
  input: ListSubtasksInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Listing Jira subtasks (full result set)',
      projectKey: input.project_key,
      filters: {
        sprint_id: input.sprint_id,
        status: input.status,
        filter_parent_by_status: input.filter_parent_by_status,
        assignee_id: input.assignee_id,
        parent_key: input.parent_key,
      },
    });

    let jql: string;
    let parentKeys: string[] | undefined;

    if (input.sprint_id != null) {
      // Subtasks often don't have sprint set; parents do. Find parents in sprint, then subtasks by parent IN (...).
      // When status is provided and filter_parent_by_status is true (default), restrict parents to that status too.
      // When filter_parent_by_status is false, include all parents in the sprint (all subtasks in that status for the sprint).
      const parentsJqlParts = [
        `project = ${escapeJqlValue(input.project_key)}`,
        `sprint = ${escapeJqlValue(String(input.sprint_id))}`,
        `issuetype in (${escapeJqlValue('Story')}, ${escapeJqlValue('Task')}, ${escapeJqlValue('Bug')})`,
      ];
      if (input.status && input.filter_parent_by_status !== false) {
        parentsJqlParts.push(`status = ${escapeJqlValue(input.status)}`);
      }
      const parentsJql = parentsJqlParts.join(' AND ');
      const parentSearch = await jiraClient.searchIssues(
        parentsJql,
        MAX_PARENT_KEYS_FOR_SPRINT,
        0,
        ['key']
      );
      parentKeys = parentSearch.issues.map((i: JiraIssue) => i.key);
      if (parentKeys.length === 0) {
        const response: ListSubtasksResponse = { subtasks: [], total: 0 };
        logger.info({
          msg: 'List subtasks tool executed successfully (no parents in sprint)',
          toolName: 'list_subtasks',
          executionTime: Date.now() - startTime,
          projectKey: input.project_key,
          resultCount: 0,
          totalAvailable: 0,
        });
        return { success: true, data: response };
      }
      jql = buildListSubtasksJql(input, parentKeys);
    } else {
      jql = buildListSubtasksJql(input);
    }

    logger.debug({ msg: 'list_subtasks JQL', jql });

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

    const subtasks = allIssues.map((issue: JiraIssue) => {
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
      return { ...standard, summary: f.summary };
    });
    const total = subtasks.length;
    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'List subtasks tool executed successfully',
      toolName: 'list_subtasks',
      executionTime,
      projectKey: input.project_key,
      resultCount: total,
      totalAvailable: total,
    });

    const response: ListSubtasksResponse = {
      subtasks,
      total,
    };

    return {
      success: true,
      data: response,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.project_key);

      logger.error({
        msg: 'List subtasks tool execution failed',
        toolName: 'list_subtasks',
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

    logger.error({
      msg: 'List subtasks tool execution failed with unexpected error',
      toolName: 'list_subtasks',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      projectKey: input.project_key,
    });

    return {
      success: false,
      error: {
        code: 'LIST_SUBTASKS_ERROR',
        message: error instanceof Error ? error.message : 'Subtask search failed',
      },
    };
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 */
function normalizeJiraError(
  apiError: JiraApiError,
  projectKey: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: 'Invalid JQL or filter parameters. Check filters and try again.',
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
      message: `Access denied to project '${projectKey}'. You don't have permission to view issues.`,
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
