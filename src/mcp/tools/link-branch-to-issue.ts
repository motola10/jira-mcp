import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { linkBranchToIssueSchema, type LinkBranchToIssueInput } from '../schemas/link-branch-to-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { BranchRepository } from '@/db/repositories/branch-repository.js';

/**
 * Jira API Issue Response (minimal for validation)
 */
interface JiraIssueResponse {
  id: string;
  key: string;
  self: string;
}

/**
 * Create Link Branch to Issue Handler Factory
 * 
 * Creates a tool handler function for link_branch_to_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, BranchRepository).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * This is a mutating operation (writes to database), so it requires event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param branchRepository - BranchRepository instance for database operations
 * @returns Tool handler function
 */
export function createLinkBranchToIssueHandler(
  jiraClient: JiraClient,
  branchRepository: BranchRepository
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = linkBranchToIssueSchema.safeParse(input);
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

    return linkBranchToIssue(parseResult.data, jiraClient, branchRepository);
  };
}

/**
 * Link Branch to Issue Tool Implementation
 * 
 * Links a code branch to a Jira issue for traceability.
 * Validates that the issue exists in Jira before storing the branch mapping.
 * 
 * @param input - Validated link branch to issue input
 * @param jiraClient - JiraClient instance for API calls
 * @param branchRepository - BranchRepository instance for database operations
 * @returns ToolResult with linked: true on success, error on failure
 */
async function linkBranchToIssue(
  input: LinkBranchToIssueInput,
  jiraClient: JiraClient,
  branchRepository: BranchRepository
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Linking branch to issue',
      issueKey: input.issue_key,
      repo: input.repo,
      branch: input.branch,
    });

    // Validate that issue exists in Jira
    try {
      await jiraClient.request<JiraIssueResponse>('GET', `issue/${input.issue_key}`);
      logger.debug({
        msg: 'Issue validated successfully',
        issueKey: input.issue_key,
      });
    } catch (error) {
      // Handle Jira API errors
      if (error && typeof error === 'object' && 'statusCode' in error) {
        const apiError = error as JiraApiError;
        const normalizedError = normalizeJiraError(apiError, input.issue_key);
        
        logger.error({
          msg: 'Issue validation failed',
          issueKey: input.issue_key,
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

      // Handle unexpected errors
      logger.error({
        msg: 'Issue validation failed with unexpected error',
        issueKey: input.issue_key,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      return {
        success: false,
        error: {
          code: 'ISSUE_VALIDATION_ERROR',
          message: error instanceof Error ? error.message : 'Failed to validate issue',
        },
      };
    }

    // Store branch mapping using BranchRepository (UPSERT pattern)
    try {
      await branchRepository.createBranchMapping(input.issue_key, input.repo, input.branch);
      
      logger.info({
        msg: 'Branch mapping created/updated successfully',
        issueKey: input.issue_key,
        repo: input.repo,
        branch: input.branch,
      });

      const executionTime = Date.now() - startTime;

      logger.info({
        msg: 'Link branch to issue tool executed successfully',
        toolName: 'link_branch_to_issue',
        executionTime,
        issueKey: input.issue_key,
        repo: input.repo,
        branch: input.branch,
      });

      return {
        success: true,
        data: { linked: true },
      };
    } catch (error) {
      // Handle database errors
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error({
        msg: 'Failed to create branch mapping',
        issueKey: input.issue_key,
        repo: input.repo,
        branch: input.branch,
        error: errorMessage,
      });

      // Repository already returns human-readable errors, so pass them through
      return {
        success: false,
        error: {
          code: 'DATABASE_ERROR',
          message: errorMessage,
        },
      };
    }
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle unexpected errors
    logger.error({
      msg: 'Link branch to issue tool execution failed with unexpected error',
      toolName: 'link_branch_to_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
      repo: input.repo,
      branch: input.branch,
    });

    return {
      success: false,
      error: {
        code: 'LINK_BRANCH_TO_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Branch linking failed',
      },
    };
  }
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
  if (statusCode === 404) {
    return {
      code: 'JIRA_ISSUE_NOT_FOUND',
      message: `Issue '${issueKey}' does not exist or you don't have permission to access it`,
    };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: `Access denied to issue '${issueKey}'. You don't have permission to access this issue`,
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
