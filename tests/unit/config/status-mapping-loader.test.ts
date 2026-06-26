import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { readFile } from 'fs/promises';
import * as yamlModule from 'js-yaml';
import { loadStatusMappings } from '@/config/status-mapping-loader.js';
import { StatusCategory, type StatusMappingConfig } from '@/jira/status-mapping/types.js';
import * as loggerModule from '@/utils/logger.js';

// Mock fs/promises
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
}));

// Mock js-yaml
vi.mock('js-yaml', () => ({
  load: vi.fn(),
}));

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('loadStatusMappings', () => {
  const mockReadFile = readFile as unknown as ReturnType<typeof vi.fn>;
  const mockLoad = vi.mocked(yamlModule.load);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('successful loading', () => {
    it('should load valid YAML configuration with global mappings', async () => {
      // Arrange
      const filePath = '/path/to/status-mapping.yaml';
      const yamlContent = `
        - status_name: "To Do"
          category: not_started
        - status_name: "In Progress"
          category: in_progress
      `;

      const parsedYaml = [
        { status_name: 'To Do', category: 'not_started' },
        { status_name: 'In Progress', category: 'in_progress' },
      ];

      mockReadFile.mockResolvedValue(yamlContent);
      mockLoad.mockReturnValue(parsedYaml);

      // Act
      const result = await loadStatusMappings(filePath);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        status_name: 'To Do',
        category: StatusCategory.NOT_STARTED,
      });
      expect(result[1]).toEqual({
        status_name: 'In Progress',
        category: StatusCategory.IN_PROGRESS,
      });

      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Status mappings loaded successfully',
          filePath,
          mappingCount: 2,
          projectSpecificCount: 0,
          globalCount: 2,
        })
      );
    });

    it('should load valid YAML configuration with project-specific and global mappings', async () => {
      // Arrange
      const filePath = '/path/to/status-mapping.yaml';
      const yamlContent = `
        - project_key: BMAD
          status_name: "To Do"
          category: not_started
        - status_name: "In Progress"
          category: in_progress
      `;

      const parsedYaml = [
        { project_key: 'BMAD', status_name: 'To Do', category: 'not_started' },
        { status_name: 'In Progress', category: 'in_progress' },
      ];

      mockReadFile.mockResolvedValue(yamlContent);
      mockLoad.mockReturnValue(parsedYaml);

      // Act
      const result = await loadStatusMappings(filePath);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        project_key: 'BMAD',
        status_name: 'To Do',
        category: StatusCategory.NOT_STARTED,
      });
      expect(result[1]).toEqual({
        status_name: 'In Progress',
        category: StatusCategory.IN_PROGRESS,
      });

      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Status mappings loaded successfully',
          filePath,
          mappingCount: 2,
          projectSpecificCount: 1,
          globalCount: 1,
        })
      );
    });

    it('should handle mappings with null project_key', async () => {
      // Arrange
      const filePath = '/path/to/status-mapping.yaml';
      const parsedYaml = [
        { project_key: null, status_name: 'To Do', category: 'not_started' },
      ];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act
      const result = await loadStatusMappings(filePath);

      // Assert
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        status_name: 'To Do',
        category: StatusCategory.NOT_STARTED,
      });
      // project_key should be omitted (not null)
      expect(result[0]).not.toHaveProperty('project_key');
    });
  });

  describe('validation errors', () => {
    it('should throw error if file is not found', async () => {
      // Arrange
      const filePath = '/path/to/nonexistent.yaml';
      const error = new Error('File not found');
      (error as Error & { code: string }).code = 'ENOENT';

      mockReadFile.mockRejectedValue(error);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        'Status mapping configuration file not found: /path/to/nonexistent.yaml'
      );
    });

    it('should throw error if YAML syntax is invalid', async () => {
      // Arrange
      const filePath = '/path/to/invalid.yaml';
      const yamlContent = 'invalid: yaml: content: [';

      mockReadFile.mockResolvedValue(yamlContent);
      mockLoad.mockImplementation(() => {
        throw new Error('YAML parse error');
      });

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        'Failed to parse YAML file: YAML parse error'
      );
    });

    it('should throw error if configuration is not an array', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = { status_name: 'To Do', category: 'not_started' }; // Object, not array

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        'Configuration file must contain an array of mappings'
      );
    });

    it('should throw error if configuration array is empty', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml: unknown[] = [];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        'Configuration file must contain at least one mapping'
      );
    });

    it('should throw error if status_name is missing', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ category: 'not_started' }]; // Missing status_name

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: missing required field 'status_name'"
      );
    });

    it('should throw error if status_name is empty string', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ status_name: '', category: 'not_started' }];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'status_name' must be a non-empty string"
      );
    });

    it('should throw error if category is missing', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ status_name: 'To Do' }]; // Missing category

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: missing required field 'category'"
      );
    });

    it('should throw error if category is invalid', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ status_name: 'To Do', category: 'invalid_category' }];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'category' must be one of: not_started, in_progress, blocked_or_pending. Got: invalid_category"
      );
    });

    it('should throw error if project_key is invalid format', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [
        { project_key: 'invalid-key', status_name: 'To Do', category: 'not_started' },
      ]; // Lowercase and hyphen

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'project_key' must be uppercase letters and numbers only. Got: invalid-key"
      );
    });

    it('should throw error if project_key is empty string', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ project_key: '', status_name: 'To Do', category: 'not_started' }];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'project_key' cannot be an empty string"
      );
    });

    it('should throw error if mapping is not an object', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = ['not an object']; // String instead of object

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        'Mapping at index 0: must be an object'
      );
    });

    it('should throw error if project_key is not a string', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [
        { project_key: 123, status_name: 'To Do', category: 'not_started' },
      ]; // Number instead of string

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'project_key' must be a string if provided"
      );
    });

    it('should throw error if status_name is not a string', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ status_name: 123, category: 'not_started' }]; // Number instead of string

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'status_name' must be a non-empty string"
      );
    });

    it('should throw error if category is not a string', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [{ status_name: 'To Do', category: 123 }]; // Number instead of string

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act & Assert
      await expect(loadStatusMappings(filePath)).rejects.toThrow(
        "Mapping at index 0: 'category' must be a string"
      );
    });
  });

  describe('edge cases', () => {
    it('should handle all three category values', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [
        { status_name: 'To Do', category: 'not_started' },
        { status_name: 'In Progress', category: 'in_progress' },
        { status_name: 'Blocked', category: 'blocked_or_pending' },
      ];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act
      const result = await loadStatusMappings(filePath);

      // Assert
      expect(result).toHaveLength(3);
      expect(result[0].category).toBe(StatusCategory.NOT_STARTED);
      expect(result[1].category).toBe(StatusCategory.IN_PROGRESS);
      expect(result[2].category).toBe(StatusCategory.BLOCKED_OR_PENDING);
    });

    it('should handle valid project key formats', async () => {
      // Arrange
      const filePath = '/path/to/config.yaml';
      const parsedYaml = [
        { project_key: 'BMAD', status_name: 'To Do', category: 'not_started' },
        { project_key: 'PROJ123', status_name: 'In Progress', category: 'in_progress' },
        { project_key: 'ABC', status_name: 'Blocked', category: 'blocked_or_pending' },
      ];

      mockReadFile.mockResolvedValue('yaml content');
      mockLoad.mockReturnValue(parsedYaml);

      // Act
      const result = await loadStatusMappings(filePath);

      // Assert
      expect(result).toHaveLength(3);
      expect(result[0].project_key).toBe('BMAD');
      expect(result[1].project_key).toBe('PROJ123');
      expect(result[2].project_key).toBe('ABC');
    });
  });
});
