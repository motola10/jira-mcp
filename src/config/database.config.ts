import { logger } from '../utils/logger.js';

/**
 * Database configuration interface
 */
export interface DatabaseConfig {
  /** PostgreSQL connection string (e.g., postgresql://user:password@host:port/database) */
  connectionString: string;
  /** Minimum number of connections in pool (default: 2) */
  poolMin: number;
  /** Maximum number of connections in pool (default: 10) */
  poolMax: number;
  /** Time before idle connection is closed in milliseconds (default: 30000) */
  poolIdleTimeout: number;
}

/**
 * Load and validate database configuration from environment variables
 * 
 * Required environment variables:
 * - DATABASE_URL: PostgreSQL connection string (e.g., postgresql://user:password@host:port/database)
 * 
 * Optional environment variables:
 * - DB_POOL_MIN: Minimum number of connections in pool (default: 2)
 * - DB_POOL_MAX: Maximum number of connections in pool (default: 10)
 * - DB_POOL_IDLE_TIMEOUT: Time before idle connection is closed in milliseconds (default: 30000)
 * 
 * @returns DatabaseConfig object with validated configuration
 * @throws Error if configuration is invalid or missing required values
 */
export function loadDatabaseConfig(): DatabaseConfig {
  const connectionString = process.env.DATABASE_URL;
  const poolMin = process.env.DB_POOL_MIN;
  const poolMax = process.env.DB_POOL_MAX;
  const poolIdleTimeout = process.env.DB_POOL_IDLE_TIMEOUT;

  // Validate required configuration values are present
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // Validate connection string format
  validateConnectionString(connectionString);

  // Parse optional pool configuration with defaults
  const config: DatabaseConfig = {
    connectionString: connectionString.trim(),
    poolMin: poolMin ? parseInt(poolMin, 10) : 2,
    poolMax: poolMax ? parseInt(poolMax, 10) : 10,
    poolIdleTimeout: poolIdleTimeout ? parseInt(poolIdleTimeout, 10) : 30000,
  };

  // Validate pool configuration values
  if (isNaN(config.poolMin) || config.poolMin < 1) {
    throw new Error('DB_POOL_MIN must be a positive integer');
  }

  if (isNaN(config.poolMax) || config.poolMax < 1) {
    throw new Error('DB_POOL_MAX must be a positive integer');
  }

  if (config.poolMin > config.poolMax) {
    throw new Error('DB_POOL_MIN cannot be greater than DB_POOL_MAX');
  }

  if (isNaN(config.poolIdleTimeout) || config.poolIdleTimeout < 0) {
    throw new Error('DB_POOL_IDLE_TIMEOUT must be a non-negative integer');
  }

  logger.info({
    msg: 'Database configuration loaded successfully',
    poolMin: config.poolMin,
    poolMax: config.poolMax,
    poolIdleTimeout: config.poolIdleTimeout,
  });

  return config;
}

/**
 * Validate PostgreSQL connection string format
 * 
 * Rules:
 * - Must be a valid PostgreSQL connection string
 * - Format: postgresql://user:password@host:port/database
 * 
 * @param connectionString - Connection string to validate
 * @throws Error if connection string format is invalid
 */
function validateConnectionString(connectionString: string): void {
  let url: URL;

  try {
    url = new URL(connectionString);
  } catch (error) {
    throw new Error(`DATABASE_URL must be a valid URL: ${connectionString}`);
  }

  // Validate PostgreSQL protocol
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(`DATABASE_URL must use postgresql:// or postgres:// protocol: ${connectionString}`);
  }

  // Validate required components
  if (!url.hostname) {
    throw new Error(`DATABASE_URL must include hostname: ${connectionString}`);
  }

  if (!url.pathname || url.pathname === '/') {
    throw new Error(`DATABASE_URL must include database name: ${connectionString}`);
  }
}
