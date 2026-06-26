import { logger } from '@/utils/logger.js';
import { JiraClient } from '@/jira/client/client.js';
import type { ProjectType, JiraProjectResponse } from './types.js';

/**
 * Project Type Detector
 * 
 * Detects whether a Jira project is Classic or Next-Gen.
 * Caches results per project key for performance.
 * 
 * Detection method:
 * - Queries `/rest/api/3/project/{projectKey}` endpoint
 * - Checks `style` field: "next-gen" = Next-Gen, otherwise Classic
 * - Caches result per project key in memory
 * - Defaults to "classic" if detection fails (backward compatibility)
 */
export class ProjectTypeDetector {
  private readonly jiraClient: JiraClient;
  private readonly cache: Map<string, ProjectType> = new Map();

  /**
   * Initialize Project Type Detector
   * 
   * @param jiraClient - JiraClient instance for API calls
   */
  constructor(jiraClient: JiraClient) {
    this.jiraClient = jiraClient;
  }

  /**
   * Detect project type (Classic vs Next-Gen)
   * 
   * @param projectKey - Jira project key (e.g., "SCRUM", "BMAD")
   * @returns Promise resolving to "classic" or "next-gen"
   */
  async detectProjectType(projectKey: string): Promise<ProjectType> {
    // Check cache first
    const cached = this.getCachedProjectType(projectKey);
    if (cached) {
      logger.debug({
        msg: 'Project type found in cache',
        projectKey,
        projectType: cached,
      });
      return cached;
    }

    logger.debug({
      msg: 'Detecting project type',
      projectKey,
    });

    try {
      // Query Jira API for project information
      const project = await this.jiraClient.request<JiraProjectResponse>(
        'GET',
        `project/${projectKey}`
      );

      // Determine project type based on style field
      const projectType: ProjectType = project.style === 'next-gen' ? 'next-gen' : 'classic';

      // Cache result
      this.cacheProjectType(projectKey, projectType);

      logger.info({
        msg: 'Project type detected',
        projectKey,
        projectType,
        style: project.style,
      });

      return projectType;
    } catch (error) {
      // Default to classic for backward compatibility
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.warn({
        msg: 'Failed to detect project type, defaulting to Classic',
        projectKey,
        error: errorMessage,
      });

      // Cache default value to avoid repeated failed API calls
      this.cacheProjectType(projectKey, 'classic');
      return 'classic';
    }
  }

  /**
   * Get cached project type (if available)
   * 
   * @param projectKey - Jira project key
   * @returns Cached project type or null if not cached
   */
  getCachedProjectType(projectKey: string): ProjectType | null {
    return this.cache.get(projectKey) ?? null;
  }

  /**
   * Cache project type for a project key
   * 
   * @param projectKey - Jira project key
   * @param projectType - Project type to cache
   */
  private cacheProjectType(projectKey: string, projectType: ProjectType): void {
    this.cache.set(projectKey, projectType);
  }

  /**
   * Clear cache for a specific project key
   * 
   * @param projectKey - Jira project key to clear from cache
   */
  clearCache(projectKey?: string): void {
    if (projectKey) {
      this.cache.delete(projectKey);
      logger.debug({
        msg: 'Cleared project type cache',
        projectKey,
      });
    } else {
      this.cache.clear();
      logger.debug({
        msg: 'Cleared all project type cache',
      });
    }
  }
}
