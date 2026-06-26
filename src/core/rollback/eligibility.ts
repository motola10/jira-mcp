import { logger } from '@/utils/logger.js';
import type { Event } from '@/db/repositories/event-repository.js';
import type { JiraClient } from '@/jira/client/client.js';
import type { TransitionMapper } from '@/jira/transitions/mapper.js';

/**
 * Eligibility result interface
 */
export interface EligibilityResult {
  eligible: boolean;
  error?: string;
}

/**
 * Eligibility Validator
 * 
 * Validates rollback eligibility by checking issue existence, workflow constraints,
 * and user permissions.
 * 
 * Responsibilities:
 * - Check issue still exists via JiraClient.getIssue(issueKey)
 * - Check workflow allows reverse transition (for TRANSITION operations) via TransitionMapper.getAvailableTransitions()
 * - Check user permissions intact (verify Jira API returns 200, not 403)
 * - Return EligibilityResult with eligible flag and error message if not eligible
 */
export class EligibilityValidator {
  private jiraClient: JiraClient;
  private transitionMapper: TransitionMapper;

  constructor(jiraClient: JiraClient, transitionMapper: TransitionMapper) {
    this.jiraClient = jiraClient;
    this.transitionMapper = transitionMapper;
  }

  /**
   * Validate rollback eligibility for an event
   * 
   * Checks:
   * - Issue still exists (JiraClient.getIssue() returns 200, not 404)
   * - Workflow allows reverse transition (for TRANSITION operations) - TransitionMapper.getAvailableTransitions() must include reverse transition
   * - User permissions intact (JiraClient.getIssue() returns 200, not 403)
   * 
   * @param event - Event to validate eligibility for
   * @returns Promise that resolves to EligibilityResult with eligible flag and error message if not eligible
   */
  async validateEligibility(event: Event): Promise<EligibilityResult> {
    try {
      // Check if event has issue keys
      if (!event.issue_keys || event.issue_keys.length === 0) {
        return {
          eligible: false,
          error: 'Event has no issue keys. Cannot validate rollback eligibility.',
        };
      }

      const issueKey = event.issue_keys[0];

      // Check issue still exists via JiraClient.getIssue(issueKey)
      try {
        await this.jiraClient.request('GET', `issue/${issueKey}?fields=status`);
        // If we get here, issue exists and permissions are intact (200 response)
      } catch (error) {
        // Check if error is 404 (issue not found) or 403 (permission denied)
        if (error && typeof error === 'object' && 'statusCode' in error) {
          const apiError = error as { statusCode: number; message?: string };
          if (apiError.statusCode === 404) {
            return {
              eligible: false,
              error: `Issue '${issueKey}' no longer exists. Cannot rollback action on deleted issue.`,
            };
          }
          if (apiError.statusCode === 403) {
            return {
              eligible: false,
              error: `Permission denied for issue '${issueKey}'. User permissions may have changed.`,
            };
          }
        }
        // Other errors - log and return generic error
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.warn({
          msg: 'Unexpected error checking issue existence',
          issueKey,
          error: errorMessage,
        });
        return {
          eligible: false,
          error: `Unable to verify issue '${issueKey}' exists: ${errorMessage}`,
        };
      }

      // For TRANSITION operations, check workflow allows reverse transition
      if (event.operation === 'TRANSITION') {
        try {
          // Get available transitions for the issue
          const availableTransitions = await this.transitionMapper.getAvailableTransitions(issueKey);

          // Extract target status from before_state (the status we want to rollback to)
          const targetStatus = (event.before_state?.status as string) || null;
          if (!targetStatus) {
            return {
              eligible: false,
              error: `Cannot determine target status for rollback. before_state.status is missing.`,
            };
          }

          // Check if reverse transition is available (transition to before_state.status)
          const reverseTransitionAvailable = availableTransitions.some(
            (transition) => transition.to.name.toLowerCase() === targetStatus.toLowerCase()
          );

          if (!reverseTransitionAvailable) {
            const availableStatuses = availableTransitions
              .map((t) => t.to.name)
              .filter((name, index, self) => self.indexOf(name) === index) // Unique statuses
              .join(', ');
            return {
              eligible: false,
              error: `Workflow does not allow reverse transition to '${targetStatus}'. Available statuses: ${availableStatuses || 'none'}`,
            };
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          logger.warn({
            msg: 'Error checking reverse transition availability',
            issueKey,
            error: errorMessage,
          });
          return {
            eligible: false,
            error: `Unable to verify reverse transition availability: ${errorMessage}`,
          };
        }
      }

      // All eligibility checks passed
      logger.debug({
        msg: 'Rollback eligibility validated successfully',
        eventId: event.event_id,
        issueKey,
        operation: event.operation,
      });

      return {
        eligible: true,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Eligibility validation error',
        eventId: event.event_id,
        error: errorMessage,
      });

      return {
        eligible: false,
        error: `Eligibility validation failed: ${errorMessage}`,
      };
    }
  }
}
