import { logger } from '../../utils/logger.js';

/**
 * Create Basic Auth header for Jira API authentication
 * 
 * Encodes email and API token as Base64 and formats as Authorization header.
 * Format: `Authorization: Basic {base64_encoded_credentials}`
 * 
 * @param email - Jira user email address
 * @param apiToken - Jira API token
 * @returns Basic Auth header value (e.g., "Basic dXNlckBleGFtcGxlLmNvbTp0b2tlbg==")
 */
export function createAuthHeader(email: string, apiToken: string): string {
  // Encode credentials as Base64: Buffer.from(`${email}:${apiToken}`).toString('base64')
  const credentials = `${email}:${apiToken}`;
  const encodedCredentials = Buffer.from(credentials).toString('base64');
  return `Basic ${encodedCredentials}`;
}

/**
 * Handle authentication errors and return human-readable messages
 * 
 * @param statusCode - HTTP status code from Jira API
 * @param errorBody - Error response body from Jira API
 * @returns Human-readable error message
 */
export function handleAuthError(statusCode: number, errorBody: unknown): string {
  if (statusCode === 401) {
    logger.error({
      msg: 'Jira authentication failed: Invalid credentials',
      statusCode,
    });
    return 'Invalid Jira credentials. Please check your user account and access key configuration.';
  }

  if (statusCode === 403) {
    logger.error({
      msg: 'Jira authentication failed: Insufficient permissions',
      statusCode,
    });
    return 'Valid credentials but insufficient permissions. Please check Jira user permissions.';
  }

  // For other errors, extract message from error body if available
  const errorMessage = extractErrorMessage(errorBody);
  logger.error({
    msg: 'Jira API authentication error',
    statusCode,
    errorMessage,
  });
  // If errorMessage is 'Unknown error', use fallback with status code
  if (errorMessage === 'Unknown error') {
    return `Authentication error: HTTP ${statusCode}`;
  }
  return errorMessage;
}

/**
 * Extract error message from Jira API error response body
 * 
 * @param errorBody - Error response body (may be object, string, or unknown)
 * @returns Extracted error message or fallback message
 */
function extractErrorMessage(errorBody: unknown): string {
  if (typeof errorBody === 'string') {
    try {
      const parsed = JSON.parse(errorBody) as unknown;
      if (typeof parsed === 'object' && parsed !== null) {
        return extractMessageFromObject(parsed as Record<string, unknown>);
      }
    } catch {
      return errorBody;
    }
  }

  if (typeof errorBody === 'object' && errorBody !== null) {
    return extractMessageFromObject(errorBody as Record<string, unknown>);
  }

  return 'Unknown error';
}

/**
 * Extract error message from object (handles common Jira API error formats)
 * 
 * @param obj - Error object
 * @returns Extracted error message
 */
function extractMessageFromObject(obj: Record<string, unknown>): string {
  // Jira API error format: { errorMessages: [...], errors: {...} }
  if (Array.isArray(obj.errorMessages) && obj.errorMessages.length > 0) {
    return String(obj.errorMessages[0]);
  }

  if (typeof obj.message === 'string') {
    return obj.message;
  }

  if (typeof obj.error === 'string') {
    return obj.error;
  }

  // Extract first error from errors object if present
  if (typeof obj.errors === 'object' && obj.errors !== null) {
    const errors = obj.errors as Record<string, unknown>;
    const firstErrorKey = Object.keys(errors)[0];
    if (firstErrorKey) {
      const firstError = errors[firstErrorKey];
      if (typeof firstError === 'string') {
        return firstError;
      }
    }
  }

  return 'Unknown error';
}
