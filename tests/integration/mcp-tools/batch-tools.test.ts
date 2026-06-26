/**
 * Integration tests for batch MCP tools - describe_issues and transition_issues
 *
 * Verifies:
 * - describe_issues with multiple keys (mixed success/error)
 * - transition_issues with multiple issues and optional correlation_id
 * - describe_issue and transition_issue (single) still work (no regression)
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
import { createDescribeIssuesHandler } from '@/mcp/tools/describe-issues.js';
import { createTransitionIssueHandler } from '@/mcp/tools/transition-issue.js';
import { createTransitionIssuesHandler } from '@/mcp/tools/transition-issues.js';
import { createCreateIssueHandler } from '@/mcp/tools/create-issue.js';
import { getJiraTestConfig } from '../../helpers/jira-test-client.js';
import type { ToolResult } from '@/types/mcp.js';

const shouldSkipTests = !hasJiraTestCredentials();

describe.skipIf(shouldSkipTests)('Batch Tools Integration', () => {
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
  let jiraConfig: ReturnType<typeof getJiraTestConfig>;
  let testProjectKey: string;
  let testIssueKey: string;

  beforeAll(async () => {
    dbSetup = await setupTestDatabase();
    jiraConfig = getJiraTestConfig();
    testProjectKey = process.env.JIRA_TEST_PROJECT_KEY || 'SCRUM';
    jiraProject = createJiraTestProject(testProjectKey);

    jiraClient = new JiraClient(jiraConfig);
    fieldNormalizer = new FieldNormalizer(jiraClient);
    await fieldNormalizer.refreshCache();
    transitionMapper = new TransitionMapper(jiraClient);

    eventRepository = new EventRepository();
    eventLogger = new EventLogger(eventRepository);
    idempotencyManager = new IdempotencyManager(eventRepository);
    toolRegistry = new ToolRegistry();
    executionEngine = new ExecutionEngine(
      eventLogger,
      toolRegistry,
      jiraClient,
      idempotencyManager
    );

    const createIssueHandler = createCreateIssueHandler(
      jiraClient,
      fieldNormalizer,
      jiraConfig
    );
    executionEngine.registerOriginalHandler('create_issue', createIssueHandler);

    const describeIssueHandler = createDescribeIssueHandler(jiraClient, fieldNormalizer);
    toolRegistry.registerTool({
      name: 'describe_issue',
      description: 'Describe an issue',
      inputSchema: { type: 'object', properties: {} },
      handler: describeIssueHandler,
    });

    const describeIssuesHandler = createDescribeIssuesHandler(jiraClient, fieldNormalizer);
    toolRegistry.registerTool({
      name: 'describe_issues',
      description: 'Describe multiple issues',
      inputSchema: { type: 'object', properties: {} },
      handler: describeIssuesHandler,
    });

    const transitionIssueHandler = createTransitionIssueHandler(jiraClient, transitionMapper);
    executionEngine.registerOriginalHandler('transition_issue', transitionIssueHandler);

    const transitionIssuesHandler = createTransitionIssuesHandler(jiraClient, transitionMapper);
    executionEngine.registerOriginalHandler('transition_issues', transitionIssuesHandler);

    const testIssue = await jiraProject.createTestIssue({
      project_key: testProjectKey,
      issue_type: 'Story',
      summary: `Batch tools test issue ${Date.now()}`,
    });
    testIssueKey = testIssue.issue_key;
    await new Promise((r) => setTimeout(r, 2000));
  }, 120000);

  afterAll(async () => {
    await jiraProject.cleanup();
    await teardownTestDatabase(dbSetup);
  });

  beforeEach(async () => {
    await cleanupTestDatabase(dbSetup.pool);
  });

  describe('describe_issue (regression)', () => {
    it('should still describe single issue', async () => {
      const tool = toolRegistry.getTool('describe_issue');
      expect(tool).toBeDefined();
      const result = (await tool!.handler({ issue_key: testIssueKey })) as ToolResult;
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('issue_key', testIssueKey);
        expect(result.data).toHaveProperty('summary');
        expect(result.data).toHaveProperty('status');
      }
    });
  });

  describe('describe_issues', () => {
    it('should return batch results with mixed success and error for missing key', async () => {
      const tool = toolRegistry.getTool('describe_issues');
      expect(tool).toBeDefined();
      const result = (await tool!.handler({
        issue_keys: [testIssueKey, 'NONEXISTENT-99999'],
      })) as ToolResult;
      expect(result.success).toBe(true);
      if (result.success && result.data && typeof result.data === 'object') {
        const data = result.data as Record<string, unknown>;
        expect(data[testIssueKey]).toBeDefined();
        expect(data[testIssueKey]).toHaveProperty('issue_key', testIssueKey);
        expect(data['NONEXISTENT-99999']).toBeDefined();
        expect((data['NONEXISTENT-99999'] as { error?: { code: string } }).error?.code).toBe(
          'JIRA_ISSUE_NOT_FOUND'
        );
      }
    });
  });

  describe('transition_issue (regression)', () => {
    it('should still transition single issue', async () => {
      const corrId = `test-single-trans-${Date.now()}`;
      const result = (await executionEngine.executeTool(
        'transition_issue',
        { issue_key: testIssueKey, target_status: 'In Progress', correlation_id: corrId },
        corrId
      )) as ToolResult;
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveProperty('transitioned', true);
      }
    });
  });

  describe('transition_issues', () => {
    it('should transition multiple issues and log one PRE/POST with issue_keys', async () => {
      const createCorr = `batch-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Batch transition story A ${Date.now()}`,
          correlation_id: createCorr,
        },
        createCorr
      )) as ToolResult;
      expect(createResult.success).toBe(true);
      const keyA = (createResult.data as { issue_key: string }).issue_key;

      const createCorr2 = `batch-create-2-${Date.now()}`;
      const createResult2 = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Batch transition story B ${Date.now()}`,
          correlation_id: createCorr2,
        },
        createCorr2
      )) as ToolResult;
      expect(createResult2.success).toBe(true);
      const keyB = (createResult2.data as { issue_key: string }).issue_key;

      await new Promise((r) => setTimeout(r, 1500));

      const transitionCorr = `batch-trans-${Date.now()}`;
      const transitionResult = (await executionEngine.executeTool(
        'transition_issues',
        {
          issue_keys: [keyA, keyB],
          target_status: 'In Progress',
          correlation_id: transitionCorr,
        },
        transitionCorr
      )) as ToolResult;

      expect(transitionResult.success).toBe(true);
      if (transitionResult.success && transitionResult.data) {
        const data = transitionResult.data as { results: Record<string, unknown> };
        expect(data.results[keyA]).toMatchObject({ transitioned: true });
        expect(data.results[keyB]).toMatchObject({ transitioned: true });
      }

      const event = await eventRepository.findByCorrelationId(transitionCorr);
      expect(event).not.toBeNull();
      expect(event?.tool_name).toBe('transition_issues');
      expect(event?.issue_keys).toContain(keyA);
      expect(event?.issue_keys).toContain(keyB);
      expect(event?.before_state).toBeDefined();
      expect(typeof event?.before_state).toBe('object');
      expect((event?.before_state as Record<string, unknown>)[keyA]).toHaveProperty('status');
      expect((event?.before_state as Record<string, unknown>)[keyB]).toHaveProperty('status');
    });

    it('should return cached result when same correlation_id used (idempotency)', async () => {
      const createCorr = `idem-create-${Date.now()}`;
      const createResult = (await executionEngine.executeTool(
        'create_issue',
        {
          project_key: testProjectKey,
          issue_type: 'Story',
          summary: `Idempotency test ${Date.now()}`,
          correlation_id: createCorr,
        },
        createCorr
      )) as ToolResult;
      expect(createResult.success).toBe(true);
      const key = (createResult.data as { issue_key: string }).issue_key;
      await new Promise((r) => setTimeout(r, 1500));

      const corrId = `idem-trans-${Date.now()}`;
      const first = (await executionEngine.executeTool(
        'transition_issues',
        { issue_keys: [key], target_status: 'In Progress', correlation_id: corrId },
        corrId
      )) as ToolResult;
      expect(first.success).toBe(true);

      const second = (await executionEngine.executeTool(
        'transition_issues',
        { issue_keys: [key], target_status: 'In Progress', correlation_id: corrId },
        corrId
      )) as ToolResult;
      expect(second.success).toBe(true);
      expect(second.data).toEqual(first.data);
    });
  });
});
