import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  setupTestDatabase,
  teardownTestDatabase,
  cleanupTestDatabase,
  createJiraTestProject,
  hasJiraTestCredentials,
} from '../helpers/index.js';
import type { TestDatabaseSetup } from '../helpers/index.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { EventLogger } from '@/core/events/logger.js';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { RollbackEngine } from '@/core/rollback/engine.js';
import { EligibilityValidator } from '@/core/rollback/eligibility.js';
import { Compensator } from '@/core/rollback/compensator.js';
import { IdempotencyManager } from '@/core/idempotency/manager.js';
import { createRollbackActionHandler } from '@/mcp/tools/rollback-action.js';
import { createCreateIssueHandler } from '@/mcp/tools/create-issue.js';
import { createDeleteIssueHandler } from '@/mcp/tools/delete-issue.js';
import { createTransitionIssueHandler } from '@/mcp/tools/transition-issue.js';
import { getJiraTestConfig } from '../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Rollback Action Integration', () => {
  let dbSetup: TestDatabaseSetup;
  let jiraProject: ReturnType<typeof createJiraTestProject>;
  let jiraClient: JiraClient;
  let fieldNormalizer: FieldNormalizer;
  let transitionMapper: TransitionMapper;
  let eventRepository: EventRepository;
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

    // Initialize rollback engine components
    const eligibilityValidator = new EligibilityValidator(jiraClient, transitionMapper);
    const compensator = new Compensator();
    rollbackEngine = new RollbackEngine(
      eventRepository,
      executionEngine,
      eligibilityValidator,
      compensator
    );
  }, 120000);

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

  describe('rollback CREATE operation', () => {
    it('should rollback CREATE operation (creates issue, then rolls back by deleting it)', async () => {
      // Arrange: Create a test issue in real Jira
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story for Rollback ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      // Get the event ID for rollback
      const createEvent = await eventRepository.findByCorrelationId(createCorrelationId);
      expect(createEvent).not.toBeNull();
      const createEventId = createEvent!.event_id;

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Verify issue exists in Jira
      const jiraIssue = await jiraProject.getIssue(issueKey);
      expect(jiraIssue).toBeDefined();

      // Act: Rollback the CREATE operation
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      const rollbackResult = (await rollbackHandler({
        action_id: createEventId,
      })) as ToolResult;

      // Assert: Rollback succeeded
      expect(rollbackResult.success).toBe(true);
      expect(rollbackResult.data).toEqual({ rolled_back: true });

      // Assert: Issue is deleted in Jira
      await expect(jiraProject.getIssue(issueKey)).rejects.toThrow();

      // Verify rollback event was logged
      const rollbackEvent = await eventRepository.findRollbackByOriginalEventId(createEventId);
      expect(rollbackEvent).not.toBeNull();
      expect(rollbackEvent?.operation).toBe('ROLLBACK');
      expect(rollbackEvent?.original_event_id).toBe(createEventId);
      expect(rollbackEvent?.status).toBe('SUCCESS');
    });
  });

  describe('rollback TRANSITION operation', () => {
    it(
      'should rollback TRANSITION operation (transitions issue, then rolls back to previous status)',
      async () => {
      // Arrange: Create a test issue in real Jira
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story for Transition Rollback ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Transition issue to "In Progress" (real operation)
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

      expect(transitionResult.success).toBe(true);

      // Verify status changed in Jira
      let jiraIssue = await jiraProject.getIssue(issueKey);
      let currentStatus = (
        jiraIssue as { fields: { status: { name: string } } }
      ).fields.status.name;
      expect(currentStatus).toBe('In Progress');

      // Get the event ID for rollback
      const transitionEvent = await eventRepository.findByCorrelationId(
        transitionCorrelationId
      );
      expect(transitionEvent).not.toBeNull();
      const transitionEventId = transitionEvent!.event_id;

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Rollback the TRANSITION operation
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      const rollbackResult = (await rollbackHandler({
        action_id: transitionEventId,
      })) as ToolResult;

      // Assert: Rollback succeeded
      expect(rollbackResult.success).toBe(true);
      expect(rollbackResult.data).toEqual({ rolled_back: true });

      // Assert: Issue status restored in real Jira
      await new Promise((resolve) => setTimeout(resolve, 1000));
      jiraIssue = await jiraProject.getIssue(issueKey);
      currentStatus = (jiraIssue as { fields: { status: { name: string } } }).fields.status.name;
      expect(currentStatus).toBe('To Do'); // Restored to previous status

      // Verify rollback event was logged
      const rollbackEvent = await eventRepository.findRollbackByOriginalEventId(transitionEventId);
      expect(rollbackEvent).not.toBeNull();
      expect(rollbackEvent?.operation).toBe('ROLLBACK');
      expect(rollbackEvent?.original_event_id).toBe(transitionEventId);
      expect(rollbackEvent?.status).toBe('SUCCESS');
      },
      30000
    ); // 30 second timeout for rollback test
  });

  describe('rollback with invalid action_id', () => {
    it('should return error for non-existent action_id', async () => {
      // Arrange
      const nonExistentActionId = '123e4567-e89b-12d3-a456-426614174000';

      // Act
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      const rollbackResult = await rollbackHandler({
        action_id: nonExistentActionId,
      });

      // Assert
      expect(rollbackResult.success).toBe(false);
      expect(rollbackResult.error?.message).toContain('not found');
    });

    it('should return error for invalid UUID format', async () => {
      // Act
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      const rollbackResult = await rollbackHandler({
        action_id: 'not-a-uuid',
      });

      // Assert
      expect(rollbackResult.success).toBe(false);
      expect(rollbackResult.error?.message).toContain('action_id must be a valid UUID');
    });
  });

  describe('rollback with ineligible event', () => {
    it('should return error for ineligible event (deleted issue)', async () => {
      // Arrange: Create a test issue in real Jira
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story for Ineligible Rollback ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      // Get the event ID
      const createEvent = await eventRepository.findByCorrelationId(createCorrelationId);
      expect(createEvent).not.toBeNull();
      const createEventId = createEvent!.event_id;

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Delete the issue manually (simulating it being deleted outside the system)
      await jiraProject.deleteTestIssue(issueKey);

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Verify issue is actually deleted
      try {
        await jiraProject.getIssue(issueKey);
        // If we get here, issue still exists - skip this test
        console.warn(`Issue ${issueKey} still exists after deletion, skipping eligibility test`);
        return;
      } catch (error) {
        // Issue is deleted, proceed with test
      }

      // Act: Try to rollback (should fail because issue no longer exists)
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      const rollbackResult = (await rollbackHandler({
        action_id: createEventId,
      })) as ToolResult;

      // Assert: Rollback failed
      expect(rollbackResult.success).toBe(false);
      expect(rollbackResult.error?.message).toContain('no longer exists');
    });
  });

  describe('rollback event logging', () => {
    it('should log rollback event with operation="ROLLBACK" and original_event_id', async () => {
      // Arrange: Create a test issue in real Jira
      const createCorrelationId = `test-create-${Date.now()}`;
      const createArgs = {
        project_key: testProjectKey,
        issue_type: 'Story',
        summary: `Test Story for Rollback Logging ${Date.now()}`,
        correlation_id: createCorrelationId,
      };

      const createResult = (await executionEngine.executeTool(
        'create_issue',
        createArgs,
        createCorrelationId
      )) as ToolResult;

      expect(createResult.success).toBe(true);
      const issueKey = (createResult.data as { issue_key: string }).issue_key;

      // Get the event ID
      const createEvent = await eventRepository.findByCorrelationId(createCorrelationId);
      expect(createEvent).not.toBeNull();
      const createEventId = createEvent!.event_id;

      // Wait for Jira to process
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Act: Rollback the CREATE operation
      const rollbackHandler = createRollbackActionHandler(rollbackEngine);
      await rollbackHandler({
        action_id: createEventId,
      });

      // Assert: Verify rollback event was logged with correct fields
      const rollbackEvent = await eventRepository.findRollbackByOriginalEventId(createEventId);
      expect(rollbackEvent).not.toBeNull();
      expect(rollbackEvent?.operation).toBe('ROLLBACK');
      expect(rollbackEvent?.original_event_id).toBe(createEventId);
      expect(rollbackEvent?.tool_name).toBe('rollback_action');
      expect(rollbackEvent?.issue_keys).toEqual([issueKey]);
      expect(rollbackEvent?.status).toBe('SUCCESS');
    });
  });
});
