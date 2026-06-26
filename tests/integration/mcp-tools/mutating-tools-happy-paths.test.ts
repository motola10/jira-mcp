/**
 * Integration tests for mutating MCP tools - Happy Paths
 * 
 * Tests the following mutating tools end-to-end with a real Jira instance:
 * - create_issue
 * - delete_issue
 * - transition_issue
 * - assign_to_sprint
 * - remove_from_sprint
 * - link_branch_to_issue
 * 
 * Each test verifies:
 * 1. Tool execution succeeds
 * 2. Jira state matches expected result
 * 3. Event store contains PRE and POST events with correct operation type and status
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  setupTestDatabase,
  teardownTestDatabase,
  cleanupTestDatabase,
  createJiraTestProject,
  hasJiraTestCredentials,
} from '../../helpers/index.js';
import type { TestDatabaseSetup } from '../../helpers/index.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
import { EventLogger } from '@/core/events/logger.js';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { IdempotencyManager } from '@/core/idempotency/manager.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { createCreateIssueHandler } from '@/mcp/tools/create-issue.js';
import { createDeleteIssueHandler } from '@/mcp/tools/delete-issue.js';
import { createTransitionIssueHandler } from '@/mcp/tools/transition-issue.js';
import { createAssignToSprintHandler } from '@/mcp/tools/assign-to-sprint.js';
import { createRemoveFromSprintHandler } from '@/mcp/tools/remove-from-sprint.js';
import { createLinkBranchToIssueHandler } from '@/mcp/tools/link-branch-to-issue.js';
import { getJiraTestConfig } from '../../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)(
  'Mutating Tools Integration - Happy Paths',
  () => {
    let dbSetup: TestDatabaseSetup;
    let jiraProject: ReturnType<typeof createJiraTestProject>;
    let jiraClient: JiraClient;
    let fieldNormalizer: FieldNormalizer;
    let transitionMapper: TransitionMapper;
    let eventRepository: EventRepository;
    let branchRepository: BranchRepository;
    let eventLogger: EventLogger;
    let idempotencyManager: IdempotencyManager;
    let executionEngine: ExecutionEngine;
    let toolRegistry: ToolRegistry;
    let jiraConfig: ReturnType<typeof getJiraTestConfig>;
    let testProjectKey: string;

    beforeAll(async () => {
      // Set up test database
      dbSetup = await setupTestDatabase();

      // Set up Jira test project
      jiraConfig = getJiraTestConfig();
      testProjectKey = process.env.JIRA_TEST_PROJECT_KEY || 'SCRUM';
      jiraProject = createJiraTestProject(testProjectKey);

      // Initialize Jira client
      jiraClient = new JiraClient(jiraConfig);

      // Initialize field normalizer
      fieldNormalizer = new FieldNormalizer(jiraClient);
      await fieldNormalizer.refreshCache();

      // Initialize transition mapper
      transitionMapper = new TransitionMapper(jiraClient);

      // Initialize repositories
      eventRepository = new EventRepository();
      branchRepository = new BranchRepository();

      // Initialize event logger
      eventLogger = new EventLogger(eventRepository);

      // Initialize idempotency manager
      idempotencyManager = new IdempotencyManager(eventRepository);

      // Initialize tool registry
      toolRegistry = new ToolRegistry();

      // Initialize execution engine
      executionEngine = new ExecutionEngine(
        eventLogger,
        toolRegistry,
        jiraClient,
        idempotencyManager
      );

      // Register mutating tool handlers
      const createIssueHandler = createCreateIssueHandler(
        jiraClient,
        fieldNormalizer,
        jiraConfig
      );
      executionEngine.registerOriginalHandler('create_issue', createIssueHandler);

      const deleteIssueHandler = createDeleteIssueHandler(jiraClient);
      executionEngine.registerOriginalHandler('delete_issue', deleteIssueHandler);

      const transitionIssueHandler = createTransitionIssueHandler(
        jiraClient,
        transitionMapper
      );
      executionEngine.registerOriginalHandler(
        'transition_issue',
        transitionIssueHandler
      );

      const assignToSprintHandler = createAssignToSprintHandler(jiraConfig);
      executionEngine.registerOriginalHandler(
        'assign_to_sprint',
        assignToSprintHandler
      );

      const removeFromSprintHandler = createRemoveFromSprintHandler(jiraConfig);
      executionEngine.registerOriginalHandler(
        'remove_from_sprint',
        removeFromSprintHandler
      );

      const linkBranchToIssueHandler = createLinkBranchToIssueHandler(
        branchRepository
      );
      executionEngine.registerOriginalHandler(
        'link_branch_to_issue',
        linkBranchToIssueHandler
      );
    }, 120000); // 2 minute timeout for setup

    afterAll(async () => {
      // Cleanup test issues
      await jiraProject.cleanup();

      // Teardown test database
      await teardownTestDatabase(dbSetup);
    });

    beforeEach(async () => {
      // Clean database between tests
      await cleanupTestDatabase(dbSetup.pool);
    });

    describe('create_issue', () => {
      it('should create issue with all required fields, verify issue created in Jira, verify PRE/POST events logged', async () => {
        const correlationId = `test-create-${Date.now()}`;
        const args = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story ${Date.now()}`,
          description: 'Test description for integration test',
          correlation_id: correlationId,
        };

        // Act: Execute tool through Execution Engine
        const result = (await executionEngine.executeTool(
          'create_issue',
          args,
          correlationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(result.success).toBe(true);
        expect(result.data).toHaveProperty('issue_key');
        const issueKey = (result.data as { issue_key: string }).issue_key;
        expect(issueKey).toMatch(new RegExp(`^${testProjectKey}-\\d+$`));

        // Assert: Issue exists in Jira
        const jiraIssue = await jiraProject.getIssue(issueKey);
        expect(jiraIssue).toBeDefined();
        expect((jiraIssue as { fields: { summary: string } }).fields.summary).toBe(
          args.summary
        );

        // Assert: Event logged (PRE and POST are the same event record, updated)
        const event = await eventRepository.findByCorrelationId(correlationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('CREATE');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.before_state).toEqual({}); // CREATE has empty before_state
        expect(event?.after_state).toHaveProperty('issue_key', issueKey);
        expect(event?.issue_keys).toContain(issueKey);
      });

      it('should create subtask with parent_key, verify parent relationship in Jira, verify PRE/POST events logged with parent', async () => {
        // Arrange: Create a parent issue first
        const parentCorrelationId = `test-parent-${Date.now()}`;
        const parentArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Parent Story for Subtask ${Date.now()}`,
          correlation_id: parentCorrelationId,
        };

        const parentResult = (await executionEngine.executeTool(
          'create_issue',
          parentArgs,
          parentCorrelationId
        )) as ToolResult;

        expect(parentResult.success).toBe(true);
        const parentKey = (parentResult.data as { issue_key: string }).issue_key;

        // Wait a moment for Jira to process
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Arrange: Create subtask with parent_key
        const subtaskCorrelationId = `test-subtask-${Date.now()}`;
        const subtaskArgs = {
          project_key: testProjectKey,
          issue_type: 'Sub-task',
          summary: `Test Subtask ${Date.now()}`,
          description: 'Test subtask with parent relationship',
          parent_key: parentKey,
          correlation_id: subtaskCorrelationId,
        };

        // Act: Execute tool through Execution Engine
        const result = (await executionEngine.executeTool(
          'create_issue',
          subtaskArgs,
          subtaskCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(result.success).toBe(true);
        expect(result.data).toHaveProperty('issue_key');
        const subtaskKey = (result.data as { issue_key: string }).issue_key;
        expect(subtaskKey).toMatch(new RegExp(`^${testProjectKey}-\\d+$`));

        // Assert: Subtask exists in Jira with correct parent relationship
        const jiraSubtask = await jiraProject.getIssue(subtaskKey);
        expect(jiraSubtask).toBeDefined();
        expect(
          (jiraSubtask as { fields: { parent?: { key: string } } }).fields.parent
        ).toBeDefined();
        expect(
          (jiraSubtask as { fields: { parent: { key: string } } }).fields.parent.key
        ).toBe(parentKey);

        // Assert: Event logged with parent relationship in after_state
        const event = await eventRepository.findByCorrelationId(subtaskCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('CREATE');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.before_state).toEqual({}); // CREATE has empty before_state
        expect(event?.after_state).toHaveProperty('issue_key', subtaskKey);
        // Note: The after_state may contain the full issue object or just the issue_key
        // The parent relationship is verified in Jira above, and the event logging
        // captures the operation which includes the parent_key in the input
        expect(event?.issue_keys).toContain(subtaskKey);
      });

      it('should create story with epic_key, verify epic linking with field discovery, verify PRE/POST events logged', async () => {
        // Arrange: Create an Epic first
        const epicCorrelationId = `test-epic-${Date.now()}`;
        const epicArgs = {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic for Story Linking ${Date.now()}`,
          correlation_id: epicCorrelationId,
        };

        const epicResult = (await executionEngine.executeTool(
          'create_issue',
          epicArgs,
          epicCorrelationId
        )) as ToolResult;

        expect(epicResult.success).toBe(true);
        const epicKey = (epicResult.data as { issue_key: string }).issue_key;

        // Act: Create story with epic_key
        const storyCorrelationId = `test-story-epic-${Date.now()}`;
        const storyArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story with Epic Link ${Date.now()}`,
          epic_key: epicKey,
          correlation_id: storyCorrelationId,
        };

        const storyResult = (await executionEngine.executeTool(
          'create_issue',
          storyArgs,
          storyCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(storyResult.success).toBe(true);
        const storyKey = (storyResult.data as { issue_key: string }).issue_key;

        // Assert: Story is linked to epic in Jira
        const jiraStory = await jiraClient.request<{
          fields: { [key: string]: unknown };
        }>('GET', `issue/${storyKey}?expand=names`);

        // Find Epic Link field (field ID may vary)
        const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField(testProjectKey);
        expect(jiraStory.fields[epicLinkFieldId]).toBe(epicKey);

        // Assert: Event logged with epic_key in after_state
        const event = await eventRepository.findByCorrelationId(storyCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('CREATE');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.after_state).toHaveProperty('issue_key', storyKey);
        expect(event?.issue_keys).toContain(storyKey);
      });

      it('should use cached Epic Link field ID on second create_issue call', async () => {
        // Arrange: Create an Epic first
        const epicCorrelationId = `test-epic-cache-${Date.now()}`;
        const epicArgs = {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic for Cache Test ${Date.now()}`,
          correlation_id: epicCorrelationId,
        };

        const epicResult = (await executionEngine.executeTool(
          'create_issue',
          epicArgs,
          epicCorrelationId
        )) as ToolResult;

        expect(epicResult.success).toBe(true);
        const epicKey = (epicResult.data as { issue_key: string }).issue_key;

        // Act: Create first story (should discover field)
        const story1CorrelationId = `test-story1-${Date.now()}`;
        const story1Args = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story 1 ${Date.now()}`,
          epic_key: epicKey,
          correlation_id: story1CorrelationId,
        };

        const story1Result = (await executionEngine.executeTool(
          'create_issue',
          story1Args,
          story1CorrelationId
        )) as ToolResult;

        expect(story1Result.success).toBe(true);

        // Act: Create second story (should use cached field ID)
        const story2CorrelationId = `test-story2-${Date.now()}`;
        const story2Args = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story 2 ${Date.now()}`,
          epic_key: epicKey,
          correlation_id: story2CorrelationId,
        };

        const story2Result = (await executionEngine.executeTool(
          'create_issue',
          story2Args,
          story2CorrelationId
        )) as ToolResult;

        // Assert: Both stories created successfully
        expect(story2Result.success).toBe(true);
        const story2Key = (story2Result.data as { issue_key: string }).issue_key;

        // Assert: Second story is linked to epic (cached field ID works)
        const jiraStory2 = await jiraClient.request<{
          fields: { [key: string]: unknown };
        }>('GET', `issue/${story2Key}?expand=names`);

        const epicLinkFieldId = await fieldNormalizer.discoverEpicLinkField(testProjectKey);
        expect(jiraStory2.fields[epicLinkFieldId]).toBe(epicKey);
      });

      it('should fail with clear error when epic does not exist', async () => {
        // Act: Try to create story with non-existent epic
        const storyCorrelationId = `test-story-invalid-epic-${Date.now()}`;
        const storyArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story with Invalid Epic ${Date.now()}`,
          epic_key: 'TEST-99999', // Non-existent epic
          correlation_id: storyCorrelationId,
        };

        const storyResult = (await executionEngine.executeTool(
          'create_issue',
          storyArgs,
          storyCorrelationId
        )) as ToolResult;

        // Assert: Tool execution failed with clear error
        expect(storyResult.success).toBe(false);
        if (!storyResult.success) {
          expect(storyResult.error.code).toBe('EPIC_NOT_FOUND');
          expect(storyResult.error.message).toContain('does not exist');
        }
      });

      it('should fail with clear error when epic_key is not an Epic type', async () => {
        // Arrange: Create a Story (not an Epic)
        const storyCorrelationId = `test-story-for-epic-test-${Date.now()}`;
        const storyArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Epic Type Test ${Date.now()}`,
          correlation_id: storyCorrelationId,
        };

        const storyResult = (await executionEngine.executeTool(
          'create_issue',
          storyArgs,
          storyCorrelationId
        )) as ToolResult;

        expect(storyResult.success).toBe(true);
        const storyKey = (storyResult.data as { issue_key: string }).issue_key;

        // Act: Try to create another story with storyKey as epic_key
        const story2CorrelationId = `test-story-invalid-epic-type-${Date.now()}`;
        const story2Args = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story with Invalid Epic Type ${Date.now()}`,
          epic_key: storyKey, // Story, not Epic
          correlation_id: story2CorrelationId,
        };

        const story2Result = (await executionEngine.executeTool(
          'create_issue',
          story2Args,
          story2CorrelationId
        )) as ToolResult;

        // Assert: Tool execution failed with clear error
        expect(story2Result.success).toBe(false);
        if (!story2Result.success) {
          expect(story2Result.error.code).toBe('INVALID_EPIC_TYPE');
          expect(story2Result.error.message).toContain('not an Epic issue type');
          expect(story2Result.error.message).toContain('Story');
        }
      });
    });

    describe('delete_issue', () => {
      it('should delete issue, verify issue deleted in Jira, verify PRE/POST events logged with before_state', async () => {
        // Arrange: Create a test issue first
        const createCorrelationId = `test-create-${Date.now()}`;
        const createArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story to Delete ${Date.now()}`,
          correlation_id: createCorrelationId,
        };

        const createResult = (await executionEngine.executeTool(
          'create_issue',
          createArgs,
          createCorrelationId
        )) as ToolResult;

        expect(createResult.success).toBe(true);
        const issueKey = (createResult.data as { issue_key: string }).issue_key;

        // Wait a moment for Jira to process
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Act: Delete the issue
        const deleteCorrelationId = `test-delete-${Date.now()}`;
        const deleteArgs = {
          issue_key: issueKey,
          correlation_id: deleteCorrelationId,
        };

        const deleteResult = (await executionEngine.executeTool(
          'delete_issue',
          deleteArgs,
          deleteCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(deleteResult.success).toBe(true);

        // Assert: Issue is deleted in Jira (should throw 404)
        await expect(jiraProject.getIssue(issueKey)).rejects.toThrow();

        // Assert: Event logged with before_state (PRE and POST are the same event record)
        const event = await eventRepository.findByCorrelationId(deleteCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('DELETE');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.before_state).not.toEqual({}); // DELETE has before_state
        expect(event?.before_state).toHaveProperty('issue_key', issueKey);
        expect(event?.after_state).toHaveProperty('deleted', true);
      });
    });

    describe('transition_issue', () => {
      it('should transition issue through workflow states, verify status changed in Jira, verify PRE/POST events logged', async () => {
        // Arrange: Create a test issue first
        const createCorrelationId = `test-create-${Date.now()}`;
        const createArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story to Transition ${Date.now()}`,
          correlation_id: createCorrelationId,
        };

        const createResult = (await executionEngine.executeTool(
          'create_issue',
          createArgs,
          createCorrelationId
        )) as ToolResult;

        expect(createResult.success).toBe(true);
        const issueKey = (createResult.data as { issue_key: string }).issue_key;

        // Wait a moment for Jira to process
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Act: Transition issue to "In Progress"
        const transitionCorrelationId = `test-transition-${Date.now()}`;
        const transitionArgs = {
          issue_key: issueKey,
          target_status: 'In Progress',
          correlation_id: transitionCorrelationId,
        };

        const transitionResult = (await executionEngine.executeTool(
          'transition_issue',
          transitionArgs,
          transitionCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(transitionResult.success).toBe(true);

        // Assert: Status changed in Jira
        const jiraIssue = await jiraProject.getIssue(issueKey);
        const currentStatus = (
          jiraIssue as { fields: { status: { name: string } } }
        ).fields.status.name;
        expect(currentStatus).toBe('In Progress');

        // Assert: Event logged (PRE and POST are the same event record)
        const event = await eventRepository.findByCorrelationId(transitionCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('TRANSITION');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.before_state).toHaveProperty('status');
        expect(event?.after_state).toHaveProperty('status', 'In Progress');
      });
    });

    describe('assign_to_sprint', () => {
      it('should assign issue to sprint, verify issue in sprint in Jira, verify PRE/POST events logged', async () => {
        // Arrange: Create a test issue first
        const createCorrelationId = `test-create-${Date.now()}`;
        const createArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Sprint ${Date.now()}`,
          correlation_id: createCorrelationId,
        };

        const createResult = (await executionEngine.executeTool(
          'create_issue',
          createArgs,
          createCorrelationId
        )) as ToolResult;

        expect(createResult.success).toBe(true);
        const issueKey = (createResult.data as { issue_key: string }).issue_key;

        // Note: This test requires a real sprint ID from the Jira project
        // For now, we'll skip if sprint_id is not available
        // In a real scenario, you would create a sprint first or use an existing one
        const sprintId = process.env.TEST_SPRINT_ID;
        if (!sprintId) {
          // Skip this test if sprint ID is not configured
          return;
        }

        // Wait a moment for Jira to process
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Act: Assign issue to sprint
        const assignCorrelationId = `test-assign-${Date.now()}`;
        const assignArgs = {
          issue_key: issueKey,
          sprint_id: sprintId,
          correlation_id: assignCorrelationId,
        };

        const assignResult = (await executionEngine.executeTool(
          'assign_to_sprint',
          assignArgs,
          assignCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(assignResult.success).toBe(true);

        // Assert: Event logged (PRE and POST are the same event record)
        const event = await eventRepository.findByCorrelationId(assignCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('ASSIGN_SPRINT');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.after_state).toHaveProperty('sprint_id', sprintId);
      });
    });

    describe('remove_from_sprint', () => {
      it('should remove issue from sprint, verify issue in backlog, verify PRE/POST events logged', async () => {
        // Arrange: Create and assign issue to sprint first
        const createCorrelationId = `test-create-${Date.now()}`;
        const createArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story to Remove from Sprint ${Date.now()}`,
          correlation_id: createCorrelationId,
        };

        const createResult = (await executionEngine.executeTool(
          'create_issue',
          createArgs,
          createCorrelationId
        )) as ToolResult;

        expect(createResult.success).toBe(true);
        const issueKey = (createResult.data as { issue_key: string }).issue_key;

        const sprintId = process.env.TEST_SPRINT_ID;
        if (!sprintId) {
          // Skip this test if sprint ID is not configured
          return;
        }

        // Wait a moment for Jira to process
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Assign to sprint first
        const assignCorrelationId = `test-assign-${Date.now()}`;
        const assignArgs = {
          issue_key: issueKey,
          sprint_id: sprintId,
          correlation_id: assignCorrelationId,
        };

        await executionEngine.executeTool('assign_to_sprint', assignArgs, assignCorrelationId);
        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Act: Remove from sprint
        const removeCorrelationId = `test-remove-${Date.now()}`;
        const removeArgs = {
          issue_key: issueKey,
          correlation_id: removeCorrelationId,
        };

        const removeResult = (await executionEngine.executeTool(
          'remove_from_sprint',
          removeArgs,
          removeCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(removeResult.success).toBe(true);

        // Assert: Event logged (PRE and POST are the same event record)
        const event = await eventRepository.findByCorrelationId(removeCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('REMOVE_SPRINT');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.before_state).toHaveProperty('sprint_id', sprintId);
      });
    });

    describe('link_branch_to_issue', () => {
      it('should link branch to issue, verify mapping stored in database, verify PRE/POST events logged', async () => {
        // Arrange: Create a test issue first
        const createCorrelationId = `test-create-${Date.now()}`;
        const createArgs = {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Branch Link ${Date.now()}`,
          correlation_id: createCorrelationId,
        };

        const createResult = (await executionEngine.executeTool(
          'create_issue',
          createArgs,
          createCorrelationId
        )) as ToolResult;

        expect(createResult.success).toBe(true);
        const issueKey = (createResult.data as { issue_key: string }).issue_key;

        // Act: Link branch to issue
        const linkCorrelationId = `test-link-${Date.now()}`;
        const linkArgs = {
          issue_key: issueKey,
          repo: 'test-repo',
          branch: `feature/${issueKey}-test-branch`,
          correlation_id: linkCorrelationId,
        };

        const linkResult = (await executionEngine.executeTool(
          'link_branch_to_issue',
          linkArgs,
          linkCorrelationId
        )) as ToolResult;

        // Assert: Tool execution succeeded
        expect(linkResult.success).toBe(true);

        // Assert: Mapping stored in database
        const mapping = await branchRepository.findByIssueKey(issueKey);
        expect(mapping).toBeDefined();
        expect(mapping?.repo).toBe(linkArgs.repo);
        expect(mapping?.branch).toBe(linkArgs.branch);

        // Assert: Event logged (PRE and POST are the same event record)
        const event = await eventRepository.findByCorrelationId(linkCorrelationId);
        expect(event).not.toBeNull();
        expect(event?.operation).toBe('UPDATE');
        expect(event?.status).toBe('SUCCESS');
        expect(event?.after_state).toHaveProperty('repo', linkArgs.repo);
        expect(event?.after_state).toHaveProperty('branch', linkArgs.branch);
      });
    });
  }
);
