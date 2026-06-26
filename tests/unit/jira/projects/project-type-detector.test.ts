import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { ProjectTypeDetector } from '@/jira/projects/project-type-detector.js';
import { JiraClient } from '@/jira/client/client.js';
import type { JiraProjectResponse } from '@/jira/projects/types.js';

describe('ProjectTypeDetector', () => {
  let mockJiraClient: JiraClient;
  let detector: ProjectTypeDetector;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    detector = new ProjectTypeDetector(mockJiraClient);
  });

  describe('detectProjectType', () => {
    it('should detect Classic project', async () => {
      // Arrange
      const projectKey = 'BMAD';
      const mockProject: JiraProjectResponse = {
        id: '10000',
        key: projectKey,
        name: 'BMAD Project',
        projectTypeKey: 'business',
        style: 'classic',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act
      const projectType = await detector.detectProjectType(projectKey);

      // Assert
      expect(projectType).toBe('classic');
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', `project/${projectKey}`);
    });

    it('should detect Next-Gen project', async () => {
      // Arrange
      const projectKey = 'SCRUM';
      const mockProject: JiraProjectResponse = {
        id: '10001',
        key: projectKey,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act
      const projectType = await detector.detectProjectType(projectKey);

      // Assert
      expect(projectType).toBe('next-gen');
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', `project/${projectKey}`);
    });

    it('should default to Classic if style field is missing', async () => {
      // Arrange
      const projectKey = 'TEST';
      const mockProject = {
        id: '10002',
        key: projectKey,
        name: 'Test Project',
        projectTypeKey: 'business',
        // style field missing
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act
      const projectType = await detector.detectProjectType(projectKey);

      // Assert
      expect(projectType).toBe('classic');
    });

    it('should default to Classic if API call fails', async () => {
      // Arrange
      const projectKey = 'TEST';
      const error = new Error('Project not found');

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        error
      );

      // Act
      const projectType = await detector.detectProjectType(projectKey);

      // Assert
      expect(projectType).toBe('classic');
    });

    it('should cache project type after first detection', async () => {
      // Arrange
      const projectKey = 'SCRUM';
      const mockProject: JiraProjectResponse = {
        id: '10001',
        key: projectKey,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act - First call
      const projectType1 = await detector.detectProjectType(projectKey);
      // Act - Second call (should use cache)
      const projectType2 = await detector.detectProjectType(projectKey);

      // Assert
      expect(projectType1).toBe('next-gen');
      expect(projectType2).toBe('next-gen');
      // Should only call API once (second call uses cache)
      expect(mockJiraClient.request).toHaveBeenCalledTimes(1);
    });
  });

  describe('getCachedProjectType', () => {
    it('should return null if project type not cached', () => {
      // Arrange
      const projectKey = 'TEST';

      // Act
      const cached = detector.getCachedProjectType(projectKey);

      // Assert
      expect(cached).toBeNull();
    });

    it('should return cached project type', async () => {
      // Arrange
      const projectKey = 'SCRUM';
      const mockProject: JiraProjectResponse = {
        id: '10001',
        key: projectKey,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act - Detect first to populate cache
      await detector.detectProjectType(projectKey);
      const cached = detector.getCachedProjectType(projectKey);

      // Assert
      expect(cached).toBe('next-gen');
    });
  });

  describe('clearCache', () => {
    it('should clear cache for specific project', async () => {
      // Arrange
      const projectKey = 'SCRUM';
      const mockProject: JiraProjectResponse = {
        id: '10001',
        key: projectKey,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockProject
      );

      // Act - Detect to populate cache
      await detector.detectProjectType(projectKey);
      expect(detector.getCachedProjectType(projectKey)).toBe('next-gen');

      // Clear cache
      detector.clearCache(projectKey);

      // Assert
      expect(detector.getCachedProjectType(projectKey)).toBeNull();
    });

    it('should clear all cache when no project key provided', async () => {
      // Arrange
      const projectKey1 = 'SCRUM';
      const projectKey2 = 'BMAD';
      const mockProject1: JiraProjectResponse = {
        id: '10001',
        key: projectKey1,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };
      const mockProject2: JiraProjectResponse = {
        id: '10002',
        key: projectKey2,
        name: 'BMAD Project',
        projectTypeKey: 'business',
        style: 'classic',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockProject1)
        .mockResolvedValueOnce(mockProject2);

      // Act - Detect both to populate cache
      await detector.detectProjectType(projectKey1);
      await detector.detectProjectType(projectKey2);

      // Clear all cache
      detector.clearCache();

      // Assert
      expect(detector.getCachedProjectType(projectKey1)).toBeNull();
      expect(detector.getCachedProjectType(projectKey2)).toBeNull();
    });
  });
});
