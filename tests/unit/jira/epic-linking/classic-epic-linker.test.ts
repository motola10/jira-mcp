import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { ClassicEpicLinker } from '@/jira/epic-linking/classic-epic-linker.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';

describe('ClassicEpicLinker', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let linker: ClassicEpicLinker;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      discoverEpicLinkField: vi.fn(),
    } as unknown as FieldNormalizer;

    linker = new ClassicEpicLinker(mockJiraClient, mockFieldNormalizer);
  });

  describe('linkStoryToEpic', () => {
    it('should link story to epic using Epic Link custom field', async () => {
      // Arrange
      const storyKey = 'BMAD-1';
      const epicKey = 'BMAD-10';
      const projectKey = 'BMAD';
      const epicLinkFieldId = 'customfield_10014';

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue(epicLinkFieldId);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await linker.linkStoryToEpic(storyKey, epicKey, projectKey);

      // Assert
      expect(mockFieldNormalizer.discoverEpicLinkField).toHaveBeenCalledWith(projectKey);
      expect(mockJiraClient.request).toHaveBeenCalledWith('PUT', `issue/${storyKey}`, {
        fields: {
          [epicLinkFieldId]: epicKey,
        },
      });
    });

    it('should throw error if Epic Link field discovery fails', async () => {
      // Arrange
      const storyKey = 'BMAD-1';
      const epicKey = 'BMAD-10';
      const projectKey = 'BMAD';
      const error = new Error('Epic Link field not found');

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockRejectedValue(error);

      // Act & Assert
      await expect(linker.linkStoryToEpic(storyKey, epicKey, projectKey)).rejects.toThrow(error);
    });
  });

  describe('removeEpicLink', () => {
    it('should remove epic link using Epic Link custom field', async () => {
      // Arrange
      const storyKey = 'BMAD-1';
      const projectKey = 'BMAD';
      const epicLinkFieldId = 'customfield_10014';

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue(epicLinkFieldId);

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        undefined
      );

      // Act
      await linker.removeEpicLink(storyKey, projectKey);

      // Assert
      expect(mockFieldNormalizer.discoverEpicLinkField).toHaveBeenCalledWith(projectKey);
      expect(mockJiraClient.request).toHaveBeenCalledWith('PUT', `issue/${storyKey}`, {
        fields: {
          [epicLinkFieldId]: null,
        },
      });
    });
  });

  describe('getEpicLinkField', () => {
    it('should return Epic Link field ID', async () => {
      // Arrange
      const projectKey = 'BMAD';
      const epicLinkFieldId = 'customfield_10014';

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue(epicLinkFieldId);

      // Act
      const fieldId = await linker.getEpicLinkField(projectKey);

      // Assert
      expect(fieldId).toBe(epicLinkFieldId);
      expect(mockFieldNormalizer.discoverEpicLinkField).toHaveBeenCalledWith(projectKey);
    });
  });

  describe('prepareEpicLinkFields', () => {
    it('should add Epic Link field to fields object', async () => {
      // Arrange
      const fields: Record<string, unknown> = {
        summary: 'Test Story',
      };
      const epicKey = 'BMAD-10';
      const projectKey = 'BMAD';
      const epicLinkFieldId = 'customfield_10014';

      (mockFieldNormalizer.discoverEpicLinkField as MockedFunction<
        typeof mockFieldNormalizer.discoverEpicLinkField
      >).mockResolvedValue(epicLinkFieldId);

      // Act
      await linker.prepareEpicLinkFields(fields, epicKey, projectKey);

      // Assert
      expect(fields[epicLinkFieldId]).toBe(epicKey);
      expect(fields.summary).toBe('Test Story'); // Other fields preserved
    });
  });
});
