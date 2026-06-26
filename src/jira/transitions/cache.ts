import type { Transition, TransitionCacheKey } from './types.js';

/**
 * Transition Cache
 * 
 * In-memory cache for Jira transition mappings (available transitions per issue type and workflow state).
 * Cache key strategy: `{issueType}:{currentStatus}` (e.g., "Story:To Do")
 */
export class TransitionCache {
  private readonly cache: Map<TransitionCacheKey, Transition[]> = new Map();

  /**
   * Get transitions from cache
   * 
   * @param issueType - Issue type (e.g., "Story", "Bug")
   * @param currentStatus - Current workflow status (e.g., "To Do", "In Progress")
   * @returns Array of transitions if found, null otherwise
   */
  getTransitions(issueType: string, currentStatus: string): Transition[] | null {
    const cacheKey = this.getCacheKey(issueType, currentStatus);
    const transitions = this.cache.get(cacheKey);
    return transitions ?? null;
  }

  /**
   * Set transitions in cache
   * 
   * @param issueType - Issue type (e.g., "Story", "Bug")
   * @param currentStatus - Current workflow status (e.g., "To Do", "In Progress")
   * @param transitions - Array of transitions to cache
   */
  setTransitions(issueType: string, currentStatus: string, transitions: Transition[]): void {
    const cacheKey = this.getCacheKey(issueType, currentStatus);
    this.cache.set(cacheKey, transitions);
  }

  /**
   * Clear all cached transitions
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache key for issue type and current status
   * 
   * @param issueType - Issue type
   * @param currentStatus - Current workflow status
   * @returns Cache key string (format: "{issueType}:{currentStatus}")
   */
  getCacheKey(issueType: string, currentStatus: string): TransitionCacheKey {
    return `${issueType}:${currentStatus}`;
  }

  /**
   * Get all cached transitions (for debugging/testing)
   * 
   * @returns Map of cache keys to transition arrays
   */
  getAllCachedTransitions(): Map<TransitionCacheKey, Transition[]> {
    return new Map(this.cache);
  }

  /**
   * Check if cache has transitions for a specific issue type and status
   * 
   * @param issueType - Issue type
   * @param currentStatus - Current workflow status
   * @returns True if transitions exist in cache
   */
  hasTransitions(issueType: string, currentStatus: string): boolean {
    const cacheKey = this.getCacheKey(issueType, currentStatus);
    return this.cache.has(cacheKey);
  }
}
