import { logger } from '@/utils/logger.js';
import type { ToolResult } from '@/types/mcp.js';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

/**
 * Health Check Tool Result
 */
export type HealthCheckResult = {
  status: 'healthy' | 'unhealthy';
  version: string;
  uptime: number; // Server uptime in seconds
  timestamp: string; // ISO 8601 timestamp
  server_info?: {
    node_version?: string;
    platform?: string;
  };
};

/**
 * Get server version from package.json
 * 
 * Reads package.json from the project root to get the version.
 * Falls back to process.env.npm_package_version if available.
 * 
 * @returns Server version string
 */
function getServerVersion(): string {
  try {
    // Get the directory of the current file
    const currentDir = dirname(fileURLToPath(import.meta.url));
    // Navigate to project root (src/mcp/tools -> src -> project root)
    const projectRoot = join(currentDir, '../../..');
    const packageJsonPath = join(projectRoot, 'package.json');

    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as { version?: string };
    return packageJson.version ?? '0.0.0';
  } catch (error) {
    // Fallback to environment variable or default
    return process.env.npm_package_version ?? '0.0.0';
  }
}

/**
 * Health Check Tool Handler
 * 
 * Returns server health status, version, uptime, and basic server information.
 * This tool accepts no input parameters and always returns a healthy status
 * (unless an error occurs during execution).
 * 
 * @param _input - Tool input (empty object, no parameters required)
 * @returns ToolResult with health check information
 */
export async function healthCheck(_input: unknown): Promise<ToolResult> {
  const startTime = Date.now();
  await Promise.resolve();

  try {
    // Get server information
    const version = getServerVersion();
    const uptime = Math.floor(process.uptime());
    const timestamp = new Date().toISOString();
    
    const result: HealthCheckResult = {
      status: 'healthy',
      version,
      uptime,
      timestamp,
      server_info: {
        node_version: process.version,
        platform: process.platform,
      },
    };

    const executionTime = Date.now() - startTime;

    // Log tool execution at info level (health checks are important operational metrics)
    logger.info({
      msg: 'Health check tool executed',
      toolName: 'health_check',
      executionTime,
      status: result.status,
    });

    return {
      success: true,
      data: result,
    };
  } catch (error) {
    const executionTime = Date.now() - startTime;

    // Log error at error level
    logger.error({
      msg: 'Health check tool execution failed',
      toolName: 'health_check',
      executionTime,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });

    return {
      success: false,
      error: {
        code: 'HEALTH_CHECK_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error during health check',
      },
    };
  }
}


