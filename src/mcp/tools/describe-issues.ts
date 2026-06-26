import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import {
  describeIssuesSchema,
  type DescribeIssuesInput,
  type DescribeIssuesOutput,
  type DescribeIssuesItem,
  DESCRIBE_ISSUES_BATCH_LIMIT,
} from '../schemas/describe-issues.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';

/**
 * Jira API Issue Response (same shape as describe_issue)
 */
interface JiraIssueResponse {
  id: string;
  key: string;
  self: string;
  fields: {
    summary: string;
    description?: string | null;
    issuetype: {
      id: string;
      name: string;
      iconUrl?: string;
    };
    status: {
      id: string;
      name: string;
      statusCategory?: {
        id: number;
        key: string;
        name: string;
      };
    };
    assignee?: {
      accountId: string;
      displayName: string;
      emailAddress?: string;
    } | null;
    priority?: {
      id: string;
      name: string;
    } | null;
    labels?: string[];
    [key: string]: unknown;
  };
}

/**
 * Create Describe Issues Handler Factory
 *
 * Non-mutating: no event logging, no idempotency. Returns batch results keyed by issue_key.
 * Partial results: 404/403 for a key yields error entry for that key only.
 */
export function createDescribeIssuesHandler(
  jiraClient: JiraClient,
  _fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = describeIssuesSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.errors.map((e) => e.message).join(', '),
        },
      };
    }
    return describeIssues(parseResult.data, jiraClient);
  };
}

async function describeIssues(
  input: DescribeIssuesInput,
  jiraClient: JiraClient
): Promise<ToolResult> {
  const startTime = Date.now();

  if (input.issue_keys.length > DESCRIBE_ISSUES_BATCH_LIMIT) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: `At most ${DESCRIBE_ISSUES_BATCH_LIMIT} issue keys are allowed per request`,
      },
    };
  }

  const results: DescribeIssuesOutput = {};

  for (const issueKey of input.issue_keys) {
    try {
      const issueResponse = await jiraClient.request<JiraIssueResponse>(
        'GET',
        `issue/${issueKey}`
      );
      const fields = issueResponse.fields;
      const sprint = extractSprint(fields);
      const item: DescribeIssuesItem = {
        issue_key: issueResponse.key,
        issue_type: fields.issuetype.name,
        summary: fields.summary,
        description: fields.description ?? undefined,
        status: fields.status.name,
        assignee: fields.assignee?.displayName,
        priority: fields.priority?.name,
        sprint,
        sprint_id: sprint?.id ?? null,
        labels: fields.labels ?? [],
        linked_branches: [],
      };
      results[issueKey] = item;
    } catch (error) {
      if (error && typeof error === 'object' && 'statusCode' in error) {
        const apiError = error as JiraApiError;
        const normalized = normalizeJiraError(apiError, issueKey);
        results[issueKey] = { error: normalized };
      } else {
        results[issueKey] = {
          error: {
            code: 'DESCRIBE_ISSUES_ERROR',
            message: error instanceof Error ? error.message : 'Issue retrieval failed',
          },
        };
      }
    }
  }

  const executionTime = Date.now() - startTime;
  logger.info({
    msg: 'Describe issues batch completed',
    toolName: 'describe_issues',
    executionTime,
    keyCount: input.issue_keys.length,
  });

  return {
    success: true,
    data: results,
  };
}

function extractSprint(
  fields: JiraIssueResponse['fields']
): { id: number; name: string } | undefined {
  const sprintFieldIds = ['customfield_10020', 'customfield_10021'];
  for (const fieldId of sprintFieldIds) {
    const sprintField = fields[fieldId];
    if (sprintField && typeof sprintField === 'object' && sprintField !== null) {
      if (Array.isArray(sprintField) && sprintField.length > 0) {
        const sprint = sprintField[0] as { id?: number; name?: string };
        if (sprint.id != null && sprint.name) return { id: sprint.id, name: sprint.name };
      } else if (!Array.isArray(sprintField)) {
        const sprint = sprintField as { id?: number; name?: string };
        if (sprint.id != null && sprint.name) return { id: sprint.id, name: sprint.name };
      }
    }
  }
  return undefined;
}

function normalizeJiraError(
  apiError: JiraApiError,
  issueKey: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;
  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue '${issueKey}' does not exist or you don't have permission to access it`,
    };
  }
  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to issue '${issueKey}'. You don't have permission to view this issue`,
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
