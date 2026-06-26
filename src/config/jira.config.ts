import { logger } from '../utils/logger.js';
import type { JiraConfig } from '../jira/client/types.js';

// Re-export JiraConfig type for convenience
export type { JiraConfig };

/**
 * Load and validate Jira configuration from environment variables
 * 
 * Required environment variables:
 * - JIRA_BASE_URL: Jira instance base URL (e.g., https://mycompany.atlassian.net)
 * - JIRA_USER_EMAIL: Email address for Jira authentication
 * - JIRA_API_TOKEN: API token for Jira authentication
 * 
 * @returns JiraConfig object with validated configuration
 * @throws Error if configuration is invalid or missing required values
 */
export function loadJiraConfig(): JiraConfig {
  const baseUrl = process.env.JIRA_BASE_URL;
  const email = process.env.JIRA_USER_EMAIL;
  const apiToken = process.env.JIRA_API_TOKEN;

  // Validate required configuration values are present
  if (!baseUrl) {
    throw new Error('JIRA_BASE_URL environment variable is required');
  }

  if (!email) {
    throw new Error('JIRA_USER_EMAIL environment variable is required');
  }

  if (!apiToken) {
    throw new Error('JIRA_API_TOKEN environment variable is required');
  }

  // Validate Jira base URL format
  validateJiraBaseUrl(baseUrl);

  // Validate email format (basic validation)
  if (!email.includes('@')) {
    throw new Error('JIRA_USER_EMAIL must be a valid email address');
  }

  // Validate API token is not empty
  if (apiToken.trim().length === 0) {
    throw new Error('JIRA_API_TOKEN cannot be empty');
  }

  const config: JiraConfig = {
    baseUrl: baseUrl.trim(),
    email: email.trim(),
    apiToken: apiToken.trim(),
  };

  logger.info({
    msg: 'Jira configuration loaded successfully',
    baseUrl: config.baseUrl,
    email: config.email,
  });

  return config;
}

/**
 * Validate Jira base URL format
 * 
 * Rules:
 * - Must be a valid URL
 * - Must use HTTPS protocol
 * - Should end with .atlassian.net (recommended) or allow custom domains
 * 
 * @param baseUrl - Base URL to validate
 * @throws Error if base URL format is invalid
 */
function validateJiraBaseUrl(baseUrl: string): void {
  let url: URL;

  try {
    url = new URL(baseUrl);
  } catch (error) {
    throw new Error(`JIRA_BASE_URL must be a valid URL: ${baseUrl}`);
  }

  // Validate HTTPS protocol
  if (url.protocol !== 'https:') {
    throw new Error(`JIRA_BASE_URL must use HTTPS protocol: ${baseUrl}`);
  }

  // Validate hostname (should end with .atlassian.net or allow custom domains)
  // For Story 2.1, we'll accept any valid HTTPS URL but log a warning for non-standard domains
  if (!url.hostname.endsWith('.atlassian.net')) {
    logger.warn({
      msg: 'JIRA_BASE_URL does not end with .atlassian.net (custom domain detected)',
      hostname: url.hostname,
    });
  }

  // Remove trailing slash if present
  if (baseUrl.endsWith('/')) {
    logger.warn({
      msg: 'JIRA_BASE_URL should not have a trailing slash',
      baseUrl,
    });
  }
}