import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { getSubtasksSchema, type GetSubtasksInput } from '../schemas/get-subtasks.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { extractSprintIdFromField } from '@/jira/fields/standard-fields.js';

/**
 * Jira API Issue Response (for issue type detection)
 */
interface JiraIssueResponse {
  key: string;
  fields: {
    issuetype: {
      name: string;
    };
  };
}

/** Minimal subtask shape (default) */
interface SubtaskMinimal {
  issue_key: string;
  summary: string;
  status: string;
  issue_type: string;
}

/** Subtask with standard fields (when include_standard_fields is true) */
interface SubtaskWithStandardFields extends SubtaskMinimal {
  assignee: string | null;
  priority: string | null;
  sprint_id: number | null;
}

const SEARCH_PAGE_SIZE = 1000;

/**
 * Get Subtasks Output (full result set; total === issues.length)
 */
interface GetSubtasksOutput {
  issues: SubtaskMinimal[] | SubtaskWithStandardFields[];
  total: number;
}

/**
 * Create Get Subtasks Handler Factory
 * 
 * Creates a tool handler function for get_subtasks tool.
 * The handler is bound to the provided dependencies (JiraClient, FieldNormalizer).
 * 
 * NOTE: This is a non-mutating tool (read-only query), so it does NOT use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for Epic Link field discovery
 * @returns Tool handler function
 */
export function createGetSubtasksHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = getSubtasksSchema.safeParse(input);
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

    return getSubtasks(parseResult.data, jiraClient, fieldNormalizer);
  };
}

/**
 * Get Subtasks Tool Implementation
 * 
 * Queries issue relationships (subtasks of stories/tasks/bugs, or stories in epics).
 * Handles issue type detection, JQL query building, and error handling.
 * 
 * @param input - Validated get subtasks input
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for Epic Link field discovery
 * @returns ToolResult with issues array on success, error on failure
 */
async function getSubtasks(
  input: GetSubtasksInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Querying issue relationships',
      issueKey: input.issue_key,
    });

    // Step 1: Get issue type to determine query strategy
    const issueResponse = await jiraClient.request<JiraIssueResponse>(
      'GET',
      `issue/${input.issue_key}?fields=issuetype`
    );

    const issueType = issueResponse.fields.issuetype.name;
    logger.debug({
      msg: 'Issue type detected',
      issueKey: input.issue_key,
      issueType,
    });

    // Step 2: Route to appropriate query logic based on issue type
    const includeStandardFields = input.include_standard_fields === true;
    let issues: SubtaskMinimal[] | SubtaskWithStandardFields[];

    if (issueType === 'Epic') {
      // Query epic children (stories linked to epic)
      issues = await queryEpicChildren(
        input.issue_key,
        jiraClient,
        fieldNormalizer,
        includeStandardFields
      );
    } else if (issueType === 'Story' || issueType === 'Task' || issueType === 'Bug') {
      // Query subtasks
      issues = await querySubtasks(
        input.issue_key,
        jiraClient,
        fieldNormalizer,
        includeStandardFields
      );
    } else {
      // Other issue types don't have relationships we support
      logger.debug({
        msg: 'Issue type does not support relationship queries',
        issueKey: input.issue_key,
        issueType,
      });
      issues = [];
    }

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'Get subtasks tool executed successfully',
      toolName: 'get_subtasks',
      executionTime,
      issueKey: input.issue_key,
      issueType,
      resultCount: issues.length,
    });

    return {
      success: true,
      data: {
        issues,
        total: issues.length,
      } as GetSubtasksOutput,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input.issue_key);

      logger.error({
        msg: 'Get subtasks tool execution failed',
        toolName: 'get_subtasks',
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
      msg: 'Get subtasks tool execution failed with unexpected error',
      toolName: 'get_subtasks',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
    });

    return {
      success: false,
      error: {
        code: 'GET_SUBTASKS_ERROR',
        message: error instanceof Error ? error.message : 'Issue relationship query failed',
      },
    };
  }
}

/**
 * Query subtasks of a story/task/bug
 *
 * Uses JQL query: `parent = {issue_key}` to find all subtasks.
 *
 * @param issueKey - Parent issue key
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer for sprint field resolution
 * @param includeStandardFields - When true, request and return assignee, priority, sprint_id
 * @returns Array of normalized issue information
 */
