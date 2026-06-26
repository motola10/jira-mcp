import type { EventOperation } from '@/db/schema/index.js';

/**
 * Command interface for execution engine
 * 
 * Commands represent operations to be executed by the execution engine.
 * The execution engine extracts operation type, issue keys, and other
 * metadata from commands for event logging and execution.
 */
export interface Command {
  /** Tool name (e.g., "create_issue", "transition_issue") */
  toolName: string;
  /** Operation type (extracted from command) */
  operation: EventOperation;
  /** Issue keys affected by this operation */
  issueKeys: string[];
  /** Command arguments (for tool handler execution) */
  args: Record<string, unknown>;
}

/**
 * Create a command from tool name and arguments
 * 
 * Extracts operation type and issue keys from the command arguments.
 * 
 * @param toolName - Tool name (e.g., "create_issue")
 * @param args - Command arguments
 * @returns Command object
 */
export function createCommand(toolName: string, args: Record<string, unknown>): Command {
  // Extract operation type from tool name
  const operation = extractOperationFromToolName(toolName);
  
  // Extract issue keys from arguments
  const issueKeys = extractIssueKeys(toolName, args);

  return {
    toolName,
    operation,
    issueKeys,
    args,
  };
}

/**
 * Extract operation type from tool name
 * 
 * Maps tool names to operation types:
 * - create_issue -> CREATE
 * - delete_issue -> DELETE
 * - transition_issue -> TRANSITION
 * - assign_to_sprint -> ASSIGN_SPRINT
 * - remove_from_sprint -> REMOVE_SPRINT
 * 
 * @param toolName - Tool name
 * @returns Operation type
 */
function extractOperationFromToolName(toolName: string): EventOperation {
  switch (toolName) {
    case 'create_issue':
      return 'CREATE';
    case 'update_issue':
      return 'UPDATE';
    case 'delete_issue':
      return 'DELETE';
    case 'transition_issue':
    case 'transition_issues':
      return 'TRANSITION';
    case 'assign_to_sprint':
      return 'ASSIGN_SPRINT';
    case 'remove_from_sprint':
      return 'REMOVE_SPRINT';
    default:
      // Default to UPDATE for unknown tools (shouldn't happen for mutating tools)
      return 'UPDATE';
  }
}

/**
 * Extract issue keys from command arguments
 * 
 * Extracts issue keys based on tool name:
 * - create_issue: from result (after execution) or empty array
 * - update_issue: from issue_key argument
 * - delete_issue: from issue_key argument
 * - transition_issue: from issue_key argument
 * - assign_to_sprint: from issue_key argument
 * - remove_from_sprint: from issue_key argument
 * 
 * @param toolName - Tool name
 * @param args - Command arguments
 * @returns Array of issue keys
 */
function extractIssueKeys(toolName: string, args: Record<string, unknown>): string[] {
  // For batch transition_issues, issue_keys is an array
  if (toolName === 'transition_issues' && Array.isArray(args.issue_keys)) {
    return args.issue_keys.filter((k): k is string => typeof k === 'string');
  }

  // For most tools, issue_key is in args
  if (args.issue_key && typeof args.issue_key === 'string') {
    return [args.issue_key];
  }

  // For create_issue, issue_key is not in args (it's in the result)
  // Return empty array for now, will be populated from result
  if (toolName === 'create_issue') {
    return [];
  }

  // Default to empty array
  return [];
}
