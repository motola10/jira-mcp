import { describe, it, expect, beforeEach } from 'vitest';
import { FieldCache } from '@/jira/fields/cache.js';
import type { FieldMapping } from '@/jira/fields/types.js';

describe('FieldCache', () => {
  let cache: FieldCache;

  beforeEach(() => {
    cache = new FieldCache();
  });

  describe('Cache Storage and Retrieval', () => {
    it('should store and retrieve global field mappings', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'customfield_10001',
        field_name: 'priority',
        field_type: 'option',
      };

      // Act
      cache.setFieldMapping(mapping);
      const fieldId = cache.getFieldId('priority');

      // Assert
      expect(fieldId).toBe('customfield_10001');
    });

    it('should store and retrieve project-specific field mappings', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'customfield_10002',
        field_name: 'sprint',
        project_key: 'PROJ',
        field_type: 'array',
      };

      // Act
      cache.setFieldMapping(mapping);
      const fieldId = cache.getFieldId('sprint', 'PROJ');

      // Assert
      expect(fieldId).toBe('customfield_10002');
    });

    it('should return null for non-existent field mappings', () => {
      // Act
      const fieldId = cache.getFieldId('nonexistent');

      // Assert
      expect(fieldId).toBeNull();
    });

    it('should differentiate between global and project-specific fields', () => {
      // Arrange
      const globalMapping: FieldMapping = {
        field_id: 'customfield_10001',
        field_name: 'priority',
        field_type: 'option',
      };
      const projectMapping: FieldMapping = {
        field_id: 'customfield_10002',
        field_name: 'priority',
        project_key: 'PROJ',
        field_type: 'option',
      };

      // Act
      cache.setFieldMapping(globalMapping);
      cache.setFieldMapping(projectMapping);

      // Assert
      expect(cache.getFieldId('priority')).toBe('customfield_10001');
      expect(cache.getFieldId('priority', 'PROJ')).toBe('customfield_10002');
    });
  });

  describe('Cache Key Strategy', () => {
    it('should use global key for fields without project key', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'summary',
        field_name: 'summary',
      };

      // Act
      cache.setFieldMapping(mapping);

      // Assert
      expect(cache.getFieldId('summary')).toBe('summary');
      expect(cache.getFieldId('summary', undefined)).toBe('summary');
    });

    it('should use project-specific key for fields with project key', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'customfield_10003',
        field_name: 'epic_link',
        project_key: 'TEST',
      };

      // Act
      cache.setFieldMapping(mapping);

      // Assert
      expect(cache.getFieldId('epic_link', 'TEST')).toBe('customfield_10003');
      expect(cache.getFieldId('epic_link')).toBeNull(); // Should not find without project key
    });
  });

  describe('Cache Clearing', () => {
    it('should clear all cached mappings', () => {
      // Arrange
      const mapping1: FieldMapping = {
        field_id: 'customfield_10001',
        field_name: 'priority',
      };
      const mapping2: FieldMapping = {
        field_id: 'summary',
        field_name: 'summary',
      };

      cache.setFieldMapping(mapping1);
      cache.setFieldMapping(mapping2);

      // Act
      cache.clearCache();

      // Assert
      expect(cache.getFieldId('priority')).toBeNull();
      expect(cache.getFieldId('summary')).toBeNull();
    });
  });

  describe('hasMapping', () => {
    it('should return true for existing global mappings', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'customfield_10001',
        field_name: 'priority',
      };
      cache.setFieldMapping(mapping);

      // Act & Assert
      expect(cache.hasMapping('priority')).toBe(true);
      expect(cache.hasMapping('nonexistent')).toBe(false);
    });

    it('should return true for existing project-specific mappings', () => {
      // Arrange
      const mapping: FieldMapping = {
        field_id: 'customfield_10002',
        field_name: 'sprint',
        project_key: 'PROJ',
      };
      cache.setFieldMapping(mapping);

      // Act & Assert
      expect(cache.hasMapping('sprint', 'PROJ')).toBe(true);
      expect(cache.hasMapping('sprint')).toBe(false);
      expect(cache.hasMapping('sprint', 'OTHER')).toBe(false);
    });
  });

  describe('getAllMappings', () => {
    it('should return all cached mappings', () => {
      // Arrange
      const mapping1: FieldMapping = {
        field_id: 'customfield_10001',
        field_name: 'priority',
      };
      const mapping2: FieldMapping = {
        field_id: 'summary',
        field_name: 'summary',
      };
      const mapping3: FieldMapping = {
        field_id: 'customfield_10002',
        field_name: 'sprint',
        project_key: 'PROJ',
      };

      cache.setFieldMapping(mapping1);
      cache.setFieldMapping(mapping2);
      cache.setFieldMapping(mapping3);

      // Act
      const allMappings = cache.getAllMappings();

      // Assert
      expect(allMappings).toHaveLength(3);
      expect(allMappings).toContainEqual(mapping1);
      expect(allMappings).toContainEqual(mapping2);
      expect(allMappings).toContainEqual(mapping3);
    });

    it('should return empty array for empty cache', () => {
      // Act
      const allMappings = cache.getAllMappings();

      // Assert
      expect(allMappings).toEqual([]);
    });
  });
});
