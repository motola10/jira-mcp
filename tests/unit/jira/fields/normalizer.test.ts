import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import { FieldNormalizerError } from '@/jira/fields/types.js';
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

describe('FieldNormalizer', () => {
  let client: JiraClient;
  let normalizer: FieldNormalizer;

  const mockConfig = {
    baseUrl: 'https://test.atlassian.net',
    email: 'test@example.com',
    apiToken: 'test-token',
  };

  const mockFieldResponse = [
    {
      id: 'summary',
      name: 'Summary',
      custom: false,
      schema: { type: 'string', system: 'summary' },
    },
    {
      id: 'priority',
      name: 'Priority',
      custom: false,
      schema: { type: 'option', system: 'priority' },
    },
    {
      id: 'customfield_10001',
      name: 'Sprint',
      custom: true,
      schema: { type: 'array', items: 'sprint' },
    },
    {
      id: 'customfield_10002',
      name: 'Epic Link',
      custom: true,
      schema: { type: 'string', items: 'epic' },
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    client = new JiraClient(mockConfig);
    normalizer = new FieldNormalizer(client);
  });

  describe('Common Field Resolution', () => {
    it('should resolve common field "summary" correctly', async () => {
      // Act
      const fieldId = await normalizer.normalizeFieldName('summary');

      // Assert
      expect(fieldId).toBe('summary');
    });

    it('should resolve common field "priority" correctly', async () => {
      // Act
      const fieldId = await normalizer.normalizeFieldName('priority');

      // Assert
      expect(fieldId).toBe('priority');
    });

    it('should resolve common field "assignee" correctly', async () => {
      // Act
      const fieldId = await normalizer.normalizeFieldName('assignee');

      // Assert
      expect(fieldId).toBe('assignee');
    });

    it('should resolve common field "labels" correctly', async () => {
      // Act
      const fieldId = await normalizer.normalizeFieldName('labels');

      // Assert
      expect(fieldId).toBe('labels');
    });
  });

  describe('Custom Field Resolution', () => {
    it('should resolve custom fields via cache after refresh', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);

      // Act - trigger cache refresh
      await normalizer.refreshCache();
      const fieldId = await normalizer.normalizeFieldName('sprint');

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', 'field');
      expect(fieldId).toBe('customfield_10001');
    });

    it('should normalize field names with spaces', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);

      // Act
      await normalizer.refreshCache();
      const fieldId = await normalizer.normalizeFieldName('epic_link'); // Normalized from "Epic Link"

      // Assert
      expect(fieldId).toBe('customfield_10002');
    });
  });

  describe('Cache Refresh', () => {
    it('should refresh cache on cache miss', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);

      // Act - normalize field that's not in cache
      const fieldId = await normalizer.normalizeFieldName('sprint');

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', 'field');
      expect(fieldId).toBe('customfield_10001');
    });

    it('should populate cache with all fields from API response', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);

      // Act
      await normalizer.refreshCache();

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', 'field');
      // Verify multiple fields can be resolved
      const sprintId = await normalizer.normalizeFieldName('sprint');
      const epicLinkId = await normalizer.normalizeFieldName('epic_link');
      expect(sprintId).toBe('customfield_10001');
      expect(epicLinkId).toBe('customfield_10002');
    });

    it('should clear existing cache before populating new mappings', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request')
        .mockResolvedValueOnce(mockFieldResponse)
        .mockResolvedValueOnce([
          {
            id: 'customfield_10003',
            name: 'Story Points',
            custom: true,
            schema: { type: 'number' },
          },
        ]);

      // Act
      await normalizer.refreshCache();
      await normalizer.refreshCache();

      // Assert - second refresh should replace first
      const fieldId = await normalizer.normalizeFieldName('story_points');
      expect(fieldId).toBe('customfield_10003');
      // Old field should not be in cache
      try {
        await normalizer.normalizeFieldName('sprint');
        expect.fail('Should have thrown error for missing field');
      } catch (error) {
        expect(error).toBeInstanceOf(FieldNormalizerError);
      }
    });
  });

  describe('Error Handling', () => {
    it('should throw FieldNormalizerError for missing fields', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);
      await normalizer.refreshCache();

      // Act & Assert
      await expect(normalizer.normalizeFieldName('nonexistent')).rejects.toThrow(FieldNormalizerError);
      await expect(normalizer.normalizeFieldName('nonexistent')).rejects.toThrow(/not found/);
    });

    it('should include available fields in error message', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);
      await normalizer.refreshCache();

      // Act & Assert
      try {
        await normalizer.normalizeFieldName('nonexistent');
        expect.fail('Should have thrown error');
      } catch (error) {
        expect(error).toBeInstanceOf(FieldNormalizerError);
        if (error instanceof FieldNormalizerError) {
          expect(error.message).toContain('Available fields:');
        }
      }
    });

    it('should throw FieldNormalizerError on cache refresh failure', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(new Error('API error'));

      // Act & Assert
      await expect(normalizer.normalizeFieldName('sprint')).rejects.toThrow(FieldNormalizerError);
      await expect(normalizer.normalizeFieldName('sprint')).rejects.toThrow(/Unable to refresh field mappings/);
    });

    it('should handle project-specific field errors correctly', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);
      await normalizer.refreshCache();

      // Act & Assert
      try {
        await normalizer.normalizeFieldName('nonexistent', 'PROJ');
        expect.fail('Should have thrown error');
      } catch (error) {
        expect(error).toBeInstanceOf(FieldNormalizerError);
        if (error instanceof FieldNormalizerError) {
          expect(error.message).toContain('not found for project');
          expect(error.projectKey).toBe('PROJ');
        }
      }
    });
  });

  describe('Initialization and Cache Population', () => {
    it('should initialize successfully', () => {
      // Act
      const newNormalizer = new FieldNormalizer(client);

      // Assert
      expect(newNormalizer).toBeInstanceOf(FieldNormalizer);
    });

    it('should populate cache successfully on refresh', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(mockFieldResponse);

      // Act
      await normalizer.refreshCache();

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', 'field');
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Field mapping cache refreshed successfully',
        })
      );
    });

    it('should handle API errors during cache refresh', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(new Error('Network error'));

      // Act & Assert
      await expect(normalizer.refreshCache()).rejects.toThrow('Network error');
      expect(loggerModule.logger.error).toHaveBeenCalled();
    });
  });

  describe('Epic Link Field Discovery', () => {
    it('should discover Epic Link field by name variation "Epic Link"', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithEpicLink = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10014',
          name: 'Epic Link',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithEpicLink);

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(requestSpy).toHaveBeenCalledWith('GET', 'field');
      expect(fieldId).toBe('customfield_10014');
    });

    it('should discover Epic Link field by name variation "Epic"', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithEpic = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10015',
          name: 'Epic',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithEpic);

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(fieldId).toBe('customfield_10015');
    });

    it('should discover Epic Link field by name variation "Epic Name"', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithEpicName = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10016',
          name: 'Epic Name',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithEpicName);

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(fieldId).toBe('customfield_10016');
    });

    it('should discover Epic Link field by schema system "epic"', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithEpicSystem = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10017',
          name: 'Parent Epic',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithEpicSystem);

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(fieldId).toBe('customfield_10017');
    });

    it('should cache discovered Epic Link field ID', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithEpicLink = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10014',
          name: 'Epic Link',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithEpicLink);

      // Act - first call should make API call
      const fieldId1 = await normalizer.discoverEpicLinkField();
      // Second call should use cache (no additional API call)
      const fieldId2 = await normalizer.discoverEpicLinkField();

      // Assert
      expect(requestSpy).toHaveBeenCalledTimes(1);
      expect(fieldId1).toBe('customfield_10014');
      expect(fieldId2).toBe('customfield_10014');
    });

    it('should cache Epic Link field per project', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsProject1 = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10014',
          name: 'Epic Link',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const fieldsProject2 = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_20014',
          name: 'Epic Link',
          custom: true,
          schema: { type: 'string', system: 'epic' },
        },
      ];
      const requestSpy = vi.spyOn(client, 'request')
        .mockResolvedValueOnce(fieldsProject1)
        .mockResolvedValueOnce(fieldsProject2);

      // Act
      const fieldId1 = await normalizer.discoverEpicLinkField('PROJ1');
      const fieldId2 = await normalizer.discoverEpicLinkField('PROJ2');

      // Assert
      expect(fieldId1).toBe('customfield_10014');
      expect(fieldId2).toBe('customfield_20014');
      // Each project should have its own cache entry
      const cachedFieldId1 = await normalizer.discoverEpicLinkField('PROJ1');
      const cachedFieldId2 = await normalizer.discoverEpicLinkField('PROJ2');
      expect(cachedFieldId1).toBe('customfield_10014');
      expect(cachedFieldId2).toBe('customfield_20014');
      // Should only make 2 API calls (one per project)
      expect(requestSpy).toHaveBeenCalledTimes(2);
    });

    it('should fallback to standard field ID if discovery fails', async () => {
      // Arrange - remove existing Epic Link from mockFieldResponse to simulate no epic link field
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithoutEpicLink);

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(fieldId).toBe('customfield_10014'); // Fallback field ID
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Epic Link field not found via discovery, using fallback',
        })
      );
    });

    it('should fallback to standard field ID on API error', async () => {
      // Arrange
      const requestSpy = vi.spyOn(client, 'request').mockRejectedValue(new Error('API error'));

      // Act
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      expect(fieldId).toBe('customfield_10014'); // Fallback field ID
      expect(loggerModule.logger.error).toHaveBeenCalled();
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Using fallback Epic Link field ID due to discovery failure',
        })
      );
    });

    it('should validate field schema type for epic link compatibility', async () => {
      // Arrange - remove existing Epic Link, add field with name "Epic Link" but invalid schema
      const fieldsWithoutEpicLink = mockFieldResponse.filter(f => f.id !== 'customfield_10002');
      const fieldsWithInvalidEpic = [
        ...fieldsWithoutEpicLink,
        {
          id: 'customfield_10018',
          name: 'Epic Link',
          custom: true,
          schema: { type: 'number' }, // Invalid schema type
        },
      ];
      const requestSpy = vi.spyOn(client, 'request').mockResolvedValue(fieldsWithInvalidEpic);

      // Act - should skip invalid field and use fallback
      const fieldId = await normalizer.discoverEpicLinkField();

      // Assert
      // Should fallback since invalid field was skipped
      expect(fieldId).toBe('customfield_10014');
    });
  });
});
