import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { Pool } from 'pg';
import { EventRepository } from '@/db/repositories/event-repository.js';
import { createListAiActionsHandler } from '@/mcp/tools/list-ai-actions.js';
import { closeConnectionPool } from '@/db/connection.js';
import { closeDatabase } from '@/db/kysely.js';
import type { ToolHandler } from '@/types/mcp.js';

describe('List AI Actions Integration', () => {
  let container: Awaited<ReturnType<typeof GenericContainer.prototype.start>>;
  let pool: Pool;
  let databaseUrl: string;
  let eventRepository: EventRepository;
  let handler: ToolHandler;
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
    await pool.query(`CREATE INDEX idx_event_store_original_event_id ON event_store(original_event_id)`);
  }, 60000); // 60 second timeout for container startup

  afterAll(async () => {
    try {
      await closeDatabase();
      // closeDatabase() closes the underlying connection pool, so closeConnectionPool() may be redundant
      // If closeDatabase() doesn't close the pool, uncomment the next line:
      // await closeConnectionPool();
      await pool.end();
    } catch (error) {
      // Ignore errors if already closed
      if (error instanceof Error && !error.message.includes('already') && !error.message.includes('Called end')) {
        throw error;
      }
    } finally {
      await container.stop();
      if (originalDatabaseUrl) {
        process.env.DATABASE_URL = originalDatabaseUrl;
      } else {
        delete process.env.DATABASE_URL;
      }
    }
  });

  beforeEach(async () => {
    // Clear event_store table before each test
    await pool.query('TRUNCATE TABLE event_store CASCADE');

    // Initialize components
    eventRepository = new EventRepository();
    handler = createListAiActionsHandler(eventRepository);
  });

  describe('query all actions (no filters)', () => {
    it('should return all actions (up to limit)', async () => {
      // Arrange: Seed event store with test events
      const event1Id = await eventRepository.insertEvent({
        correlation_id: 'corr-1',
        tool_name: 'create_issue',
        issue_keys: ['TEST-123'],
        operation: 'CREATE',
        before_state: {},
        after_state: { issue_key: 'TEST-123' },
        status: 'SUCCESS',
      });

      const event2Id = await eventRepository.insertEvent({
        correlation_id: 'corr-2',
        tool_name: 'transition_issue',
        issue_keys: ['TEST-123'],
        operation: 'UPDATE',
        before_state: { status: 'To Do' },
        after_state: { status: 'In Progress' },
        status: 'SUCCESS',
      });

      // Act
      const result = await handler({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(2);
        expect(result.data.actions[0].action_id).toBe(event2Id); // Most recent first
        expect(result.data.actions[1].action_id).toBe(event1Id);
      }
    });

    it('should return empty array when no actions exist', async () => {
      // Act
      const result = await handler({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toEqual([]);
      }
    });

    it('should limit results to max 100 actions', async () => {
      // Arrange: Create 150 events
      const eventIds: string[] = [];
      for (let i = 0; i < 150; i++) {
        const eventId = await eventRepository.insertEvent({
          correlation_id: `corr-${i}`,
          tool_name: 'create_issue',
          issue_keys: ['TEST-123'],
          operation: 'CREATE',
          before_state: {},
          after_state: {},
          status: 'SUCCESS',
        });
        eventIds.push(eventId);
        // Small delay to ensure different timestamps
        await new Promise((resolve) => setTimeout(resolve, 1));
      }

      // Act
      const result = await handler({});

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(100);
      }
    });
  });

  describe('filter by issue_key', () => {
    it('should return filtered actions for specific issue', async () => {
      // Arrange: Create events for different issues
      const event1Id = await eventRepository.insertEvent({
        correlation_id: 'corr-1',
        tool_name: 'create_issue',
        issue_keys: ['TEST-123'],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
      });

      await eventRepository.insertEvent({
        correlation_id: 'corr-2',
        tool_name: 'create_issue',
        issue_keys: ['TEST-456'],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
      });

      // Act
      const result = await handler({
        filters: {
          issue_key: 'TEST-123',
        },
      });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
        expect(result.data.actions[0].action_id).toBe(event1Id);
        expect(result.data.actions[0].tool).toBe('create_issue');
      }
    });
  });

  describe('filter by time range', () => {
    it('should return filtered actions in time range', async () => {
      // Arrange: Create events at different times
      const from = new Date('2026-01-13T10:00:00Z');
      const to = new Date('2026-01-13T12:00:00Z');

      // Insert event in range (using direct SQL to control timestamp)
      const event1Result = await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING event_id`,
        [
          'corr-1',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T11:00:00Z'),
        ]
      );
      const event1Id = event1Result.rows[0].event_id;

      // Insert event before range
      await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          'corr-2',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T09:00:00Z'),
        ]
      );

      // Insert event after range
      await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          'corr-3',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T13:00:00Z'),
        ]
      );

      // Act
      const result = await handler({
        filters: {
          from: from.toISOString(),
          to: to.toISOString(),
        },
      });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
        expect(result.data.actions[0].action_id).toBe(event1Id);
      }
    });

    it('should return actions in reverse chronological order', async () => {
      // Arrange: Create events at different times
      const event1Result = await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING event_id`,
        [
          'corr-1',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T12:00:00Z'),
        ]
      );
      const event1Id = event1Result.rows[0].event_id;

      const event2Result = await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING event_id`,
        [
          'corr-2',
          'transition_issue',
          ['TEST-123'],
          'UPDATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T11:00:00Z'),
        ]
      );
      const event2Id = event2Result.rows[0].event_id;

      const event3Result = await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING event_id`,
        [
          'corr-3',
          'delete_issue',
          ['TEST-123'],
          'DELETE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T10:00:00Z'),
        ]
      );
      const event3Id = event3Result.rows[0].event_id;

      // Act
      const result = await handler({
        filters: {
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T12:00:00Z',
        },
      });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(3);
        // Verify reverse chronological order (most recent first)
        expect(result.data.actions[0].action_id).toBe(event1Id);
        expect(result.data.actions[1].action_id).toBe(event2Id);
        expect(result.data.actions[2].action_id).toBe(event3Id);
      }
    });
  });

  describe('filter by all parameters', () => {
    it('should return filtered actions with all filters applied', async () => {
      // Arrange: Create events for different issues and times
      const event1Result = await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING event_id`,
        [
          'corr-1',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T11:00:00Z'),
        ]
      );
      const event1Id = event1Result.rows[0].event_id;

      // Event for different issue (should be filtered out)
      await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          'corr-2',
          'create_issue',
          ['TEST-456'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T11:00:00Z'),
        ]
      );

      // Event outside time range (should be filtered out)
      await pool.query(
        `INSERT INTO event_store (correlation_id, tool_name, issue_keys, operation, before_state, after_state, status, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          'corr-3',
          'create_issue',
          ['TEST-123'],
          'CREATE',
          {},
          {},
          'SUCCESS',
          new Date('2026-01-13T09:00:00Z'),
        ]
      );

      // Act
      const result = await handler({
        filters: {
          issue_key: 'TEST-123',
          from: '2026-01-13T10:00:00Z',
          to: '2026-01-13T12:00:00Z',
        },
      });

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actions).toHaveLength(1);
        expect(result.data.actions[0].action_id).toBe(event1Id);
      }
    });
  });
});
