import { describe, it, expect } from 'vitest';
import {
  buildStandardIssueFields,
  extractSprintIdFromField,
  type JiraFieldsForStandard,
} from '@/jira/fields/standard-fields.js';

describe('standard-fields', () => {
  describe('buildStandardIssueFields', () => {
    it('should build standard set from full fields', () => {
      const fields: JiraFieldsForStandard = {
        issuetype: { name: 'Story' },
        status: { name: 'In Progress' },
        assignee: { displayName: 'Jane', accountId: 'u1' },
        priority: { name: 'High' },
      };
      const out = buildStandardIssueFields('PROJ-1', fields, 42);
      expect(out).toEqual({
        issue_key: 'PROJ-1',
        issue_type: 'Story',
        status: 'In Progress',
        assignee: 'Jane',
        priority: 'High',
        sprint_id: 42,
      });
    });

    it('should use accountId when displayName missing', () => {
      const fields: JiraFieldsForStandard = {
        issuetype: { name: 'Task' },
        status: { name: 'To Do' },
        assignee: { accountId: '557058:abc' },
        priority: null,
      };
      const out = buildStandardIssueFields('X-2', fields, null);
      expect(out.assignee).toBe('557058:abc');
      expect(out.priority).toBeNull();
      expect(out.sprint_id).toBeNull();
    });

    it('should handle null assignee and priority', () => {
      const fields: JiraFieldsForStandard = {
        issuetype: { name: 'Bug' },
        status: { name: 'Done' },
        assignee: null,
        priority: null,
      };
      const out = buildStandardIssueFields('Y-3', fields);
      expect(out).toMatchObject({
        issue_key: 'Y-3',
        issue_type: 'Bug',
        status: 'Done',
        assignee: null,
        priority: null,
        sprint_id: null,
      });
    });
  });

  describe('extractSprintIdFromField', () => {
    it('should return id from array of one sprint', () => {
      expect(extractSprintIdFromField([{ id: 10, name: 'S1' }])).toBe(10);
    });

    it('should return id from single sprint object', () => {
      expect(extractSprintIdFromField({ id: 20, name: 'S2' })).toBe(20);
    });

    it('should return null for null or undefined', () => {
      expect(extractSprintIdFromField(null)).toBeNull();
      expect(extractSprintIdFromField(undefined)).toBeNull();
    });

    it('should return null for empty array', () => {
      expect(extractSprintIdFromField([])).toBeNull();
    });

    it('should return null when id missing', () => {
      expect(extractSprintIdFromField([{ name: 'S1' }])).toBeNull();
    });
  });
});
