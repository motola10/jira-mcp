import { fetch } from 'undici';
import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { updateIssueSchema, type UpdateIssueInput } from '../schemas/update-issue.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraApiError } from '@/jira/client/types.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { EpicLinkerFactory } from '@/jira/epic-linking/epic-linker-factory.js';
import { convertTextToADF } from '@/jira/utils/adf-converter.js';
import { createAuthHeader } from '@/jira/client/auth.js';
import type { JiraConfig } from '@/config/jira.config.js';
import { findUserByEmail } from '@/jira/users/user-lookup.js';

/**
 * Jira API Issue Response (for retrieving issue state)
 */
interface JiraIssueResponse {
  key: string;
  fields: {
    summary?: string;
    description?: string | null;
    priority?: {
      name: string;
    } | null;
    labels?: string[];
    assignee?: {
      accountId: string;
    } | null;
    [key: string]: unknown; // For custom fields
  };
}

/**
 * Create Update Issue Handler Factory
 * 
 * Creates a tool handler function for update_issue tool.
 * The handler is bound to the provided dependencies (JiraClient, FieldNormalizer, jiraConfig).
 * 
 * The handler is wrapped by Execution Engine in index.ts to add event logging.
 * 
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for field name normalization
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns Tool handler function
 */
export function createUpdateIssueHandler(
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  jiraConfig: JiraConfig
): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    // Parse and validate input (Schema Validator validates before handler, but we need type safety)
    const parseResult = updateIssueSchema.safeParse(input);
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
    return updateIssue(parseResult.data, jiraClient, fieldNormalizer, jiraConfig, epicLinkerFactory);
  };
}

/**
 * Update Issue Tool Implementation
 * 
 * Updates an existing Jira issue with new field values.
 * Supports partial updates (only provided fields are updated).
 * Handles field normalization, sprint assignment, and error handling.
 * 
 * @param input - Validated update issue input
 * @param jiraClient - JiraClient instance for API calls
 * @param fieldNormalizer - FieldNormalizer instance for field name normalization
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @returns ToolResult with updated issue information on success, error on failure
 */
