import { JiraClient } from '../client/client.js';
import { logger } from '@/utils/logger.js';

/**
 * User search result from Jira API
 */
interface JiraUser {
  accountId: string;
  emailAddress?: string;
  displayName: string;
}

/**
 * Search for Jira user by email address and return account ID
 * 
 * Uses Jira REST API v3 User Search endpoint to find users matching the email address.
 * Performs case-insensitive exact match on email address.
 * 
 * @param email - User email address
 * @param jiraClient - JiraClient instance for API calls
 * @returns Promise resolving to user account ID, or null if not found
 * 
 * @example
 * ```typescript
 * const accountId = await findUserByEmail('user@example.com', jiraClient);
 * if (accountId) {
 *   // Use accountId for assignment
 * } else {
 *   // User not found
 * }
 * ```
 */
export async function findUserByEmail(
  email: string,
  jiraClient: JiraClient
): Promise<string | null> {
  try {
    // Search for users matching email address
    const users = await jiraClient.request<JiraUser[]>(
      'GET',
      `user/search?query=${encodeURIComponent(email)}`
    );
    
    // Find exact email match (case-insensitive)
    const user = users.find(u => 
      u.emailAddress?.toLowerCase() === email.toLowerCase()
    );
    
    if (user) {
      logger.info({
        msg: 'User found by email',
        email,
        accountId: user.accountId,
        displayName: user.displayName,
      });
      return user.accountId;
    }
    
    logger.warn({
      msg: 'User not found by email',
      email,
      searchResults: users.length,
    });
    return null;
  } catch (error) {
    logger.warn({
      msg: 'Failed to search for user by email',
      email,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
