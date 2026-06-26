import { describe, it, expect, beforeAll, afterAll, beforeEach, vi, type MockedFunction } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { Pool } from 'pg';
import { createLinkBranchToIssueHandler } from '@/mcp/tools/link-branch-to-issue.js';
import { JiraClient } from '@/jira/client/client.js';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
import { getConnectionPool, closeConnectionPool } from '@/db/connection.js';
import { getDatabase, closeDatabase } from '@/db/kysely.js';
import type { JiraApiError } from '@/jira/client/types.js';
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

describe('Link Branch to Issue Integration', () => {
  let container: Awaited<ReturnType<typeof GenericContainer.prototype.start>>;
  let pool: Pool;
  let databaseUrl: string;
  let mockJiraClient: JiraClient;
  let branchRepository: BranchRepository;
  let handler: ReturnType<typeof createLinkBranchToIssueHandler>;
  let originalDatabaseUrl: string | undefined;

  beforeAll(async () => {
    // Start PostgreSQL container
    container = await new GenericContainer('postgres:15.5-alpine')
      .withEnvironment({
        POSTGRES_DB: 'jira_mcp',
        POSTGRES_USER: 'jira_mcp_user',
        POSTGRES_PASSWORD: 'test_password',
      })
      .withExposedPorts(5432)
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    databaseUrl = `postgresql://jira_mcp_user:test_password@${host}:${port}/jira_mcp`;

    // Set DATABASE_URL for connection
    originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = databaseUrl;

    // Create connection pool for direct queries
    pool = new Pool({
      connectionString: databaseUrl,
    });

    // Create branch_mapping table schema (matching Liquibase migration)
    await pool.query(`
      CREATE TABLE branch_mapping (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_key VARCHAR(50) NOT NULL,
        repo VARCHAR(255) NOT NULL,
        branch VARCHAR(255) NOT NULL,
        timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
        CONSTRAINT branch_mapping_unique_branch UNIQUE (repo, branch),
        CONSTRAINT branch_mapping_issue_key_format CHECK (issue_key ~ '^[A-Z]+-[0-9]+$')
      )
    `);

    // Create indexes
    await pool.query(`CREATE INDEX idx_branch_mapping_issue_key ON branch_mapping(issue_key)`);
    await pool.query(`CREATE INDEX idx_branch_mapping_repo_branch ON branch_mapping(repo, branch)`);
    await pool.query(`CREATE INDEX idx_branch_mapping_timestamp ON branch_mapping(timestamp DESC)`);
    await pool.query(`CREATE INDEX idx_branch_mapping_issue_timestamp ON branch_mapping(issue_key, timestamp DESC)`);
  }, 60000); // 60 second timeout for container startup

  afterAll(async () => {
    await closeDatabase();
    await closeConnectionPool();
    await pool.end();
    await container.stop();
    if (originalDatabaseUrl) {
      process.env.DATABASE_URL = originalDatabaseUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
  });

  beforeEach(async () => {
    vi.clearAllMocks();

    // Clear branch_mapping table before each test
    await pool.query('TRUNCATE TABLE branch_mapping CASCADE');

    // Create mock JiraClient
    mockJiraClient = {
      request: vi.fn(),
    } as unknown as JiraClient;

    // Initialize repository with real database
    branchRepository = new BranchRepository();

    // Create handler with mocked JiraClient and real BranchRepository
    handler = createLinkBranchToIssueHandler(mockJiraClient, branchRepository);
  });

  describe('successful branch linking end-to-end', () => {
    it('should successfully link branch to issue with real database', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ linked: true });
      }

      // Verify issue validation was called
      expect(mockJiraClient.request).toHaveBeenCalledWith('GET', 'issue/BMAD-132');

      // Verify branch mapping was stored in database
      const dbResult = await pool.query(
        'SELECT * FROM branch_mapping WHERE issue_key = $1 AND repo = $2 AND branch = $3',
        [input.issue_key, input.repo, input.branch]
      );
      expect(dbResult.rows.length).toBe(1);
      expect(dbResult.rows[0].issue_key).toBe('BMAD-132');
      expect(dbResult.rows[0].repo).toBe('backend-api');
      expect(dbResult.rows[0].branch).toBe('feature/BMAD-132-reset-password');
      expect(dbResult.rows[0].timestamp).toBeInstanceOf(Date);
    });
  });

  describe('issue validation with real Jira API responses', () => {
    it('should reject linking if issue does not exist (404)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-999',
        repo: 'backend-api',
        branch: 'feature/BMAD-999-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 404,
        message: 'Issue not found',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ISSUE_NOT_FOUND');
        expect(result.error.message).toContain('BMAD-999');
      }

      // Verify no branch mapping was stored
      const dbResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(dbResult.rows[0].count)).toBe(0);
    });

    it('should reject linking if access denied (403)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-fix',
      };

      const mockError: JiraApiError = {
        statusCode: 403,
        message: 'Access denied',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockRejectedValue(
        mockError
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('JIRA_ACCESS_DENIED');
      }

      // Verify no branch mapping was stored
      const dbResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(dbResult.rows[0].count)).toBe(0);
    });
  });

  describe('duplicate mapping handling (UPSERT behavior)', () => {
    it('should update timestamp when linking same branch to same issue (UPSERT)', async () => {
      // Arrange
      const input = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/BMAD-132-reset-password',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act - First link
      const result1 = await handler(input);
      expect(result1.success).toBe(true);

      // Get first timestamp
      const firstResult = await pool.query(
        'SELECT timestamp FROM branch_mapping WHERE repo = $1 AND branch = $2',
        [input.repo, input.branch]
      );
      const firstTimestamp = new Date(firstResult.rows[0].timestamp);

      // Wait a bit to ensure timestamp difference
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Act - Second link (same branch to same issue)
      const result2 = await handler(input);
      expect(result2.success).toBe(true);

      // Assert - Timestamp should be updated
      const secondResult = await pool.query(
        'SELECT timestamp FROM branch_mapping WHERE repo = $1 AND branch = $2',
        [input.repo, input.branch]
      );
      const secondTimestamp = new Date(secondResult.rows[0].timestamp);

      expect(secondTimestamp.getTime()).toBeGreaterThan(firstTimestamp.getTime());

      // Verify only one row exists (UPSERT behavior)
      const countResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(countResult.rows[0].count)).toBe(1);
    });

    it('should update issue_key when linking same branch to different issue', async () => {
      // Arrange
      const input1 = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/test-branch',
      };

      const input2 = {
        issue_key: 'BMAD-200',
        repo: 'backend-api',
        branch: 'feature/test-branch', // Same branch, different issue
      };

      const mockIssueResponse1 = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      const mockIssueResponse2 = {
        id: '12346',
        key: 'BMAD-200',
        self: 'https://test.atlassian.net/rest/api/3/issue/12346',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockIssueResponse1)
        .mockResolvedValueOnce(mockIssueResponse2);

      // Act - First link
      const result1 = await handler(input1);
      expect(result1.success).toBe(true);

      // Act - Second link (same branch, different issue)
      const result2 = await handler(input2);
      expect(result2.success).toBe(true);

      // Assert - Issue key should be updated
      const dbResult = await pool.query(
        'SELECT issue_key FROM branch_mapping WHERE repo = $1 AND branch = $2',
        [input1.repo, input1.branch]
      );
      expect(dbResult.rows[0].issue_key).toBe('BMAD-200');

      // Verify only one row exists
      const countResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(countResult.rows[0].count)).toBe(1);
    });
  });

  describe('database constraints', () => {
    it('should reject invalid issue_key format (check constraint)', async () => {
      // Arrange
      const input = {
        issue_key: 'INVALID-KEY',
        repo: 'backend-api',
        branch: 'feature/test-branch',
      };

      const mockIssueResponse = {
        id: '12345',
        key: 'INVALID-KEY',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>).mockResolvedValue(
        mockIssueResponse
      );

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('DATABASE_ERROR');
        expect(result.error.message).toContain('Invalid issue key format');
      }
    });

    it('should enforce unique constraint on (repo, branch)', async () => {
      // Arrange
      const input1 = {
        issue_key: 'BMAD-132',
        repo: 'backend-api',
        branch: 'feature/test-branch',
      };

      const input2 = {
        issue_key: 'BMAD-200',
        repo: 'backend-api', // Same repo
        branch: 'feature/test-branch', // Same branch
      };

      const mockIssueResponse1 = {
        id: '12345',
        key: 'BMAD-132',
        self: 'https://test.atlassian.net/rest/api/3/issue/12345',
      };

      const mockIssueResponse2 = {
        id: '12346',
        key: 'BMAD-200',
        self: 'https://test.atlassian.net/rest/api/3/issue/12346',
      };

      (mockJiraClient.request as MockedFunction<typeof mockJiraClient.request>)
        .mockResolvedValueOnce(mockIssueResponse1)
        .mockResolvedValueOnce(mockIssueResponse2);

      // Act - First link
      const result1 = await handler(input1);
      expect(result1.success).toBe(true);

      // Act - Second link (UPSERT should update, not fail)
      const result2 = await handler(input2);
      expect(result2.success).toBe(true);

      // Assert - Only one row should exist (UPSERT updated the existing one)
      const countResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(countResult.rows[0].count)).toBe(1);

      // Verify the issue_key was updated to BMAD-200
      const dbResult = await pool.query(
        'SELECT issue_key FROM branch_mapping WHERE repo = $1 AND branch = $2',
        [input1.repo, input1.branch]
      );
      expect(dbResult.rows[0].issue_key).toBe('BMAD-200');
    });
  });
});
