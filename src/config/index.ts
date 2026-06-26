// Configuration loader (env vars, YAML)
import { config } from 'dotenv';
import { loadJiraConfig, type JiraConfig } from './jira.config.js';

// Load environment variables from .env file
config();

// Load and validate Jira configuration on module load (fail fast if invalid)
let jiraConfig: JiraConfig;

try {
  jiraConfig = loadJiraConfig();
} catch (error) {
  // Configuration validation failed - this will prevent server startup
  throw new Error(`Jira configuration validation failed: ${error instanceof Error ? error.message : String(error)}`);
}

// Export Jira configuration
export { jiraConfig };
export type { JiraConfig };



