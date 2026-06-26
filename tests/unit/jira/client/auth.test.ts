import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createAuthHeader, handleAuthError } from '@/jira/client/auth.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('createAuthHeader', () => {
  describe('Basic Auth header creation', () => {
    it('should create Basic Auth header with correct format', () => {
      // Arrange
      const email = 'user@example.com';
      const apiToken = 'token123';

      // Act
      const header = createAuthHeader(email, apiToken);

      // Assert
      expect(header).toMatch(/^Basic /);
      expect(header.startsWith('Basic ')).toBe(true);
    });

    it('should Base64 encode credentials correctly', () => {
      // Arrange
      const email = 'user@example.com';
      const apiToken = 'token123';
      const expectedCredentials = 'dXNlckBleGFtcGxlLmNvbTp0b2tlbjEyMw=='; // Base64 of "user@example.com:token123"

      // Act
      const header = createAuthHeader(email, apiToken);

      // Assert
      const encodedPart = header.replace('Basic ', '');
      expect(encodedPart).toBe(expectedCredentials);
    });

    it('should encode email and token separated by colon', () => {
      // Arrange
      const email = 'test@domain.com';
      const apiToken = 'secret-token';

      // Act
      const header = createAuthHeader(email, apiToken);

      // Assert
      const encodedPart = header.replace('Basic ', '');
      const decoded = Buffer.from(encodedPart, 'base64').toString('utf-8');
      expect(decoded).toBe(`${email}:${apiToken}`);
    });

    it('should handle special characters in email', () => {
      // Arrange
      const email = 'user+test@example-domain.com';
      const apiToken = 'token';

      // Act
      const header = createAuthHeader(email, apiToken);

      // Assert
      const encodedPart = header.replace('Basic ', '');
      const decoded = Buffer.from(encodedPart, 'base64').toString('utf-8');
      expect(decoded).toBe(`${email}:${apiToken}`);
    });

    it('should handle special characters in API token', () => {
      // Arrange
      const email = 'user@example.com';
      const apiToken = 'token-with-special-chars!@#$%';

      // Act
      const header = createAuthHeader(email, apiToken);

      // Assert
      const encodedPart = header.replace('Basic ', '');
      const decoded = Buffer.from(encodedPart, 'base64').toString('utf-8');
      expect(decoded).toBe(`${email}:${apiToken}`);
    });
  });
});

describe('handleAuthError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('401 Unauthorized errors', () => {
    it('should return human-readable message for 401 errors', () => {
      // Arrange
      const statusCode = 401;
      const errorBody = { errorMessages: ['Invalid credentials'] };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toContain('Invalid Jira credentials');
      expect(message).toContain('user account');
      expect(message).toContain('access key');
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira authentication failed: Invalid credentials',
          statusCode: 401,
        })
      );
    });

    it('should log 401 errors at error level', () => {
      // Arrange
      const statusCode = 401;
      const errorBody = {};

      // Act
      handleAuthError(statusCode, errorBody);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira authentication failed: Invalid credentials',
          statusCode: 401,
        })
      );
    });

    it('should not log credentials in error messages', () => {
      // Arrange
      const statusCode = 401;
      const errorBody = { errorMessages: ['Invalid credentials'] };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).not.toMatch(/email|token|password|secret/i);
      expect(loggerModule.logger.error).toHaveBeenCalled();
      const errorCall = (loggerModule.logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(JSON.stringify(errorCall)).not.toMatch(/email|token|password|secret/i);
    });
  });

  describe('403 Forbidden errors', () => {
    it('should return human-readable message for 403 errors', () => {
      // Arrange
      const statusCode = 403;
      const errorBody = { errorMessages: ['Forbidden'] };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toContain('insufficient permissions');
      expect(message).toContain('Jira user permissions');
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira authentication failed: Insufficient permissions',
          statusCode: 403,
        })
      );
    });

    it('should log 403 errors at error level', () => {
      // Arrange
      const statusCode = 403;
      const errorBody = {};

      // Act
      handleAuthError(statusCode, errorBody);

      // Assert
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira authentication failed: Insufficient permissions',
          statusCode: 403,
        })
      );
    });
  });

  describe('Other error codes', () => {
    it('should extract error message from error body for other status codes', () => {
      // Arrange
      const statusCode = 500;
      const errorBody = { errorMessages: ['Internal server error'] };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toBe('Internal server error');
      expect(loggerModule.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Jira API authentication error',
          statusCode: 500,
        })
      );
    });

    it('should handle error body with message field', () => {
      // Arrange
      const statusCode = 500;
      const errorBody = { message: 'Custom error message' };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toBe('Custom error message');
    });

    it('should handle error body with error field', () => {
      // Arrange
      const statusCode = 400;
      const errorBody = { error: 'Bad request error' };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toBe('Bad request error');
    });

    it('should handle string error body', () => {
      // Arrange
      const statusCode = 500;
      const errorBody = 'Simple error string';

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toBe('Simple error string');
    });

    it('should handle JSON string error body', () => {
      // Arrange
      const statusCode = 500;
      const errorBody = JSON.stringify({ errorMessages: ['Parsed error'] });

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toBe('Parsed error');
    });

    it('should return fallback message for unknown error format', () => {
      // Arrange
      const statusCode = 500;
      const errorBody = { unknown: 'format' };

      // Act
      const message = handleAuthError(statusCode, errorBody);

      // Assert
      expect(message).toContain('Authentication error');
      expect(message).toContain('500');
    });
  });
});
