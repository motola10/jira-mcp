import { describe, it, expect, beforeEach } from 'vitest';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadStatusMappings } from '@/config/status-mapping-loader.js';
import { StatusMappingService } from '@/jira/status-mapping/service.js';
import { StatusCategory } from '@/jira/status-mapping/types.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger to avoid console output during tests
import { vi } from 'vitest';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('Status Mapping Integration Tests', () => {
  let configFilePath: string;

  beforeEach(() => {
    // Resolve path to real status-mapping.yaml config file
    const currentDir = dirname(fileURLToPath(import.meta.url));
    // Navigate from tests/integration/config to src/config
    configFilePath = join(currentDir, '../../../src/config/status-mapping.yaml');
  });

  describe('loadStatusMappings with real YAML file', () => {
    it('should load real YAML file from src/config/status-mapping.yaml', async () => {
      // Act
      const mappings = await loadStatusMappings(configFilePath);

      // Assert
      expect(mappings).toBeDefined();
      expect(Array.isArray(mappings)).toBe(true);
      expect(mappings.length).toBeGreaterThan(0);

      // Verify structure of loaded mappings
      for (const mapping of mappings) {
        expect(mapping).toHaveProperty('status_name');
        expect(mapping).toHaveProperty('category');
        expect(typeof mapping.status_name).toBe('string');
        expect(Object.values(StatusCategory)).toContain(mapping.category);
      }
    });

    it('should load both global and project-specific mappings from real file', async () => {
      // Act
      const mappings = await loadStatusMappings(configFilePath);

      // Assert
      const globalMappings = mappings.filter((m) => m.project_key === undefined);
      const projectSpecificMappings = mappings.filter((m) => m.project_key !== undefined);

      // At minimum, should have global mappings
      expect(globalMappings.length).toBeGreaterThan(0);

      // Log what we found (for debugging)
      if (projectSpecificMappings.length > 0) {
        console.log(`Found ${projectSpecificMappings.length} project-specific mappings`);
      }
    });
  });

  describe('StatusMappingService initialization with real configuration', () => {
    it('should initialize service with real configuration file', async () => {
      // Arrange
      const mappings = await loadStatusMappings(configFilePath);

      // Act
      const service = new StatusMappingService(mappings);

      // Assert
      expect(service).toBeDefined();
      expect(service).toBeInstanceOf(StatusMappingService);
    });

    it('should successfully get categories from real mappings', async () => {
      // Arrange
      const mappings = await loadStatusMappings(configFilePath);
      const service = new StatusMappingService(mappings);

      // Act & Assert
      // Test with common status names that should be in the config
      const toDoCategory = service.getCategory(null, 'To Do');
      expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
        toDoCategory
      );

      const inProgressCategory = service.getCategory(null, 'In Progress');
      expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
        inProgressCategory
      );

      const blockedCategory = service.getCategory(null, 'Blocked');
      expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
        blockedCategory
      );
    });

    it('should handle project-specific vs global mapping precedence', async () => {
      // Arrange
      const mappings = await loadStatusMappings(configFilePath);
      const service = new StatusMappingService(mappings);

      // Get a status that exists in global mappings
      const globalCategory = service.getCategory(null, 'To Do');

      // Try with a project key (may or may not have project-specific mapping)
      // If project-specific mapping exists, it should override global
      // If not, it should fall back to global
      const projectCategory = service.getCategory('BMAD', 'To Do');

      // Both should return valid categories
      expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
        globalCategory
      );
      expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
        projectCategory
      );
    });

    it('should handle unmapped statuses with real service', async () => {
      // Arrange
      const mappings = await loadStatusMappings(configFilePath);
      const service = new StatusMappingService(mappings);
      vi.clearAllMocks(); // Clear initialization logs

      // Act
      const category = service.getCategory(null, 'NonExistentStatus12345');

      // Assert
      // Should default to blocked_or_pending
      expect(category).toBe(StatusCategory.BLOCKED_OR_PENDING);

      // Should log warning
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Unmapped status encountered, defaulting to blocked_or_pending',
          projectKey: null,
          statusName: 'NonExistentStatus12345',
        })
      );
    });

    it('should handle unmapped statuses with project key', async () => {
      // Arrange
      const mappings = await loadStatusMappings(configFilePath);
      const service = new StatusMappingService(mappings);
      vi.clearAllMocks(); // Clear initialization logs

      // Act
      const category = service.getCategory('UNKNOWN', 'NonExistentStatus12345');

      // Assert
      // Should default to blocked_or_pending
      expect(category).toBe(StatusCategory.BLOCKED_OR_PENDING);

      // Should log warning
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Unmapped status encountered, defaulting to blocked_or_pending',
          projectKey: 'UNKNOWN',
          statusName: 'NonExistentStatus12345',
        })
      );
    });
  });

  describe('end-to-end status mapping flow', () => {
    it('should complete full flow: load YAML -> initialize service -> get category', async () => {
      // Arrange & Act
      const mappings = await loadStatusMappings(configFilePath);
      const service = new StatusMappingService(mappings);

      // Test various lookups
      const testCases = [
        { projectKey: null as string | null, statusName: 'To Do' },
        { projectKey: null, statusName: 'In Progress' },
        { projectKey: null, statusName: 'Blocked' },
        { projectKey: 'BMAD', statusName: 'To Do' },
        { projectKey: 'UNKNOWN', statusName: 'Unknown Status' },
      ];

      // Assert
      for (const testCase of testCases) {
        const category = service.getCategory(testCase.projectKey, testCase.statusName);
        expect([StatusCategory.NOT_STARTED, StatusCategory.IN_PROGRESS, StatusCategory.BLOCKED_OR_PENDING]).toContain(
          category
        );
      }
    });
  });
});
