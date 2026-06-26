import { logger } from '../../utils/logger.js';
import { JiraClient } from '../client/client.js';
import { TransitionCache } from './cache.js';
import { Transition, TransitionMapperError } from './types.js';

/**
 * Jira API Transitions Response Type
 * 
 * Represents the response from GET /rest/api/3/issue/{issueKey}/transitions
 */
interface JiraTransitionsResponse {
  transitions: Array<{
    id: string;
    name: string;
    to: {
      id: string;
      name: string;
    };
  }>;
}

/**
 * Jira API Issue Response Type (minimal fields needed)
 * 
 * Represents the minimal issue fields needed to extract issue type and current status
 */
interface JiraIssueResponse {
  fields: {
    issuetype: {
      id: string;
      name: string;
    };
    status: {
      id: string;
      name: string;
    };
  };
}

/**
 * Transition Mapper
 * 
 * Maps human-readable status names (e.g., "In Progress") to Jira transition IDs (e.g., 21).
 * Validates transition legality from current issue state.
 * Caches transitions per issue type and workflow state.
 */
export class TransitionMapper {
  private readonly cache: TransitionCache;
  private readonly client: JiraClient;

  /**
   * Initialize Transition Mapper with Jira Client
   * 
   * @param client - JiraClient instance for API calls
   */
  constructor(client: JiraClient) {
    this.cache = new TransitionCache();
    this.client = client;
  }

  /**
   * Get available transitions for an issue
   * 
   * Queries Jira API to get available transitions for the issue's current state.
   * 
   * @param issueKey - Issue key (e.g., "PROJ-123")
   * @returns Promise resolving to array of available transitions
   * @throws TransitionMapperError if API call fails
   */
  async getAvailableTransitions(issueKey: string): Promise<Transition[]> {
    logger.debug({
      msg: 'Getting available transitions for issue',
      issueKey,
    });

    try {
      const response = await this.client.request<JiraTransitionsResponse>(
        'GET',
        `issue/${issueKey}/transitions`
      );

      // Transform API response to Transition format (id is string in API, convert to number)
      const transitions: Transition[] = response.transitions.map((t) => ({
        id: parseInt(t.id, 10),
        name: t.name,
        to: {
          id: t.to.id,
          name: t.to.name,
        },
      }));

      logger.debug({
        msg: 'Retrieved available transitions for issue',
        issueKey,
        transitionCount: transitions.length,
      });

      return transitions;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to get available transitions',
        issueKey,
        error: errorMessage,
      });

      throw new TransitionMapperError(
        `Unable to retrieve transitions for issue '${issueKey}': ${errorMessage}`,
        issueKey
      );
    }
  }

  /**
   * Resolve target status name to transition ID
   * 
   * Maps human-readable status name to Jira transition ID.
   * Checks cache first, queries API if cache miss.
   * Handles ambiguous status names (multiple transitions to same status).
   * 
   * @param issueKey - Issue key (e.g., "PROJ-123")
   * @param targetStatus - Target status name (e.g., "In Progress")
   * @returns Promise resolving to transition ID
   * @throws TransitionMapperError if status not found or ambiguous
   */
  async resolveTransition(issueKey: string, targetStatus: string): Promise<number> {
    logger.debug({
      msg: 'Resolving transition for target status',
      issueKey,
      targetStatus,
    });

    // Get issue details to extract issue type and current status
    let issueType: string;
    let currentStatus: string;

    try {
      const issue = await this.client.request<JiraIssueResponse>(
        'GET',
        `issue/${issueKey}?fields=issuetype,status`
      );
      issueType = issue.fields.issuetype.name;
      currentStatus = issue.fields.status.name;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to get issue details',
        issueKey,
        error: errorMessage,
      });
      throw new TransitionMapperError(
        `Unable to retrieve issue '${issueKey}': ${errorMessage}`,
        issueKey,
        targetStatus
      );
    }

    // Check cache first
    let transitions = this.cache.getTransitions(issueType, currentStatus);

    // If cache miss, query API and cache the result
    if (!transitions) {
      logger.debug({
        msg: 'Cache miss, querying API for transitions',
        issueKey,
        issueType,
        currentStatus,
      });

      transitions = await this.getAvailableTransitions(issueKey);
      this.cache.setTransitions(issueType, currentStatus, transitions);
    }

    // Match target status name to transition's to.name field
    const matchingTransitions = transitions.filter(
      (t) => t.to.name.toLowerCase() === targetStatus.toLowerCase()
    );

    // Handle ambiguous status names (multiple transitions to same status)
    if (matchingTransitions.length > 1) {
      const transitionIds = matchingTransitions.map((t) => t.id).join(', ');
      const errorMessage = `Multiple transitions to '${targetStatus}' available. Please specify transition ID: [${transitionIds}]`;
      logger.warn({
        msg: 'Ambiguous transition resolution',
        issueKey,
        targetStatus,
        transitionIds: matchingTransitions.map((t) => t.id),
      });
      throw new TransitionMapperError(
        errorMessage,
        issueKey,
        targetStatus,
        currentStatus
      );
    }

    // Handle invalid status name (no matches)
    if (matchingTransitions.length === 0) {
      const availableStatuses = transitions
        .map((t) => t.to.name)
        .filter((name, index, self) => self.indexOf(name) === index) // Unique statuses
        .join(', ');
      const errorMessage = `Status '${targetStatus}' is not available from current state '${currentStatus}'. Available statuses: ${availableStatuses}`;
      logger.warn({
        msg: 'Invalid status name for transition',
        issueKey,
        targetStatus,
        currentStatus,
        availableStatuses: transitions.map((t) => t.to.name),
      });
      throw new TransitionMapperError(
        errorMessage,
        issueKey,
        targetStatus,
        currentStatus
      );
    }

    // Return transition ID if unique match found
    const transitionId = matchingTransitions[0].id;
    logger.debug({
      msg: 'Successfully resolved transition',
      issueKey,
      targetStatus,
      transitionId,
    });

    return transitionId;
  }

  /**
   * Validate that a transition is legal from the current issue state
   * 
   * Checks if the transition ID exists in the available transitions for the issue.
   * 
   * @param issueKey - Issue key (e.g., "PROJ-123")
   * @param transitionId - Transition ID to validate
   * @returns Promise resolving to true if legal, false if not legal
   * @throws TransitionMapperError if unable to retrieve transitions
   */
  async validateTransition(issueKey: string, transitionId: number): Promise<boolean> {
    logger.debug({
      msg: 'Validating transition legality',
      issueKey,
      transitionId,
    });

    try {
      const transitions = await this.getAvailableTransitions(issueKey);
      const isValid = transitions.some((t) => t.id === transitionId);

      logger.debug({
        msg: 'Transition validation result',
        issueKey,
        transitionId,
        isValid,
      });

      return isValid;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to validate transition',
        issueKey,
        transitionId,
        error: errorMessage,
      });
      throw new TransitionMapperError(
        `Unable to validate transition for issue '${issueKey}': ${errorMessage}`,
        issueKey
      );
    }
  }
}
