/**
 * Integration tests for query MCP tools - Happy Paths
 * 
 * Tests the following query tools end-to-end with a real Jira instance:
 * - describe_issue
 * - list_issues
 * - analyze_user_activity
 * - validate_sprint
 * - list_ai_actions
 * 
 * Each test verifies:
 * 1. Tool execution succeeds
 * 2. Response format matches expected schema
 * 3. No events logged (query operations are non-mutating)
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
import { createDescribeIssueHandler } from '@/mcp/tools/describe-issue.js';
import { createListIssuesHandler } from '@/mcp/tools/list-issues.js';
import { createAnalyzeUserActivityHandler } from '@/mcp/tools/analyze-user-activity.js';
import { createValidateSprintHandler } from '@/mcp/tools/validate-sprint.js';
import { createListAiActionsHandler } from '@/mcp/tools/list-ai-actions.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { getJiraTestConfig } from '../../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

// Skip tests if Jira credentials are not configured
const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Query Tools Integration - Happy Paths', () => {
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
  let statusMappingService: StatusMappingService;
  let jiraConfig: ReturnType<typeof getJiraTestConfig>;
  let testProjectKey: string;
  let testIssueKey: string;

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

    // Initialize status mapping service with empty config for tests
    statusMappingService = new StatusMappingService([]);

    // Register query tool handlers (non-mutating, not wrapped by Execution Engine)
    const describeIssueHandler = createDescribeIssueHandler(jiraClient);
    toolRegistry.registerTool({
      name: 'describe_issue',
      description: 'Describe an issue',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: describeIssueHandler,
    });

    const listIssuesHandler = createListIssuesHandler(jiraClient);
    toolRegistry.registerTool({
      name: 'list_issues',
      description: 'List issues',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: listIssuesHandler,
    });

    const analyzeUserActivityHandler = createAnalyzeUserActivityHandler(
      eventRepository,
      statusMappingService
    );
    toolRegistry.registerTool({
      name: 'analyze_user_activity',
      description: 'Analyze user activity',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: analyzeUserActivityHandler,
    });

    const validateSprintHandler = createValidateSprintHandler(
      jiraClient,
      eventRepository
    );
    toolRegistry.registerTool({
      name: 'validate_sprint',
      description: 'Validate sprint',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: validateSprintHandler,
    });

    const listAiActionsHandler = createListAiActionsHandler(eventRepository);
    toolRegistry.registerTool({
      name: 'list_ai_actions',
      description: 'List AI actions',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: listAiActionsHandler,
    });

    // Create a test issue for query tests
    const testIssue = await jiraProject.createTestIssue({
      project_key: testProjectKey,
      issue_type: 'Story',
      summary: `Test Issue for Query Tests ${Date.now()}`,
    });
    testIssueKey = testIssue.issue_key;

    // Wait for Jira to process
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }, 120000); // 2 minute timeout for setup

  afterAll(async () => {
    // Cleanup test issues
    await jiraProject.cleanup();

    // Teardown test database
    await teardownTestDatabase(dbSetup);
  });

  beforeEach(async () => {
    // Clean database between tests (but keep test issue)
    await cleanupTestDatabase(dbSetup.pool);
  });

  describe('describe_issue', () => {
    it('should describe existing issue, verify response contains all issue fields, verify no events logged', async () => {
      // Arrange
      const tool = toolRegistry.getTool('describe_issue');
      expect(tool).toBeDefined();

      // Act
      const result = (await tool!.handler({
        issue_key: testIssueKey,
      })) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('issue_key', testIssueKey);
      expect(result.data).toHaveProperty('summary');
      expect(result.data).toHaveProperty('status');
      expect(result.data).toHaveProperty('issue_type');

      // Assert: No events logged (non-mutating operation)
      const events = await eventRepository.findByTimeRange(
        new Date(Date.now() - 60000),
        new Date(),
        { tool_name: 'describe_issue' }
      );
      expect(events).toHaveLength(0);
    });
  });

  describe('list_issues', () => {
    it('should list issues with project_key filter, verify correct issues returned, verify no events logged', async () => {
      // Arrange
      const tool = toolRegistry.getTool('list_issues');
      expect(tool).toBeDefined();

      // Act
      const result = (await tool!.handler({
        project_key: testProjectKey,
      })) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('issues');
      const issues = (result.data as { issues: unknown[] }).issues;
      expect(Array.isArray(issues)).toBe(true);
      expect(issues.length).toBeGreaterThan(0);

      // Verify test issue is in the list
      const testIssue = issues.find(
        (issue: { issue_key?: string }) => issue.issue_key === testIssueKey
      );
      expect(testIssue).toBeDefined();

      // Assert: No events logged (non-mutating operation)
      const events = await eventRepository.findByTimeRange(
        new Date(Date.now() - 60000),
        new Date(),
        { tool_name: 'list_issues' }
      );
      expect(events).toHaveLength(0);
    });

    it('should list issues with status filter', async () => {
      // Arrange
      const tool = toolRegistry.getTool('list_issues');
      expect(tool).toBeDefined();

      // Act
      const result = (await tool!.handler({
        project_key: testProjectKey,
        status: 'To Do',
      })) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('issues');
      const issues = (result.data as { issues: unknown[] }).issues;
      expect(Array.isArray(issues)).toBe(true);

      // All returned issues should have the specified status
      issues.forEach((issue: { status?: string }) => {
        if (issue.status) {
          expect(issue.status).toBe('To Do');
        }
      });
    });
  });

  describe('analyze_user_activity', () => {
    it('should analyze user activity, verify response contains categorized issues, verify no events logged', async () => {
      // Arrange: Create some events first for analysis
      const correlationId = `test-activity-${Date.now()}`;
      await eventRepository.insertEvent({
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: [testIssueKey],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: testIssueKey, status: 'To Do' },
        status: 'SUCCESS',
      });

      // Arrange
      const tool = toolRegistry.getTool('analyze_user_activity');
      expect(tool).toBeDefined();

      // Act
      const result = (await tool!.handler({})) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('not_started');
      expect(result.data).toHaveProperty('in_progress');
      expect(result.data).toHaveProperty('blocked_or_pending');

      // Assert: No events logged (non-mutating operation)
      const events = await eventRepository.findByTimeRange(
        new Date(Date.now() - 60000),
        new Date(),
        { tool_name: 'analyze_user_activity' }
      );
      expect(events).toHaveLength(0);
    });
  });

  describe('validate_sprint', () => {
    it('should validate sprint, verify response contains sprint health metrics, verify no events logged', async () => {
      // Note: This test requires a real sprint ID
      const sprintId = process.env.TEST_SPRINT_ID;
      if (!sprintId) {
        // Skip this test if sprint ID is not configured
        return;
      }

      // Arrange
      const tool = toolRegistry.getTool('validate_sprint');
      expect(tool).toBeDefined();

      // Act
      const result = (await tool!.handler({
        sprint_id: sprintId,
      })) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('sprint_id', sprintId);
      expect(result.data).toHaveProperty('health_metrics');

      // Assert: No events logged (non-mutating operation)
      const events = await eventRepository.findByTimeRange(
        new Date(Date.now() - 60000),
        new Date(),
        { tool_name: 'validate_sprint' }
      );
      expect(events).toHaveLength(0);
    });
  });

  describe('list_ai_actions', () => {
    it('should list AI actions with filters, verify events returned match filters, verify no events logged', async () => {
      // Arrange: Create some events first
      const correlationId = `test-actions-${Date.now()}`;
      await eventRepository.insertEvent({
        correlation_id: correlationId,
        tool_name: 'create_issue',
        issue_keys: [testIssueKey],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: testIssueKey },
        status: 'SUCCESS',
      });

      // Arrange
      const tool = toolRegistry.getTool('list_ai_actions');
      expect(tool).toBeDefined();

      // Act: List actions for the test issue
      const result = (await tool!.handler({
        issue_key: testIssueKey,
      })) as ToolResult;

      // Assert: Tool execution succeeded
      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('actions');
      const actions = (result.data as { actions: unknown[] }).actions;
      expect(Array.isArray(actions)).toBe(true);

      // Verify actions are for the correct issue
      actions.forEach((action: { issue_keys?: string[] }) => {
        if (action.issue_keys) {
          expect(action.issue_keys).toContain(testIssueKey);
        }
      });

      // Assert: No events logged (non-mutating operation)
      const events = await eventRepository.findByTimeRange(
        new Date(Date.now() - 60000),
        new Date(),
        { tool_name: 'list_ai_actions' }
      );
      expect(events).toHaveLength(0);
    });
  });
});
