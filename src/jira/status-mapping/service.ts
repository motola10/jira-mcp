/**
 * Status Mapping Service
 * 
 * Provides status-to-category mapping lookups with in-memory caching.
 * Supports project-specific mappings with fallback to global mappings.
 */

import { StatusCategory, type StatusMappingConfig } from './types.js';
import { logger } from '../../utils/logger.js';

/**
 * Status Mapping Service
 * 
 * Caches status mappings in memory for efficient lookups.
 * Supports project-specific mappings with fallback to global mappings.
 */
export class StatusMappingService {
  /**
   * Cache structure: Map<projectKey | 'global', Map<statusName, category>>
   * 
   * - Project-specific mappings: key is project key (e.g., "BMAD")
   * - Global mappings: key is 'global'
   */
  private readonly cache: Map<string, Map<string, StatusCategory>> = new Map();

  /**
   * Creates a new StatusMappingService instance
   * 
   * @param mappings - Status mapping configuration loaded from YAML file
   */
  constructor(mappings: StatusMappingConfig) {
    this.initializeCache(mappings);
  }

  /**
   * Initializes the in-memory cache from configuration
   * 
   * @param mappings - Status mapping configuration
   */
  private initializeCache(mappings: StatusMappingConfig): void {
    // Clear existing cache
    this.cache.clear();

    // Process each mapping
    for (const mapping of mappings) {
      const cacheKey = mapping.project_key ?? 'global';
      const statusName = mapping.status_name;
      const category = mapping.category;

      // Get or create project/global map
      let projectMap = this.cache.get(cacheKey);
      if (!projectMap) {
        projectMap = new Map<string, StatusCategory>();
        this.cache.set(cacheKey, projectMap);
      }

      // Store mapping (project-specific mappings override global if same status_name)
      projectMap.set(statusName, category);
    }

    // Log cache statistics
    const projectKeys = Array.from(this.cache.keys()).filter((key) => key !== 'global');
    const globalCount = this.cache.get('global')?.size ?? 0;
    const projectSpecificCount = projectKeys.reduce(
      (sum, key) => sum + (this.cache.get(key)?.size ?? 0),
      0
    );

    logger.info({
      msg: 'Status mapping cache initialized',
      totalMappings: mappings.length,
      globalMappings: globalCount,
      projectSpecificMappings: projectSpecificCount,
      projectsConfigured: projectKeys.length,
      projectKeys: projectKeys.length > 0 ? projectKeys : undefined,
    });
  }

  /**
   * Gets the category for a given project and status
   * 
   * Lookup precedence:
   * 1. Project-specific mapping (if projectKey provided)
   * 2. Global mapping (fallback)
   * 3. Default to blocked_or_pending (if unmapped, logs warning)
   * 
   * @param projectKey - Optional Jira project key. If provided, looks up project-specific mapping first.
   * @param statusName - Jira status name (e.g., "To Do", "In Progress", "Blocked")
   * @returns Status category (not_started, in_progress, blocked_or_pending)
   */
  getCategory(projectKey: string | null, statusName: string): StatusCategory {
    // Normalize status name (trim whitespace)
    const normalizedStatusName = statusName.trim();

    // Try project-specific mapping first (if projectKey provided)
    if (projectKey) {
      const normalizedProjectKey = projectKey.trim();
      const projectMap = this.cache.get(normalizedProjectKey);
      if (projectMap) {
        const category = projectMap.get(normalizedStatusName);
        if (category !== undefined) {
          return category;
        }
      }
    }

    // Fallback to global mapping
    const globalMap = this.cache.get('global');
    if (globalMap) {
      const category = globalMap.get(normalizedStatusName);
      if (category !== undefined) {
        return category;
      }
    }

    // Unmapped status - default to blocked_or_pending and log warning
    logger.warn({
      msg: 'Unmapped status encountered, defaulting to blocked_or_pending',
      projectKey: projectKey ?? null,
      statusName: normalizedStatusName,
    });

    return StatusCategory.BLOCKED_OR_PENDING;
  }
}