async function querySubtasks(
  issueKey: string,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  includeStandardFields: boolean
): Promise<SubtaskMinimal[] | SubtaskWithStandardFields[]> {
  const baseFields = ['key', 'summary', 'status', 'issuetype'];
  let fields: string[] = baseFields;
  let sprintFieldId: string | undefined;
  if (includeStandardFields) {
    const projectKey = issueKey.split('-')[0];
    sprintFieldId = await fieldNormalizer.discoverSprintField(projectKey);
    fields = [...baseFields, 'assignee', 'priority', sprintFieldId];
  }

  const jql = `parent = ${issueKey} ORDER BY created ASC`;

  logger.debug({
    msg: 'Querying subtasks (full result set)',
    issueKey,
    jql,
    includeStandardFields,
  });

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

  const subtasks = allIssues
    .filter((issue: JiraIssue) => {
      const f = issue.fields as unknown as { issuetype?: { name: string } };
      const name = f.issuetype?.name || '';
      return name === 'Sub-task' || name === 'Subtask';
    })
    .map((issue: JiraIssue) =>
      mapIssueToSubtask(issue, includeStandardFields, sprintFieldId)
    );

  logger.debug({
    msg: 'Subtasks query completed',
    issueKey,
    resultCount: subtasks.length,
  });

  return subtasks;
}

/**
 * Map Jira issue to subtask shape (minimal or with standard fields)
 */
function mapIssueToSubtask(
  issue: JiraIssue,
  includeStandardFields: boolean,
  sprintFieldId?: string
): SubtaskMinimal | SubtaskWithStandardFields {
  const f = issue.fields as unknown as {
    summary: string;
    status: { name: string };
    issuetype: { name: string };
    assignee?: { displayName?: string; accountId?: string } | null;
    priority?: { name: string } | null;
    [key: string]: unknown;
  };
  const base = {
    issue_key: issue.key,
    summary: f.summary,
    status: f.status.name,
    issue_type: f.issuetype.name,
  };
  if (!includeStandardFields) {
    return base;
  }
  const assignee =
    f.assignee != null
      ? (f.assignee.displayName ?? f.assignee.accountId ?? null)
      : null;
  const priority = f.priority?.name ?? null;
  const sprintId =
    sprintFieldId != null ? extractSprintIdFromField(f[sprintFieldId]) : null;
  return {
    ...base,
    assignee,
    priority,
    sprint_id: sprintId,
  };
}

/**
 * Query epic children (stories linked to epic)
 *
 * Uses JQL query with Epic Link field: `"{Epic Link Field ID}" = {issue_key}`.
 *
 * @param issueKey - Epic issue key
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for Epic Link field discovery
 * @param includeStandardFields - When true, request and return assignee, priority, sprint_id
 * @returns Array of normalized issue information
 */
async function queryEpicChildren(
  issueKey: string,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  includeStandardFields: boolean
): Promise<SubtaskMinimal[] | SubtaskWithStandardFields[]> {
  const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField();

  logger.debug({
    msg: 'Querying epic children',
    issueKey,
    epicLinkFieldId,
    includeStandardFields,
  });

  const baseFields = ['key', 'summary', 'status', 'issuetype'];
  let fields: string[] = baseFields;
  let sprintFieldId: string | undefined;
  if (includeStandardFields) {
    const projectKey = issueKey.split('-')[0];
    sprintFieldId = await fieldNormalizer.discoverSprintField(projectKey);
    fields = [...baseFields, 'assignee', 'priority', sprintFieldId];
  }

  const jql = `"${epicLinkFieldId}" = ${issueKey} ORDER BY created ASC`;

  logger.debug({
    msg: 'Epic children JQL query (full result set)',
    issueKey,
    jql,
  });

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

  const epicChildren = allIssues.map((issue: JiraIssue) =>
    mapIssueToSubtask(issue, includeStandardFields, sprintFieldId)
  );

  logger.debug({
    msg: 'Epic children query completed',
    issueKey,
    resultCount: epicChildren.length,
  });

  return epicChildren;
}

/**
 * Normalize Jira API errors to human-readable messages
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
  if (statusCode === 400) {
    return {
      code: 'JIRA_INVALID_QUERY',
      message: `Invalid issue key format: ${issueKey}. Expected format: PROJECT-NUMBER`,
    };
  }

  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue ${issueKey} does not exist or you don't have permission to access it`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `You don't have permission to access issue ${issueKey}`,
    };
  }

  if (statusCode === 401) {
    return {
      code: 'JIRA_AUTHENTICATION_ERROR',
      message: 'Authentication failed. Please check Jira credentials.',
    };
  }

  if (statusCode === 429) {
    const retryAfter = (apiError as { retryAfter?: number }).retryAfter || 60;
    return {
      code: 'JIRA_RATE_LIMIT_EXCEEDED',
      message: `Rate limit exceeded. Please retry after ${retryAfter} seconds.`,
    };
  }

  if (statusCode >= 500 && statusCode < 600) {
    return {
      code: 'JIRA_SERVER_ERROR',
      message: 'Jira API is temporarily unavailable. Please retry.',
    };
  }

  return {
    code: 'JIRA_API_ERROR',
    message: apiError.message || `HTTP ${statusCode} error`,
  };
}
