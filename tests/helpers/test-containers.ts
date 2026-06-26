import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { Pool } from 'pg';
import { getConnectionPool, closeConnectionPool } from '@/db/connection.js';
import { getDatabase, closeDatabase } from '@/db/kysely.js';
import type { Database } from '@/db/schema/index.js';

/**
 * Test container configuration for PostgreSQL
 */
export interface TestContainerConfig {
  /** PostgreSQL database name */
  database: string;
  /** PostgreSQL username */
  username: string;
  /** PostgreSQL password */
  password: string;
  /** PostgreSQL image tag (default: postgres:15.5-alpine) */
  image?: string;
}

/**
 * Default test container configuration
 */
const DEFAULT_CONFIG: TestContainerConfig = {
  database: 'jira_mcp',
  username: 'jira_mcp_user',
  password: 'test_password',
  image: 'postgres:15.5-alpine',
};

/**
 * Test database setup result
 */
export interface TestDatabaseSetup {
  /** Started PostgreSQL container (null if using existing database) */
  container: StartedTestContainer | null;
  /** Database connection pool */
  pool: Pool;
  /** Database connection URL */
  databaseUrl: string;
  /** Kysely database instance */
  database: Database;
  /** Original DATABASE_URL environment variable (if set) */
  originalDatabaseUrl?: string;
}

/**
 * Sets up a PostgreSQL test container and initializes the database schema
 * 
 * @param config - Test container configuration (optional, uses defaults if not provided)
 * @returns Test database setup with container, pool, database URL, and Kysely instance
 * 
 * @example
 * ```typescript
 * const { container, pool, databaseUrl, database } = await setupTestDatabase();
 * // Use database for tests...
 * await teardownTestDatabase({ container, pool, originalDatabaseUrl });
 * ```
 */
export async function setupTestDatabase(
  config: Partial<TestContainerConfig> = {}
): Promise<TestDatabaseSetup> {
  const finalConfig = { ...DEFAULT_CONFIG, ...config };

  // Check if DATABASE_URL is already set (use existing database)
  const existingDatabaseUrl = process.env.DATABASE_URL;
  if (existingDatabaseUrl && !process.env.FORCE_TEST_CONTAINER) {
    // Use existing database connection
    const pool = new Pool({
      connectionString: existingDatabaseUrl,
    });

    // Create database schema (event_store and branch_mapping tables)
    await createDatabaseSchema(pool);

    // Initialize Kysely database instance
    const database = getDatabase();

    // Return setup without container (container will be null)
    return {
      container: null as any, // Type hack - container not needed for existing DB
      pool,
      databaseUrl: existingDatabaseUrl,
      database,
      originalDatabaseUrl: existingDatabaseUrl,
    };
  }

  // Start PostgreSQL container (original behavior)
  const container = await new GenericContainer(finalConfig.image!)
    .withEnvironment({
      POSTGRES_DB: finalConfig.database,
      POSTGRES_USER: finalConfig.username,
      POSTGRES_PASSWORD: finalConfig.password,
    })
    .withExposedPorts(5432)
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(5432);
  const databaseUrl = `postgresql://${finalConfig.username}:${finalConfig.password}@${host}:${port}/${finalConfig.database}`;

  // Save original DATABASE_URL
  const originalDatabaseUrl = process.env.DATABASE_URL;

  // Set DATABASE_URL for connection
  process.env.DATABASE_URL = databaseUrl;

  // Create connection pool for direct queries
  const pool = new Pool({
    connectionString: databaseUrl,
  });

  // Create database schema (event_store and branch_mapping tables)
  await createDatabaseSchema(pool);

  // Initialize Kysely database instance
  const database = getDatabase();

  return {
    container,
    pool,
    databaseUrl,
    database,
    originalDatabaseUrl,
  };
}

/**
 * Creates the database schema (tables, indexes, constraints)
 * 
 * @param pool - PostgreSQL connection pool
 */
async function createDatabaseSchema(pool: Pool): Promise<void> {
  // Create event_store table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_store (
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

  // Create indexes for event_store
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_correlation_id ON event_store(correlation_id)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_timestamp ON event_store(timestamp DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_issue_keys ON event_store USING GIN(issue_keys)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_status ON event_store(status)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_tool_name ON event_store(tool_name)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_original_event_id ON event_store(original_event_id) 
    WHERE original_event_id IS NOT NULL
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_status_timestamp ON event_store(status, timestamp DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_after_state ON event_store USING GIN(after_state)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_store_before_state ON event_store USING GIN(before_state)
  `);

  // Create branch_mapping table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS branch_mapping (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      issue_key VARCHAR(50) NOT NULL,
      repo VARCHAR(255) NOT NULL,
      branch VARCHAR(255) NOT NULL,
      timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
      CONSTRAINT branch_mapping_unique_branch UNIQUE (repo, branch),
      CONSTRAINT branch_mapping_issue_key_format CHECK (issue_key ~ '^[A-Z]+-[0-9]+$')
    )
  `);

  // Create indexes for branch_mapping
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_branch_mapping_issue_key ON branch_mapping(issue_key)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_branch_mapping_repo_branch ON branch_mapping(repo, branch)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_branch_mapping_timestamp ON branch_mapping(timestamp DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_branch_mapping_issue_timestamp ON branch_mapping(issue_key, timestamp DESC)
  `);
}

/**
 * Cleans up test database (truncates tables)
 * 
 * @param pool - PostgreSQL connection pool
 */
export async function cleanupTestDatabase(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE TABLE event_store CASCADE');
  await pool.query('TRUNCATE TABLE branch_mapping CASCADE');
}

/**
 * Tears down the test database and restores environment
 * 
 * @param setup - Test database setup from setupTestDatabase()
 * 
 * @example
 * ```typescript
 * const setup = await setupTestDatabase();
 * // Use database for tests...
 * await teardownTestDatabase(setup);
 * ```
 */
export async function teardownTestDatabase(
  setup: TestDatabaseSetup
): Promise<void> {
  await closeDatabase();
  await closeConnectionPool();
  await setup.pool.end();
  
  // Only stop container if it was created (not using existing database)
  if (setup.container) {
    await setup.container.stop();
  }

  // Restore original DATABASE_URL
  if (setup.originalDatabaseUrl) {
    process.env.DATABASE_URL = setup.originalDatabaseUrl;
  } else {
    delete process.env.DATABASE_URL;
  }
}
