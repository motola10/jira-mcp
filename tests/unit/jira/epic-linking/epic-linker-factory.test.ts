import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { EpicLinkerFactory } from '@/jira/epic-linking/epic-linker-factory.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraProjectResponse } from '@/jira/projects/types.js';

describe('EpicLinkerFactory', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let factory: EpicLinkerFactory;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      discoverEpicLinkField: vi.fn(),
    } as unknown as FieldNormalizer;

    factory = new EpicLinkerFactory(mockJiraClient, mockFieldNormalizer);
  });

  describe('getEpicLinker', () => {
    it('should return ClassicEpicLinker for Classic project', async () => {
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

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue('customfield_10014');

      // Act
      const linker = await factory.getEpicLinker(projectKey);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', `project/${projectKey}`);
      expect(linker).toBeDefined();
      // Verify it's a ClassicEpicLinker by checking it uses FieldNormalizer
      const epicLinkField = await linker.getEpicLinkField(projectKey);
      expect(epicLinkField).toBe('customfield_10014');
      expect(mockFieldNormalizer.discoverEpicLinkField).toHaveBeenCalledWith(projectKey);
    });

    it('should return NextGenEpicLinker for Next-Gen project', async () => {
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
      const linker = await factory.getEpicLinker(projectKey);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', `project/${projectKey}`);
      expect(linker).toBeDefined();
      // Verify it's a NextGenEpicLinker by checking it returns "parent" field
      const epicLinkField = await linker.getEpicLinkField(projectKey);
      expect(epicLinkField).toBe('parent');
      // NextGenEpicLinker should not call FieldNormalizer
      expect(mockFieldNormalizer.discoverEpicLinkField).not.toHaveBeenCalled();
    });

    it('should cache linker instances per project type', async () => {
      // Arrange
      const classicProjectKey = 'BMAD';
      const nextGenProjectKey = 'SCRUM';
      const mockClassicProject: JiraProjectResponse = {
        id: '10000',
        key: classicProjectKey,
        name: 'BMAD Project',
        projectTypeKey: 'business',
        style: 'classic',
      };
      const mockNextGenProject: JiraProjectResponse = {
        id: '10001',
        key: nextGenProjectKey,
        name: 'SCRUM Project',
        projectTypeKey: 'software',
        style: 'next-gen',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockClassicProject) // First call for Classic
        .mockResolvedValueOnce(mockNextGenProject) // First call for Next-Gen
        .mockResolvedValueOnce(mockClassicProject); // Second call for Classic (should use cache)

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue('customfield_10014');

      // Act
      const linker1 = await factory.getEpicLinker(classicProjectKey);
      const linker2 = await factory.getEpicLinker(nextGenProjectKey);
      const linker3 = await factory.getEpicLinker(classicProjectKey);

      // Assert - Same project type should return same linker instance (cached)
      expect(linker1).toBe(linker3); // Classic linkers are the same instance
      expect(linker1).not.toBe(linker2); // Different project types return different linkers
      // Should only call API twice (once per project type, second Classic call uses cache)
      expect(mockJiraClient.request).toHaveBeenCalledTimes(2);
    });
  });
});
