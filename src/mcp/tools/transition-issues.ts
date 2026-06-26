import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import {
  transitionIssuesSchema,
  type TransitionIssuesInput,
  type TransitionIssuesOutput,
  type TransitionIssuesResultItem,
  TRANSITION_ISSUES_BATCH_LIMIT,
} from '../schemas/transition-issues.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { TransitionMapperError } from '@/jira/transitions/types.js';

interface TransitionRequest {
  transition: { id: number };
}

/**
 * Create Transition Issues Handler Factory
 *
 * Mutating: wrapped by Execution Engine for PRE/POST event logging and idempotency.
 * Returns batch results (succeeded/failed per issue). Partial success allowed.
 */
export function createTransitionIssuesHandler(
  jiraClient: JiraClient,
  transitionMapper: TransitionMapper
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = transitionIssuesSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.errors.map((e) => e.message).join(', '),
        },
      };
    }
    return transitionIssues(parseResult.data, jiraClient, transitionMapper);
  };
}

async function transitionIssues(
  input: TransitionIssuesInput,
  jiraClient: JiraClient,
  transitionMapper: TransitionMapper
): Promise<ToolResult> {
  const startTime = Date.now();

  if (input.issue_keys.length > TRANSITION_ISSUES_BATCH_LIMIT) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: `At most ${TRANSITION_ISSUES_BATCH_LIMIT} issue keys are allowed per request`,
      },
    };
  }

  const results: Record<string, TransitionIssuesResultItem> = {};

  for (const issueKey of input.issue_keys) {
    try {
      const transitionId = await transitionMapper.resolveTransition(issueKey, input.target_status);
      const transitionRequest: TransitionRequest = {
        transition: { id: transitionId },
      };
      await jiraClient.request<void>(
        'POST',
        `issue/${issueKey}/transitions`,
        transitionRequest
      );
      results[issueKey] = {
        transitioned: true,
        status: input.target_status,
      };
    } catch (error) {
      if (error instanceof TransitionMapperError) {
        results[issueKey] = {
          error: {
            code: 'TRANSITION_MAPPER_ERROR',
            message: error.message,
          },
        };
      } else if (error && typeof error === 'object' && 'statusCode' in error) {
        const apiError = error as JiraApiError;
        const normalized = normalizeJiraError(apiError, issueKey, input.target_status);
        results[issueKey] = { error: normalized };
      } else {
        results[issueKey] = {
          error: {
            code: 'TRANSITION_ISSUES_ERROR',
            message: error instanceof Error ? error.message : 'Issue transition failed',
          },
        };
      }
    }
  }

  const executionTime = Date.now() - startTime;
  const succeeded = Object.values(results).filter((r) => 'transitioned' in r && r.transitioned).length;
  const failed = input.issue_keys.length - succeeded;

  logger.warn({
    msg: 'Transition issues batch completed (mutating operation)',
    toolName: 'transition_issues',
    executionTime,
    keyCount: input.issue_keys.length,
    succeeded,
    failed,
  });

  const output: TransitionIssuesOutput = { results };
  return {
    success: true,
    data: output,
  };
}

function normalizeJiraError(
  apiError: JiraApiError,
  issueKey: string,
  targetStatus: string
): { code: string; message: string } {
  const statusCode = apiError.statusCode;
  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue '${issueKey}' does not exist or you don't have permission to access it`,
    };
  }
  if (statusCode === 400) {
    let message = apiError.message;
    if (apiError.body && typeof apiError.body === 'object' && apiError.body !== null) {
      const body = apiError.body as Record<string, unknown>;
      if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
        message = String(body.errorMessages[0]);
      } else if (typeof body.errors === 'object' && body.errors !== null) {
        const errors = body.errors as Record<string, unknown>;
        const firstKey = Object.keys(errors)[0];
        if (firstKey && typeof errors[firstKey] === 'string') {
          message = String(errors[firstKey]);
        }
      }
    }
    if (message.toLowerCase().includes('transition') || message.toLowerCase().includes('cannot')) {
      return {
        code: 'INVALID_TRANSITION',
        message: message || `Cannot transition issue '${issueKey}' to '${targetStatus}'`,
      };
    }
    return {
      code: 'VALIDATION_ERROR',
      message: message || 'Invalid transition parameters',
    };
  }
  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to issue '${issueKey}'. You don't have permission to transition this issue`,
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
