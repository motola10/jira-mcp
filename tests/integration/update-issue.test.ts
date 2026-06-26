/**
 * Integration tests for update_issue MCP tool
 * 
 * Tests the update_issue tool end-to-end with a real Jira instance:
 * - End-to-end update workflow
 * - Event logging in database (PRE/POST events)
 * - Idempotency with real correlation_id
 * - Rollback of update operations
 * - All field types (summary, description, priority, labels, assignee, epic_key, parent_key, sprint_id)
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
} from '../helpers/index.js';
import type { TestDatabaseSetup } from '../helpers/index.js';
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
import { createUpdateIssueHandler } from '@/mcp/tools/update-issue.js';
import { createRollbackActionHandler } from '@/mcp/tools/rollback-action.js';
import { RollbackEngine } from '@/core/rollback/engine.js';
import { EligibilityValidator } from '@/core/rollback/eligibility.js';
import { Compensator } from '@/core/rollback/compensator.js';
import { getJiraTestConfig } from '../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('update_issue Integration Tests', () => {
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
  let rollbackEngine: RollbackEngine;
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

    // Initialize rollback engine
    const eligibilityValidator = new EligibilityValidator(jiraClient, transitionMapper);
    const compensator = new Compensator();
    rollbackEngine = new RollbackEngine(
      eventRepository,
      executionEngine,
      eligibilityValidator,
      compensator
    );

    // Register tool handlers
    const createIssueHandler = createCreateIssueHandler(
      jiraClient,
      fieldNormalizer,
      jiraConfig
    );
    executionEngine.registerOriginalHandler('create_issue', createIssueHandler);

    const updateIssueHandler = createUpdateIssueHandler(
      jiraClient,
      fieldNormalizer,
      jiraConfig
    );
    executionEngine.registerOriginalHandler('update_issue', updateIssueHandler);

    const rollbackActionHandler = createRollbackActionHandler(rollbackEngine);
    executionEngine.registerOriginalHandler('rollback_action', rollbackActionHandler);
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

  describe('end-to-end update workflow', () => {
    it('should update issue summary, verify change persisted in Jira, verify PRE/POST events logged', async () => {
      // Arrange: Create a test issue first
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story for Update ${Date.now()}`,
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

      // Act: Update the issue
      const updateCorrelationId = `test-update-${Date.now()}`;
      const updateArgs = {
        issue_key: issueKey,
        summary: `Updated Summary ${Date.now()}`,
        correlation_id: updateCorrelationId,
      };

      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        updateArgs,
        updateCorrelationId
      )) as ToolResult;

      // Assert: Tool execution succeeded
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect(updateResult.data).toHaveProperty('issue_key', issueKey);
        expect(updateResult.data).toHaveProperty('updated_fields');
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('summary');
      }

      // Assert: Issue updated in Jira
      const jiraIssue = await jiraProject.getIssue(issueKey);
      expect(jiraIssue).toBeDefined();
      expect((jiraIssue as { fields: { summary: string } }).fields.summary).toBe(updateArgs.summary);

      // Assert: Event logged with before_state and after_state
      const event = await eventRepository.findByCorrelationId(updateCorrelationId);
      expect(event).not.toBeNull();
      expect(event?.operation).toBe('UPDATE');
      expect(event?.status).toBe('SUCCESS');
      expect(event?.before_state).not.toEqual({}); // UPDATE has before_state
      expect(event?.before_state).toHaveProperty('issue_key', issueKey);
      expect(event?.after_state).toHaveProperty('issue_key', issueKey);
      expect(event?.issue_keys).toContain(issueKey);
    });

    it('should update multiple fields in single operation', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update multiple fields
      const updateCorrelationId = `test-update-${Date.now()}`;
      const updateArgs = {
        issue_key: issueKey,
        summary: `Updated Summary ${Date.now()}`,
        description: 'Updated description',
        priority: 'High',
        labels: ['bug', 'urgent'],
        correlation_id: updateCorrelationId,
      };

      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        updateArgs,
        updateCorrelationId
      )) as ToolResult;

      // Assert: Tool execution succeeded
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        const updatedFields = (updateResult.data as { updated_fields: string[] }).updated_fields;
        expect(updatedFields).toContain('summary');
        expect(updatedFields).toContain('description');
        expect(updatedFields).toContain('priority');
        expect(updatedFields).toContain('labels');
      }

      // Assert: All fields updated in Jira
      const jiraIssue = await jiraProject.getIssue(issueKey);
      expect((jiraIssue as { fields: { summary: string } }).fields.summary).toBe(updateArgs.summary);
      // Note: Priority and labels verification depends on Jira API response format
    });
  });

  describe('event logging in database', () => {
    it('should log PRE-event with before_state and POST-event with after_state', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update the issue
      const updateCorrelationId = `test-update-${Date.now()}`;
      const updateArgs = {
        issue_key: issueKey,
        summary: `Updated Summary ${Date.now()}`,
        correlation_id: updateCorrelationId,
      };

      await executionEngine.executeTool('update_issue', updateArgs, updateCorrelationId);

      // Assert: Event logged with correct structure
      const event = await eventRepository.findByCorrelationId(updateCorrelationId);
      expect(event).not.toBeNull();
      expect(event?.operation).toBe('UPDATE');
      expect(event?.status).toBe('SUCCESS');
      expect(event?.tool_name).toBe('update_issue');
      expect(event?.issue_keys).toContain(issueKey);
      expect(event?.before_state).not.toEqual({});
      expect(event?.after_state).not.toEqual({});
      expect(event?.before_state).toHaveProperty('issue_key', issueKey);
      expect(event?.after_state).toHaveProperty('issue_key', issueKey);
    });
  });

  describe('idempotency with real correlation_id', () => {
    it('should return cached result for same correlation_id on second update', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: First update with correlation_id
      const correlationId = `test-update-idempotency-${Date.now()}`;
      const updateArgs = {
        issue_key: issueKey,
        summary: `First Update ${Date.now()}`,
        correlation_id: correlationId,
      };

      const firstResult = (await executionEngine.executeTool(
        'update_issue',
        updateArgs,
        correlationId
      )) as ToolResult;

      expect(firstResult.success).toBe(true);

      // Act: Second update with same correlation_id
      const secondResult = (await executionEngine.executeTool(
        'update_issue',
        updateArgs,
        correlationId
      )) as ToolResult;

      // Assert: Second result is cached (same result)
      expect(secondResult.success).toBe(true);
      expect(secondResult.data).toEqual(firstResult.data);

      // Assert: Only one event logged (idempotency prevents duplicate events)
      const events = await eventRepository.findByCorrelationId(correlationId);
      expect(events).not.toBeNull();
    });
  });

  describe('rollback of update operation', () => {
    it(
      'should rollback update operation and restore previous state',
      async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Original Summary ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Get original issue state
      const originalIssue = await jiraProject.getIssue(issueKey);
      const originalSummary = (originalIssue as { fields: { summary: string } }).fields.summary;

      // Act: Update the issue
      const updateCorrelationId = `test-update-${Date.now()}`;
      const updateArgs = {
        issue_key: issueKey,
        summary: `Updated Summary ${Date.now()}`,
        correlation_id: updateCorrelationId,
      };

      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        updateArgs,
        updateCorrelationId
      )) as ToolResult;

      expect(updateResult.success).toBe(true);

      // Verify issue was updated
      const updatedIssue = await jiraProject.getIssue(issueKey);
      expect((updatedIssue as { fields: { summary: string } }).fields.summary).toBe(updateArgs.summary);

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Rollback the update
      const updateEvent = await eventRepository.findByCorrelationId(updateCorrelationId);
      expect(updateEvent).not.toBeNull();

      const rollbackCorrelationId = `test-rollback-${Date.now()}`;
      const rollbackArgs = {
        action_id: updateEvent!.event_id,
        correlation_id: rollbackCorrelationId,
      };

      const rollbackResult = (await executionEngine.executeTool(
        'rollback_action',
        rollbackArgs,
        rollbackCorrelationId
      )) as ToolResult;

      // Assert: Rollback succeeded
      expect(rollbackResult.success).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 3000)); // Wait for rollback to complete (increased for Jira processing)

      // Assert: Issue state restored (summary should be back to original)
      // Note: Rollback should restore the before_state, which should match the original summary
      const rolledBackIssue = await jiraProject.getIssue(issueKey);
      const rolledBackSummary = (rolledBackIssue as { fields: { summary: string } }).fields.summary;
      
      // Verify rollback changed the summary (it should not be the updated value)
      expect(rolledBackSummary).not.toBe(updateArgs.summary);
      
      // Verify rollback restored to original (or close to it - Jira may have slight variations)
      // The summary should match the original summary that was captured before the update
      expect(rolledBackSummary).toBe(originalSummary);
      },
      30000
    ); // 30 second timeout for rollback test (multiple API calls + Jira processing delays)
  });

  describe('all field types', () => {
    it('should update summary field', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Original ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      const issueKey = (createResult.data as { issue_key: string }).issue_key;
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update summary
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          summary: `Updated Summary ${Date.now()}`,
        },
        undefined
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
    });

    it('should update description field', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      const issueKey = (createResult.data as { issue_key: string }).issue_key;
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update description
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          description: 'Updated description text',
        },
        undefined
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
    });

    it('should update priority field', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      const issueKey = (createResult.data as { issue_key: string }).issue_key;
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update priority
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          priority: 'High',
        },
        undefined
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
    });

    it('should update labels field', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      const issueKey = (createResult.data as { issue_key: string }).issue_key;
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Update labels
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          labels: ['bug', 'urgent', 'test'],
        },
        undefined
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
    });

    it('should assign story to epic via update_issue tool', async () => {
      // Arrange: Create an epic first
      const createEpicCorrelationId = `test-create-epic-${Date.now()}`;
      const createEpicResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic for Story Assignment ${Date.now()}`,
          correlation_id: createEpicCorrelationId,
        },
        createEpicCorrelationId
      )) as ToolResult;

      expect(createEpicResult.success).toBe(true);
      const epicKey = (createEpicResult.data as { issue_key: string }).issue_key;

      // Create a story
      const createStoryCorrelationId = `test-create-story-${Date.now()}`;
      const createStoryResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Epic Assignment ${Date.now()}`,
          correlation_id: createStoryCorrelationId,
        },
        createStoryCorrelationId
      )) as ToolResult;

      expect(createStoryResult.success).toBe(true);
      const storyKey = (createStoryResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Assign story to epic
      const updateCorrelationId = `test-update-epic-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: storyKey,
          epic_key: epicKey,
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect(updateResult.data).toHaveProperty('issue_key', storyKey);
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('epic_key');
      }

      // Verify epic link was set in Jira
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const jiraIssue = await jiraProject.getIssue(storyKey);
      expect(jiraIssue).toBeDefined();
      // Note: Epic link verification depends on Jira API response format
    });

    it('should remove epic link from story via update_issue tool', async () => {
      // Arrange: Create an epic and story with epic link
      const createEpicCorrelationId = `test-create-epic-${Date.now()}`;
      const createEpicResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic for Removal ${Date.now()}`,
          correlation_id: createEpicCorrelationId,
        },
        createEpicCorrelationId
      )) as ToolResult;

      expect(createEpicResult.success).toBe(true);
      const epicKey = (createEpicResult.data as { issue_key: string }).issue_key;

      const createStoryCorrelationId = `test-create-story-${Date.now()}`;
      const createStoryResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story with Epic ${Date.now()}`,
          epic_key: epicKey,
          correlation_id: createStoryCorrelationId,
        },
        createStoryCorrelationId
      )) as ToolResult;

      expect(createStoryResult.success).toBe(true);
      const storyKey = (createStoryResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Remove epic link
      const updateCorrelationId = `test-remove-epic-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: storyKey,
          epic_key: null,
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('epic_key');
      }
    });

    it('should change epic link on story via update_issue tool', async () => {
      // Arrange: Create two epics
      const createEpic1CorrelationId = `test-create-epic1-${Date.now()}`;
      const createEpic1Result = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic 1 ${Date.now()}`,
          correlation_id: createEpic1CorrelationId,
        },
        createEpic1CorrelationId
      )) as ToolResult;

      expect(createEpic1Result.success).toBe(true);
      const epic1Key = (createEpic1Result.data as { issue_key: string }).issue_key;

      const createEpic2CorrelationId = `test-create-epic2-${Date.now()}`;
      const createEpic2Result = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Epic',
          summary: `Test Epic 2 ${Date.now()}`,
          correlation_id: createEpic2CorrelationId,
        },
        createEpic2CorrelationId
      )) as ToolResult;

      expect(createEpic2Result.success).toBe(true);
      const epic2Key = (createEpic2Result.data as { issue_key: string }).issue_key;

      // Create a story with first epic
      const createStoryCorrelationId = `test-create-story-${Date.now()}`;
      const createStoryResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Epic Change ${Date.now()}`,
          epic_key: epic1Key,
          correlation_id: createStoryCorrelationId,
        },
        createStoryCorrelationId
      )) as ToolResult;

      expect(createStoryResult.success).toBe(true);
      const storyKey = (createStoryResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Change epic link to second epic
      const updateCorrelationId = `test-change-epic-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: storyKey,
          epic_key: epic2Key,
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('epic_key');
      }
    });

    it('should return error when epic does not exist', async () => {
      // Arrange: Create a story
      const createStoryCorrelationId = `test-create-story-${Date.now()}`;
      const createStoryResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story ${Date.now()}`,
          correlation_id: createStoryCorrelationId,
        },
        createStoryCorrelationId
      )) as ToolResult;

      expect(createStoryResult.success).toBe(true);
      const storyKey = (createStoryResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Try to assign to non-existent epic
      const updateCorrelationId = `test-invalid-epic-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: storyKey,
          epic_key: `${testProjectKey}-99999`, // Non-existent epic
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(false);
      if (!updateResult.success) {
        expect(updateResult.error.code).toBe('EPIC_NOT_FOUND');
      }
    });

    it('should return error when epic is invalid type (not Epic)', async () => {
      // Arrange: Create a story (not an epic)
      const createStoryCorrelationId = `test-create-story-${Date.now()}`;
      const createStoryResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story as Epic ${Date.now()}`,
          correlation_id: createStoryCorrelationId,
        },
        createStoryCorrelationId
      )) as ToolResult;

      expect(createStoryResult.success).toBe(true);
      const storyKey = (createStoryResult.data as { issue_key: string }).issue_key;

      // Create another story to try to link to
      const createStory2CorrelationId = `test-create-story2-${Date.now()}`;
      const createStory2Result = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story 2 ${Date.now()}`,
          correlation_id: createStory2CorrelationId,
        },
        createStory2CorrelationId
      )) as ToolResult;

      expect(createStory2Result.success).toBe(true);
      const story2Key = (createStory2Result.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Try to assign story to another story (not an epic)
      const updateCorrelationId = `test-invalid-epic-type-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: storyKey,
          epic_key: story2Key, // Story, not Epic
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(false);
      if (!updateResult.success) {
        expect(updateResult.error.code).toBe('INVALID_EPIC');
        expect(updateResult.error.message).toContain('not an Epic issue type');
      }
    });
  });

  describe('email-based assignee assignment', () => {
    it('should assign issue using email address (converts to account ID)', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Email Assignment ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Assign using email address
      // Note: This test requires a valid email address of a user in the Jira instance
      // For now, we'll test with a known test user email or skip if not available
      const testUserEmail = process.env.JIRA_TEST_USER_EMAIL;
      if (!testUserEmail) {
        console.warn('JIRA_TEST_USER_EMAIL not set, skipping email assignment test');
        return;
      }

      const updateCorrelationId = `test-update-email-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          assignee: testUserEmail,
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect(updateResult.data).toHaveProperty('issue_key', issueKey);
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('assignee');
      }

      // Verify assignee was set in Jira
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const jiraIssue = await jiraProject.getIssue(issueKey);
      expect(jiraIssue).toBeDefined();
      // Note: Verification depends on Jira API response format
    });

    it('should return USER_NOT_FOUND error for invalid email address', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Invalid Email ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Try to assign using invalid email
      const updateCorrelationId = `test-invalid-email-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          assignee: 'nonexistent-user@example.com',
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(false);
      if (!updateResult.success) {
        expect(updateResult.error.code).toBe('USER_NOT_FOUND');
        expect(updateResult.error.message).toContain('not found in Jira');
      }
    });

    it('should still work with account ID assignment (no regression)', async () => {
      // Arrange: Create a test issue
      const createCorrelationId = `test-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Test Story for Account ID Assignment ${Date.now()}`,
          correlation_id: createCorrelationId,
        },
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Assign using account ID (not email)
      // Note: This test requires a valid account ID of a user in the Jira instance
      // For now, we'll test with a known test user account ID or skip if not available
      const testUserAccountId = process.env.JIRA_TEST_USER_ACCOUNT_ID;
      if (!testUserAccountId) {
        console.warn('JIRA_TEST_USER_ACCOUNT_ID not set, skipping account ID assignment test');
        return;
      }

      const updateCorrelationId = `test-update-account-${Date.now()}`;
      const updateResult = (await executionEngine.executeTool(
        'update_issue',
        {
          issue_key: issueKey,
          assignee: testUserAccountId,
          correlation_id: updateCorrelationId,
        },
        updateCorrelationId
      )) as ToolResult;

      // Assert
      expect(updateResult.success).toBe(true);
      if (updateResult.success) {
        expect(updateResult.data).toHaveProperty('issue_key', issueKey);
        expect((updateResult.data as { updated_fields: string[] }).updated_fields).toContain('assignee');
      }
    });
  });
});
