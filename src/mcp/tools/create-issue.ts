import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { createIssueSchema, type CreateIssueInput } from '../schemas/create-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { EpicLinkerFactory } from '@/jira/epic-linking/epic-linker-factory.js';
import { convertTextToADF } from '@/jira/utils/adf-converter.js';
import { fetch } from 'undici';
import { createAuthHeader } from '@/jira/client/auth.js';

/**
 * Jira API Create Issue Response
 */
interface CreateIssueResponse {
  id: string;
  key: string;
  self: string;
}

/**
 * Create Issue Handler Factory
 * 
 * Creates a tool handler function for create_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, FieldNormalizer, config).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for field name normalization
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns Tool handler function
 */
export function createCreateIssueHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  jiraConfig: { baseUrl: string; email: string; apiToken: string }
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = createIssueSchema.safeParse(input);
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

    const epicLinkerFactory = new EpicLinkerFactory(jiraClient, fieldNormalizer);
    return createIssue(parseResult.data, jiraClient, fieldNormalizer, jiraConfig, epicLinkerFactory);
  };
}

/**
 * Validate epic exists and is an Epic issue type
 * 
 * @param epicKey - Epic issue key (e.g., "BMAD-1")
 * @param jiraClient - JiraClient instance for API calls
 * @returns Promise that resolves if epic is valid, rejects with error if invalid
 * @throws Error if epic doesn't exist or is not an Epic type
 */
async function validateEpicExists(epicKey: string, jiraClient: JiraClient): Promise<void> {
  try {
    const epicIssue = await jiraClient.request<{ fields: { issuetype: { name: string } } }>(
      'GET',
      `issue/${epicKey}?fields=issuetype`
    );
    
    // Validate issue type is "Epic"
    if (epicIssue.fields.issuetype.name !== 'Epic') {
      throw new Error(`Issue '${epicKey}' is not an Epic issue type (found: ${epicIssue.fields.issuetype.name})`);
    }
  } catch (error) {
    // Handle 404 error (epic not found)
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      if (apiError.statusCode === 404) {
        throw new Error(`Epic '${epicKey}' does not exist or you don't have permission to access it`);
      }
      if (apiError.statusCode === 403) {
        throw new Error(`You don't have permission to access epic '${epicKey}'`);
      }
    }
    // Re-throw other errors (including validation errors)
    throw error;
  }
}

/**
 * Create Issue Tool Implementation
 * 
 * Creates a new Jira issue (Epic, Story, Task, or Bug) using the Jira REST API.
 * Handles field normalization, sprint assignment, and error handling.
 * 
 * @param input - Validated create issue input
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for field name normalization
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns ToolResult with issue_key on success, error on failure
 */
