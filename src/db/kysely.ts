import { Kysely, PostgresDialect } from 'kysely';
import { logger } from '../utils/logger.js';
import { getConnectionPool } from './connection.js';
import type { Database } from './schema/index.js';

/**
 * Kysely database instance
 * Initialized on module load and reused across the application
 */
let kyselyInstance: Kysely<Database> | null = null;

/**
 * Get the Kysely database instance
 * 
 * The Kysely instance is initialized on first call and reused for subsequent calls.
 * This ensures a single database connection pool is shared across the application.
 * 
 * Kysely provides compile-time type safety for all database queries based on the
 * schema definitions in `src/db/schema/`.
 * 
 * @returns Typed Kysely database instance
 * @throws Error if database connection pool is not available
 */
export function getDatabase(): Kysely<Database> {
  if (kyselyInstance) {
    return kyselyInstance;
  }

  try {
    // Get the PostgreSQL connection pool
    const pool = getConnectionPool();

    // Create Kysely instance with PostgreSQL dialect
    kyselyInstance = new Kysely<Database>({
      dialect: new PostgresDialect({
        pool,
      }),
    });

    logger.info({ msg: 'Kysely database instance initialized' });

    return kyselyInstance;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({
      msg: 'Failed to initialize Kysely database instance',
      error: errorMessage,
    });
    throw new Error(`Failed to initialize database query builder: ${errorMessage}`);
  }
}

/**
 * Close the Kysely database instance
 * 
 * This closes the underlying connection pool. Should be called during
 * application shutdown. The connection pool will handle closing all connections.
 * 
 * @returns Promise that resolves when the instance is closed
 */
export async function closeDatabase(): Promise<void> {
  if (!kyselyInstance) {
    return;
  }

  try {
    await kyselyInstance.destroy();
    kyselyInstance = null;
    logger.info({ msg: 'Kysely database instance closed' });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    
    // If pool was already closed (common in test teardown), log warning instead of throwing
    if (errorMessage.includes('Called end on pool more than once') || 
        errorMessage.includes('already been ended')) {
      logger.warn({
        msg: 'Kysely database instance pool was already closed',
        error: errorMessage,
      });
      kyselyInstance = null; // Clear reference even if already closed
      return; // Don't throw - this is expected in some cleanup scenarios
    }
    
    logger.error({
      msg: 'Error closing Kysely database instance',
      error: errorMessage,
    });
    throw new Error(`Failed to close database query builder: ${errorMessage}`);
  }
}
