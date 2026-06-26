import { describe, it, expect } from 'vitest';
import { buildJqlQuery } from '@/jira/utils/jql-builder.js';
import type { ListIssuesInput } from '@/mcp/schemas/list-issues.schema.js';

describe('buildJqlQuery', () => {
  describe('basic queries', () => {
    it('should build query with project_key only', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD');
    });

    it('should build query with project_key and issue_types', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        issue_types: ['Story', 'Task'],
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('project = BMAD');
      expect(jql).toContain('issueType IN');
      expect(jql).toContain('Story');
      expect(jql).toContain('Task');
      expect(jql).toContain(' AND ');
    });

    it('should build query with project_key and sprint_id', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        sprint_id: '12345',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD AND sprint = 12345');
    });

    it('should build query with project_key and backlog_only', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        backlog_only: true,
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD AND sprint IS EMPTY');
    });

    it('should build query with project_key and assignee_id', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        assignee_id: 'dev_123',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD AND assignee = dev_123');
    });

    it('should build query with project_key and status', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        status: 'In Progress',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD AND status = "In Progress"');
    });
  });

  describe('complex queries', () => {
    it('should build query with multiple filters', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        issue_types: ['Story'],
        status: 'In Progress',
        assignee_id: 'dev_123',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('project = BMAD');
      expect(jql).toContain('issueType IN');
      expect(jql).toContain('Story');
      expect(jql).toContain('status = "In Progress"');
      expect(jql).toMatch(/assignee = dev_123/);
      // Count AND operators (should be 3 for 4 conditions)
      const andCount = (jql.match(/ AND /g) || []).length;
      expect(andCount).toBe(3);
    });

    it('should build query with all filters', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        issue_types: ['Story', 'Task'],
        sprint_id: '12345',
        assignee_id: 'dev_123',
        status: 'In Progress',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('project = BMAD');
      expect(jql).toContain('issueType IN');
      expect(jql).toContain('sprint = 12345');
      expect(jql).toContain('assignee = dev_123');
      expect(jql).toContain('status = "In Progress"');
    });
  });

  describe('value escaping', () => {
    it('should quote status values with spaces', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        status: 'In Progress',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('status = "In Progress"');
    });

    it('should quote issue types with spaces', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        issue_types: ['User Story', 'Bug Fix'],
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('"User Story"');
      expect(jql).toContain('"Bug Fix"');
    });

    it('should not quote numeric sprint_id', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        sprint_id: '12345',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('sprint = 12345');
      expect(jql).not.toContain('"12345"');
    });

    it('should not quote simple identifiers', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        assignee_id: 'dev_123',
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toContain('assignee = dev_123');
      expect(jql).not.toContain('"dev_123"');
    });
  });

  describe('edge cases', () => {
    it('should handle backlog_only false (should not add filter)', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        backlog_only: false,
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD');
      expect(jql).not.toContain('sprint IS EMPTY');
    });

    it('should handle empty issue_types array (should not add filter)', () => {
      // Arrange
      const filters: ListIssuesInput = {
        project_key: 'BMAD',
        issue_types: [],
      };

      // Act
      const jql = buildJqlQuery(filters);

      // Assert
      expect(jql).toBe('project = BMAD');
      expect(jql).not.toContain('issueType');
    });
  });
});
