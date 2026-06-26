import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { EligibilityValidator } from '@/core/rollback/eligibility.js';
import { JiraClient } from '@/jira/client/client.js';
import { TransitionMapper } from '@/jira/transitions/mapper.js';
import type { Event } from '@/db/repositories/event-repository.js';
import type { Transition } from '@/jira/transitions/types.js';

// Mock Jira Client
vi.mock('@/jira/client/client.js', () => ({
  JiraClient: vi.fn(),
}));

// Mock Transition Mapper
vi.mock('@/jira/transitions/mapper.js', () => ({
  TransitionMapper: vi.fn(),
}));

// Mock logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('EligibilityValidator', () => {
  let eligibilityValidator: EligibilityValidator;
  let mockJiraClient: {
    request: MockedFunction<typeof JiraClient.prototype.request>;
  };
  let mockTransitionMapper: {
    getAvailableTransitions: MockedFunction<typeof TransitionMapper.prototype.getAvailableTransitions>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Jira Client
    mockJiraClient = {
      request: vi.fn(),
    };

    // Create mock Transition Mapper
    mockTransitionMapper = {
      getAvailableTransitions: vi.fn(),
    };

    (JiraClient as unknown as MockedFunction<typeof JiraClient>).mockImplementation(
      () => mockJiraClient as unknown as JiraClient
    );

    (TransitionMapper as unknown as MockedFunction<typeof TransitionMapper>).mockImplementation(
      () => mockTransitionMapper as unknown as TransitionMapper
    );

    // Create EligibilityValidator with mocked dependencies
    eligibilityValidator = new EligibilityValidator(
      mockJiraClient as unknown as JiraClient,
      mockTransitionMapper as unknown as TransitionMapper
    );
  });

  describe('validateEligibility', () => {
    it('should return eligible=true for eligible event', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-132',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockJiraClient.request.mockResolvedValue({
        key: 'BMAD-132',
        fields: {
          status: { name: 'To Do' },
        },
      });

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(true);
      expect(result.error).toBeUndefined();
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'GET',
        'issue/BMAD-132?fields=status'
      );
    });

    it('should return eligible=false for deleted issue', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-132',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      const apiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      mockJiraClient.request.mockRejectedValue(apiError);

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(false);
      expect(result.error).toContain('no longer exists');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'GET',
        'issue/BMAD-132?fields=status'
      );
    });

    it('should return eligible=false for permission error', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'create_issue',
        issue_keys: ['BMAD-132'],
        operation: 'CREATE',
        before_state: {},
        after_state: {
          issue_key: 'BMAD-132',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      const apiError = {
        statusCode: 403,
        message: 'Permission denied',
      };

      mockJiraClient.request.mockRejectedValue(apiError);

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(false);
      expect(result.error).toContain('Permission denied');
      expect(mockJiraClient.request).toHaveBeenCalledWith(
        'GET',
        'issue/BMAD-132?fields=status'
      );
    });

    it('should return eligible=false for TRANSITION operation when reverse transition is not available', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-132'],
        operation: 'TRANSITION',
        before_state: {
          status: 'To Do',
        },
        after_state: {
          status: 'In Progress',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockJiraClient.request.mockResolvedValue({
        key: 'BMAD-132',
        fields: {
          status: { name: 'In Progress' },
        },
      });

      const availableTransitions: Transition[] = [
        {
          id: 21,
          name: 'Done',
          to: {
            id: '31',
            name: 'Done',
          },
        },
      ];

      mockTransitionMapper.getAvailableTransitions.mockResolvedValue(availableTransitions);

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(false);
      expect(result.error).toContain('Workflow does not allow reverse transition');
      expect(mockTransitionMapper.getAvailableTransitions).toHaveBeenCalledWith('BMAD-132');
    });

    it('should return eligible=true for TRANSITION operation when reverse transition is available', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'transition_issue',
        issue_keys: ['BMAD-132'],
        operation: 'TRANSITION',
        before_state: {
          status: 'To Do',
        },
        after_state: {
          status: 'In Progress',
        },
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      mockJiraClient.request.mockResolvedValue({
        key: 'BMAD-132',
        fields: {
          status: { name: 'In Progress' },
        },
      });

      const availableTransitions: Transition[] = [
        {
          id: 11,
          name: 'Back to To Do',
          to: {
            id: '11',
            name: 'To Do',
          },
        },
      ];

      mockTransitionMapper.getAvailableTransitions.mockResolvedValue(availableTransitions);

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(true);
      expect(result.error).toBeUndefined();
      expect(mockTransitionMapper.getAvailableTransitions).toHaveBeenCalledWith('BMAD-132');
    });

    it('should return eligible=false when event has no issue keys', async () => {
      // Arrange
      const mockEvent: Event = {
        event_id: 'event-123',
        correlation_id: 'corr-123',
        tool_name: 'create_issue',
        issue_keys: [],
        operation: 'CREATE',
        before_state: {},
        after_state: {},
        status: 'SUCCESS',
        timestamp: new Date(),
        original_event_id: null,
      };

      // Act
      const result = await eligibilityValidator.validateEligibility(mockEvent);

      // Assert
      expect(result.eligible).toBe(false);
      expect(result.error).toContain('no issue keys');
      expect(mockJiraClient.request).not.toHaveBeenCalled();
    });
  });
});
