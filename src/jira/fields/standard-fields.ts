/**
 * Standard response fields for issue list/describe tools
 *
 * Minimum field set applied consistently across describe_issue, describe_issues,
 * get_subtasks, get_subtasks_batch, list_issues (and list_subtasks in Story 10.4).
 * Agents can rely on the same field names and types in every list/describe response.
 */

/**
 * Standard issue summary fields (minimum set)
 *
 * - issue_key: Jira issue key (e.g. PROJ-123)
 * - issue_type: Issue type name (e.g. Story, Task)
 * - status: Status name
 * - assignee: Display name or account ID, or null if unassigned
 * - priority: Priority name, or null if none
 * - sprint_id: Sprint ID number, or null if not in a sprint
 */
export interface StandardIssueSummary {
  issue_key: string;
  issue_type: string;
  status: string;
  assignee: string | null;
  priority: string | null;
  sprint_id: number | null;
}

/**
 * Raw Jira fields shape used when building standard fields from API responses
 */
export interface JiraFieldsForStandard {
  issuetype?: { name?: string };
  status?: { name?: string };
  assignee?: { displayName?: string; accountId?: string } | null;
  priority?: { name?: string } | null;
  [key: string]: unknown;
}

/**
 * Build the standard issue summary from Jira issue key and fields
 *
 * Use for describe_issue, describe_issues, get_subtasks, get_subtasks_batch, list_issues.
 * Extracts assignee as displayName ?? accountId ?? null; priority as name ?? null;
 * sprint_id from optional sprintFieldValue (array or single object with id).
 *
 * @param issueKey - Jira issue key
 * @param fields - Jira API issue fields
 * @param sprintId - Optional pre-extracted sprint ID (e.g. from custom sprint field)
 * @returns StandardIssueSummary
 */
export function buildStandardIssueFields(
  issueKey: string,
  fields: JiraFieldsForStandard,
  sprintId?: number | null
): StandardIssueSummary {
  const assignee =
    fields.assignee != null
      ? fields.assignee.displayName ?? fields.assignee.accountId ?? null
      : null;
  const priority = fields.priority?.name ?? null;
  return {
    issue_key: issueKey,
    issue_type: fields.issuetype?.name ?? '',
    status: fields.status?.name ?? '',
    assignee,
    priority,
    sprint_id: sprintId ?? null,
  };
}

/**
 * Extract sprint ID from a Jira field value (sprint custom field)
 *
 * Sprint field can be an array of one object { id, name } or a single object.
 *
 * @param sprintFieldValue - Value of the sprint custom field from Jira
 * @returns Sprint ID or null
 */
export function extractSprintIdFromField(sprintFieldValue: unknown): number | null {
  if (sprintFieldValue == null) return null;
  if (Array.isArray(sprintFieldValue) && sprintFieldValue.length > 0) {
    const first = sprintFieldValue[0] as { id?: number };
    return typeof first?.id === 'number' ? first.id : null;
  }
  if (typeof sprintFieldValue === 'object' && !Array.isArray(sprintFieldValue)) {
    const obj = sprintFieldValue as { id?: number };
    return typeof obj?.id === 'number' ? obj.id : null;
  }
  return null;
}