async function createIssue(
  input: CreateIssueInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  jiraConfig: { baseUrl: string; email: string; apiToken: string },
  epicLinkerFactory: EpicLinkerFactory
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Creating Jira issue',
      projectKey: input.project_key,
      issueType: input.issue_type,
      summary: input.summary,
    });

    // Build Jira fields object
    const fields: Record<string, unknown> = {
      project: { key: input.project_key },
      summary: input.summary,
      issuetype: { name: input.issue_type },
    };

    // Add description if provided (convert plain text to ADF format)
    if (input.description !== undefined) {
      fields.description = convertTextToADF(input.description);
    }

    // Normalize and add priority if provided
    if (input.priority !== undefined) {
      try {
        const priorityFieldId = await fieldNormalizer.normalizeFieldName('priority', input.project_key);
        fields[priorityFieldId] = { name: input.priority };
      } catch (error) {
        logger.warn({
          msg: 'Failed to normalize priority field, using standard field',
          error: error instanceof Error ? error.message : String(error),
        });
        fields.priority = { name: input.priority };
      }
    }

    // Add labels if provided (standard field, no normalization needed)
    if (input.labels !== undefined && input.labels.length > 0) {
      fields.labels = input.labels;
    }

    // Add assignee if provided (standard field, no normalization needed)
    if (input.assignee_id !== undefined) {
      fields.assignee = { accountId: input.assignee_id };
    }

    // Add epic link if provided (supports both Classic and Next-Gen projects)
    if (input.epic_key !== undefined) {
      // Validate epic exists and is an Epic type before creating issue
      try {
        await validateEpicExists(input.epic_key, jiraClient);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error({
          msg: 'Epic validation failed',
          epicKey: input.epic_key,
          error: errorMessage,
        });
        return {
          success: false,
          error: {
            code: errorMessage.includes('does not exist') ? 'EPIC_NOT_FOUND' : 'INVALID_EPIC_TYPE',
            message: errorMessage,
          },
        };
      }

      // Use EpicLinker to prepare epic link fields (supports both Classic and Next-Gen)
      try {
        const epicLinker = await epicLinkerFactory.getEpicLinker(input.project_key);
        await epicLinker.prepareEpicLinkFields(fields, input.epic_key, input.project_key);
        logger.debug({
          msg: 'Epic link fields prepared for issue creation',
          epicKey: input.epic_key,
          projectKey: input.project_key,
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error({
          msg: 'Failed to prepare epic link fields',
          epicKey: input.epic_key,
          projectKey: input.project_key,
          error: errorMessage,
        });
        return {
          success: false,
          error: {
            code: 'EPIC_LINK_FIELD_DISCOVERY_FAILED',
            message: `Unable to prepare epic link fields for project '${input.project_key}': ${errorMessage}`,
          },
        };
      }
    }

    // Add parent link if provided (for subtasks)
    if (input.parent_key !== undefined) {
      // Validate parent issue exists and is valid before creating subtask
      try {
        const parentIssue = await jiraClient.request<{ fields: { issuetype: { name: string } } }>(
          'GET',
          `issue/${input.parent_key}?fields=issuetype`
        );
        
        // Validate parent issue type is valid (not a subtask itself)
        const parentIssueType = parentIssue.fields.issuetype.name;
        if (parentIssueType === 'Sub-task' || parentIssueType === 'Subtask') {
          return {
            success: false,
            error: {
              code: 'INVALID_PARENT_TYPE',
              message: `Parent issue '${input.parent_key}' is not a valid parent type for subtasks. Subtasks cannot be nested under other subtasks.`,
            },
          };
        }
      } catch (error) {
        // Handle parent validation errors
        if (error && typeof error === 'object' && 'statusCode' in error) {
          const apiError = error as JiraApiError;
          if (apiError.statusCode === 404) {
            return {
              success: false,
              error: {
                code: 'PARENT_NOT_FOUND',
                message: `Parent issue '${input.parent_key}' does not exist or you don't have permission to access it`,
              },
            };
          }
          if (apiError.statusCode === 403) {
            return {
              success: false,
              error: {
                code: 'PARENT_ACCESS_DENIED',
                message: `You don't have permission to access parent issue '${input.parent_key}'`,
              },
            };
          }
        }
        throw error;
      }

      // Set parent field (standard Jira field, no normalization needed)
      fields.parent = { key: input.parent_key };
    }

    // Create issue via Jira API
    const createResponse = await jiraClient.request<CreateIssueResponse>('POST', 'issue', { fields });
    const issueKey = createResponse.key;

    logger.info({
      msg: 'Jira issue created successfully',
      issueKey,
      projectKey: input.project_key,
      issueType: input.issue_type,
    });

    // Assign to sprint if sprint_id provided
    if (input.sprint_id !== undefined) {
      try {
        await assignIssueToSprint(issueKey, input.sprint_id, jiraConfig);
        logger.info({
          msg: 'Issue assigned to sprint',
          issueKey,
          sprintId: input.sprint_id,
        });
      } catch (error) {
        // Log error but don't fail the operation - issue was created successfully
        logger.error({
          msg: 'Failed to assign issue to sprint',
          issueKey,
          sprintId: input.sprint_id,
          error: error instanceof Error ? error.message : String(error),
        });
        // Return error since sprint assignment is part of the operation
        return {
          success: false,
          error: {
            code: 'SPRINT_ASSIGNMENT_ERROR',
            message: `Issue created successfully (${issueKey}) but failed to assign to sprint: ${error instanceof Error ? error.message : String(error)}`,
          },
        };
      }
    }

    const executionTime = Date.now() - startTime;

    logger.info({
      msg: 'Create issue tool executed successfully',
      toolName: 'create_issue',
      executionTime,
      issueKey,
    });

    return {
      success: true,
      data: { issue_key: issueKey },
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input);
      
      logger.error({
        msg: 'Create issue tool execution failed',
        toolName: 'create_issue',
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

    // Handle unexpected errors
    logger.error({
      msg: 'Create issue tool execution failed with unexpected error',
      toolName: 'create_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });

    return {
      success: false,
      error: {
        code: 'CREATE_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Issue creation failed',
      },
    };
  }
}

/**
 * Assign issue to sprint using Agile API
 * 
 * @param issueKey - Issue key (e.g., "BMAD-132")
 * @param sprintId - Sprint ID
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @throws Error if sprint assignment fails
 */
async function assignIssueToSprint(
  issueKey: string,
  sprintId: number,
  jiraConfig: { baseUrl: string; email: string; apiToken: string }
): Promise<void> {
  const baseUrl = jiraConfig.baseUrl.trim().replace(/\/$/, '');
  const url = `${baseUrl}/rest/agile/1.0/sprint/${sprintId}/issue`;
  const authHeader = createAuthHeader(jiraConfig.email, jiraConfig.apiToken);

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': authHeader,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      issues: [issueKey],
    }),
  });

  if (!response.ok) {
    let errorMessage = `Failed to assign issue to sprint: HTTP ${response.status}`;
    try {
      const errorBody = await response.json();
      if (typeof errorBody === 'object' && errorBody !== null) {
        if (Array.isArray((errorBody as { errorMessages?: unknown }).errorMessages)) {
          const messages = (errorBody as { errorMessages: string[] }).errorMessages;
          if (messages.length > 0) {
            errorMessage = messages[0];
          }
        } else if (typeof (errorBody as { message?: unknown }).message === 'string') {
          errorMessage = (errorBody as { message: string }).message;
        }
      }
    } catch {
      // Ignore JSON parse errors, use default message
    }

    if (response.status === 404) {
      throw new Error(`Sprint ID '${sprintId}' does not exist or you don't have permission to access it`);
    } else if (response.status === 400) {
      throw new Error(`Invalid sprint assignment: ${errorMessage}`);
    } else {
      throw new Error(errorMessage);
    }
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * NOTE: Error Normalizer will be used in a future story.
 * Currently implements basic error normalization inline.
 * 
 * @param apiError - Jira API error
 * @param input - Create issue input (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  input: CreateIssueInput
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 404) {
    return {
      code: 'PROJECT_NOT_FOUND',
      message: `Project '${input.project_key}' does not exist or you don't have permission to access it`,
    };
  }

  if (statusCode === 400) {
    // Try to extract more specific error message from body
    let message = apiError.message;
    if (apiError.body && typeof apiError.body === 'object' && apiError.body !== null) {
      const body = apiError.body as Record<string, unknown>;
      if (Array.isArray(body.errorMessages) && body.errorMessages.length > 0) {
        message = String(body.errorMessages[0]);
      } else if (typeof body.errors === 'object' && body.errors !== null) {
        const errors = body.errors as Record<string, unknown>;
        const firstErrorKey = Object.keys(errors)[0];
        if (firstErrorKey && typeof errors[firstErrorKey] === 'string') {
          message = String(errors[firstErrorKey]);
        }
      }
    }

    // Check for common error messages
    if (message.toLowerCase().includes('issue type')) {
      return {
        code: 'INVALID_ISSUE_TYPE',
        message: `Issue type '${input.issue_type}' is not valid for project '${input.project_key}'`,
      };
    }

    // Check for parent-related errors
    if (message.toLowerCase().includes('parent') || (input.parent_key && message.toLowerCase().includes('subtask'))) {
      return {
        code: 'PARENT_VALIDATION_ERROR',
        message: message || `Invalid parent_key format: ${input.parent_key}. Expected format: PROJECT-NUMBER`,
      };
    }

    return {
      code: 'VALIDATION_ERROR',
      message: message || 'Invalid input parameters',
    };
  }

  if (statusCode === 401) {
    return {
      code: 'AUTHENTICATION_ERROR',
      message: 'Authentication failed. Please check Jira credentials.',
    };
  }

  if (statusCode === 403) {
    return {
      code: 'PERMISSION_DENIED',
      message: `You don't have permission to access parent issue ${input.parent_key || 'or perform this operation'}`,
    };
  }

  if (statusCode === 429) {
    // Try to extract retry-after from error body or headers
    let retryAfter = 'a few';
    if (apiError.body && typeof apiError.body === 'object' && apiError.body !== null) {
      const body = apiError.body as Record<string, unknown>;
      if (typeof body.retryAfter === 'number') {
        retryAfter = String(body.retryAfter);
      }
    }
    return {
      code: 'RATE_LIMIT_EXCEEDED',
      message: `Rate limit exceeded. Please retry after ${retryAfter} seconds.`,
    };
  }

  if (statusCode >= 500) {
    return {
      code: 'SERVER_ERROR',
      message: 'Jira API is temporarily unavailable. Please retry.',
    };
  }

  return {
    code: 'API_ERROR',
    message: apiError.message || `HTTP ${statusCode} error`,
  };
}
