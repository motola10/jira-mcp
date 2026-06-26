/**
 * Jira client types
 * 
 * This file defines TypeScript types for the Jira API client,
 * including configuration, options, and error types.
 */

/**
 * Jira configuration interface
 * 
 * Contains base URL, email, and API token for Jira authentication
 */
export interface JiraConfig {
  baseUrl: string;
  email: string;
  apiToken: string;
}

/**
 * Jira client options interface
 * 
 * Used for client initialization (may be extended in future stories)
 */
export interface JiraClientOptions {
  baseUrl: string;
  email: string;
  apiToken: string;
}

/**
 * Jira API error interface
 * 
 * Represents an error response from the Jira API
 */
export interface JiraApiError {
  statusCode: number;
  message: string;
  body?: unknown; // Raw Jira API error response
}

/**
 * Rate limit information from Jira API response headers
 */
export interface RateLimitInfo {
  limit: number | null;
  remaining: number | null;
  reset: number | null; // Unix timestamp when limit resets
  retryAfter: number | null; // Seconds to wait (from Retry-After header on 429)
}

/**
 * Jira Issue (from Search API response)
 */
export interface JiraIssue {
  id: string;
  key: string;
  self: string;
  fields: {
    summary: string;
    status: {
      id: string;
      name: string;
      statusCategory?: {
        id: number;
        key: string;
        name: string;
      };
    };
    project?: {
      id: string;
      key: string;
      name: string;
    };
  };
}

/**
 * Jira Search API Response (Enhanced Search API may include nextPageToken for pagination)
 */
export interface JiraSearchResponse {
  expand?: string;
  startAt?: number;
  maxResults?: number;
  total?: number;
  issues: JiraIssue[];
  nextPageToken?: string;
}

/**
 * Jira User object from API response
 */
export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string | null;
  active: boolean;
}

/**
 * Jira Agile API – Sprint (GET /rest/agile/1.0/sprint/{sprintId})
 */
export interface AgileSprintResponse {
  id: number;
  self: string;
  state: string;
  name: string;
  startDate?: string | null;
  endDate?: string | null;
  completeDate?: string | null;
  originBoardId?: number | null;
  goal?: string | null;
  [key: string]: unknown;
}

/**
 * Jira Agile API – Sprint summary (from list sprints for board)
 */
export interface AgileSprintSummary {
  id: number;
  self: string;
  state: string;
  name: string;
  startDate?: string | null;
  endDate?: string | null;
  [key: string]: unknown;
}

/**
 * Jira Agile API – List sprints for board (GET /rest/agile/1.0/board/{boardId}/sprint)
 */
export interface AgileBoardSprintsResponse {
  values: AgileSprintSummary[];
  [key: string]: unknown;
}
