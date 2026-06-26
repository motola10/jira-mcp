/**
 * Transition Types
 * 
 * Type definitions for Jira transition mapping system.
 * Supports human-readable status names (e.g., "In Progress") to Jira transition IDs (e.g., 21).
 */

/**
 * Transition Interface
 * 
 * Represents a Jira workflow transition from the API response.
 * Maps to the structure returned by GET /rest/api/3/issue/{issueKey}/transitions
 */
export interface Transition {
  /** Jira transition ID (e.g., 21) */
  id: number;
  /** Transition name (e.g., "Start Progress") */
  name: string;
  /** Target status information */
  to: {
    /** Target status ID (e.g., "3") */
    id: string;
    /** Target status name (e.g., "In Progress") */
    name: string;
  };
}

/**
 * Transition Mapper Error
 * 
 * Custom error class for transition mapping failures.
 * Provides human-readable error messages for invalid status names, ambiguous transitions, or illegal transitions.
 */
export class TransitionMapperError extends Error {
  constructor(
    message: string,
    public readonly issueKey?: string,
    public readonly targetStatus?: string,
    public readonly currentStatus?: string
  ) {
    super(message);
    this.name = 'TransitionMapperError';
    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, TransitionMapperError);
    }
  }
}

/**
 * Cache Key Type
 * 
 * Represents a cache key for transition mappings.
 * Cache key format: `{issueType}:{currentStatus}` (e.g., "Story:To Do")
 */
export type TransitionCacheKey = string;
