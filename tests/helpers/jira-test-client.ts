import { JiraClient } from '@/jira/client/client.js';
import type { JiraConfig } from '@/config/jira.config.js';

/**
 * Jira test client configuration
 */
export interface JiraTestClientConfig {
  /** Jira base URL (default: from JIRA_BASE_URL env var or test URL) */
  baseUrl?: string;
  /** Jira user email (default: from JIRA_USER_EMAIL env var or test email) */
  email?: string;
  /** Jira API token (default: from JIRA_API_TOKEN env var or test token) */
  apiToken?: string;
}

/**
 * Creates a JiraClient instance for testing
 * 
 * Loads credentials from environment variables with fallback to test values:
 * - JIRA_BASE_URL (required for real Jira tests)
 * - JIRA_USER_EMAIL (required for real Jira tests)
 * - JIRA_API_TOKEN (required for real Jira tests)
 * 
 * @param config - Optional configuration to override environment variables
 * @returns Configured JiraClient instance
 * 
 * @example
 * ```typescript
 * // Use environment variables
 * const client = createJiraTestClient();
 * 
 * // Override specific values
 * const client = createJiraTestClient({
 *   baseUrl: 'https://custom.atlassian.net'
 * });
 * ```
 */
export function createJiraTestClient(
  config: JiraTestClientConfig = {}
): JiraClient {
  const baseUrl =
    config.baseUrl ||
    process.env.JIRA_BASE_URL ||
    'https://test.atlassian.net';
  const email =
    config.email || process.env.JIRA_USER_EMAIL || 'test@example.com';
  const apiToken =
    config.apiToken || process.env.JIRA_API_TOKEN || 'test-token';

  const jiraConfig: JiraConfig = {
    baseUrl,
    email,
    apiToken,
  };

  return new JiraClient(jiraConfig);
}

/**
 * Validates that Jira test credentials are available
 * 
 * @returns true if all required environment variables are set
 * 
 * @example
 * ```typescript
 * if (!hasJiraTestCredentials()) {
 *   throw new Error('Jira test credentials not configured');
 * }
 * ```
 */
export function hasJiraTestCredentials(): boolean {
  return !!(
    process.env.JIRA_BASE_URL &&
    process.env.JIRA_USER_EMAIL &&
    process.env.JIRA_API_TOKEN
  );
}

/**
 * Gets Jira test configuration from environment variables
 * 
 * @returns Jira configuration object
 * @throws Error if required environment variables are missing
 * 
 * @example
 * ```typescript
 * const config = getJiraTestConfig();
 * const client = new JiraClient(config);
 * ```
 */
export function getJiraTestConfig(): JiraConfig {
  const baseUrl = process.env.JIRA_BASE_URL;
  const email = process.env.JIRA_USER_EMAIL;
  const apiToken = process.env.JIRA_API_TOKEN;

  if (!baseUrl) {
    throw new Error(
      'JIRA_BASE_URL environment variable is required for integration tests'
    );
  }
  if (!email) {
    throw new Error(
      'JIRA_USER_EMAIL environment variable is required for integration tests'
    );
  }
  if (!apiToken) {
    throw new Error(
      'JIRA_API_TOKEN environment variable is required for integration tests'
    );
  }

  return {
    baseUrl,
    email,
    apiToken,
  };
}
