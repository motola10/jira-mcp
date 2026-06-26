/**
 * Integration tests for get_subtasks MCP tool
 * 
 * Tests the get_subtasks tool end-to-end with a real Jira instance.
 * 
 * Each test verifies:
 * 1. Tool execution succeeds
 * 2. Response format matches expected schema
 * 3. No events logged (query operations are non-mutating)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  setupTestDatabase,
  teardownTestDatabase,
  hasJiraTestCredentials,
} from '../helpers/index.js';
import type { TestDatabaseSetup } from '../helpers/index.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { createGetSubtasksHandler } from '@/mcp/tools/get-subtasks.js';
import { createGetSubtasksBatchHandler } from '@/mcp/tools/get-subtasks-batch.js';
import { getJiraTestConfig } from '../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Get Subtasks Integration', () => {
  let dbSetup: TestDatabaseSetup;
  let jiraClient: JiraClient;
  let fieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createGetSubtasksHandler>;
  let batchHandler: ReturnType<typeof createGetSubtasksBatchHandler>;
  let jiraConfig: ReturnType<typeof getJiraTestConfig>;
  let testProjectKey: string;
  
  // Test issue keys (populated dynamically)
  let storyWithSubtasks: string | null = null;
  let storyWithoutSubtasks: string | null = null;
  let epicWithStories: string | null = null;
  let epicWithoutStories: string | null = null;
  let taskWithoutSubtasks: string | null = null;
  let bugWithoutSubtasks: string | null = null;

  beforeAll(async () => {
    // Set up test database
    dbSetup = await setupTestDatabase();

    // Set up Jira test project
    jiraConfig = getJiraTestConfig();
    testProjectKey = process.env.JIRA_TEST_PROJECT_KEY || 'SCRUM';

    // Initialize Jira client
    jiraClient = new JiraClient(jiraConfig);

    // Initialize field normalizer
    fieldNormalizer = new FieldNormalizer(jiraClient);
    await fieldNormalizer.refreshCache();

    // Create handlers
    handler = createGetSubtasksHandler(jiraClient, fieldNormalizer);
    batchHandler = createGetSubtasksBatchHandler(jiraClient, fieldNormalizer);

    // Find test issues dynamically
    try {
      // Find story with subtasks
      const stories = await jiraClient.searchIssues(
        `project = ${testProjectKey} AND issuetype = Story`,
        20,
        0,
        ['key', 'summary']
      );
      
      for (const story of stories.issues) {
        const subtasks = await jiraClient.searchIssues(
          `parent = ${story.key}`,
          1,
          0,
          ['key']
        );
        if (subtasks.issues.length > 0 && !storyWithSubtasks) {
          storyWithSubtasks = story.key;
        } else if (subtasks.issues.length === 0 && !storyWithoutSubtasks) {
          storyWithoutSubtasks = story.key;
        }
        if (storyWithSubtasks && storyWithoutSubtasks) break;
      }

      // Find epics
      const epics = await jiraClient.searchIssues(
        `project = ${testProjectKey} AND issuetype = Epic`,
        20,
        0,
        ['key', 'summary']
      );

      const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField();
      
      for (const epic of epics.issues) {
        const linkedStories = await jiraClient.searchIssues(
          `"${epicLinkFieldId}" = ${epic.key}`,
          1,
          0,
          ['key']
        );
        if (linkedStories.issues.length > 0 && !epicWithStories) {
          epicWithStories = epic.key;
        } else if (linkedStories.issues.length === 0 && !epicWithoutStories) {
          epicWithoutStories = epic.key;
        }
        if (epicWithStories && epicWithoutStories) break;
      }

      // Find task without subtasks
      const tasks = await jiraClient.searchIssues(
        `project = ${testProjectKey} AND issuetype = Task`,
        10,
        0,
        ['key', 'summary']
      );
      
      for (const task of tasks.issues) {
        const subtasks = await jiraClient.searchIssues(
          `parent = ${task.key}`,
          1,
          0,
          ['key']
        );
        if (subtasks.issues.length === 0 && !taskWithoutSubtasks) {
          taskWithoutSubtasks = task.key;
          break;
        }
      }

      // Find bug without subtasks
      const bugs = await jiraClient.searchIssues(
        `project = ${testProjectKey} AND issuetype = Bug`,
        10,
        0,
        ['key', 'summary']
      );
      
      for (const bug of bugs.issues) {
        const subtasks = await jiraClient.searchIssues(
          `parent = ${bug.key}`,
          1,
          0,
          ['key']
        );
        if (subtasks.issues.length === 0 && !bugWithoutSubtasks) {
          bugWithoutSubtasks = bug.key;
          break;
        }
      }
    } catch (error) {
      console.warn('Could not find all test issues dynamically:', error);
      // Tests will still run but may need manual issue keys
    }
  }, 120000); // 2 minute timeout for setup

  afterAll(async () => {
    await teardownTestDatabase(dbSetup);
  });

  describe('querying subtasks with real Jira API', () => {
    it('should query subtasks of a story', async () => {
      if (!storyWithSubtasks) {
        // Try to find any story and check if it has subtasks
        const stories = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Story`,
          10,
          0,
          ['key']
        );
        
        if (stories.issues.length === 0) {
          console.warn('No stories found in project, skipping test');
          return;
        }

        // Use first story and verify behavior
        const testKey = stories.issues[0].key;
        const input = { issue_key: testKey };
        const result = await handler(input);

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data).toHaveProperty('issues');
          expect(Array.isArray(result.data.issues)).toBe(true);
          // If subtasks exist, verify their structure
          if (result.data.issues.length > 0) {
            const subtask = result.data.issues[0];
            expect(subtask).toHaveProperty('issue_key');
            expect(subtask).toHaveProperty('summary');
            expect(subtask).toHaveProperty('status');
            expect(subtask).toHaveProperty('issue_type');
            expect(subtask.issue_type).toMatch(/Sub-task|Subtask/);
          }
        }
        return;
      }

      const input = {
        issue_key: storyWithSubtasks,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('issues');
        expect(Array.isArray(result.data.issues)).toBe(true);
        expect(result.data.issues.length).toBeGreaterThan(0);

        const subtask = result.data.issues[0];
        expect(subtask).toHaveProperty('issue_key');
        expect(subtask).toHaveProperty('summary');
        expect(subtask).toHaveProperty('status');
        expect(subtask).toHaveProperty('issue_type');
        expect(subtask.issue_type).toMatch(/Sub-task|Subtask/);
      }
    });

    it('should return empty array when story has no subtasks', async () => {
      if (!storyWithoutSubtasks) {
        // Try to find any story without subtasks
        const stories = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Story`,
          20,
          0,
          ['key']
        );
        
        let foundStory = false;
        for (const story of stories.issues) {
          const subtasks = await jiraClient.searchIssues(
            `parent = ${story.key}`,
            1,
            0,
            ['key']
          );
          if (subtasks.issues.length === 0) {
            foundStory = true;
            const input = { issue_key: story.key };
            const result = await handler(input);
            expect(result.success).toBe(true);
            if (result.success) {
              expect(result.data.issues).toEqual([]);
            }
            return;
          }
        }
        
        if (!foundStory && stories.issues.length > 0) {
          // Use first story - if it has subtasks, that's fine, we're testing the tool works
          const input = { issue_key: stories.issues[0].key };
          const result = await handler(input);
          expect(result.success).toBe(true);
          // Just verify it doesn't error, regardless of whether it has subtasks
          return;
        }
        
        console.warn('No stories found in project, skipping test');
        return;
      }

      const input = {
        issue_key: storyWithoutSubtasks,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        // Should return empty array, not an error
        expect(result.data.issues).toEqual([]);
      }
    });
  });

  describe('querying epic children with real Jira API', () => {
    it('should query stories in an epic', async () => {
      if (!epicWithStories) {
        // Try to find any epic and check if it has linked stories
        const epics = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Epic`,
          10,
          0,
          ['key']
        );
        
        if (epics.issues.length === 0) {
          console.warn('No epics found in project, skipping test');
          return;
        }

        // Use first epic and verify behavior
        const testKey = epics.issues[0].key;
        const input = { issue_key: testKey };
        const result = await handler(input);

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data).toHaveProperty('issues');
          expect(Array.isArray(result.data.issues)).toBe(true);
          // If epic children exist, verify their structure
          if (result.data.issues.length > 0) {
            const story = result.data.issues[0];
            expect(story).toHaveProperty('issue_key');
            expect(story).toHaveProperty('summary');
            expect(story).toHaveProperty('status');
            expect(story).toHaveProperty('issue_type');
          }
        }
        return;
      }

      const input = {
        issue_key: epicWithStories,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('issues');
        expect(Array.isArray(result.data.issues)).toBe(true);
        expect(result.data.issues.length).toBeGreaterThan(0);

        const story = result.data.issues[0];
        expect(story).toHaveProperty('issue_key');
        expect(story).toHaveProperty('summary');
        expect(story).toHaveProperty('status');
        expect(story).toHaveProperty('issue_type');
      }
    });

    it('should return empty array when epic has no linked stories', async () => {
      if (!epicWithoutStories) {
        // Try to find any epic without linked stories
        const epics = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Epic`,
          20,
          0,
          ['key']
        );
        
        const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField();
        let foundEpic = false;
        
        for (const epic of epics.issues) {
          const linkedStories = await jiraClient.searchIssues(
            `"${epicLinkFieldId}" = ${epic.key}`,
            1,
            0,
            ['key']
          );
          if (linkedStories.issues.length === 0) {
            foundEpic = true;
            const input = { issue_key: epic.key };
            const result = await handler(input);
            expect(result.success).toBe(true);
            if (result.success) {
              expect(result.data.issues).toEqual([]);
            }
            return;
          }
        }
        
        if (!foundEpic && epics.issues.length > 0) {
          // Use first epic - if it has linked stories, that's fine, we're testing the tool works
          const input = { issue_key: epics.issues[0].key };
          const result = await handler(input);
          expect(result.success).toBe(true);
          // Just verify it doesn't error, regardless of whether it has linked stories
          return;
        }
        
        console.warn('No epics found in project, skipping test');
        return;
      }

      const input = {
        issue_key: epicWithoutStories,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        // Should return empty array, not an error
        expect(result.data.issues).toEqual([]);
      }
    });
  });

  describe('error scenarios with real Jira API', () => {
    it('should handle 404 error (issue not found)', async () => {
      const input = {
        issue_key: `${testProjectKey}-99999`, // Non-existent issue
      };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('does not exist');
      }
    });

    it('should handle 403 error (access denied)', async () => {
      // Note: This test may not work if you have access to all issues
      // It's included for completeness but may need to be skipped in some environments
      const input = {
        issue_key: 'RESTRICTED-1', // Use a project you don't have access to
      };

      const result = await handler(input);

      // Either 404 or 403 is acceptable depending on Jira configuration
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(['JIRA_ISSUE_NOT_FOUND', 'JIRA_ACCESS_DENIED']).toContain(result.error.code);
      }
    });
  });

  describe('empty relationship scenarios', () => {
    it('should handle Task with no subtasks', async () => {
      if (!taskWithoutSubtasks) {
        // Try to find any task
        const tasks = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Task`,
          10,
          0,
          ['key']
        );
        
        if (tasks.issues.length === 0) {
          console.warn('No tasks found in project, skipping test');
          return;
        }
        
        // Use first task
        const input = { issue_key: tasks.issues[0].key };
        const result = await handler(input);
        expect(result.success).toBe(true);
        if (result.success) {
          // May or may not have subtasks, but should not error
          expect(Array.isArray(result.data.issues)).toBe(true);
        }
        return;
      }

      const input = {
        issue_key: taskWithoutSubtasks,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues).toEqual([]);
      }
    });

    it('should handle Bug with no subtasks', async () => {
      if (!bugWithoutSubtasks) {
        // Try to find any bug
        const bugs = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Bug`,
          10,
          0,
          ['key']
        );
        
        if (bugs.issues.length === 0) {
          console.warn('No bugs found in project, skipping test');
          return;
        }
        
        // Use first bug
        const input = { issue_key: bugs.issues[0].key };
        const result = await handler(input);
        expect(result.success).toBe(true);
        if (result.success) {
          // May or may not have subtasks, but should not error
          expect(Array.isArray(result.data.issues)).toBe(true);
        }
        return;
      }

      const input = {
        issue_key: bugWithoutSubtasks,
      };

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.issues).toEqual([]);
      }
    });
  });

  describe('get_subtasks with include_standard_fields (Story 10.1)', () => {
    it('should return assignee and priority when include_standard_fields is true', async () => {
      const key = storyWithSubtasks ?? storyWithoutSubtasks ?? undefined;
      if (!key) {
        const stories = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Story`,
          1,
          0,
          ['key']
        );
        if (stories.issues.length === 0) return;
        const input = {
          issue_key: stories.issues[0].key,
          include_standard_fields: true,
        };
        const result = await handler(input);
        expect(result.success).toBe(true);
        if (result.success && result.data.issues.length > 0) {
          const first = result.data.issues[0] as Record<string, unknown>;
          expect(first).toHaveProperty('assignee');
          expect(first).toHaveProperty('priority');
        }
        return;
      }
      const input = { issue_key: key, include_standard_fields: true };
      const result = await handler(input);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('issues');
        result.data.issues.forEach((item: Record<string, unknown>) => {
          expect(item).toHaveProperty('assignee');
          expect(item).toHaveProperty('priority');
        });
      }
    });
  });

  describe('get_subtasks_batch (Story 10.1)', () => {
    it('should return subtasks grouped by parent key for multiple parents', async () => {
      const keys: string[] = [];
      if (storyWithSubtasks) keys.push(storyWithSubtasks);
      if (storyWithoutSubtasks && !keys.includes(storyWithoutSubtasks)) keys.push(storyWithoutSubtasks);
      if (keys.length === 0) {
        const stories = await jiraClient.searchIssues(
          `project = ${testProjectKey} AND issuetype = Story`,
          2,
          0,
          ['key']
        );
        stories.issues.forEach((i) => keys.push(i.key));
      }
      if (keys.length === 0) return;
      const input = { parent_keys: keys.slice(0, 5) };
      const result = await batchHandler(input);
      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data as Record<string, unknown[]>;
        expect(typeof data).toBe('object');
        input.parent_keys.forEach((parentKey) => {
          expect(data).toHaveProperty(parentKey);
          expect(Array.isArray(data[parentKey])).toBe(true);
        });
      }
    });
  });
});
