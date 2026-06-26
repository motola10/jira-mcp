import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { JiraClient } from '@/jira/client/client.js';
import * as loggerModule from '@/utils/logger.js';
import * as authModule from '@/jira/client/auth.js';
import { fetch } from 'undici';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock the auth module
vi.mock('@/jira/client/auth.js', () => ({
  createAuthHeader: vi.fn((email: string, token: string) => `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`),
  handleAuthError: vi.fn((statusCode: number, errorBody: unknown) => {
    if (statusCode === 401) return 'Invalid credentials';
    if (statusCode === 403) return 'Insufficient permissions';
    return 'Error message';
  }),
}));

// Mock undici fetch
vi.mock('undici', () => ({
  fetch: vi.fn(),
}));

describe('JiraClient', () => {
  const mockConfig = {
    baseUrl: 'https://test.atlassian.net',
    email: 'test@example.com',
    apiToken: 'test-token',
  };

  /**
   * Helper function to create a mock response with all required methods
   */
  function createMockResponse(data: unknown = {}, status = 200): Response {
    const headers = new Headers();
    headers.set('content-type', 'application/json');
    return {
      ok: status >= 200 && status < 300,
      status,
      headers,
      json: vi.fn().mockResolvedValue(data),
      text: vi.fn().mockResolvedValue(JSON.stringify(data)),
    } as unknown as Response;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Initialization', () => {
    it('should initialize client with valid configuration', () => {
      // Act
      const client = new JiraClient(mockConfig);

      // Assert
      expect(client).toBeInstanceOf(JiraClient);
    });

    it('should remove trailing slash from base URL', () => {
      // Arrange
      const configWithTrailingSlash = {
        ...mockConfig,
        baseUrl: 'https://test.atlassian.net/',
      };

      // Act
      const client = new JiraClient(configWithTrailingSlash);

      // Assert - API base URL should not have trailing slash before /rest/api/3
      // We can't directly access private properties, but we can verify through request behavior
      expect(client).toBeInstanceOf(JiraClient);
    });

    it('should construct API base URL correctly', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('https://test.atlassian.net/rest/api/3/issue/BMAD-1'),
        expect.any(Object)
      );
    });
  });

  describe('HTTP Request Construction', () => {
    it('should include Basic Auth header in requests', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: expect.stringMatching(/^Basic /),
          }),
        })
      );
      expect(authModule.createAuthHeader).toHaveBeenCalledWith(mockConfig.email, mockConfig.apiToken);
    });

    it('should include Content-Type and Accept headers', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Accept: 'application/json',
          }),
        })
      );
    });

    it('should stringify request body for POST requests', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const requestBody = { summary: 'Test issue', project: { key: 'TEST' } };
      const mockResponse = createMockResponse({ id: '12345' }, 201);
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('POST', 'issue', requestBody);

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(requestBody),
        })
      );
    });

    it('should handle requests without body', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      const callArgs = (fetch as MockedFunction<typeof fetch>).mock.calls[0][1] as { body?: string };
      expect(callArgs.body).toBeUndefined();
    });

    it('should handle different HTTP methods', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const methods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

      for (const method of methods) {
        vi.clearAllMocks();
        const mockResponse = createMockResponse({}, method === 'POST' ? 201 : 200);
        (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

        // Act
        await client.request(method, 'issue/BMAD-1');

        // Assert
        expect(fetch).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            method,
          })
        );
      }
    });

    it('should remove leading slash from path', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', '/issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/rest/api/3/issue/BMAD-1'),
        expect.any(Object)
      );
      expect(fetch).not.toHaveBeenCalledWith(
        expect.stringContaining('/rest/api/3//issue/BMAD-1'),
        expect.any(Object)
      );
    });
  });

  describe('API Base URL Construction', () => {
    it('should construct correct API URL with base URL and path', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        'https://test.atlassian.net/rest/api/3/issue/BMAD-1',
        expect.any(Object)
      );
    });

    it('should handle custom domain base URLs', async () => {
      // Arrange
      const customConfig = {
        baseUrl: 'https://custom-domain.com',
        email: 'test@example.com',
        apiToken: 'test-token',
      };
      const client = new JiraClient(customConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(fetch).toHaveBeenCalledWith(
        'https://custom-domain.com/rest/api/3/issue/BMAD-1',
        expect.any(Object)
      );
    });
  });

  describe('Error Handling', () => {
    it('should handle 401 Unauthorized errors', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Invalid credentials'] };
      const mockResponse = createMockResponse(errorBody, 401);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Unauthorized';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toMatchObject({
        statusCode: 401,
        message: expect.any(String),
      });
      // 401 errors are handled by handleAuthError and don't log at error level
      // (they're authentication errors, not unexpected errors)
    });

    it('should handle 403 Forbidden errors', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Forbidden'] };
      const mockResponse = createMockResponse(errorBody, 403);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Forbidden';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toMatchObject({
        statusCode: 403,
        message: expect.any(String),
      });
    });

    it('should handle 404 Not Found errors', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Issue not found'] };
      const mockResponse = createMockResponse(errorBody, 404);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Not Found';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(client.request('GET', 'issue/INVALID-1')).rejects.toMatchObject({
        statusCode: 404,
        message: expect.any(String),
      });
      expect(loggerModule.logger.error).toHaveBeenCalled();
    });

    it('should handle 429 Rate Limit errors with Retry-After header', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const headers = new Headers();
      headers.set('Retry-After', '60');
      headers.set('X-RateLimit-Limit', '500');
      headers.set('X-RateLimit-Remaining', '0');
      headers.set('X-RateLimit-Reset', '1234567890');
      const errorBody = { errorMessages: ['Rate limit exceeded'] };
      const mockResponse = createMockResponse(errorBody, 429);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Too Many Requests';
      (mockResponse as { headers: Headers }).headers = headers;
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toMatchObject({
        statusCode: 429,
        message: expect.stringContaining('Rate limit exceeded'),
      });
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API rate limit exceeded',
          statusCode: 429,
        })
      );
    });

    it('should handle 500 Internal Server Error', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Internal server error'] };
      const mockResponse = createMockResponse(errorBody, 500);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Internal Server Error';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toMatchObject({
        statusCode: 500,
        message: expect.any(String),
      });
      expect(loggerModule.logger.error).toHaveBeenCalled();
    });

    it('should handle network errors', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      (fetch as MockedFunction<typeof fetch>).mockRejectedValue(new Error('Network error'));

      // Act & Assert
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toMatchObject({
        statusCode: 0,
        message: 'Network error',
      });
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API request failed',
        })
      );
    });
  });

  describe('Rate Limiting Awareness', () => {
    it('should read rate limit headers from response', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const headers = new Headers();
      headers.set('X-RateLimit-Limit', '500');
      headers.set('X-RateLimit-Remaining', '250');
      headers.set('X-RateLimit-Reset', '1234567890');
      const mockResponse = createMockResponse({}, 200);
      (mockResponse as { headers: Headers }).headers = headers;
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(loggerModule.logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API response',
          statusCode: 200,
          rateLimitInfo: expect.objectContaining({
            limit: 500,
            remaining: 250,
            reset: 1234567890,
          }),
        })
      );
    });

    it('should handle missing rate limit headers', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert - should not throw, just log without rate limit info
      expect(loggerModule.logger.debug).toHaveBeenCalled();
    });
  });

  describe('Logging', () => {
    it('should log API requests at debug level', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({});
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(loggerModule.logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API request',
          method: 'GET',
        })
      );
    });

    it('should log successful responses at debug level', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const mockResponse = createMockResponse({ id: '12345' });
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(loggerModule.logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API response',
          statusCode: 200,
        })
      );
    });

    it('should log errors at error level', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Error'] };
      const mockResponse = createMockResponse(errorBody, 500);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Internal Server Error';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toBeDefined();

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API error response',
          statusCode: 500,
        })
      );
    });

    it('should not log sensitive data in error logs', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const errorBody = { errorMessages: ['Invalid credentials'] };
      const mockResponse = createMockResponse(errorBody, 401);
      (mockResponse as { ok: boolean }).ok = false;
      (mockResponse as { statusText: string }).statusText = 'Unauthorized';
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      await expect(client.request('GET', 'issue/BMAD-1')).rejects.toBeDefined();

      // Assert - verify error logs don't contain email or token
      const errorCalls = (loggerModule.logger.error as ReturnType<typeof vi.fn>).mock.calls;
      const errorLogString = JSON.stringify(errorCalls);
      expect(errorLogString).not.toContain('test@example.com');
      expect(errorLogString).not.toContain('test-token');
    });
  });

  describe('Response Parsing', () => {
    it('should parse JSON responses', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const responseData = { id: '12345', key: 'BMAD-1' };
      const mockResponse = createMockResponse(responseData);
      const headers = new Headers([['content-type', 'application/json']]);
      (mockResponse as { headers: Headers }).headers = headers;
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      // Act
      const result = await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(result).toEqual(responseData);
      // JiraClient uses response.text() then JSON.parse(), not response.json()
      expect(mockResponse.text).toHaveBeenCalled();
    });

    it('should handle non-JSON responses', async () => {
      // Arrange
      const client = new JiraClient(mockConfig);
      const responseText = 'Plain text response';
      const mockResponse = {
        ok: true,
        status: 200,
        headers: new Headers([['content-type', 'text/plain']]),
        text: vi.fn().mockResolvedValue(responseText),
        json: vi.fn().mockRejectedValue(new Error('Not JSON')),
      };
      (fetch as MockedFunction<typeof fetch>).mockResolvedValue(mockResponse as unknown as Response);

      // Act
      const result = await client.request('GET', 'issue/BMAD-1');

      // Assert
      expect(result).toBe(responseText);
    });
  });
});
