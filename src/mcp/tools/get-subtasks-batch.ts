import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import {
  getSubtasksBatchSchema,
  type GetSubtasksBatchInput,
} from '../schemas/get-subtasks-batch.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError, JiraIssue } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { extractSprintIdFromField } from '@/jira/fields/standard-fields.js';

/** Minimal subtask shape */
interface SubtaskMinimal {
  issue_key: string;
  summary: string;
  status: string;
  issue_type: string;
}

/** Subtask with standard fields */
interface SubtaskWithStandardFields extends SubtaskMinimal {
  assignee: string | null;
  priority: string | null;
  sprint_id: number | null;
}

type SubtaskItem = SubtaskMinimal | SubtaskWithStandardFields;

const SEARCH_PAGE_SIZE = 1000;

/** Output: subtasks grouped by parent key + total count */
export interface GetSubtasksBatchOutput {
  [parentKey: string]: SubtaskItem[] | { total: number } | undefined;
  pagination: { total: number };
}

function mapIssueToSubtask(
  issue: JiraIssue,
  includeStandardFields: boolean,
  sprintFieldId?: string
): SubtaskItem {
  const f = issue.fields as unknown as {
    summary: string;
    status: { name: string };
    issuetype: { name: string };
    assignee?: { displayName?: string; accountId?: string } | null;
    priority?: { name: string } | null;
    [key: string]: unknown;
  };
  const base: SubtaskMinimal = {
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
 * Create Get Subtasks Batch Handler Factory
 *
 * Non-mutating: no event logging, no idempotency. Uses same JQL patterns as get_subtasks.
 */
export function createGetSubtasksBatchHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = getSubtasksBatchSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.errors.map((e) => e.message).join(', '),
        },
      };
    }
    return getSubtasksBatch(parseResult.data, jiraClient, fieldNormalizer);
  };
}

