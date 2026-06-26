import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import { TransitionMapperError } from '@/jira/transitions/types.js';
import { JiraClient } from '@/jira/client/client.js';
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

describe('TransitionMapper', () => {
  let client: JiraClient;
  let mapper: TransitionMapper;

  const mockConfig = {
    baseUrl: 'https://test.atlassian.net',
    email: 'test@example.com',
    apiToken: 'test-token',
  };

  const mockTransitionsResponse = {
    transitions: [
      {
        id: '21',
        name: 'Start Progress',
        to: {
          id: '3',
          name: 'In Progress',
        },
      },
      {
        id: '31',
        name: 'Resolve',
        to: {
          id: '6',
          name: 'Done',
        },
      },
    ],
  };

  const mockIssueResponse = {
    fields: {
      issuetype: {
        id: '10001',
        name: 'Story',
      },
      status: {
        id: '1',
        name: 'To Do',
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    client = new JiraClient(mockConfig);
    mapper = new TransitionMapper(client);
  });

  describe('getAvailableTransitions', () => {
    it('should successfully retrieve available transitions', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockTransitionsResponse);

      // Act
      const transitions = await mapper.getAvailableTransitions(issueKey);

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}/transitions`);
      expect(transitions).toHaveLength(2);
      expect(transitions[0]).toEqual({
        id: 21,
        name: 'Start Progress',
        to: {
          id: '3',
          name: 'In Progress',
        },
      });
      expect(transitions[1]).toEqual({
        id: 31,
        name: 'Resolve',
        to: {
          id: '6',
          name: 'Done',
        },
      });
    });

    it('should handle API errors with human-readable message', async () => {
      // Arrange
      const issueKey = 'TEST-404';
      const apiError = new Error('Issue not found');
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(apiError);

      // Act & Assert
      await expect(mapper.getAvailableTransitions(issueKey)).rejects.toThrow(
        TransitionMapperError
      );
      await expect(mapper.getAvailableTransitions(issueKey)).rejects.toThrow(
        `Unable to retrieve transitions for issue '${issueKey}': Issue not found`
      );
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}/transitions`);
    });

    it('should convert transition ID from string to number', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const responseWithStringIds = {
        transitions: [
          {
            id: '21',
            name: 'Start Progress',
            to: {
              id: '3',
              name: 'In Progress',
            },
          },
        ],
      };
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(responseWithStringIds);

      // Act
      const transitions = await mapper.getAvailableTransitions(issueKey);

      // Assert
      expect(transitions[0]?.id).toBe(21);
      expect(typeof transitions[0]?.id).toBe('number');
    });
  });

  describe('resolveTransition', () => {
    it('should successfully resolve transition for target status', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'In Progress';
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse);

      // Act
      const transitionId = await mapper.resolveTransition(issueKey, targetStatus);

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}?fields=issuetype,status`);
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}/transitions`);
      expect(transitionId).toBe(21);
    });

    it('should use cache on second call with same issue type and status', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'In Progress';
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse)
        .mockResolvedValueOnce(mockIssueResponse);

      // Act - First call (cache miss)
      const transitionId1 = await mapper.resolveTransition(issueKey, targetStatus);
      // Second call (cache hit)
      const transitionId2 = await mapper.resolveTransition(issueKey, targetStatus);

      // Assert
      expect(transitionId1).toBe(21);
      expect(transitionId2).toBe(21);
      // Should only call transitions API once (first call), second call uses cache
      expect(requestSpy).toHaveBeenCalledTimes(3); // Issue details called twice, transitions once
    });

    it('should handle ambiguous status names (multiple transitions to same status)', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'Done';
      const ambiguousResponse = {
        transitions: [
          {
            id: '31',
            name: 'Resolve',
            to: {
              id: '6',
              name: 'Done',
            },
          },
          {
            id: '41',
            name: 'Close',
            to: {
              id: '6',
              name: 'Done',
            },
          },
        ],
      };
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(ambiguousResponse);

      // Act & Assert
      try {
        await mapper.resolveTransition(issueKey, targetStatus);
        expect.fail('Should have thrown TransitionMapperError');
      } catch (error) {
        expect(error).toBeInstanceOf(TransitionMapperError);
        expect((error as TransitionMapperError).message).toMatch(
          /Multiple transitions to 'Done' available/
        );
      }
    });

    it('should handle invalid status name (no matches)', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'Invalid Status';
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse);

      // Act & Assert
      try {
        await mapper.resolveTransition(issueKey, targetStatus);
        expect.fail('Should have thrown TransitionMapperError');
      } catch (error) {
        expect(error).toBeInstanceOf(TransitionMapperError);
        expect((error as TransitionMapperError).message).toMatch(
          /Status 'Invalid Status' is not available/
        );
        expect((error as TransitionMapperError).message).toMatch(/Available statuses:/);
      }
    });

    it('should handle case-insensitive status name matching', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'in progress'; // lowercase
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse);

      // Act
      const transitionId = await mapper.resolveTransition(issueKey, targetStatus);

      // Assert
      expect(transitionId).toBe(21);
    });

    it('should handle issue details API errors', async () => {
      // Arrange
      const issueKey = 'TEST-404';
      const targetStatus = 'In Progress';
      const apiError = new Error('Issue not found');
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(apiError);

      // Act & Assert
      await expect(mapper.resolveTransition(issueKey, targetStatus)).rejects.toThrow(
        TransitionMapperError
      );
      await expect(mapper.resolveTransition(issueKey, targetStatus)).rejects.toThrow(
        `Unable to retrieve issue '${issueKey}': Issue not found`
      );
    });

    it('should cache transitions using issue type and current status as key', async () => {
      // Arrange
      const issueKey1 = 'TEST-123';
      const issueKey2 = 'TEST-456';
      const targetStatus = 'In Progress';
      const issueResponse2 = {
        fields: {
          issuetype: {
            id: '10002',
            name: 'Bug',
          },
          status: {
            id: '1',
            name: 'To Do',
          },
        },
      };
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse)
        .mockResolvedValueOnce(issueResponse2)
        .mockResolvedValueOnce(mockTransitionsResponse);

      // Act - Different issue types should create separate cache entries
      await mapper.resolveTransition(issueKey1, targetStatus);
      await mapper.resolveTransition(issueKey2, targetStatus);

      // Assert - Both should call API (different issue types)
      expect(requestSpy).toHaveBeenCalledTimes(4); // 2 issue details + 2 transitions
    });
  });

  describe('validateTransition', () => {
    it('should return true for legal transition', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const transitionId = 21;
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockTransitionsResponse);

      // Act
      const isValid = await mapper.validateTransition(issueKey, transitionId);

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}/transitions`);
      expect(isValid).toBe(true);
    });

    it('should return false for illegal transition', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const transitionId = 999; // Not in available transitions
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockTransitionsResponse);

      // Act
      const isValid = await mapper.validateTransition(issueKey, transitionId);

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', `issue/${issueKey}/transitions`);
      expect(isValid).toBe(false);
    });

    it('should handle API errors during validation', async () => {
      // Arrange
      const issueKey = 'TEST-404';
      const transitionId = 21;
      const apiError = new Error('Issue not found');
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(apiError);

      // Act & Assert
      await expect(mapper.validateTransition(issueKey, transitionId)).rejects.toThrow(
        TransitionMapperError
      );
      await expect(mapper.validateTransition(issueKey, transitionId)).rejects.toThrow(
        /Unable to validate transition for issue 'TEST-404'/
      );
    });
  });

  describe('Error Handling', () => {
    it('should throw TransitionMapperError with issueKey and targetStatus', async () => {
      // Arrange
      const issueKey = 'TEST-123';
      const targetStatus = 'Invalid Status';
      const requestSpy = vi
        .spyOn(client, 'request')
        .mockResolvedValueOnce(mockIssueResponse)
        .mockResolvedValueOnce(mockTransitionsResponse);

      // Act & Assert
      try {
        await mapper.resolveTransition(issueKey, targetStatus);
        expect.fail('Should have thrown TransitionMapperError');
      } catch (error) {
        expect(error).toBeInstanceOf(TransitionMapperError);
        if (error instanceof TransitionMapperError) {
          expect(error.issueKey).toBe(issueKey);
          expect(error.targetStatus).toBe(targetStatus);
          expect(error.currentStatus).toBe('To Do');
        }
      }
    });
  });
});
