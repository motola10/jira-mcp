import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { NextGenEpicLinker } from '@/jira/epic-linking/nextgen-epic-linker.js';
import { JiraClient } from '@/jira/client/client.js';

describe('NextGenEpicLinker', () => {
  let mockJiraClient: JiraClient;
  let linker: NextGenEpicLinker;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    linker = new NextGenEpicLinker(mockJiraClient);
  });

  describe('linkStoryToEpic', () => {
    it('should link story to epic using parent field', async () => {
      // Arrange
      const storyKey = 'SCRUM-1';
      const epicKey = 'SCRUM-10';
      const projectKey = 'SCRUM';

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await linker.linkStoryToEpic(storyKey, epicKey, projectKey);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith('PUT', `issue/${storyKey}`, {
        fields: {
          parent: {
            key: epicKey,
          },
        },
      });
    });
  });

  describe('removeEpicLink', () => {
    it('should remove epic link using parent field', async () => {
      // Arrange
      const storyKey = 'SCRUM-1';
      const projectKey = 'SCRUM';

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await linker.removeEpicLink(storyKey, projectKey);

      // Assert
      expect(mockJiraClient.request).toHaveBeenCalledWith('PUT', `issue/${storyKey}`, {
        fields: {
          parent: null,
        },
      });
    });
  });

  describe('getEpicLinkField', () => {
    it('should return "parent" field name', async () => {
      // Arrange
      const projectKey = 'SCRUM';

      // Act
      const fieldName = await linker.getEpicLinkField(projectKey);

      // Assert
      expect(fieldName).toBe('parent');
    });
  });

  describe('prepareEpicLinkFields', () => {
    it('should add parent field to fields object', async () => {
      // Arrange
      const fields: Record<string, unknown> = {
        summary: 'Test Story',
      };
      const epicKey = 'SCRUM-10';
      const projectKey = 'SCRUM';

      // Act
      await linker.prepareEpicLinkFields(fields, epicKey, projectKey);

      // Assert
      expect(fields.parent).toEqual({ key: epicKey });
      expect(fields.summary).toBe('Test Story'); // Other fields preserved
    });
  });
});
