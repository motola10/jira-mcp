import { logger } from '@/utils/logger.js';
import type { Event } from '@/db/repositories/event-repository.js';
import type { Command } from '@/core/execution/command.js';

/**
 * Compensator
 * 
 * Generates compensating commands based on operation type and event's before_state.
 * 
 * Responsibilities:
 * - Generate compensating command for CREATE operations (DELETE command)
 * - Generate compensating command for DELETE operations (CREATE command)
 * - Generate compensating command for TRANSITION operations (TRANSITION command with before_state.status)
 * - Generate compensating command for ASSIGN_SPRINT operations (REMOVE_SPRINT command)
 * - Generate compensating command for REMOVE_SPRINT operations (ASSIGN_SPRINT command)
 * - Generate compensating command for UPDATE operations (UPDATE command with before_state fields)
 */
export class Compensator {
  /**
   * Generate compensating command from event
   * 
   * Generates a command that reverses the original operation:
   * - CREATE operations → DELETE command with issue_key from after_state
   * - DELETE operations → CREATE command with fields from before_state
   * - TRANSITION operations → TRANSITION command with target_status from before_state.status
   * - ASSIGN_SPRINT operations → REMOVE_SPRINT command
   * - REMOVE_SPRINT operations → ASSIGN_SPRINT command with sprint_id from before_state
   * - UPDATE operations → UPDATE command with fields from before_state
   * 
   * @param event - Event to generate compensating command for
   * @returns Command object
   */
  generateCompensatingCommand(event: Event): Command {
    logger.debug({
      msg: 'Generating compensating command',
      eventId: event.event_id,
      operation: event.operation,
    });

    switch (event.operation) {
      case 'CREATE':
        return this.compensateCreate(event);
      case 'DELETE':
        return this.compensateDelete(event);
      case 'TRANSITION':
        return this.compensateTransition(event);
      case 'ASSIGN_SPRINT':
        return this.compensateAssignSprint(event);
      case 'REMOVE_SPRINT':
        return this.compensateRemoveSprint(event);
      case 'UPDATE':
        return this.compensateUpdate(event);
      default:
        throw new Error(`Unsupported operation type for rollback: ${event.operation}`);
    }
  }

  /**
   * Compensate CREATE operation (generate DELETE command)
   * 
   * @param event - CREATE event
   * @returns DELETE command
   */
  private compensateCreate(event: Event): Command {
    // Extract issue_key from after_state (the issue that was created)
    const issueKey = (event.after_state?.issue_key as string) || event.issue_keys[0];
    if (!issueKey) {
      throw new Error('Cannot generate DELETE command: issue_key not found in after_state or issue_keys');
    }

    return {
      toolName: 'delete_issue',
      operation: 'DELETE',
      issueKeys: [issueKey],
      args: {
        issue_key: issueKey,
      },
    };
  }

  /**
   * Compensate DELETE operation (generate CREATE command)
   * 
   * @param event - DELETE event
   * @returns CREATE command
   */
  private compensateDelete(event: Event): Command {
    // Extract fields from before_state (the issue that was deleted)
    const beforeState = event.before_state;
    if (!beforeState || Object.keys(beforeState).length === 0) {
      throw new Error('Cannot generate CREATE command: before_state is empty or missing');
    }

    // Extract required fields from before_state
    // Note: This is a simplified implementation - in practice, we'd need to extract
    // all relevant fields from before_state to recreate the issue
    const project = beforeState.project as Record<string, unknown> | undefined;
    const projectKey = (beforeState.project_key as string) || (project?.key as string);
    const issuetype = beforeState.issuetype as Record<string, unknown> | undefined;
    const issueType = (beforeState.issue_type as string) || (issuetype?.name as string);
    const summary = (beforeState.summary as string) || (beforeState.title as string);

    if (!projectKey || !issueType || !summary) {
      throw new Error('Cannot generate CREATE command: required fields (project_key, issue_type, summary) not found in before_state');
    }

    const args: Record<string, unknown> = {
      project_key: projectKey,
      issue_type: issueType,
      summary,
    };

    // Add optional fields if available
    if (beforeState.description) {
      args.description = beforeState.description;
    }
    if (beforeState.priority) {
      args.priority = beforeState.priority;
    }
    if (beforeState.labels && Array.isArray(beforeState.labels)) {
      args.labels = beforeState.labels;
    }
    if (beforeState.assignee_id) {
      args.assignee_id = beforeState.assignee_id;
    }
    if (beforeState.epic_key) {
      args.epic_key = beforeState.epic_key;
    }
    if (beforeState.sprint_id) {
      args.sprint_id = beforeState.sprint_id;
    }

    return {
      toolName: 'create_issue',
      operation: 'CREATE',
      issueKeys: [], // Will be populated after creation
      args,
    };
  }

