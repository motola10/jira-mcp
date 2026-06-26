import pino from 'pino';

/**
 * Pino logger instance for structured JSON logging
 * 
 * Log levels:
 * - debug: Detailed execution flow, request/response details (development only)
 * - info: Normal operations, server startup, successful handshake
 * - warn: Recoverable errors, protocol warnings
 * - error: Unrecoverable errors, exceptions, failures
 */
// Create Pino logger that outputs to stderr (stdout is used for MCP JSON-RPC protocol)
// For MCP servers, logs must go to stderr to avoid interfering with protocol messages
export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? 'info',
    transport: process.env.NODE_ENV === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined,
  },
  process.stderr // Output destination: stderr for MCP servers
);

/**
 * Create a child logger with additional context
 * @param context - Additional context to include in all log entries
 * @returns Child logger instance
 */
export function createChildLogger(context: Record<string, unknown>): pino.Logger {
  return logger.child(context);
}


