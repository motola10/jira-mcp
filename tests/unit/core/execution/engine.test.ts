import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { ExecutionEngine } from '@/core/execution/engine.js';
import { EventLogger } from '@/core/events/logger.js';
import { ToolRegistry } from '@/mcp/registry.js';
import { JiraClient } from '@/jira/client/client.js';
import type { ToolHandler, ToolResult } from '@/types/mcp.js';
import { getConnectionPool } from '@/db/connection.js';

// Mock Event Logger
vi.mock('@/core/events/logger.js', () => ({
  EventLogger: vi.fn(),
}));

// Mock Tool Registry
vi.mock('@/mcp/registry.js', () => ({
  ToolRegistry: vi.fn(),
}));

// Mock Jira Client
vi.mock('@/jira/client/client.js', () => ({
  JiraClient: vi.fn(),
}));

// Mock logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock database connection pool
vi.mock('@/db/connection.js', () => ({
  getConnectionPool: vi.fn(),
}));

describe('ExecutionEngine', () => {
  let executionEngine: ExecutionEngine;
  let mockEventLogger: {
    logPreEvent: MockedFunction<typeof EventLogger.prototype.logPreEvent>;
    logPostEvent: MockedFunction<typeof EventLogger.prototype.logPostEvent>;
  };
  let mockToolRegistry: {
    getTool: MockedFunction<typeof ToolRegistry.prototype.getTool>;
  };
  let mockJiraClient: {
    request: MockedFunction<typeof JiraClient.prototype.request>;
  };
  let mockPoolClient: {
    query: MockedFunction<any>;
    release: MockedFunction<any>;
  };
  let mockConnectionPool: {
    connect: MockedFunction<any>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock pool client for transactions
    mockPoolClient = {
      query: vi.fn(),
      release: vi.fn(),
    };

    // Create mock connection pool
    mockConnectionPool = {
      connect: vi.fn().mockResolvedValue(mockPoolClient),
    };

    (getConnectionPool as MockedFunction<typeof getConnectionPool>).mockReturnValue(
      mockConnectionPool as any
    );

    // Create mock Event Logger
    mockEventLogger = {
      logPreEvent: vi.fn(),
      logPostEvent: vi.fn(),
    };

    (EventLogger as unknown as MockedFunction<typeof EventLogger>).mockImplementation(
      () => mockEventLogger as unknown as EventLogger
    );

    // Create mock Tool Registry
    mockToolRegistry = {
      getTool: vi.fn(),
    };

    (ToolRegistry as unknown as MockedFunction<typeof ToolRegistry>).mockImplementation(
      () => mockToolRegistry as unknown as ToolRegistry
    );

    // Create mock Jira Client
    mockJiraClient = {
      request: vi.fn(),
    };

    (JiraClient as unknown as MockedFunction<typeof JiraClient>).mockImplementation(
      () => mockJiraClient as unknown as JiraClient
    );

    executionEngine = new ExecutionEngine(
      mockEventLogger as unknown as EventLogger,
      mockToolRegistry as unknown as ToolRegistry,
      mockJiraClient as unknown as JiraClient
    );
  });

  describe('executeTool', () => {
    it('should execute mutating tool (create_issue) with event logging', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
        correlation_id: 'test-correlation-123',
      };
      const correlationId = 'test-correlation-123';

      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);

      // Register original handler
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      const result = await executionEngine.executeTool(toolName, args, correlationId);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ issue_key: 'TEST-1' });
      }
      expect(mockPoolClient.query).toHaveBeenCalledWith('BEGIN');
      expect(mockPoolClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO event_store'),
        expect.any(Array)
      );
      expect(mockPoolClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE event_store'),
        expect.any(Array)
      );
      expect(mockPoolClient.query).toHaveBeenCalledWith('COMMIT');
      expect(mockToolHandler).toHaveBeenCalledWith(args);
      expect(mockPoolClient.release).toHaveBeenCalled();
    });

    it('should log PRE-event before Jira API call', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      let handlerCalled = false;
      mockToolHandler.mockImplementation(async () => {
        handlerCalled = true;
        return mockToolResult;
      });

      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert - PRE-event (INSERT) should be called before handler
      const queryCalls = mockPoolClient.query.mock.calls;
      const beginCallIndex = queryCalls.findIndex((call) => call[0] === 'BEGIN');
      const insertCallIndex = queryCalls.findIndex((call) =>
        call[0]?.toString().includes('INSERT INTO event_store')
      );
      expect(beginCallIndex).toBeGreaterThan(-1);
      expect(insertCallIndex).toBeGreaterThan(beginCallIndex);
      expect(handlerCalled).toBe(true);
    });

    it('should log POST-event after successful Jira API call', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert - POST-event (UPDATE) should be called with correct data
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeDefined();
      if (updateCall) {
        // Check if this is the version with issue_keys update (3 params) or without (2 params)
        const updateParams = updateCall[1];
        if (updateParams.length === 4) {
          // New version: after_state, status, issue_keys, event_id
          expect(updateParams[0]).toContain('"issue_key":"TEST-1"'); // after_state contains issue_key
          expect(updateParams[1]).toBe('SUCCESS'); // status
          expect(updateParams[2]).toEqual(['TEST-1']); // issue_keys
          expect(updateParams[3]).toBe(mockEventId); // event_id
        } else {
          // Old version: after_state, status, event_id
          expect(updateParams[0]).toContain('"issue_key":"TEST-1"'); // after_state contains issue_key
          expect(updateParams[1]).toBe('SUCCESS'); // status
          expect(updateParams[2]).toBe(mockEventId); // event_id
        }
      }
    });

    it('should log POST-event after failed Jira API call (status=FAILED)', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'INVALID',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: false,
        error: {
          code: 'PROJECT_NOT_FOUND',
          message: 'Project INVALID does not exist',
        },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event (with FAILED status)
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      const result = await executionEngine.executeTool(toolName, args);

      // Assert
      expect(result.success).toBe(false);
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeDefined();
      if (updateCall) {
        expect(updateCall[1][0]).toContain('"error"'); // after_state contains error
        expect(updateCall[1][1]).toBe('FAILED'); // status
        expect(updateCall[1][2]).toBe(mockEventId); // event_id
      }
    });

    it('should handle event logging failure without preventing operation execution', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // PRE-event logging fails (BEGIN or INSERT fails)
      mockPoolClient.query
        .mockRejectedValueOnce(new Error('Event logging failed'));

      // Act - Should still execute successfully
      const result = await executionEngine.executeTool(toolName, args);

      // Assert
      expect(result.success).toBe(true);
      expect(mockToolHandler).toHaveBeenCalled();
      // POST-event (UPDATE) should not be called if PRE-event failed
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeUndefined();
    });

    it('should extract before_state for UPDATE/DELETE/TRANSITION operations', async () => {
      // Arrange
      const toolName = 'transition_issue';
      const args = {
        issue_key: 'BMAD-132',
        target_status: 'In Progress',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { transitioned: true },
      };

      const mockIssue = {
        key: 'BMAD-132',
        fields: {
          status: { name: 'To Do' },
        },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      mockJiraClient.request.mockResolvedValue(mockIssue);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'GET',
        'issue/BMAD-132?fields=status'
      );
      // Verify PRE-event INSERT includes before_state with issue_key and status
      const insertCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('INSERT INTO event_store')
      );
      expect(insertCall).toBeDefined();
      if (insertCall) {
        const beforeStateJson = insertCall[1][4]; // before_state is 5th parameter
        expect(beforeStateJson).toContain('"issue_key":"BMAD-132"');
        expect(beforeStateJson).toContain('"status":"To Do"');
      }
    });

    it('should use empty before_state for CREATE operations', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert - PRE-event INSERT should have empty before_state
      const insertCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('INSERT INTO event_store')
      );
      expect(insertCall).toBeDefined();
      if (insertCall) {
        const beforeStateJson = insertCall[1][4]; // before_state is 5th parameter
        expect(beforeStateJson).toBe('{}');
      }
      // Should not call Jira API to get before_state for CREATE
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });

    it('should extract after_state from Jira API response', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1', status: 'To Do' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert - POST-event UPDATE should contain after_state with issue_key and status
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeDefined();
      if (updateCall) {
        const afterStateJson = updateCall[1][0]; // after_state is 1st parameter
        expect(afterStateJson).toContain('"issue_key":"TEST-1"');
        expect(afterStateJson).toContain('"status":"To Do"');
      }
    });

    it('should include error details in after_state for failed operations', async () => {
      // Arrange
      const toolName = 'delete_issue';
      const args = {
        issue_key: 'BMAD-999',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: false,
        error: {
          code: 'ISSUE_NOT_FOUND',
          message: 'Issue BMAD-999 does not exist',
        },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event (with error)
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert - POST-event UPDATE should contain error in after_state
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeDefined();
      if (updateCall) {
        const afterStateJson = updateCall[1][0]; // after_state is 1st parameter
        expect(afterStateJson).toContain('"error"');
        expect(afterStateJson).toContain('"code":"ISSUE_NOT_FOUND"');
        expect(afterStateJson).toContain('"message":"Issue BMAD-999 does not exist"');
        expect(updateCall[1][1]).toBe('FAILED'); // status
      }
    });

    it('should extract issue_keys from result for CREATE operations', async () => {
      // Arrange
      const toolName = 'create_issue';
      const args = {
        project_key: 'TEST',
        issue_type: 'Story',
        summary: 'Test issue',
      };
      const mockEventId = '550e8400-e29b-41d4-a716-446655440000';
      const mockToolResult: ToolResult = {
        success: true,
        data: { issue_key: 'TEST-1' },
      };

      const mockToolHandler: ToolHandler = vi.fn().mockResolvedValue(mockToolResult);
      executionEngine.registerOriginalHandler(toolName, mockToolHandler);

      // Mock transaction queries
      mockPoolClient.query
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ event_id: mockEventId }] }) // INSERT PRE-event
        .mockResolvedValueOnce({}) // UPDATE POST-event
        .mockResolvedValueOnce({}); // COMMIT

      // Act
      await executionEngine.executeTool(toolName, args);

      // Assert
      // The issue_key should be extracted from result and included in POST-event after_state
      const updateCall = mockPoolClient.query.mock.calls.find((call) =>
        call[0]?.toString().includes('UPDATE event_store')
      );
      expect(updateCall).toBeDefined();
      if (updateCall) {
        const afterStateJson = updateCall[1][0]; // after_state is 1st parameter
        expect(afterStateJson).toContain('"issue_key":"TEST-1"');
      }
    });

    it('should throw error if original handler not found', async () => {
      // Arrange
      const toolName = 'unknown_tool';
      const args = {};

      // Act & Assert
      await expect(executionEngine.executeTool(toolName, args)).resolves.toEqual({
        success: false,
        error: {
          code: 'EXECUTION_ERROR',
          message: expect.stringContaining("Original handler for tool 'unknown_tool' not found"),
        },
      });
    });
  });
});
