import type { FieldMapping } from './types.js';

/**
 * Field Mapping Cache
 * 
 * In-memory cache for Jira field mappings (human-readable names to field IDs).
 * Supports both global and project-specific field mappings.
 * Cache key strategy: `{field_name}:{project_key}` or `{field_name}:global`
 */
export class FieldCache {
  private readonly cache: Map<string, FieldMapping> = new Map();

  /**
   * Get field ID from cache
   * 
   * @param fieldName - Human-readable field name (e.g., "priority", "sprint")
   * @param projectKey - Optional project key for project-specific fields
   * @returns Field ID if found, null otherwise
   */
  getFieldId(fieldName: string, projectKey?: string): string | null {
    const cacheKey = this.getCacheKey(fieldName, projectKey);
    const mapping = this.cache.get(cacheKey);
    return mapping?.field_id ?? null;
  }

  /**
   * Set field mapping in cache
   * 
   * @param mapping - Field mapping to store
   */
  setFieldMapping(mapping: FieldMapping): void {
    const cacheKey = this.getCacheKey(mapping.field_name, mapping.project_key);
    this.cache.set(cacheKey, mapping);
  }

  /**
   * Clear all cached field mappings
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache key for field name and project key
   * 
   * @param fieldName - Human-readable field name
   * @param projectKey - Optional project key
   * @returns Cache key string
   */
  private getCacheKey(fieldName: string, projectKey?: string): string {
    if (projectKey) {
      return `${fieldName}:${projectKey}`;
    }
    return `${fieldName}:global`;
  }

  /**
   * Get all cached field mappings (for debugging/testing)
   * 
   * @returns Array of all cached field mappings
   */
  getAllMappings(): FieldMapping[] {
    return Array.from(this.cache.values());
  }

  /**
   * Check if cache has a specific field mapping
   * 
   * @param fieldName - Human-readable field name
   * @param projectKey - Optional project key
   * @returns True if mapping exists in cache
   */
  hasMapping(fieldName: string, projectKey?: string): boolean {
    const cacheKey = this.getCacheKey(fieldName, projectKey);
    return this.cache.has(cacheKey);
  }
}