async function updateIssue(
  input: UpdateIssueInput,
  jiraClient: JiraClient,
  fieldNormalizer: FieldNormalizer,
  jiraConfig: JiraConfig,
  epicLinkerFactory: EpicLinkerFactory
): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    logger.info({
      msg: 'Updating Jira issue',
      issueKey: input.issue_key,
      fieldsToUpdate: Object.keys(input).filter((k) => k !== 'issue_key' && k !== 'correlation_id' && input[k as keyof UpdateIssueInput] !== undefined),
    });

    // Extract project key from issue key (e.g., "BMAD-132" -> "BMAD")
    const projectKey = input.issue_key.split('-')[0];

    // Verify issue exists and get current state (for validation)
    try {
      await jiraClient.request<JiraIssueResponse>(
        'GET',
        `issue/${input.issue_key}?fields=summary,description,priority,labels,assignee`
      );
    } catch (error) {
      // Handle 404 errors
      if (error && typeof error === 'object' && 'statusCode' in error) {
        const apiError = error as JiraApiError;
        if (apiError.statusCode === 404) {
          return {
            success: false,
            error: {
              code: 'ISSUE_NOT_FOUND',
              message: `Issue '${input.issue_key}' does not exist or you don't have permission to access it`,
            },
          };
        }
        if (apiError.statusCode === 403) {
          return {
            success: false,
            error: {
              code: 'PERMISSION_DENIED',
              message: `You don't have permission to update issue '${input.issue_key}'`,
            },
          };
        }
      }
      throw error;
    }

    // Build Jira fields object (only include fields that are provided)
    const fields: Record<string, unknown> = {};

    // Update summary if provided
    if (input.summary !== undefined) {
      fields.summary = input.summary;
    }

    // Update description if provided (convert plain text to ADF format)
    if (input.description !== undefined) {
      fields.description = convertTextToADF(input.description);
    }

    // Normalize and update priority if provided
    if (input.priority !== undefined) {
      try {
        const priorityFieldId = await fieldNormalizer.normalizeFieldName('priority', projectKey);
        fields[priorityFieldId] = { name: input.priority };
      } catch (error) {
        logger.warn({
          msg: 'Failed to normalize priority field, using standard field',
          error: error instanceof Error ? error.message : String(error),
        });
        fields.priority = { name: input.priority };
      }
    }

    // Update labels if provided (replaces existing labels)
    if (input.labels !== undefined) {
      fields.labels = input.labels;
    }

    // Update assignee if provided
    if (input.assignee !== undefined) {
      if (input.assignee.includes('@')) {
        // Email format - convert to account ID first
        try {
          const accountId = await findUserByEmail(input.assignee, jiraClient);
              if (!accountId) {
                return {
                  success: false,
                  error: {
                    code: 'USER_NOT_FOUND',
                    message: `User with email '${input.assignee}' not found in Jira. Use 'search_user' tool to find users by email or name and get their account ID. Jira assignment requires account ID format (e.g., "557058:abc123def456").`,
                  },
                };
              }
          fields.assignee = { accountId };
          logger.info({
            msg: 'Converted email to account ID for assignment',
            email: input.assignee,
            accountId,
          });
        } catch (error) {
          // Fallback to email format if lookup fails (shouldn't happen, but defensive)
          logger.warn({
            msg: 'User lookup failed, using email format as fallback',
            email: input.assignee,
            error: error instanceof Error ? error.message : String(error),
          });
          fields.assignee = { emailAddress: input.assignee };
        }
      } else {
        // Account ID format
        fields.assignee = { accountId: input.assignee };
      }
    }

    // Update epic link if provided (supports both Classic and Next-Gen projects)
    if (input.epic_key !== undefined) {
      if (input.epic_key === null || input.epic_key === '') {
        // Remove epic link (add to fields object for single PUT request)
        try {
          const epicLinker = await epicLinkerFactory.getEpicLinker(projectKey);
          const epicLinkField = await epicLinker.getEpicLinkField(projectKey);
          
          // Set epic link field to null (works for both Classic custom field and Next-Gen parent field)
          fields[epicLinkField] = null;
          
          logger.debug({
            msg: 'Epic link removal prepared in fields object',
            issueKey: input.issue_key,
            epicLinkField,
            projectKey,
          });
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          logger.error({
            msg: 'Failed to prepare epic link removal',
            issueKey: input.issue_key,
            projectKey,
            error: errorMessage,
          });
          return {
            success: false,
            error: {
              code: 'EPIC_LINK_REMOVAL_FAILED',
              message: `Unable to prepare epic link removal for issue '${input.issue_key}': ${errorMessage}`,
            },
          };
        }
      } else {
        // Validate epic exists and is an Epic issue type
        try {
          const epicIssue = await jiraClient.request<{ fields: { issuetype: { name: string } } }>(
            'GET',
            `issue/${input.epic_key}?fields=issuetype`
          );
          if (epicIssue.fields.issuetype.name !== 'Epic') {
            return {
              success: false,
              error: {
                code: 'INVALID_EPIC',
                message: `Issue '${input.epic_key}' is not an Epic issue type`,
              },
            };
          }
        } catch (error) {
          if (error && typeof error === 'object' && 'statusCode' in error) {
            const apiError = error as JiraApiError;
            if (apiError.statusCode === 404) {
              return {
                success: false,
                error: {
                  code: 'EPIC_NOT_FOUND',
                  message: `Epic '${input.epic_key}' does not exist`,
                },
              };
            }
          }
          throw error;
        }

        // Set epic link using EpicLinker (add to fields object for single PUT request)
        try {
          const epicLinker = await epicLinkerFactory.getEpicLinker(projectKey);
          await epicLinker.prepareEpicLinkFields(fields, input.epic_key, projectKey);
          logger.debug({
            msg: 'Epic link prepared in fields object',
            issueKey: input.issue_key,
            epicKey: input.epic_key,
            projectKey,
          });
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          logger.error({
            msg: 'Failed to prepare epic link',
            issueKey: input.issue_key,
            epicKey: input.epic_key,
            projectKey,
            error: errorMessage,
          });
          return {
            success: false,
            error: {
              code: 'EPIC_LINK_SET_FAILED',
              message: `Unable to prepare epic link for issue '${input.issue_key}': ${errorMessage}`,
            },
          };
        }
      }
    }

    // Update parent key if provided (for subtasks)
    if (input.parent_key !== undefined) {
      if (input.parent_key === null || input.parent_key === '') {
        // Remove parent link (set to null)
        try {
          const parentFieldId = await fieldNormalizer.normalizeFieldName('parent', projectKey);
          fields[parentFieldId] = null;
        } catch (error) {
          logger.warn({
            msg: 'Failed to normalize parent field, using standard field',
            error: error instanceof Error ? error.message : String(error),
          });
          fields.parent = null;
        }
      } else {
        // Validate parent exists
        try {
          await jiraClient.request('GET', `issue/${input.parent_key}?fields=issuetype`);
        } catch (error) {
          if (error && typeof error === 'object' && 'statusCode' in error) {
            const apiError = error as JiraApiError;
            if (apiError.statusCode === 404) {
              return {
                success: false,
                error: {
                  code: 'PARENT_NOT_FOUND',
                  message: `Parent issue '${input.parent_key}' does not exist`,
                },
              };
            }
          }
          throw error;
        }

        // Set parent link
        try {
          const parentFieldId = await fieldNormalizer.normalizeFieldName('parent', projectKey);
          fields[parentFieldId] = { key: input.parent_key };
        } catch (error) {
          logger.warn({
            msg: 'Parent normalization failed, trying standard field',
            error: error instanceof Error ? error.message : String(error),
          });
          fields.parent = { key: input.parent_key };
        }
      }
    }

    // Update issue via Jira API (only if there are fields to update)
    if (Object.keys(fields).length > 0) {
      await jiraClient.request('PUT', `issue/${input.issue_key}`, { fields });
      logger.info({
        msg: 'Jira issue updated successfully',
        issueKey: input.issue_key,
        updatedFields: Object.keys(fields),
      });
    }

    // After successful update, verify assignee was set (if assignee was updated)
    if (input.assignee !== undefined && fields.assignee) {
      try {
        const updatedIssue = await jiraClient.request<JiraIssueResponse>(
          'GET',
          `issue/${input.issue_key}?fields=assignee`
        );
        
        const assignedAccountId = updatedIssue.fields.assignee?.accountId;
        const expectedAccountId = input.assignee.includes('@') 
          ? await findUserByEmail(input.assignee, jiraClient)
          : input.assignee;
        
        if (assignedAccountId !== expectedAccountId) {
          logger.warn({
            msg: 'Assignee update may have failed - verification mismatch',
            expected: expectedAccountId,
            actual: assignedAccountId,
            issueKey: input.issue_key,
          });
          // Optionally return a warning or error
          // For now, just log the warning
        } else {
          logger.info({
            msg: 'Assignee update verified successfully',
            issueKey: input.issue_key,
            accountId: assignedAccountId,
          });
        }
      } catch (error) {
        // Verification failed, but don't fail the whole operation
        logger.warn({
          msg: 'Failed to verify assignee update',
          issueKey: input.issue_key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Handle sprint_id update separately (using Agile API)
    if (input.sprint_id !== undefined) {
      if (input.sprint_id === null) {
        // Move issue to backlog
        await moveIssueToBacklog(input.issue_key, jiraConfig);
        logger.info({
          msg: 'Issue moved to backlog',
          issueKey: input.issue_key,
        });
      } else {
        // Move issue to sprint
        await assignIssueToSprint(input.issue_key, input.sprint_id, jiraConfig);
        logger.info({
          msg: 'Issue assigned to sprint',
          issueKey: input.issue_key,
          sprintId: input.sprint_id,
        });
      }
    }

    const executionTime = Date.now() - startTime;

    // Build list of updated fields
    const updatedFields: string[] = [];
    if (input.summary !== undefined) updatedFields.push('summary');
    if (input.description !== undefined) updatedFields.push('description');
    if (input.priority !== undefined) updatedFields.push('priority');
    if (input.labels !== undefined) updatedFields.push('labels');
    if (input.assignee !== undefined) updatedFields.push('assignee');
    if (input.epic_key !== undefined) updatedFields.push('epic_key');
    if (input.parent_key !== undefined) updatedFields.push('parent_key');
    if (input.sprint_id !== undefined) updatedFields.push('sprint_id');

    logger.info({
      msg: 'Update issue tool executed successfully',
      toolName: 'update_issue',
      executionTime,
      issueKey: input.issue_key,
      updatedFields,
    });

    return {
      success: true,
      data: {
        issue_key: input.issue_key,
        updated_fields: updatedFields,
      },
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Handle Jira API errors
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalizedError = normalizeJiraError(apiError, input);
      
      logger.error({
        msg: 'Update issue tool execution failed',
        toolName: 'update_issue',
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
      msg: 'Update issue tool execution failed with unexpected error',
      toolName: 'update_issue',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      issueKey: input.issue_key,
    });

    return {
      success: false,
      error: {
        code: 'UPDATE_ISSUE_ERROR',
        message: error instanceof Error ? error.message : 'Issue update failed',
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
  jiraConfig: JiraConfig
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
 * Move issue to backlog using Agile API
 * 
 * @param issueKey - Issue key (e.g., "BMAD-132")
 * @param jiraConfig - Jira configuration (baseUrl, email, apiToken)
 * @throws Error if backlog assignment fails
 */
async function moveIssueToBacklog(
  issueKey: string,
  jiraConfig: JiraConfig
): Promise<void> {
  const baseUrl = jiraConfig.baseUrl.trim().replace(/\/$/, '');
  const url = `${baseUrl}/rest/agile/1.0/backlog/issue`;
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
    let errorMessage = `Failed to move issue to backlog: HTTP ${response.status}`;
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
      throw new Error(`Issue '${issueKey}' does not exist or you don't have permission to access it`);
    } else if (response.status === 400) {
      throw new Error(`Invalid backlog assignment: ${errorMessage}`);
    } else {
      throw new Error(errorMessage);
    }
  }
}

/**
 * Normalize Jira API errors to human-readable messages
 * 
 * @param apiError - Jira API error
 * @param input - Update issue input (for context)
 * @returns Normalized error with code and message
 */
function normalizeJiraError(
  apiError: JiraApiError,
  input: UpdateIssueInput
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  // Handle specific error codes
  if (statusCode === 404) {
    return {
      code: 'ISSUE_NOT_FOUND',
      message: `Issue '${input.issue_key}' does not exist or you don't have permission to access it`,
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
          message = `Invalid field value for ${firstErrorKey}: ${String(errors[firstErrorKey])}`;
        }
      }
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
      message: `You don't have permission to update issue '${input.issue_key}'`,
    };
  }

  if (statusCode === 429) {
    // Try to extract retry-after header from error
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