  /**
   * Compensate TRANSITION operation (generate TRANSITION command with before_state.status)
   * 
   * @param event - TRANSITION event
   * @returns TRANSITION command
   */
  private compensateTransition(event: Event): Command {
    // Extract issue_key from event
    const issueKey = event.issue_keys[0];
    if (!issueKey) {
      throw new Error('Cannot generate TRANSITION command: issue_key not found in event');
    }

    // Extract target status from before_state (the status we want to rollback to)
    const targetStatus = (event.before_state?.status as string) || null;
    if (!targetStatus) {
      throw new Error('Cannot generate TRANSITION command: before_state.status is missing');
    }

    return {
      toolName: 'transition_issue',
      operation: 'TRANSITION',
      issueKeys: [issueKey],
      args: {
        issue_key: issueKey,
        target_status: targetStatus,
      },
    };
  }

  /**
   * Compensate ASSIGN_SPRINT operation (generate REMOVE_SPRINT command)
   * 
   * @param event - ASSIGN_SPRINT event
   * @returns REMOVE_SPRINT command
   */
  private compensateAssignSprint(event: Event): Command {
    // Extract issue_key from event
    const issueKey = event.issue_keys[0];
    if (!issueKey) {
      throw new Error('Cannot generate REMOVE_SPRINT command: issue_key not found in event');
    }

    return {
      toolName: 'remove_from_sprint',
      operation: 'REMOVE_SPRINT',
      issueKeys: [issueKey],
      args: {
        issue_key: issueKey,
      },
    };
  }

  /**
   * Compensate REMOVE_SPRINT operation (generate ASSIGN_SPRINT command with sprint_id from before_state)
   * 
   * @param event - REMOVE_SPRINT event
   * @returns ASSIGN_SPRINT command
   */
  private compensateRemoveSprint(event: Event): Command {
    // Extract issue_key from event
    const issueKey = event.issue_keys[0];
    if (!issueKey) {
      throw new Error('Cannot generate ASSIGN_SPRINT command: issue_key not found in event');
    }

    // Extract sprint_id from before_state (the sprint the issue was removed from)
    const sprintId = (event.before_state?.sprint_id as number) || null;
    if (!sprintId) {
      throw new Error('Cannot generate ASSIGN_SPRINT command: before_state.sprint_id is missing');
    }

    return {
      toolName: 'assign_to_sprint',
      operation: 'ASSIGN_SPRINT',
      issueKeys: [issueKey],
      args: {
        issue_key: issueKey,
        sprint_id: sprintId,
      },
    };
  }

  /**
   * Compensate UPDATE operation (generate UPDATE command with fields from before_state)
   * 
   * Generates an UPDATE command that restores the issue to its previous state
   * by updating fields with values from before_state.
   * 
   * @param event - UPDATE event
   * @returns UPDATE command
   */
  private compensateUpdate(event: Event): Command {
    // Extract issue_key from event
    const issueKey = event.issue_keys[0];
    if (!issueKey) {
      throw new Error('Cannot generate UPDATE command: issue_key not found in event');
    }

    // Extract before_state (the state we want to restore)
    const beforeState = event.before_state;
    if (!beforeState || Object.keys(beforeState).length === 0) {
      throw new Error('Cannot generate UPDATE command: before_state is empty or missing');
    }

    // Build args object with fields from before_state
    const args: Record<string, unknown> = {
      issue_key: issueKey,
    };

    // Add fields from before_state if they exist and are not null
    // Only include fields that have actual values (skip null/undefined to avoid validation errors)
    if (beforeState.summary !== undefined && beforeState.summary !== null) {
      args.summary = beforeState.summary;
    }
    if (beforeState.description !== undefined && beforeState.description !== null) {
      args.description = beforeState.description;
    }
    if (beforeState.priority !== undefined && beforeState.priority !== null) {
      // Handle priority object format (priority.name) or string format
      if (typeof beforeState.priority === 'object' && beforeState.priority !== null) {
        const priorityObj = beforeState.priority as { name?: string };
        if (priorityObj.name) {
          args.priority = priorityObj.name;
        }
      } else if (typeof beforeState.priority === 'string') {
        args.priority = beforeState.priority;
      }
    }
    if (beforeState.labels !== undefined && Array.isArray(beforeState.labels)) {
      args.labels = beforeState.labels;
    }
    if (beforeState.assignee !== undefined && beforeState.assignee !== null) {
      // Handle assignee object format (assignee.accountId) or string format
      if (typeof beforeState.assignee === 'object' && beforeState.assignee !== null) {
        const assigneeObj = beforeState.assignee as { accountId?: string; emailAddress?: string };
        if (assigneeObj.accountId) {
          args.assignee = assigneeObj.accountId;
        } else if (assigneeObj.emailAddress) {
          args.assignee = assigneeObj.emailAddress;
        }
      } else if (typeof beforeState.assignee === 'string') {
        args.assignee = beforeState.assignee;
      }
    }
    if (beforeState.epic_key !== undefined && beforeState.epic_key !== null) {
      args.epic_key = beforeState.epic_key;
    }
    if (beforeState.parent_key !== undefined && beforeState.parent_key !== null) {
      args.parent_key = beforeState.parent_key;
    }
    if (beforeState.sprint_id !== undefined && beforeState.sprint_id !== null) {
      args.sprint_id = beforeState.sprint_id;
    }

    return {
      toolName: 'update_issue',
      operation: 'UPDATE',
      issueKeys: [issueKey],
      args,
    };
  }
}
