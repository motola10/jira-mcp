import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { describeIssueSchema, type DescribeIssueInput } from '../schemas/describe-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';

/**
 * Jira API Issue Response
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
    [key: string]: unknown; // For custom fields like sprint
  };
}

/**
 * Describe Issue Output (includes standard set + full describe fields)
 */
interface DescribeIssueOutput {
  issue_key: string;
  issue_type: string;
  summary: string;
  description?: string;
  status: string;
  assignee?: string;
  priority?: string;
  sprint?: {
    id: number;
    name: string;
  };
  sprint_id: number | null;
  labels: string[];
  linked_branches: string[];
}

/**
 * Create Describe Issue Handler Factory
 * 
 * Creates a tool handler function for describe_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, FieldNormalizer).
 * 
 * NOTE: This is a non-mutating tool (read-only), so it does not use Execution Engine.
 * Only mutating tools (create, delete, transition, assign/remove from sprint) use Execution Engine for event logging.
 * 
 * NOTE: FieldNormalizer is currently not used because we extract standard fields
 * (status.name, assignee.displayName, priority.name) that are already human-readable.
 * Future enhancements may use FieldNormalizer to denormalize custom field IDs.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for field ID denormalization (currently unused)
 * @returns Tool handler function
 */
export function createDescribeIssueHandler(
  jiraClient: JiraClient,
  _fieldNormalizer: FieldNormalizer
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = describeIssueSchema.safeParse(input);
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

    return describeIssue(parseResult.data, jiraClient);
  };
}

/**
 * Describe Issue Tool Implementation
 * 
 * Retrieves a Jira issue and returns normalized, AI-friendly issue information.
 * Handles field normalization and error handling.
 * 
 * NOTE: Standard fields (status.name, assignee.displayName, priority.name) are already
 * human-readable from the Jira API, so no denormalization is needed.
 * 
 * @param input - Validated describe issue input
 * @param jiraClient - JiraClient instance for API calls
 * @returns ToolResult with issue data on success, error on failure
 */
async function describeIssue(
  input: DescribeIssueInput,
  jiraClient: JiraClient
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Describing Jira issue',
      issueKey: input.issue_key,
    });

    // Retrieve issue from Jira API
    const issueResponse = await jiraClient.request<JiraIssueResponse>(
      'GET',
      `issue/${input.issue_key}`
    );

    // Extract issue fields
    const fields = issueResponse.fields;

    const sprint = extractSprint(fields);
    // Build normalized output (standard set + full describe fields; sprint_id for consistency with list endpoints)
    const output: DescribeIssueOutput = {
      issue_key: issueResponse.key,
      issue_type: fields.issuetype.name,
      summary: fields.summary,
      description: fields.description ?? undefined,
      status: fields.status.name, // Use status.name, not status.id
      assignee: fields.assignee?.displayName,
      priority: fields.priority?.name,
      sprint,
      sprint_id: sprint?.id ?? null,
      labels: fields.labels ?? [],
      linked_branches: [], // Placeholder for Epic 5
    };

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'Describe issue tool executed successfully',
      toolName: 'describe_issue',
      executionTime,
      issueKey: input.issue_key,
    });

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
        msg: 'Describe issue tool execution failed',
        toolName: 'describe_issue',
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
      msg: 'Describe issue tool execution failed with unexpected error',
      toolName: 'describe_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
    });

    return {
      success: false,
      error: {
        code: 'DESCRIBE_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Issue retrieval failed',
      },
    };
  }
}

/**
 * Extract sprint information from issue fields
 * 
 * Sprint field is typically customfield_10020, but may vary.
 * Returns sprint info if found, undefined otherwise.
 * 
 * @param fields - Jira issue fields
 * @returns Sprint info or undefined
 */
function extractSprint(fields: JiraIssueResponse['fields']): DescribeIssueOutput['sprint'] {
  // Common sprint field IDs
  const sprintFieldIds = ['customfield_10020', 'customfield_10021'];

  for (const fieldId of sprintFieldIds) {
    const sprintField = fields[fieldId];
    if (sprintField && typeof sprintField === 'object' && sprintField !== null) {
      // Sprint field can be an array (multiple sprints) or a single object
      if (Array.isArray(sprintField) && sprintField.length > 0) {
        const sprint = sprintField[0] as { id?: number; name?: string };
        if (sprint.id && sprint.name) {
          return {
            id: sprint.id,
            name: sprint.name,
          };
        }
      } else if (!Array.isArray(sprintField)) {
        const sprint = sprintField as { id?: number; name?: string };
        if (sprint.id && sprint.name) {
          return {
            id: sprint.id,
            name: sprint.name,
          };
        }
      }
    }
  }

  return undefined;
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * NOTE: Error Normalizer will be used in a future story.
 * Currently implements basic error normalization inline.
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
