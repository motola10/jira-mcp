import { logger } from '@/utils/logger.js';
import { JiraClient } from '@/jira/client/client.js';
import type { EpicLinker } from './epic-linker.js';
import type { JiraApiError } from '@/jira/client/types.js';

/**
 * Next-Gen Epic Linker
 * 
 * Implements epic linking for Next-Gen Jira projects using parent field.
 * Next-Gen projects use parent-child relationships instead of Epic Link custom field.
 */
export class NextGenEpicLinker implements EpicLinker {
  private readonly jiraClient: JiraClient;

  /**
   * Initialize Next-Gen Epic Linker
   * 
   * @param jiraClient - JiraClient instance for API calls
   */
  constructor(jiraClient: JiraClient) {
    this.jiraClient = jiraClient;
  }

  /**
   * Link a story to an epic using parent field
   * 
   * @param storyKey - Story issue key
   * @param epicKey - Epic issue key
   * @param projectKey - Project key
   */
  async linkStoryToEpic(storyKey: string, epicKey: string, projectKey: string): Promise<void> {
    logger.debug({
      msg: 'Linking story to epic (Next-Gen project)',
      storyKey,
      epicKey,
      projectKey,
    });

    try {
      // Update issue with parent field (epic is the parent)
      await this.jiraClient.request('PUT', `issue/${storyKey}`, {
        fields: {
          parent: {
            key: epicKey,
          },
        },
      });

      logger.info({
        msg: 'Story linked to epic (Next-Gen project)',
        storyKey,
        epicKey,
        projectKey,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to link story to epic (Next-Gen project)',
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
            `Failed to link story '${storyKey}' to epic '${epicKey}' in Next-Gen project. Error: ${errorMessage}`
          );
        }
      }

      throw error;
    }
  }

  /**
   * Remove epic link from a story using parent field
   * 
   * @param storyKey - Story issue key
   * @param projectKey - Project key
   */
  async removeEpicLink(storyKey: string, projectKey: string): Promise<void> {
    logger.debug({
      msg: 'Removing epic link from story (Next-Gen project)',
      storyKey,
      projectKey,
    });

    try {
      // Update issue to remove parent field (epic link)
      await this.jiraClient.request('PUT', `issue/${storyKey}`, {
        fields: {
          parent: null,
        },
      });

      logger.info({
        msg: 'Epic link removed from story (Next-Gen project)',
        storyKey,
        projectKey,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to remove epic link from story (Next-Gen project)',
        storyKey,
        projectKey,
        error: errorMessage,
      });
      throw error;
    }
  }

  /**
   * Get epic link field name for Next-Gen projects
   * 
   * @param _projectKey - Project key (not used for Next-Gen, but required by interface)
   * @returns Promise resolving to "parent" field name
   */
  async getEpicLinkField(_projectKey: string): Promise<string> {
    // Next-Gen projects always use "parent" field
    await Promise.resolve();
    return 'parent';
  }

  /**
   * Prepare fields object for epic linking during issue creation
   * 
   * @param fields - Fields object to modify
   * @param epicKey - Epic issue key
   * @param _projectKey - Project key (not used for Next-Gen, but required by interface)
   */
  async prepareEpicLinkFields(
    fields: Record<string, unknown>,
    epicKey: string,
    _projectKey: string
  ): Promise<void> {
    await Promise.resolve();
    // Next-Gen projects use parent field
    fields.parent = { key: epicKey };
  }
}
