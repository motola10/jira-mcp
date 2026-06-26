/**
 * Status-to-Category Mapping Types
 * 
 * Type definitions for status-to-category mapping configuration and service.
 */

/**
 * Status category enum
 * 
 * Categories used to group Jira workflow statuses for user activity analysis.
 */
export enum StatusCategory {
  NOT_STARTED = 'not_started',
  IN_PROGRESS = 'in_progress',
  BLOCKED_OR_PENDING = 'blocked_or_pending',
}

/**
 * Status mapping interface
 * 
 * Represents a single mapping from Jira status name to derived category.
 * 
 * @property project_key - Optional Jira project key. If provided, mapping applies only to that project.
 *                         If omitted, mapping applies to all projects (global mapping).
 * @property status_name - Required Jira status name as it appears in Jira (e.g., "To Do", "In Progress").
 * @property category - Required derived category (not_started, in_progress, blocked_or_pending).
 */
export interface StatusMapping {
  project_key?: string;
  status_name: string;
  category: StatusCategory;
}

/**
 * Status mapping configuration type
 * 
 * Array of status mappings loaded from YAML configuration file.
 */
export type StatusMappingConfig = Array<StatusMapping>;
