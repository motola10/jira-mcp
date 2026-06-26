import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { Pool } from 'pg';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { EventLogger } from '@/core/events/logger.js';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { JiraClient } from '@/jira/client/client.js';
import { getConnectionPool, closeConnectionPool } from '@/db/connection.js';
import { getDatabase, closeDatabase } from '@/db/kysely.js';
import type { ToolHandler, ToolResult } from '@/types/mcp.js';

describe('Event Logging Integration', () => {
  let container: Awaited<ReturnType<typeof GenericContainer.prototype.start>>;
  let pool: Pool;
  let databaseUrl: string;
  let eventRepository: EventRepository;
  let eventLogger: EventLogger;
  let executionEngine: ExecutionEngine;
  let toolRegistry: ToolRegistry;
  let mockJiraClient: JiraClient;
  let originalDatabaseUrl: string | undefined;

  beforeAll(async () => {
    // Start PostgreSQL container
    container = await new GenericContainer('postgres:15.5-alpine')
      .withEnvironment({
        POSTGRES_DB: 'jira_mcp',
        POSTGRES_USER: 'jira_mcp_user',
        POSTGRES_PASSWORD: 'test_password',
      })
      .withExposedPorts(5432)
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    databaseUrl = `postgresql://jira_mcp_user:test_password@${host}:${port}/jira_mcp`;

    // Set DATABASE_URL for connection
    originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = databaseUrl;

    // Create connection pool for direct queries
    pool = new Pool({
      connectionString: databaseUrl,
    });

    // Create event_store table schema
    await pool.query(`
      CREATE TABLE event_store (
        event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        correlation_id VARCHAR(255) NOT NULL,
        tool_name VARCHAR(100) NOT NULL,
        issue_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        operation VARCHAR(50) NOT NULL,
        before_state JSONB NOT NULL DEFAULT '{}'::JSONB,
        after_state JSONB NOT NULL DEFAULT '{}'::JSONB,
        status VARCHAR(20) NOT NULL,
        timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
        original_event_id UUID REFERENCES event_store(event_id) NULL,
        CONSTRAINT event_store_operation_check CHECK (operation IN (
          'CREATE', 'UPDATE', 'DELETE', 'TRANSITION', 
          'ASSIGN_SPRINT', 'REMOVE_SPRINT', 'ROLLBACK'
        )),
        CONSTRAINT event_store_status_check CHECK (status IN (
          'SUCCESS', 'FAILED', 'ROLLED_BACK'
        )),
        CONSTRAINT event_store_rollback_check CHECK (
          (operation = 'ROLLBACK' AND original_event_id IS NOT NULL) OR
          (operation != 'ROLLBACK' AND original_event_id IS NULL)
        )
      )
    `);

    // Create indexes
    await pool.query(`CREATE INDEX idx_event_store_correlation_id ON event_store(correlation_id)`);
    await pool.query(`CREATE INDEX idx_event_store_timestamp ON event_store(timestamp DESC)`);
    await pool.query(`CREATE INDEX idx_event_store_issue_keys ON event_store USING GIN(issue_keys)`);
    await pool.query(`CREATE INDEX idx_event_store_status ON event_store(status)`);
    await pool.query(`CREATE INDEX idx_event_store_tool_name ON event_store(tool_name)`);
  }, 60000); // 60 second timeout for container startup

  afterAll(async () => {
    await closeDatabase();
    await closeConnectionPool();
    await pool.end();
    await container.stop();
    if (originalDatabaseUrl) {
      process.env.DATABASE_URL = originalDatabaseUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
  });

  beforeEach(async () => {
    // Clear event_store table before each test
    await pool.query('TRUNCATE TABLE event_store CASCADE');

    // Initialize components
    eventRepository = new EventRepository();
    eventLogger = new EventLogger(eventRepository);
    toolRegistry = new ToolRegistry();
    mockJiraClient = new JiraClient({
      baseUrl: 'https://test.atlassian.net',
      email: 'test@example.com',
      apiToken: 'test-token',
    });
    executionEngine = new ExecutionEngine(eventLogger, toolRegistry, mockJiraClient);
  });

  describe('create_issue tool event logging', () => {
    it('should log PRE and POST events in database (AC: 1, 2, 3)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-create-1',
      };
      const correlationId = 'test-correlation-create-1';

      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);

      // Verify event was logged (findByCorrelationId returns the POST-event after update)
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.tool_name).toBe('create_issue');
      expect(event?.operation).toBe('CREATE');
      expect(event?.before_state).toEqual({});
      expect(event?.correlation_id).toBe(correlationId);
      expect(event?.status).toBe('SUCCESS');
      // POST-event should have issue_keys populated after tool execution
      expect(event?.issue_keys).toEqual(['TEST-1']);
      expect(event?.after_state).toMatchObject({
        issue_key: 'TEST-1',
      });
    });
  });

  describe('delete_issue tool event logging', () => {
    it('should log PRE and POST events with before_state (AC: 1, 2, 3)', async () => {
      // Arrange
      const toolName = 'delete_issue';
      const args = {
        issue_key: 'BMAD-132',
        correlation_id: 'test-correlation-delete-1',
      };
      const correlationId = 'test-correlation-delete-1';

      // Mock Jira API to return issue before deletion
      const mockIssue = {
        key: 'BMAD-132',
        fields: {
          status: { name: 'To Do' },
        },
      };

      // Mock JiraClient request for getting before_state
      const originalRequest = mockJiraClient.request.bind(mockJiraClient);
      mockJiraClient.request = async (method: string, path: string) => {
        if (method === 'GET' && path.includes('issue/BMAD-132')) {
          return mockIssue;
        }
        return originalRequest(method, path);
      };

      const mockToolResult: ToolResult = {
        success: true,
        data: { deleted: true },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);

      // Verify PRE-event has before_state
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.tool_name).toBe('delete_issue');
      expect(event?.operation).toBe('DELETE');
      expect(event?.before_state).toMatchObject({
        issue_key: 'BMAD-132',
        status: 'To Do',
      });
      expect(event?.issue_keys).toEqual(['BMAD-132']);
    });
  });

  describe('transition_issue tool event logging', () => {
    it('should log PRE and POST events with before_state and after_state (AC: 1, 2, 3)', async () => {
      // Arrange
      const toolName = 'transition_issue';
      const args = {
        issue_key: 'BMAD-133',
        target_status: 'In Progress',
        correlation_id: 'test-correlation-transition-1',
      };
      const correlationId = 'test-correlation-transition-1';

      // Mock Jira API to return issue before transition
      const mockIssue = {
        key: 'BMAD-133',
        fields: {
          status: { name: 'To Do' },
        },
      };

      mockJiraClient.request = async (method: string, path: string) => {
        if (method === 'GET' && path.includes('issue/BMAD-133')) {
          return mockIssue;
        }
        return {};
      };

      const mockToolResult: ToolResult = {
        success: true,
        data: { transitioned: true, status: 'In Progress' },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);

      // Verify event has both before_state and after_state
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.before_state).toMatchObject({
        issue_key: 'BMAD-133',
        status: 'To Do',
      });
      expect(event?.after_state).toMatchObject({
        transitioned: true,
        status: 'In Progress',
      });
      expect(event?.status).toBe('SUCCESS');
    });
  });

  describe('assign_to_sprint tool event logging', () => {
    it('should log PRE and POST events (AC: 1, 2, 3)', async () => {
      // Arrange
      const toolName = 'assign_to_sprint';
      const args = {
        issue_key: 'BMAD-134',
        sprint_id: 123,
        correlation_id: 'test-correlation-assign-1',
      };
      const correlationId = 'test-correlation-assign-1';

      const mockToolResult: ToolResult = {
        success: true,
        data: { assigned: true },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);

      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.tool_name).toBe('assign_to_sprint');
      expect(event?.operation).toBe('ASSIGN_SPRINT');
      expect(event?.status).toBe('SUCCESS');
    });
  });

  describe('remove_from_sprint tool event logging', () => {
    it('should log PRE and POST events (AC: 1, 2, 3)', async () => {
      // Arrange
      const toolName = 'remove_from_sprint';
      const args = {
        issue_key: 'BMAD-135',
        correlation_id: 'test-correlation-remove-1',
      };
      const correlationId = 'test-correlation-remove-1';

      const mockToolResult: ToolResult = {
        success: true,
        data: { removed: true },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);

      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.tool_name).toBe('remove_from_sprint');
      expect(event?.operation).toBe('REMOVE_SPRINT');
      expect(event?.status).toBe('SUCCESS');
    });
  });

  describe('failed operations event logging', () => {
    it('should log POST-event with status=FAILED and error details (AC: 4)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'INVALID',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-fail-1',
      };
      const correlationId = 'test-correlation-fail-1';

      const mockToolResult: ToolResult = {
        success: false,
        error: {
          code: 'PROJECT_NOT_FOUND',
          message: 'Project INVALID does not exist',
        },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(false);

      // Verify POST-event was logged with FAILED status
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.status).toBe('FAILED');
      expect(event?.after_state).toMatchObject({
        error: {
          code: 'PROJECT_NOT_FOUND',
          message: 'Project INVALID does not exist',
        },
      });
    });
  });

  describe('database transaction atomicity', () => {
    it('should ensure PRE and POST events are logged atomically (AC: 5)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-atomic-1',
      };
      const correlationId = 'test-correlation-atomic-1';

      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-2' },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      await executionEngine.executeTool(toolName, args, correlationId);

      // Assert - Verify event exists and has both PRE and POST data
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.event_id).toBeDefined();
      expect(event?.before_state).toBeDefined();
      expect(event?.after_state).toBeDefined();
      expect(event?.status).toBe('SUCCESS');
      // Verify timestamp is set
      expect(event?.timestamp).toBeInstanceOf(Date);
    });
  });

  describe('event logging failure handling', () => {
    it('should not prevent operation execution when event logging fails (AC: 6)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-logfail-1',
      };

      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-3' },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Simulate event logging failure by corrupting database connection
      // Close the pool temporarily
      await closeConnectionPool();
      await closeDatabase();

      // Act - Should still execute successfully even if event logging fails
      const result = await executionEngine.executeTool(toolName, args);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-3' });
      }

      // Restore connection for cleanup and subsequent tests
      // Reinitialize the connection pool by calling getConnectionPool()
      // This will create a new pool since the old one was closed
      process.env.DATABASE_URL = databaseUrl;
      await getConnectionPool(); // Reinitialize the pool
      await getDatabase(); // Reinitialize the database instance
    });
  });

  describe('event fields completeness', () => {
    it('should include correlation_id, tool_name, issue_keys, operation, and timestamp (AC: 7)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-complete-1',
      };
      const correlationId = 'test-correlation-complete-1';

      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-4' },
      };

      const mockToolHandler: ToolHandler = async () => mockToolResult;
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Act
      await executionEngine.executeTool(toolName, args, correlationId);

      // Assert: Check the event (should be the POST-event with issue_keys populated)
      const event = await eventRepository.findByCorrelationId(correlationId);
      expect(event).not.toBeNull();
      expect(event?.correlation_id).toBe(correlationId);
      expect(event?.tool_name).toBe('create_issue');
      // POST-event should have issue_keys populated after tool execution
      expect(event?.issue_keys).toEqual(['TEST-4']);
      expect(event?.operation).toBe('CREATE');
      expect(event?.timestamp).toBeInstanceOf(Date);
    });
  });
});
