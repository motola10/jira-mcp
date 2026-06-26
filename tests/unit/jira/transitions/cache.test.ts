import { describe, it, expect, beforeEach } from 'vitest';
import { TransitionCache } from '@/jira/transitions/cache.js';
import type { Transition } from '@/jira/transitions/types.js';

describe('TransitionCache', () => {
  let cache: TransitionCache;

  const mockTransitions: Transition[] = [
    {
      id: 21,
      name: 'Start Progress',
      to: {
        id: '3',
        name: 'In Progress',
      },
    },
    {
      id: 31,
      name: 'Resolve',
      to: {
        id: '6',
        name: 'Done',
      },
    },
  ];

  beforeEach(() => {
    cache = new TransitionCache();
  });

  describe('Cache Storage and Retrieval', () => {
    it('should store and retrieve transitions', () => {
      // Arrange
      const issueType = 'Story';
      const currentStatus = 'To Do';

      // Act
      cache.setTransitions(issueType, currentStatus, mockTransitions);
      const retrieved = cache.getTransitions(issueType, currentStatus);

      // Assert
      expect(retrieved).toEqual(mockTransitions);
      expect(retrieved).toHaveLength(2);
    });

    it('should return null for non-existent transitions', () => {
      // Act
      const retrieved = cache.getTransitions('Story', 'To Do');

      // Assert
      expect(retrieved).toBeNull();
    });

    it('should differentiate between different issue types and statuses', () => {
      // Arrange
      const transitions1: Transition[] = [
        {
          id: 21,
          name: 'Start Progress',
          to: {
            id: '3',
            name: 'In Progress',
          },
        },
      ];
      const transitions2: Transition[] = [
        {
          id: 41,
          name: 'Close',
          to: {
            id: '6',
            name: 'Done',
          },
        },
      ];

      // Act
      cache.setTransitions('Story', 'To Do', transitions1);
      cache.setTransitions('Bug', 'To Do', transitions2);
      cache.setTransitions('Story', 'In Progress', transitions2);

      // Assert
      expect(cache.getTransitions('Story', 'To Do')).toEqual(transitions1);
      expect(cache.getTransitions('Bug', 'To Do')).toEqual(transitions2);
      expect(cache.getTransitions('Story', 'In Progress')).toEqual(transitions2);
    });
  });

  describe('Cache Key Generation', () => {
    it('should generate cache key in format "issueType:currentStatus"', () => {
      // Arrange
      const issueType = 'Story';
      const currentStatus = 'To Do';

      // Act
      const cacheKey = cache.getCacheKey(issueType, currentStatus);

      // Assert
      expect(cacheKey).toBe('Story:To Do');
    });

    it('should handle different issue types and statuses correctly', () => {
      // Act & Assert
      expect(cache.getCacheKey('Story', 'To Do')).toBe('Story:To Do');
      expect(cache.getCacheKey('Bug', 'In Progress')).toBe('Bug:In Progress');
      expect(cache.getCacheKey('Task', 'Done')).toBe('Task:Done');
    });
  });

  describe('Cache Clearing', () => {
    it('should clear all cached transitions', () => {
      // Arrange
      cache.setTransitions('Story', 'To Do', mockTransitions);
      cache.setTransitions('Bug', 'In Progress', mockTransitions);

      // Act
      cache.clearCache();

      // Assert
      expect(cache.getTransitions('Story', 'To Do')).toBeNull();
      expect(cache.getTransitions('Bug', 'In Progress')).toBeNull();
    });
  });

  describe('hasTransitions', () => {
    it('should return true for existing transitions', () => {
      // Arrange
      cache.setTransitions('Story', 'To Do', mockTransitions);

      // Act & Assert
      expect(cache.hasTransitions('Story', 'To Do')).toBe(true);
      expect(cache.hasTransitions('Bug', 'To Do')).toBe(false);
      expect(cache.hasTransitions('Story', 'In Progress')).toBe(false);
    });

    it('should return false for non-existent transitions', () => {
      // Act & Assert
      expect(cache.hasTransitions('Story', 'To Do')).toBe(false);
    });
  });

  describe('getAllCachedTransitions', () => {
    it('should return all cached transitions', () => {
      // Arrange
      const transitions1: Transition[] = [
        {
          id: 21,
          name: 'Start Progress',
          to: {
            id: '3',
            name: 'In Progress',
          },
        },
      ];
      const transitions2: Transition[] = [
        {
          id: 31,
          name: 'Resolve',
          to: {
            id: '6',
            name: 'Done',
          },
        },
      ];

      cache.setTransitions('Story', 'To Do', transitions1);
      cache.setTransitions('Bug', 'In Progress', transitions2);

      // Act
      const allCached = cache.getAllCachedTransitions();

      // Assert
      expect(allCached.size).toBe(2);
      expect(allCached.get('Story:To Do')).toEqual(transitions1);
      expect(allCached.get('Bug:In Progress')).toEqual(transitions2);
    });

    it('should return empty Map for empty cache', () => {
      // Act
      const allCached = cache.getAllCachedTransitions();

      // Assert
      expect(allCached.size).toBe(0);
    });
  });

  describe('Cache Behavior with Different Issue Types and Statuses', () => {
    it('should maintain separate cache entries for different combinations', () => {
      // Arrange
      const transitions1: Transition[] = [
        {
          id: 21,
          name: 'Start Progress',
          to: {
            id: '3',
            name: 'In Progress',
          },
        },
      ];
      const transitions2: Transition[] = [
        {
          id: 31,
          name: 'Resolve',
          to: {
            id: '6',
            name: 'Done',
          },
        },
      ];
      const transitions3: Transition[] = [
        {
          id: 41,
          name: 'Close',
          to: {
            id: '6',
            name: 'Done',
          },
        },
      ];

      // Act
      cache.setTransitions('Story', 'To Do', transitions1);
      cache.setTransitions('Story', 'In Progress', transitions2);
      cache.setTransitions('Bug', 'To Do', transitions3);

      // Assert
      expect(cache.getTransitions('Story', 'To Do')).toEqual(transitions1);
      expect(cache.getTransitions('Story', 'In Progress')).toEqual(transitions2);
      expect(cache.getTransitions('Bug', 'To Do')).toEqual(transitions3);
      expect(cache.getTransitions('Bug', 'In Progress')).toBeNull();
    });
  });
});
