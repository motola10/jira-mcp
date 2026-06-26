import { logger } from '@/utils/logger.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { ProjectTypeDetector } from '@/jira/projects/project-type-detector.js';
import { ClassicEpicLinker } from './classic-epic-linker.js';
import { NextGenEpicLinker } from './nextgen-epic-linker.js';
import type { EpicLinker } from './epic-linker.js';

/**
 * Epic Linker Factory
 * 
 * Factory that returns the appropriate EpicLinker implementation
 * based on project type (Classic vs Next-Gen).
 * 
 * Caches linker instances per project type for performance.
 */
export class EpicLinkerFactory {
  private readonly jiraClient: JiraClient;
  private readonly fieldNormalizer: FieldNormalizer;
  private readonly projectTypeDetector: ProjectTypeDetector;
  private classicLinker: ClassicEpicLinker | null = null;
  private nextGenLinker: NextGenEpicLinker | null = null;

  /**
   * Initialize Epic Linker Factory
   * 
   * @param jiraClient - JiraClient instance for API calls
   * @param fieldNormalizer - FieldNormalizer instance for Classic epic linking
   */
  constructor(jiraClient: JiraClient, fieldNormalizer: FieldNormalizer) {
    this.jiraClient = jiraClient;
    this.fieldNormalizer = fieldNormalizer;
    this.projectTypeDetector = new ProjectTypeDetector(jiraClient);
  }

  /**
   * Get appropriate EpicLinker for a project
   * 
   * @param projectKey - Jira project key
   * @returns Promise resolving to appropriate EpicLinker implementation
   */
  async getEpicLinker(projectKey: string): Promise<EpicLinker> {
    // Detect project type
    const projectType = await this.projectTypeDetector.detectProjectType(projectKey);

    logger.debug({
      msg: 'Getting epic linker for project',
      projectKey,
      projectType,
    });

    // Return appropriate linker based on project type
    if (projectType === 'next-gen') {
      return this.getNextGenLinker();
    } else {
      return this.getClassicLinker();
    }
  }

  /**
   * Get Classic Epic Linker (cached instance)
   * 
   * @returns ClassicEpicLinker instance
   */
  private getClassicLinker(): ClassicEpicLinker {
    if (!this.classicLinker) {
      this.classicLinker = new ClassicEpicLinker(this.jiraClient, this.fieldNormalizer);
    }
    return this.classicLinker;
  }

  /**
   * Get Next-Gen Epic Linker (cached instance)
   * 
   * @returns NextGenEpicLinker instance
   */
  private getNextGenLinker(): NextGenEpicLinker {
    if (!this.nextGenLinker) {
      this.nextGenLinker = new NextGenEpicLinker(this.jiraClient);
    }
    return this.nextGenLinker;
  }
}
