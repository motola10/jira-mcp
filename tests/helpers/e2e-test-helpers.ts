/**
 * E2E test helper utilities for workflow tests
 * 
 * Provides utilities for setting up complete workflow test scenarios,
 * including test project setup, issue creation, sprint management, etc.
 */

import {
  setupTestDatabase,
  teardownTestDatabase,
  cleanupTestDatabase,
  createJiraTestProject,
  hasJiraTestCredentials,
  type TestDatabaseSetup,
} from './index.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
import { EventLogger } from '@/core/events/logger.js';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { IdempotencyManager } from '@/core/idempotency/manager.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { loadStatusMappings } from '@/config/status-mapping-loader.js';
import { getJiraTestConfig } from './jira-test-client.js';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import type { JiraConfig } from '@/config/jira.config.js';
import type { ToolResult } from '@/types/mcp.js';

/**
 * E2E test setup result
 */
export interface E2ETestSetup {
  /** Test database setup */
  dbSetup: TestDatabaseSetup;
  /** Jira test project */
  jiraProject: ReturnType<typeof createJiraTestProject>;
  /** Jira client */
  jiraClient: JiraClient;
  /** Field normalizer */
  fieldNormalizer: FieldNormalizer;
  /** Transition mapper */
  transitionMapper: TransitionMapper;
  /** Event repository */
  eventRepository: EventRepository;
  /** Branch repository */
  branchRepository: BranchRepository;
  /** Event logger */
  eventLogger: EventLogger;
  /** Idempotency manager */
  idempotencyManager: IdempotencyManager;
  /** Execution engine */
  executionEngine: ExecutionEngine;
  /** Tool registry */
  toolRegistry: ToolRegistry;
  /** Status mapping service */
  statusMappingService: StatusMappingService;
  /** Jira configuration */
  jiraConfig: JiraConfig;
  /** Test project key */
  testProjectKey: string;
}

/**
 * Sets up complete E2E test environment
 * 
 * Initializes all components needed for end-to-end workflow testing:
 * - Test database (Testcontainers PostgreSQL)
 * - Jira test project
 * - All core components (Execution Engine, Event Logger, etc.)
 * - All tool handlers (mutating and query tools)
 * 
 * @param testProjectKey - Jira project key for testing (default: 'TEST')
 * @returns Complete E2E test setup
 * 
 * @example
 * ```typescript
 * const setup = await setupE2ETest();
 * // Use setup for workflow tests...
 * await teardownE2ETest(setup);
 * ```
 */
export async function setupE2ETest(
  testProjectKey: string = 'TEST'
): Promise<E2ETestSetup> {
  // Set up test database
  const dbSetup = await setupTestDatabase();

  // Set up Jira test project
  const jiraConfig = getJiraTestConfig();
  const jiraProject = createJiraTestProject(testProjectKey);

  // Initialize Jira client
  const jiraClient = new JiraClient(jiraConfig);

  // Initialize field normalizer
  const fieldNormalizer = new FieldNormalizer(jiraClient);
  await fieldNormalizer.refreshCache();

  // Initialize transition mapper
  const transitionMapper = new TransitionMapper(jiraClient);

  // Initialize repositories
  const eventRepository = new EventRepository();
  const branchRepository = new BranchRepository();

  // Initialize event logger
  const eventLogger = new EventLogger(eventRepository);

  // Initialize idempotency manager
  const idempotencyManager = new IdempotencyManager(eventRepository);

  // Initialize tool registry
  const toolRegistry = new ToolRegistry();

  // Initialize execution engine
  const executionEngine = new ExecutionEngine(
    eventLogger,
    toolRegistry,
    jiraClient,
    idempotencyManager
  );

  // Initialize status mapping service
  // Load status mappings from YAML file (same as main code)
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const configFilePath = join(currentDir, '..', '..', 'src', 'config', 'status-mapping.yaml');
  const statusMappings = await loadStatusMappings(configFilePath);
  const statusMappingService = new StatusMappingService(statusMappings);

  return {
    dbSetup,
    jiraProject,
    jiraClient,
    fieldNormalizer,
    transitionMapper,
    eventRepository,
    branchRepository,
    eventLogger,
    idempotencyManager,
    executionEngine,
    toolRegistry,
    statusMappingService,
    jiraConfig,
    testProjectKey,
  };
}

/**
 * Tears down E2E test environment
 * 
 * Cleans up all test resources:
 * - Jira test issues and sprints
 * - Test database
 * 
 * @param setup - E2E test setup from setupE2ETest()
 */
export async function teardownE2ETest(setup: E2ETestSetup): Promise<void> {
  // Cleanup Jira test data
  await setup.jiraProject.cleanup();

  // Teardown test database
  await teardownTestDatabase(setup.dbSetup);
}

/**
 * Cleans up test database between tests
 * 
 * Truncates all tables to ensure test isolation.
 * 
 * @param setup - E2E test setup
 */
export async function cleanupE2ETestDatabase(setup: E2ETestSetup): Promise<void> {
  await cleanupTestDatabase(setup.dbSetup.pool);
}

/**
 * Generates a unique correlation ID for testing
 * 
 * @param prefix - Optional prefix for the correlation ID
 * @returns Unique correlation ID
 */
export function generateCorrelationId(prefix: string = 'test'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(7)}`;
}

/**
 * Waits for a specified duration (useful for Jira API rate limiting)
 * 
 * @param ms - Milliseconds to wait
 */
export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Validates that Jira test credentials are available
 * 
 * @returns true if all required environment variables are set
 */
export function hasE2ETestCredentials(): boolean {
  return hasJiraTestCredentials();
}
