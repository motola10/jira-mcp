import { describe, it, expect, beforeEach, vi } from 'vitest';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { StatusCategory, type StatusMapping } from '@/jira/status-mapping/types.js';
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

describe('StatusMappingService', () => {
  let service: StatusMappingService;

  beforeEach(() => {
    // Clear all mocks before each test
    vi.clearAllMocks();
  });

  describe('constructor and cache initialization', () => {
    it('should initialize cache with valid mappings', () => {
      // Arrange
      const mappings: StatusMapping[] = [
        { status_name: 'To Do', category: StatusCategory.NOT_STARTED },
        { status_name: 'In Progress', category: StatusCategory.IN_PROGRESS },
        { status_name: 'Blocked', category: StatusCategory.BLOCKED_OR_PENDING },
      ];

      // Act
      service = new StatusMappingService(mappings);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Status mapping cache initialized',
          totalMappings: 3,
          globalMappings: 3,
          projectSpecificMappings: 0,
          projectsConfigured: 0,
        })
      );
    });

    it('should initialize cache with project-specific and global mappings', () => {
      // Arrange
      const mappings: StatusMapping[] = [
        { project_key: 'BMAD', status_name: 'To Do', category: StatusCategory.NOT_STARTED },
        { project_key: 'BMAD', status_name: 'In Progress', category: StatusCategory.IN_PROGRESS },
        { status_name: 'Done', category: StatusCategory.IN_PROGRESS },
        { status_name: 'Blocked', category: StatusCategory.BLOCKED_OR_PENDING },
      ];

      // Act
      service = new StatusMappingService(mappings);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Status mapping cache initialized',
          totalMappings: 4,
          globalMappings: 2,
          projectSpecificMappings: 2,
          projectsConfigured: 1,
          projectKeys: ['BMAD'],
        })
      );
    });

    it('should handle empty mappings array', () => {
      // Arrange
      const mappings: StatusMapping[] = [];

      // Act
      service = new StatusMappingService(mappings);

      // Assert
      expect(loggerModule.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Status mapping cache initialized',
          totalMappings: 0,
          globalMappings: 0,
          projectSpecificMappings: 0,
          projectsConfigured: 0,
        })
      );
    });
  });

  describe('getCategory', () => {
    beforeEach(() => {
      // Setup service with test mappings
      const mappings: StatusMapping[] = [
        // Global mappings
        { status_name: 'To Do', category: StatusCategory.NOT_STARTED },
        { status_name: 'In Progress', category: StatusCategory.IN_PROGRESS },
        { status_name: 'Blocked', category: StatusCategory.BLOCKED_OR_PENDING },
        // Project-specific mappings
        { project_key: 'BMAD', status_name: 'To Do', category: StatusCategory.IN_PROGRESS }, // Override global
        { project_key: 'BMAD', status_name: 'Custom Status', category: StatusCategory.NOT_STARTED },
        { project_key: 'PROJ', status_name: 'Review', category: StatusCategory.IN_PROGRESS },
      ];

      service = new StatusMappingService(mappings);
      vi.clearAllMocks(); // Clear constructor logs
    });

    it('should return project-specific mapping when project key is provided', () => {
      // Arrange
      const projectKey = 'BMAD';
      const statusName = 'To Do';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.IN_PROGRESS); // Project-specific overrides global
    });

    it('should return global mapping when project-specific mapping not found', () => {
      // Arrange
      const projectKey = 'BMAD';
      const statusName = 'In Progress'; // Not in project-specific, should use global

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.IN_PROGRESS); // From global mapping
    });

    it('should return global mapping when project key is null', () => {
      // Arrange
      const projectKey = null;
      const statusName = 'To Do';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.NOT_STARTED); // From global mapping
    });

    it('should return global mapping when project key is not configured', () => {
      // Arrange
      const projectKey = 'UNKNOWN';
      const statusName = 'To Do';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.NOT_STARTED); // From global mapping
    });

    it('should return default category and log warning for unmapped status', () => {
      // Arrange
      const projectKey = 'BMAD';
      const statusName = 'Unknown Status';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.BLOCKED_OR_PENDING); // Default
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Unmapped status encountered, defaulting to blocked_or_pending',
          projectKey: 'BMAD',
          statusName: 'Unknown Status',
        })
      );
    });

    it('should return default category and log warning for unmapped status with null project key', () => {
      // Arrange
      const projectKey = null;
      const statusName = 'Unknown Status';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.BLOCKED_OR_PENDING); // Default
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Unmapped status encountered, defaulting to blocked_or_pending',
          projectKey: null,
          statusName: 'Unknown Status',
        })
      );
    });

    it('should handle status name with whitespace', () => {
      // Arrange
      const projectKey = 'BMAD';
      const statusName = '  To Do  '; // With whitespace

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.IN_PROGRESS); // Project-specific mapping
    });

    it('should handle project key with whitespace', () => {
      // Arrange
      const projectKey = '  BMAD  '; // With whitespace
      const statusName = 'To Do';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      expect(category).toBe(StatusCategory.IN_PROGRESS); // Project-specific mapping
    });

    it('should prioritize project-specific mapping over global mapping', () => {
      // Arrange
      const projectKey = 'BMAD';
      const statusName = 'To Do';

      // Act
      const category = service.getCategory(projectKey, statusName);

      // Assert
      // Global mapping says NOT_STARTED, but project-specific says IN_PROGRESS
      expect(category).toBe(StatusCategory.IN_PROGRESS); // Project-specific takes precedence
    });

    it('should handle multiple projects with different mappings', () => {
      // Arrange
      const projectKey1 = 'BMAD';
      const projectKey2 = 'PROJ';
      const statusName = 'Review';

      // Act
      const category1 = service.getCategory(projectKey1, statusName);
      const category2 = service.getCategory(projectKey2, statusName);

      // Assert
      expect(category1).toBe(StatusCategory.BLOCKED_OR_PENDING); // Unmapped for BMAD, defaults
      expect(category2).toBe(StatusCategory.IN_PROGRESS); // Mapped for PROJ
    });
  });
});
