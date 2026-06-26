import type { ListIssuesInput } from '@/mcp/schemas/list-issues.schema.js';

/**
 * JQL Query Builder
 * 
 * Utility to convert filter parameters to Jira Query Language (JQL) query strings.
 * Handles filter combinations with AND operator and validates JQL syntax.
 */

/**
 * Build JQL query from filter parameters
 * 
 * Converts ListIssuesInput filters to JQL query string.
 * Combines filters with AND operator.
 * 
 * @param filters - Filter parameters from list_issues tool input
 * @returns JQL query string
 */
export function buildJqlQuery(filters: ListIssuesInput): string {
  const conditions: string[] = [];

  // Required: project_key
  conditions.push(`project = ${escapeJqlValue(filters.project_key)}`);

  // Optional: issue_types
  if (filters.issue_types && filters.issue_types.length > 0) {
    const types = filters.issue_types.map((type) => escapeJqlValue(type));
    conditions.push(`issueType IN (${types.join(', ')})`);
  }

  // Optional: sprint_id
  if (filters.sprint_id) {
    conditions.push(`sprint = ${escapeJqlValue(filters.sprint_id)}`);
  }

  // Optional: backlog_only (sprint IS EMPTY)
  if (filters.backlog_only === true) {
    conditions.push('sprint IS EMPTY');
  }

  // Optional: assignee_id
  if (filters.assignee_id) {
    conditions.push(`assignee = ${escapeJqlValue(filters.assignee_id)}`);
  }

  // Optional: status
  if (filters.status) {
    // Status names with spaces or special characters need quotes
    conditions.push(`status = ${escapeJqlValue(filters.status)}`);
  }

  // Combine all conditions with AND
  const jql = conditions.join(' AND ');

  // Basic validation: ensure JQL is not empty
  if (!jql || jql.trim().length === 0) {
    throw new Error('Generated JQL query is empty');
  }

  return jql;
}

/**
 * Escape JQL value for safe inclusion in query
 * 
 * JQL values that contain spaces, special characters, or are not numeric
 * must be quoted. Numeric values and simple identifiers don't need quotes.
 * 
 * @param value - Value to escape
 * @returns Escaped JQL value
 */
export function escapeJqlValue(value: string): string {
  // If value is numeric, return as-is
  if (/^\d+$/.test(value)) {
    return value;
  }

  // If value contains spaces, dashes, dots, or starts with a number, quote it
  // Underscores are allowed in identifiers (e.g., account IDs like "dev_123")
  if (/[\s\-.]/.test(value) || /^\d/.test(value)) {
    // Escape quotes within the value
    const escaped = value.replace(/"/g, '\\"');
    return `"${escaped}"`;
  }

  // Simple identifier (letters, numbers, underscores) - no quotes needed
  return value;
}
