import pkg from 'pg';
const { Pool } = pkg;
import type { PoolConfig } from 'pg';
import { logger } from '../utils/logger.js';
import { loadDatabaseConfig } from '../config/database.config.js';

/**
 * PostgreSQL connection pool instance
 * Initialized on module load and reused across the application
 */
let connectionPool: InstanceType<typeof Pool> | null = null;

/**
 * Get the PostgreSQL connection pool instance
 * 
 * The connection pool is initialized on first call and reused for subsequent calls.
 * This ensures a single connection pool is shared across the application.
 * 
 * @returns PostgreSQL connection pool instance
 * @throws Error if database configuration is invalid or connection pool initialization fails
 */
export function getConnectionPool(): InstanceType<typeof Pool> {
  if (connectionPool) {
    return connectionPool;
  }

  try {
    const config = loadDatabaseConfig();

    // Configure connection pool
    const poolConfig: PoolConfig = {
      connectionString: config.connectionString,
      min: config.poolMin,
      max: config.poolMax,
      idleTimeoutMillis: config.poolIdleTimeout,
      // Connection timeout: 5 seconds
      connectionTimeoutMillis: 5000,
    };

    // Create connection pool
    connectionPool = new Pool(poolConfig);

    // Handle pool errors
    connectionPool.on('error', (error) => {
      logger.error({
        msg: 'Unexpected error on idle database client',
        error: error.message,
        stack: error.stack,
      });
    });

    // Handle pool connection events
    connectionPool.on('connect', () => {
      logger.debug({ msg: 'New database connection established' });
    });

    connectionPool.on('remove', () => {
      logger.debug({ msg: 'Database connection removed from pool' });
    });

    logger.info({
      msg: 'Database connection pool initialized',
      poolMin: config.poolMin,
      poolMax: config.poolMax,
      idleTimeout: config.poolIdleTimeout,
    });

    return connectionPool;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({
      msg: 'Failed to initialize database connection pool',
      error: errorMessage,
    });
    throw new Error(`Database connection failed: ${errorMessage}`);
  }
}

/**
 * Check database connection health
 * 
 * Attempts to execute a simple query to verify database connectivity.
 * Used for startup validation and health checks.
 * 
 * @returns Promise that resolves to true if database is accessible, false otherwise
 */
export async function checkConnectionHealth(): Promise<boolean> {
  try {
    const pool = getConnectionPool();
    const client = await pool.connect();

    try {
      // Execute simple query to verify connectivity
      await client.query('SELECT 1');
      logger.debug({ msg: 'Database health check passed' });
      return true;
    } finally {
      // Always release the client back to the pool
      client.release();
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.warn({
      msg: 'Database health check failed',
      error: errorMessage,
    });
    return false;
  }
}

/**
 * Close the database connection pool gracefully
 * 
 * Closes all connections in the pool and prevents new connections.
 * Should be called during application shutdown.
 * 
 * @returns Promise that resolves when all connections are closed
 */
export async function closeConnectionPool(): Promise<void> {
  if (!connectionPool) {
    return;
  }

  try {
    await connectionPool.end();
    connectionPool = null;
    logger.info({ msg: 'Database connection pool closed' });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    
    // If pool was already closed (common in test teardown), log warning instead of throwing
    if (errorMessage.includes('Called end on pool more than once') || 
        errorMessage.includes('already been ended')) {
      logger.warn({
        msg: 'Database connection pool was already closed',
        error: errorMessage,
      });
      connectionPool = null; // Clear reference even if already closed
      return; // Don't throw - this is expected in some cleanup scenarios
    }
    
    logger.error({
      msg: 'Error closing database connection pool',
      error: errorMessage,
    });
    throw new Error(`Failed to close database connection pool: ${errorMessage}`);
  }
}
