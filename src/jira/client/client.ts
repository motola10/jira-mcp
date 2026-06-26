import { fetch } from 'undici';
import { logger } from '../../utils/logger.js';
import { createAuthHeader, handleAuthError } from './auth.js';
import type {
  JiraClientOptions,
  JiraApiError,
  RateLimitInfo,
  JiraUser,
  AgileSprintResponse,
  AgileBoardSprintsResponse,
} from './types.js';

/**
 * Jira REST API Client
 * 
 * Low-level HTTP client for Jira Cloud REST API v3.
 * Handles authentication, request/response serialization, and basic error handling.
 */
export class JiraClient {
  private readonly baseUrl: string;
  private readonly email: string;
  private readonly apiToken: string;
  private readonly apiBaseUrl: string;

  /**
   * Initialize Jira client with configuration
   * 
   * @param options - Client options (baseUrl, email, apiToken)
   */
  constructor(options: JiraClientOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/$/, ''); // Remove trailing slash
    this.email = options.email;
    this.apiToken = options.apiToken;
    this.apiBaseUrl = `${this.baseUrl}/rest/api/3`;
  }

  /**
   * Make authenticated HTTP request to Jira API
   *
   * @param method - HTTP method (GET, POST, PUT, DELETE, etc.)
   * @param path - API path (e.g., 'issue/BMAD-132')
   * @param body - Request body (optional, will be JSON stringified)
   * @param baseUrlOverride - Optional base URL (e.g. Agile API base); defaults to rest/api/3
   * @returns Promise resolving to response data
   * @throws JiraApiError if request fails
   */
  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    baseUrlOverride?: string
  ): Promise<T> {
    const base = baseUrlOverride ?? this.apiBaseUrl;
    const url = `${base}/${path.replace(/^\//, '')}`; // Remove leading slash if present
    const authHeader = createAuthHeader(this.email, this.apiToken);

    const headers: Record<string, string> = {
      'Authorization': authHeader,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };

    const requestOptions: {
      method: string;
      headers: Record<string, string>;
      body?: string;
    } = {
      method,
      headers,
    };

    if (body !== undefined && body !== null) {
      requestOptions.body = JSON.stringify(body);
    }

    // Log API request at debug level
    logger.debug({
      msg: 'Jira API request',
      method,
      url,
    });

    try {
      const response = await fetch(url, requestOptions);

      // Read rate limit headers
      const rateLimitInfo = this.readRateLimitHeaders(response);

      // Handle non-ok responses
      if (!response.ok) {
        const error = await this.handleErrorResponse(response, rateLimitInfo);
        throw error;
      }

      // Log successful response at debug level
      logger.debug({
        msg: 'Jira API response',
        method,
        url,
        statusCode: response.status,
        rateLimitInfo,
      });

      // Handle 204 No Content (common for DELETE operations)
      if (response.status === 204) {
        return undefined as T;
      }

      // Parse response body
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const text = await response.text();
        // Handle empty JSON response
        if (!text || text.trim().length === 0) {
          return undefined as T;
        }
        return JSON.parse(text) as T;
      }

      // For non-JSON responses, return text
      const text = await response.text();
      return (text || undefined) as T;
    } catch (error) {
      // If error is already JiraApiError, re-throw it
      if (error && typeof error === 'object' && 'statusCode' in error) {
        throw error;
      }

      // Log unexpected errors at error level
      logger.error({
        msg: 'Jira API request failed',
        method,
        url,
        error: error instanceof Error ? error.message : String(error),
      });

      // Wrap in JiraApiError format
      const apiError: JiraApiError = {
        statusCode: 0,
        message: error instanceof Error ? error.message : 'Unknown error occurred',
      };
      throw apiError;
    }
  }

  /**
   * Read rate limiting headers from response
   * 
   * @param response - Fetch Response object
   * @returns RateLimitInfo object with rate limit data
   */
  private readRateLimitHeaders(response: Awaited<ReturnType<typeof fetch>>): RateLimitInfo {
    const limitHeader = response.headers.get('X-RateLimit-Limit');
    const remainingHeader = response.headers.get('X-RateLimit-Remaining');
    const resetHeader = response.headers.get('X-RateLimit-Reset');
    const retryAfterHeader = response.headers.get('Retry-After');

    return {
      limit: limitHeader ? parseInt(limitHeader, 10) : null,
      remaining: remainingHeader ? parseInt(remainingHeader, 10) : null,
      reset: resetHeader ? parseInt(resetHeader, 10) : null,
      retryAfter: retryAfterHeader ? parseInt(retryAfterHeader, 10) : null,
    };
  }

  /**
   * Handle error response from Jira API
   * 
   * @param response - Fetch Response object
   * @param rateLimitInfo - Rate limit information from headers
   * @returns JiraApiError object
   */
  private async handleErrorResponse(
    response: Awaited<ReturnType<typeof fetch>>,
    rateLimitInfo: RateLimitInfo
  ): Promise<JiraApiError> {
    const statusCode = response.status;

    // Try to parse error body
    let errorBody: unknown;
    try {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        errorBody = await response.json();
      } else {
        errorBody = await response.text();
      }
    } catch {
      errorBody = {};
    }

    // Handle authentication errors (401, 403)
    if (statusCode === 401 || statusCode === 403) {
      const message = handleAuthError(statusCode, errorBody);
      return {
        statusCode,
        message,
        body: errorBody,
      };
    }

    // Handle rate limiting (429)
    if (statusCode === 429) {
      const retryAfter = rateLimitInfo.retryAfter ?? 60; // Default to 60 seconds
      logger.warn({
        msg: 'Jira API rate limit exceeded',
        statusCode,
        retryAfter,
        rateLimitInfo,
      });
      return {
        statusCode,
        message: `Rate limit exceeded. Please retry after ${retryAfter} seconds.`,
        body: errorBody,
      };
    }

    // Extract error message from response body
    const message = this.extractErrorMessage(errorBody, statusCode);

    // Log errors at error level
    logger.error({
      msg: 'Jira API error response',
      statusCode,
      message,
    });

    return {
      statusCode,
      message,
      body: errorBody,
    };
  }

  /**
   * Extract error message from error response body
   * 
   * @param errorBody - Error response body
   * @param statusCode - HTTP status code
   * @returns Human-readable error message
   */
  private extractErrorMessage(errorBody: unknown, statusCode: number): string {
    if (typeof errorBody === 'string') {
      try {
        const parsed = JSON.parse(errorBody) as unknown;
        if (typeof parsed === 'object' && parsed !== null) {
          return this.extractMessageFromObject(parsed as Record<string, unknown>);
        }
      } catch {
        return errorBody;
      }
    }

    if (typeof errorBody === 'object' && errorBody !== null) {
      return this.extractMessageFromObject(errorBody as Record<string, unknown>);
    }

    return `HTTP ${statusCode} ${statusCode === 404 ? 'Not Found' : statusCode === 500 ? 'Internal Server Error' : 'Error'}`;
  }

  /**
   * Extract error message from object (handles common Jira API error formats)
   * 
   * @param obj - Error object
   * @returns Extracted error message
   */
  private extractMessageFromObject(obj: Record<string, unknown>): string {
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

  /**
   * Search issues using JQL query
   * 
   * Uses Enhanced Search API endpoint (/rest/api/3/search/jql)
   * Migrated from deprecated /rest/api/3/search endpoint
   * See: https://developer.atlassian.com/changelog/#CHANGE-2046
   * 
   * @param jql - Jira Query Language query string
   * @param maxResults - Maximum number of results to return (default: 50, max: 1000)
   * @param startAt - Starting index for pagination (default: 0). Ignored when nextPageToken is provided. If startAt > 0 and no nextPageToken, throws (use nextPageToken for pagination).
   * @param fields - Optional array of field names to return
   * @param nextPageToken - Optional token from previous response for fetching next page
   * @returns Promise resolving to search response with issues and optional nextPageToken
   * @throws JiraApiError if request fails
   */
  async searchIssues(
    jql: string,
    maxResults: number = 50,
    startAt: number = 0,
    fields?: string[],
    nextPageToken?: string
  ): Promise<import('./types.js').JiraSearchResponse> {
    // Migrated to Enhanced Search API endpoint (replaces deprecated /rest/api/3/search)
    // See: https://developer.atlassian.com/changelog/#CHANGE-2046
    // Pagination: use nextPageToken when provided; otherwise startAt=0 only.
    const requestBody: Record<string, unknown> = {
      jql,
      maxResults: Math.min(maxResults, 1000), // New endpoint supports up to 1000
    };

    if (nextPageToken) {
      requestBody.nextPageToken = nextPageToken;
    } else if (startAt > 0) {
      throw new Error(
        'Enhanced Search API does not support startAt parameter. Use nextPageToken for pagination.'
      );
    }

    // Only include fields if specified (Enhanced Search API accepts fields array)
    if (fields && fields.length > 0) {
      requestBody.fields = fields;
    } else {
      // Default fields if none specified
      requestBody.fields = ['key', 'summary', 'status'];
    }

    return await this.request<import('./types.js').JiraSearchResponse>('POST', 'search/jql', requestBody);
  }

  /**
   * Get approximate count of issues matching a JQL query (uncapped total).
   * Uses POST /rest/api/3/search/approximate-count so the AI gets the real total.
   *
   * @param jql - Jira Query Language query string
   * @returns Promise resolving to count (number)
   */
  async getSearchCount(jql: string): Promise<number> {
    const body = await this.request<{ count?: number }>('POST', 'search/approximate-count', { jql });
    return typeof body?.count === 'number' ? body.count : 0;
  }

  /**
   * Search for Jira users by email address or display name
   * 
   * Uses Jira REST API v3 User Search endpoint (/rest/api/3/user/search).
   * Supports searching by email address, display name, or username.
   * 
   * @param query - Search query (email address, display name, or username)
   * @param maxResults - Maximum number of results to return (default: 10, max: 50)
   * @returns Promise resolving to array of user objects
   * @throws JiraApiError if request fails
   */
  async searchUsers(query: string, maxResults: number = 10): Promise<JiraUser[]> {
    // Validate maxResults
    const limit = Math.min(Math.max(1, maxResults), 50); // Clamp between 1 and 50

    // URL encode query parameter
    const encodedQuery = encodeURIComponent(query);

    // Make request to user search endpoint
    const users = await this.request<JiraUser[]>(
      'GET',
      `user/search?query=${encodedQuery}&maxResults=${limit}`
    );

    // Limit results to maxResults (Jira API may return more)
    return users.slice(0, limit);
  }

  /**
   * Base URL for Jira Agile API (same auth as REST API v3)
   */
  private get agileBaseUrl(): string {
    return `${this.baseUrl}/rest/agile/1.0`;
  }

  /**
   * Get sprint by ID (GET /rest/agile/1.0/sprint/{sprintId})
   *
   * @param sprintId - Sprint ID (number or numeric string)
   * @returns Sprint metadata
   * @throws JiraApiError if request fails (e.g. 404 sprint not found)
   */
  async getSprint(sprintId: number | string): Promise<AgileSprintResponse> {
    const id = typeof sprintId === 'number' ? String(sprintId) : sprintId;
    return this.request<AgileSprintResponse>('GET', `sprint/${id}`, undefined, this.agileBaseUrl);
  }

  /**
   * List sprints for board (GET /rest/agile/1.0/board/{boardId}/sprint)
   *
   * @param boardId - Board ID
   * @returns List of sprints for the board
   * @throws JiraApiError if request fails (e.g. 404 board not found)
   */
  async listSprintsForBoard(boardId: number): Promise<AgileBoardSprintsResponse> {
    return this.request<AgileBoardSprintsResponse>(
      'GET',
      `board/${boardId}/sprint`,
      undefined,
      this.agileBaseUrl
    );
  }
}
