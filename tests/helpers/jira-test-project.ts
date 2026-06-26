import { JiraClient } from '@/jira/client/client.js';
import type { JiraConfig } from '@/config/jira.config.js';
import { getJiraTestConfig } from './jira-test-client.js';

/**
 * Test issue data for creating test issues
 */
export interface TestIssueData {
  project_key: string;
  issue_type: string;
  summary: string;
  description?: string;
  assignee_id?: string;
  labels?: string[];
}

/**
 * Test issue created in Jira
 */
export interface TestIssue {
  issue_key: string;
  issue_id: string;
  self: string;
}

/**
 * Test sprint data for creating test sprints
 */
export interface TestSprintData {
  board_id: number;
  name: string;
  goal?: string;
  start_date?: Date;
  end_date?: Date;
}

/**
 * Test sprint created in Jira
 */
export interface TestSprint {
  sprint_id: number;
  name: string;
  state: string;
}

/**
 * Jira test project helper for managing test data
 * 
 * Provides utilities for creating and cleaning up test issues and sprints
 * in a Jira test project.
 */
export class JiraTestProject {
  private client: JiraClient;
  private projectKey: string;
  private createdIssues: TestIssue[] = [];
  private createdSprints: TestSprint[] = [];

  /**
   * Creates a new JiraTestProject instance
   * 
   * @param projectKey - Jira project key (e.g., 'TEST')
   * @param config - Optional Jira configuration (uses environment variables if not provided)
   */
  constructor(projectKey: string, config?: JiraConfig) {
    this.projectKey = projectKey;
    this.client = new JiraClient(config || getJiraTestConfig());
  }

  /**
   * Creates a test issue in the Jira project
   * 
   * @param data - Test issue data
   * @returns Created test issue
   * 
   * @example
   * ```typescript
   * const issue = await testProject.createTestIssue({
   *   project_key: 'TEST',
   *   issue_type: 'Story',
   *   summary: 'Test issue'
   * });
   * ```
   */
  async createTestIssue(data: TestIssueData): Promise<TestIssue> {
    const response = await this.client.request('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: data.project_key },
        issuetype: { name: data.issue_type },
        summary: data.summary,
        description: data.description
          ? {
              type: 'doc',
              version: 1,
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: data.description }],
                },
              ],
            }
          : undefined,
        assignee: data.assignee_id ? { accountId: data.assignee_id } : undefined,
        labels: data.labels || [],
      },
    });

    const issue: TestIssue = {
      issue_key: response.key,
      issue_id: response.id,
      self: response.self,
    };

    this.createdIssues.push(issue);
    return issue;
  }

  /**
   * Deletes a test issue from Jira
   * 
   * @param issueKey - Issue key to delete
   */
  async deleteTestIssue(issueKey: string): Promise<void> {
    try {
      await this.client.request('DELETE', `/rest/api/3/issue/${issueKey}`, {
        deleteSubtasks: true,
      });
    } catch (error) {
      // Ignore errors if issue doesn't exist
      if (
        error instanceof Error &&
        !error.message.includes('does not exist')
      ) {
        throw error;
      }
    }
  }

  /**
   * Gets an issue from Jira
   * 
   * @param issueKey - Issue key to retrieve
   * @returns Issue data
   */
  async getIssue(issueKey: string): Promise<unknown> {
    // JiraClient already includes /rest/api/3 in apiBaseUrl, so use relative path
    return this.client.request('GET', `issue/${issueKey}`);
  }

  /**
   * Creates a test sprint in the Jira project
   * 
   * @param data - Test sprint data
   * @returns Created test sprint
   * 
   * @example
   * ```typescript
   * const sprint = await testProject.createTestSprint({
   *   board_id: 1,
   *   name: 'Test Sprint 1'
   * });
   * ```
   */
  async createTestSprint(data: TestSprintData): Promise<TestSprint> {
    const response = await this.client.request(
      'POST',
      `/rest/agile/1.0/board/${data.board_id}/sprint`,
      {
        name: data.name,
        goal: data.goal,
        startDate: data.start_date?.toISOString(),
        endDate: data.end_date?.toISOString(),
      }
    );

    const sprint: TestSprint = {
      sprint_id: response.id,
      name: response.name,
      state: response.state,
    };

    this.createdSprints.push(sprint);
    return sprint;
  }

  /**
   * Cleans up all created test issues
   * 
   * Deletes all issues that were created during the test session.
   */
  async cleanupTestIssues(): Promise<void> {
    const deletePromises = this.createdIssues.map((issue) =>
      this.deleteTestIssue(issue.issue_key).catch((error) => {
        // Log but don't throw - continue cleanup
        console.error(
          `Failed to delete test issue ${issue.issue_key}:`,
          error
        );
      })
    );

    await Promise.all(deletePromises);
    this.createdIssues = [];
  }

  /**
   * Cleans up all created test sprints
   * 
   * Note: Sprint deletion may not be supported by Jira API.
   * This method attempts to close/delete sprints if possible.
   */
  async cleanupTestSprints(): Promise<void> {
    // Jira API may not support sprint deletion
    // This is a placeholder for future implementation
    this.createdSprints = [];
  }

  /**
   * Cleans up all test data (issues and sprints)
   */
  async cleanup(): Promise<void> {
    await Promise.all([
      this.cleanupTestIssues(),
      this.cleanupTestSprints(),
    ]);
  }

  /**
   * Gets the project key
   */
  getProjectKey(): string {
    return this.projectKey;
  }

  /**
   * Gets the Jira client instance
   */
  getClient(): JiraClient {
    return this.client;
  }
}

/**
 * Creates a JiraTestProject instance with default configuration
 * 
 * @param projectKey - Jira project key (e.g., 'TEST')
 * @returns JiraTestProject instance
 * 
 * @example
 * ```typescript
 * const testProject = createJiraTestProject('TEST');
 * const issue = await testProject.createTestIssue({...});
 * await testProject.cleanup();
 * ```
 */
export function createJiraTestProject(projectKey: string): JiraTestProject {
  return new JiraTestProject(projectKey);
}
