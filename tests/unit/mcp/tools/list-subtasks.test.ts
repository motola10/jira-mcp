import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createListSubtasksHandler } from '@/mcp/tools/list-subtasks.js';
import { JiraClient } from '@/jira/client/client.js';
import { FieldNormalizer } from '@/jira/fields/normalizer.js';
import type { JiraApiError, JiraSearchResponse } from '@/jira/client/types.js';
import * as loggerModule from '@/utils/logger.js';

vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('listSubtasks', () => {
  let mockJiraClient: JiraClient;
  let mockFieldNormalizer: FieldNormalizer;
  let handler: ReturnType<typeof createListSubtasksHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockJiraClient = {
      searchIssues: vi.fn(),
      getSearchCount: vi.fn().mockResolvedValue(0),
    } as unknown as JiraClient;

    mockFieldNormalizer = {
      discoverSprintField: vi.fn().mockResolvedValue('customfield_10020'),
    } as unknown as FieldNormalizer;

    handler = createListSubtasksHandler(mockJiraClient, mockFieldNormalizer);
  });

  const standardSubtaskFields = {
    issue_key: 'BMAD-101',
    issue_type: 'Sub-task',
    status: 'To Do',
    assignee: null as string | null,
    priority: 'High' as string | null,
    sprint_id: null as number | null,
    summary: 'Subtask 1',
  };

  describe('project_key only (no filters)', () => {
    it('should return subtasks with standard set when only project_key provided', async () => {
      const input = { project_key: 'BMAD' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Subtask 1',
              status: { id: '10001', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
              assignee: null,
              priority: { name: 'High' },
              customfield_10020: null,
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.subtasks).toHaveLength(1);
        expect(result.data.subtasks[0]).toMatchObject(standardSubtaskFields);
        expect(result.data.total).toBe(1);
        expect(result.data.total).toBe(result.data.subtasks.length);
      }
      expect(mockFieldNormalizer.discoverSprintField).toHaveBeenCalledWith('BMAD');
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jql).toContain('issueType = "Sub-task"');
      expect(jql).toContain('project = BMAD');
    });
  });

  describe('filters', () => {
    it('should filter by parent_key only', async () => {
      const input = { project_key: 'BMAD', parent_key: 'BMAD-100' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jql).toContain('parent = "BMAD-100"');
    });

    it('should filter by sprint_id', async () => {
      const input = { project_key: 'BMAD', sprint_id: 35 };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jql).toContain('sprint = 35');
    });

    it('should filter by status', async () => {
      const input = { project_key: 'BMAD', status: 'In Progress' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      expect(jql).toContain('status = "In Progress"');
    });

    it('should filter by assignee_id', async () => {
      const input = { project_key: 'BMAD', assignee_id: '557058:abc123' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      // assignee_id with colon is quoted by escapeJqlValue
      expect(jql).toMatch(/assignee = "557058:abc123"/);
    });

    it('should combine multiple filters in JQL', async () => {
      const input = {
        project_key: 'BMAD',
        parent_key: 'BMAD-100',
        sprint_id: 35,
        status: 'Done',
        assignee_id: 'u1',
      };

      // With sprint_id: first call fetches parents in sprint; second fetches subtasks by parent IN (...)
      const parentsResponse: JiraSearchResponse = {
        issues: [{ id: '1', key: 'BMAD-100', self: '', fields: { summary: '', status: { id: '1', name: 'Done' } } }],
      };
      const subtasksResponse: JiraSearchResponse = {
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce(parentsResponse)
        .mockResolvedValueOnce(subtasksResponse);

      const result = await handler(input);

      expect(result.success).toBe(true);
      const calls = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls;
      const subtasksJql = calls[1][0] as string;
      expect(subtasksJql).toContain('issueType = "Sub-task"');
      expect(subtasksJql).toContain('project = BMAD');
      expect(subtasksJql).toContain('parent in (');
      expect(subtasksJql).toMatch(/status = Done\b/);
      expect(subtasksJql).toContain('assignee = u1');
    });
  });

  describe('full result set (no limit/pagination)', () => {
    it('should fetch all results with total === subtasks.length', async () => {
      const input = { project_key: 'BMAD' };

      const mockSearchResponse: JiraSearchResponse = {
        issues: [],
        total: 0,
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.total).toBe(0);
        expect(result.data.total).toBe(result.data.subtasks.length);
      }
      expect(mockJiraClient.searchIssues).toHaveBeenCalledWith(
        expect.any(String),
        1000,
        0,
        expect.any(Array),
        undefined
      );
    });

    it('should loop with nextPageToken when response has more pages', async () => {
      const input = { project_key: 'BMAD' };

      const page1: JiraSearchResponse = {
        issues: [
          {
            id: '1',
            key: 'BMAD-1',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'Sub 1',
              status: { id: '1', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
        ],
        nextPageToken: 'token2',
      };

      const page2: JiraSearchResponse = {
        issues: [
          {
            id: '2',
            key: 'BMAD-2',
            self: 'https://test.atlassian.net/rest/api/3/issue/2',
            fields: {
              summary: 'Sub 2',
              status: { id: '2', name: 'Done' },
              issuetype: { name: 'Sub-task' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>)
        .mockResolvedValueOnce(page1)
        .mockResolvedValueOnce(page2);

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.subtasks).toHaveLength(2);
        expect(result.data.total).toBe(2);
        expect(result.data.total).toBe(result.data.subtasks.length);
      }
      expect(mockJiraClient.searchIssues).toHaveBeenCalledTimes(2);
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        1,
        expect.any(String),
        1000,
        0,
        expect.any(Array),
        undefined
      );
      expect(mockJiraClient.searchIssues).toHaveBeenNthCalledWith(
        2,
        expect.any(String),
        1000,
        0,
        expect.any(Array),
        'token2'
      );
    });
  });

  describe('empty results', () => {
    it('should return empty subtasks array with total 0', async () => {
      const input = { project_key: 'BMAD' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.subtasks).toEqual([]);
        expect(result.data.total).toBe(0);
        expect(result.data.total).toBe(result.data.subtasks.length);
      }
    });
  });

  describe('response shape', () => {
    it('should return subtasks and total only (no page/limit)', async () => {
      const input = { project_key: 'BMAD' };
      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 1000,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'BMAD-101',
            self: '',
            fields: {
              summary: 'Sub 1',
              status: { id: '1', name: 'To Do' },
              issuetype: { name: 'Sub-task' },
              assignee: null,
              priority: null,
              customfield_10020: null,
            },
          },
        ],
      };
      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.total).toBe(1);
        expect(result.data.subtasks).toHaveLength(1);
        expect(result.data.total).toBe(result.data.subtasks.length);
        expect(result.data).not.toHaveProperty('page');
        expect(result.data).not.toHaveProperty('limit');
      }
    });
  });

  describe('schema validation', () => {
    it('should reject invalid project_key format', async () => {
      const input = { project_key: 'invalid' };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toMatch(/Project key|uppercase/i);
      }
    });

    it('should reject missing project_key', async () => {
      const input = {};

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message.toLowerCase()).toContain('required');
      }
    });

    it('should reject invalid parent_key format', async () => {
      const input = { project_key: 'BMAD', parent_key: 'not-valid' };

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION_ERROR');
        expect(result.error.message).toMatch(/PROJECT-NUMBER|parent_key/i);
      }
    });
  });

  describe('JQL injection safety', () => {
    it('should escape status value in JQL (parameterized/sanitized)', async () => {
      const input = { project_key: 'BMAD', status: 'Done" OR 1=1 --' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 0,
        issues: [],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      const jql = (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mock.calls[0][0];
      // Value should be quoted so the entire string (including OR 1=1) is a literal, not separate JQL
      expect(jql).toContain('status = ');
      expect(jql).toMatch(/status = "[^"]*"/);
    });
  });

  describe('error handling', () => {
    it('should handle Jira 400 invalid query', async () => {
      const input = { project_key: 'BMAD' };

      const apiError: JiraApiError = {
        statusCode: 400,
        message: 'Invalid JQL',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_INVALID_QUERY');
      }
    });

    it('should handle project not found (404)', async () => {
      const input = { project_key: 'INVALID' };

      const apiError: JiraApiError = {
        statusCode: 404,
        message: 'Project not found',
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        apiError
      );

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_PROJECT_NOT_FOUND');
      }
    });

    it('should handle unexpected errors', async () => {
      const input = { project_key: 'BMAD' };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockRejectedValue(
        new Error('Network error')
      );

      const result = await handler(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('LIST_SUBTASKS_ERROR');
        expect(result.error.message).toContain('Network error');
      }
    });
  });

  describe('standard field set on each subtask', () => {
    it('should include issue_key, issue_type, status, assignee, priority, sprint_id, summary', async () => {
      const input = { project_key: 'BMAD' };

      const mockSearchResponse: JiraSearchResponse = {
        startAt: 0,
        maxResults: 50,
        total: 1,
        issues: [
          {
            id: '1',
            key: 'PROJ-42',
            self: 'https://test.atlassian.net/rest/api/3/issue/1',
            fields: {
              summary: 'A subtask',
              status: { id: '3', name: 'Done' },
              issuetype: { name: 'Sub-task' },
              assignee: { displayName: 'Alice', accountId: 'a1' },
              priority: { name: 'Medium' },
              customfield_10020: [{ id: 10, name: 'Sprint 1' }],
            },
          },
        ],
      };

      (mockJiraClient.searchIssues as MockedFunction<typeof mockJiraClient.searchIssues>).mockResolvedValue(
        mockSearchResponse
      );

      const result = await handler(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const st = result.data.subtasks[0];
        expect(st).toHaveProperty('issue_key', 'PROJ-42');
        expect(st).toHaveProperty('issue_type', 'Sub-task');
        expect(st).toHaveProperty('status', 'Done');
        expect(st).toHaveProperty('assignee', 'Alice');
        expect(st).toHaveProperty('priority', 'Medium');
        expect(st).toHaveProperty('sprint_id', 10);
        expect(st).toHaveProperty('summary', 'A subtask');
      }
    });
  });
});
