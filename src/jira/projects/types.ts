/**
 * Project type definitions
 * 
 * TypeScript types for project type detection and related functionality
 */

/**
 * Jira project type
 * 
 * Classic projects use Epic Link custom field for epic linking.
 * Next-Gen projects use parent-child relationships (parent field) for epic linking.
 */
export type ProjectType = 'classic' | 'next-gen';

/**
 * Jira Project API Response
 * 
 * Response from GET /rest/api/3/project/{projectKey}
 */
export interface JiraProjectResponse {
  id: string;
  key: string;
  name: string;
  projectTypeKey: string;
  style: 'classic' | 'next-gen';
  [key: string]: unknown; // Allow other fields
}