async function getSubtasksBatch(
  input: GetSubtasksBatchInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer
): Promise<ToolResult> {
  const startTime = Date.now();
  const includeStandardFields = input.include_standard_fields === true;

  try {
    logger.info({
      msg: 'Get subtasks batch: resolving issue types',
      parentCount: input.parent_keys.length,
    });

    // 1) Resolve issue types for all parent keys in one search
    const keyList = input.parent_keys.join(', ');
    const typeJql = `key in (${keyList})`;
    const typeResponse = await jiraClient.searchIssues(typeJql, input.parent_keys.length, 0, [
      'issuetype',
    ]);

    const keyToType = new Map<string, string>();
    for (const issue of typeResponse.issues) {
      const f = issue.fields as unknown as { issuetype?: { name: string } };
      keyToType.set(issue.key, f.issuetype?.name ?? '');
    }

    const epicKeys: string[] = [];
    const nonEpicKeys: string[] = [];
    for (const key of input.parent_keys) {
      const t = keyToType.get(key);
      if (t === 'Epic') {
        epicKeys.push(key);
      } else if (t === 'Story' || t === 'Task' || t === 'Bug') {
        nonEpicKeys.push(key);
      }
      // Other types: no subtasks/epic children; leave result[key] = []
    }

    const result: Record<string, SubtaskItem[]> = {};
    for (const key of input.parent_keys) {
      result[key] = [];
    }

    const baseFields = ['key', 'summary', 'status', 'issuetype'];
    let extraFields: string[] = includeStandardFields ? ['assignee', 'priority'] : [];
    let sprintFieldId: string | undefined;
    if (includeStandardFields) {
      sprintFieldId = await fieldNormalizer.discoverSprintField();
      extraFields = [...extraFields, sprintFieldId];
    }
    const allFields = [...baseFields, ...extraFields];

    // 2) Batch query subtasks (parent in (...)) – fetch all pages
    if (nonEpicKeys.length > 0) {
      const parentList = nonEpicKeys.join(', ');
      const parentJql = `parent in (${parentList}) ORDER BY created ASC`;
      const subtaskFields = [...allFields, 'parent'];
      let nextToken: string | undefined;
      do {
        const searchResponse = await jiraClient.searchIssues(
          parentJql,
          SEARCH_PAGE_SIZE,
          0,
          subtaskFields,
          nextToken
        );
        for (const issue of searchResponse.issues) {
          const f = issue.fields as unknown as {
            parent?: { key?: string };
            issuetype?: { name: string };
          };
          const typeName = f.issuetype?.name ?? '';
          if (typeName !== 'Sub-task' && typeName !== 'Subtask') continue;
          const parentKey = f.parent?.key;
          if (!parentKey || !input.parent_keys.includes(parentKey)) continue;
          const item = mapIssueToSubtask(issue, includeStandardFields, sprintFieldId);
          result[parentKey].push(item);
        }
        nextToken = searchResponse.nextPageToken;
      } while (nextToken);
    }

    // 3) Batch query epic children – fetch all pages
    if (epicKeys.length > 0) {
      const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField();
      const epicList = epicKeys.join(', ');
      const epicJql = `"${epicLinkFieldId}" in (${epicList}) ORDER BY created ASC`;
      const epicSearchFields = [...allFields, epicLinkFieldId];
      let nextToken: string | undefined;
      do {
        const epicResponse = await jiraClient.searchIssues(
          epicJql,
          SEARCH_PAGE_SIZE,
          0,
          epicSearchFields,
          nextToken
        );
        for (const issue of epicResponse.issues) {
          const fields = issue.fields as unknown as Record<string, unknown>;
          const epicKeyVal = fields[epicLinkFieldId];
          const epicKey =
            typeof epicKeyVal === 'string'
              ? epicKeyVal
              : typeof epicKeyVal === 'object' &&
                  epicKeyVal !== null &&
                  typeof (epicKeyVal as { key?: string }).key === 'string'
                ? (epicKeyVal as { key: string }).key
                : null;
          if (!epicKey || !input.parent_keys.includes(epicKey)) continue;
          const item = mapIssueToSubtask(issue, includeStandardFields, sprintFieldId);
          result[epicKey].push(item);
        }
        nextToken = epicResponse.nextPageToken;
      } while (nextToken);
    }

    const totalSubtasks = Object.values(result).reduce((sum, arr) => sum + arr.length, 0);

    const executionTime = Date.now() - startTime;
    logger.info({
      msg: 'Get subtasks batch completed',
      toolName: 'get_subtasks_batch',
      executionTime,
      parentCount: input.parent_keys.length,
      totalSubtasks,
    });

    const output: GetSubtasksBatchOutput = {
      ...result,
      pagination: {
        total: totalSubtasks,
      },
    };
    return {
      success: true,
      data: output,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError);

      logger.error({
        msg: 'Get subtasks batch failed',
        toolName: 'get_subtasks_batch',
        executionTime,
        error: normalizedError.message,
        statusCode: apiError.statusCode,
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
      msg: 'Get subtasks batch failed with unexpected error',
      toolName: 'get_subtasks_batch',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      success: false,
      error: {
        code: 'GET_SUBTASKS_BATCH_ERROR',
        message: error instanceof Error ? error.message : 'Batch subtask query failed',
      },
    };
  }
}

function normalizeJiraError(apiError: JiraApiError): { code: string; message: string } {
  const statusCode = apiError.statusCode;
  if (statusCode === 400) {
    return { code: 'JIRA_INVALID_QUERY', message: 'Invalid request or JQL. Check parent_keys format.' };
  }
  if (statusCode === 404) {
    return { code: 'JIRA_NOT_FOUND', message: 'One or more issues do not exist or access is denied.' };
  }
  if (statusCode === 403) {
    return { code: 'JIRA_ACCESS_DENIED', message: 'You do not have permission to access one or more issues.' };
  }
  if (statusCode === 401) {
    return { code: 'JIRA_AUTHENTICATION_ERROR', message: 'Authentication failed. Check Jira credentials.' };
  }
  if (statusCode === 429) {
    const retryAfter = (apiError as { retryAfter?: number }).retryAfter ?? 60;
    return {
      code: 'JIRA_RATE_LIMIT_EXCEEDED',
      message: `Rate limit exceeded. Retry after ${retryAfter} seconds.`,
    };
  }
  if (statusCode >= 500 && statusCode < 600) {
    return { code: 'JIRA_SERVER_ERROR', message: 'Jira API is temporarily unavailable. Please retry.' };
  }
  return {
    code: 'JIRA_API_ERROR',
    message: apiError.message ?? `HTTP ${statusCode} error`,
  };
}
