import { logger } from '@/utils/logger.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { EpicLinker } from './epic-linker.js';
import type { JiraApiError } from '@/jira/client/types.js';

/**
 * Classic Epic Linker
 * 
 * Implements epic linking for Classic Jira projects using Epic Link custom field.
 * Uses the existing `discoverEpicLinkField()` method to find the Epic Link field ID.
 */
export class ClassicEpicLinker implements EpicLinker {
  private readonly jiraClient: JiraClient;
  private readonly fieldNormalizer: FieldNormalizer;

  /**
   * Initialize Classic Epic Linker
   * 
   * @param jiraClient - JiraClient instance for API calls
   * @param fieldNormalizer - FieldNormalizer instance for field discovery
   */
  constructor(jiraClient: JiraClient, fieldNormalizer: FieldNormalizer) {
    this.jiraClient = jiraClient;
    this.fieldNormalizer = fieldNormalizer;
  }

  /**
   * Link a story to an epic using Epic Link custom field
   * 
   * @param storyKey - Story issue key
   * @param epicKey - Epic issue key
   * @param projectKey - Project key
   */
  async linkStoryToEpic(storyKey: string, epicKey: string, projectKey: string): Promise<void> {
    logger.debug({
      msg: 'Linking story to epic (Classic project)',
      storyKey,
      epicKey,
      projectKey,
    });

    try {
      // Discover Epic Link field ID
      const epicLinkFieldId = await this.fieldNormalizer.discoverEpicLinkField(projectKey);

      // Update issue with epic link
      await this.jiraClient.request('PUT', `issue/${storyKey}`, {
        fields: {
          [epicLinkFieldId]: epicKey,
        },
      });

      logger.info({
        msg: 'Story linked to epic (Classic project)',
        storyKey,
        epicKey,
        epicLinkFieldId,
        projectKey,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to link story to epic (Classic project)',
        storyKey,
        epicKey,
        projectKey,
        error: errorMessage,
      });

      // Handle Jira API errors
      if (error && typeof error === 'object' && 'statusCode' in error) {
        const apiError = error as JiraApiError;
        if (apiError.statusCode === 400) {
          throw new Error(
            `Epic Link field not found for Classic project '${projectKey}'. This may indicate a Next-Gen project. Please verify project type.`
          );
        }
      }

      throw error;
    }
  }

  /**
   * Remove epic link from a story using Epic Link custom field
   * 
   * @param storyKey - Story issue key
   * @param projectKey - Project key
   */
  async removeEpicLink(storyKey: string, projectKey: string): Promise<void> {
    logger.debug({
      msg: 'Removing epic link from story (Classic project)',
      storyKey,
      projectKey,
    });

    try {
      // Discover Epic Link field ID
      const epicLinkFieldId = await this.fieldNormalizer.discoverEpicLinkField(projectKey);

      // Update issue to remove epic link
      await this.jiraClient.request('PUT', `issue/${storyKey}`, {
        fields: {
          [epicLinkFieldId]: null,
        },
      });

      logger.info({
        msg: 'Epic link removed from story (Classic project)',
        storyKey,
        epicLinkFieldId,
        projectKey,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to remove epic link from story (Classic project)',
        storyKey,
        projectKey,
        error: errorMessage,
      });
      throw error;
    }
  }

  /**
   * Get epic link field ID for Classic projects
   * 
   * @param projectKey - Project key
   * @returns Promise resolving to Epic Link field ID
   */
  async getEpicLinkField(projectKey: string): Promise<string> {
    return await this.fieldNormalizer.discoverEpicLinkField(projectKey);
  }

  /**
   * Prepare fields object for epic linking during issue creation
   * 
   * @param fields - Fields object to modify
   * @param epicKey - Epic issue key
   * @param projectKey - Project key
   */
  async prepareEpicLinkFields(
    fields: Record<string, unknown>,
    epicKey: string,
    projectKey: string
  ): Promise<void> {
    const epicLinkFieldId = await this.fieldNormalizer.discoverEpicLinkField(projectKey);
    fields[epicLinkFieldId] = epicKey;
  }
}
