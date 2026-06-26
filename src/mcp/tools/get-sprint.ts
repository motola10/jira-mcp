import { logger } from '@/utils/logger.js';
import type { ToolResult, ToolHandler } from '@/types/mcp.js';
import { getSprintSchema, type GetSprintInput } from '../schemas/get-sprint.schema.js';
import { JiraClient } from '@/jira/client/client.js';
import type { AgileSprintResponse, JiraApiError } from '@/jira/client/types.js';

/**
 * Get Sprint tool output – sprint metadata (burn_down and velocity omitted; per Jira API availability)
 */
export interface GetSprintOutput {
  sprint_id: number;
  name: string;
  state: string;
  start_date: string | null;
  end_date: string | null;
  goal: string | null;
  origin_board_id: number | null;
  complete_date: string | null;
}

function mapAgileSprintToOutput(sprint: AgileSprintResponse): GetSprintOutput {
  return {
    sprint_id: sprint.id,
    name: sprint.name,
    state: sprint.state ?? 'unknown',
    start_date: sprint.startDate ?? null,
    end_date: sprint.endDate ?? null,
    goal: sprint.goal ?? null,
    origin_board_id: sprint.originBoardId ?? null,
    complete_date: sprint.completeDate ?? null,
  };
}

/**
 * Create Get Sprint Handler
 *
 * Read-only tool: lookup sprint by sprint_id or by (sprint_name + board_id).
 * No event logging. Uses Error Normalizer–style handling for 404 → SPRINT_NOT_FOUND.
 */
export function createGetSprintHandler(jiraClient: JiraClient): ToolHandler {
  return async (input: unknown): Promise<ToolResult> => {
    const parseResult = getSprintSchema.safeParse(input);
    if (!parseResult.success) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.errors.map((e) => e.message).join('; '),
        },
      };
    }

    return runGetSprint(parseResult.data, jiraClient);
  };
}

async function runGetSprint(input: GetSprintInput, jiraClient: JiraClient): Promise<ToolResult> {
  const startTime = Date.now();

  try {
    let sprintId: number;

    if (input.sprint_id != null) {
      sprintId = typeof input.sprint_id === 'string' ? parseInt(input.sprint_id, 10) : input.sprint_id;
      logger.info({ msg: 'Get sprint by ID', sprintId });
    } else {
      const boardId = input.board_id!;
      const sprintName = input.sprint_name!;
      logger.info({ msg: 'Get sprint by name', sprintName, boardId });

      const listResponse = await jiraClient.listSprintsForBoard(boardId);
      const values = listResponse.values ?? [];
      const matches = values.filter((s) => s.name === sprintName);

      if (matches.length === 0) {
        logger.info({
          msg: 'Get sprint: no sprint with exact name on board',
          sprintName,
          boardId,
        });
        return {
          success: false,
          error: {
            code: 'SPRINT_NOT_FOUND',
            message: `No sprint named "${sprintName}" found on board ${boardId}.`,
          },
        };
      }

      if (matches.length > 1) {
        logger.warn({
          msg: 'Get sprint: multiple exact name matches, using first',
          sprintName,
          boardId,
          count: matches.length,
        });
      }

      sprintId = matches[0].id;
    }

    const sprint = await jiraClient.getSprint(sprintId);
    const output = mapAgileSprintToOutput(sprint);

    logger.info({
      msg: 'Get sprint completed',
      toolName: 'get_sprint',
      executionTime: Date.now() - startTime,
      sprintId: output.sprint_id,
    });

    return { success: true, data: output };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    if (error && typeof error === 'object' && 'statusCode' in error) {
      const apiError = error as JiraApiError;
      const normalized = normalizeAgileError(apiError, input);

      logger.error({
        msg: 'Get sprint failed',
        toolName: 'get_sprint',
        executionTime,
        code: normalized.code,
        message: normalized.message,
      });

      return {
        success: false,
        error: { code: normalized.code, message: normalized.message },
      };
    }

    logger.error({
      msg: 'Get sprint unexpected error',
      toolName: 'get_sprint',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      success: false,
      error: {
        code: 'GET_SPRINT_ERROR',
        message: error instanceof Error ? error.message : 'Failed to get sprint',
      },
    };
  }
}

function normalizeAgileError(
  apiError: JiraApiError,
  input: GetSprintInput
): { code: string; message: string } {
  const statusCode = apiError.statusCode;

  if (statusCode === 404) {
    const hint = input.sprint_id != null ? `Sprint ${input.sprint_id}` : `Sprint "${input.sprint_name}" on board ${input.board_id}`;
    return {
      code: 'SPRINT_NOT_FOUND',
      message: `${hint} not found or you don't have permission to view it.`,
    };
  }

  if (statusCode === 401) {
    return { code: 'JIRA_AUTHENTICATION_ERROR', message: 'Authentication failed. Check your Jira credentials.' };
  }

  if (statusCode === 403) {
    return {
      code: 'JIRA_ACCESS_DENIED',
      message: 'Access denied. You don\'t have permission to view this sprint or board.',
    };
  }

  if (statusCode === 429) {
    return { code: 'JIRA_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded. Please retry after a few seconds.' };
  }

  if (statusCode >= 500) {
    return { code: 'JIRA_SERVER_ERROR', message: 'Jira server error. Please retry later.' };
  }

  return {
    code: 'JIRA_API_ERROR',
    message: apiError.message || `HTTP ${statusCode}`,
  };
}
