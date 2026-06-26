import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { Pool } from 'pg';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
import { getConnectionPool, closeConnectionPool } from '@/db/connection.js';
import { getDatabase, closeDatabase } from '@/db/kysely.js';

describe('Branch Repository Integration', () => {
  let container: Awaited<ReturnType<typeof GenericContainer.prototype.start>>;
  let pool: Pool;
  let databaseUrl: string;
  let branchRepository: BranchRepository;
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
    // Clear branch_mapping table before each test
    await pool.query('TRUNCATE TABLE branch_mapping CASCADE');

    // Initialize repository
    branchRepository = new BranchRepository();
  });

  describe('Database Schema Verification', () => {
    it('should verify table created with correct columns', async () => {
      // Act
      const result = await pool.query(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_name = 'branch_mapping'
        ORDER BY ordinal_position
      `);

      // Assert
      const columns = result.rows.map((row) => ({
        name: row.column_name,
        type: row.data_type,
        nullable: row.is_nullable,
      }));

      expect(columns).toContainEqual({ name: 'id', type: 'uuid', nullable: 'NO' });
      expect(columns).toContainEqual({ name: 'issue_key', type: 'character varying', nullable: 'NO' });
      expect(columns).toContainEqual({ name: 'repo', type: 'character varying', nullable: 'NO' });
      expect(columns).toContainEqual({ name: 'branch', type: 'character varying', nullable: 'NO' });
      expect(columns).toContainEqual({ name: 'timestamp', type: 'timestamp with time zone', nullable: 'NO' });
    });

    it('should verify indexes created', async () => {
      // Act
      const result = await pool.query(`
        SELECT indexname
        FROM pg_indexes
        WHERE tablename = 'branch_mapping'
        ORDER BY indexname
      `);

      // Assert
      const indexNames = result.rows.map((row) => row.indexname);
      expect(indexNames).toContain('idx_branch_mapping_issue_key');
      expect(indexNames).toContain('idx_branch_mapping_repo_branch');
      expect(indexNames).toContain('idx_branch_mapping_timestamp');
      expect(indexNames).toContain('idx_branch_mapping_issue_timestamp');
      expect(indexNames).toContain('branch_mapping_pkey'); // Primary key index
    });

    it('should verify unique constraint on (repo, branch)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      // Act - Create first mapping
      await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Assert - Attempting to create duplicate should update timestamp (UPSERT)
      const result = await branchRepository.createBranchMapping(issueKey, repo, branch);
      expect(result.repo).toBe(repo);
      expect(result.branch).toBe(branch);

      // Verify only one row exists
      const countResult = await pool.query('SELECT COUNT(*) as count FROM branch_mapping');
      expect(parseInt(countResult.rows[0].count)).toBe(1);
    });

    it('should verify check constraint on issue_key format', async () => {
      // Arrange
      const invalidIssueKey = 'INVALID-KEY';
      const repo = 'backend-api';
      const branch = 'feature/test-branch';

      // Act & Assert
      await expect(
        branchRepository.createBranchMapping(invalidIssueKey, repo, branch)
      ).rejects.toThrow('Invalid issue key format');
    });
  });

  describe('createBranchMapping', () => {
    it('should create branch mapping with real database', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      // Act
      const result = await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Assert
      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.issue_key).toBe(issueKey);
      expect(result.repo).toBe(repo);
      expect(result.branch).toBe(branch);
      expect(result.timestamp).toBeInstanceOf(Date);
    });

    it('should handle duplicate mapping (UPSERT updates timestamp)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      // Act - Create first mapping
      const firstResult = await branchRepository.createBranchMapping(issueKey, repo, branch);
      const firstTimestamp = firstResult.timestamp;

      // Wait a bit to ensure timestamp difference
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Act - Create duplicate (should update timestamp)
      const secondResult = await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Assert
      expect(secondResult.id).toBe(firstResult.id); // Same record
      expect(secondResult.timestamp.getTime()).toBeGreaterThanOrEqual(firstTimestamp.getTime());
    });
  });

  describe('getBranchesForIssue', () => {
    it('should return all branches for issue with real database', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-reset-password');
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-ui-update');

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0].issue_key).toBe(issueKey);
      expect(result[1].issue_key).toBe(issueKey);
    });

    it('should return branches ordered by timestamp DESC (latest first)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const firstMapping = await branchRepository.createBranchMapping(
        issueKey,
        'backend-api',
        'feature/BMAD-132-first'
      );

      // Wait to ensure timestamp difference
      await new Promise((resolve) => setTimeout(resolve, 100));

      const secondMapping = await branchRepository.createBranchMapping(
        issueKey,
        'backend-api',
        'feature/BMAD-132-second'
      );

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0].branch).toBe('feature/BMAD-132-second'); // Latest first
      expect(result[1].branch).toBe('feature/BMAD-132-first');
      expect(result[0].timestamp.getTime()).toBeGreaterThanOrEqual(result[1].timestamp.getTime());
    });

    it('should return empty array when no branches found for issue', async () => {
      // Act
      const result = await branchRepository.getBranchesForIssue('BMAD-999');

      // Assert
      expect(result).toEqual([]);
    });
  });

  describe('getIssueForBranch', () => {
    it('should return issue for branch with real database', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';
      await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Act
      const result = await branchRepository.getIssueForBranch(repo, branch);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.issue_key).toBe(issueKey);
      expect(result?.repo).toBe(repo);
      expect(result?.branch).toBe(branch);
    });

    it('should return null when branch mapping not found', async () => {
      // Act
      const result = await branchRepository.getIssueForBranch('backend-api', 'feature/non-existent');

      // Assert
      expect(result).toBeNull();
    });
  });

  describe('Multiple Branches Per Issue', () => {
    it('should support multiple branches per issue', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-reset-password');
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-ui-update');
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-api-changes');

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toHaveLength(3);
      result.forEach((mapping) => {
        expect(mapping.issue_key).toBe(issueKey);
      });
    });
  });

  describe('Multiple Repos', () => {
    it('should support multiple repos (multi-repo projects)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      await branchRepository.createBranchMapping(issueKey, 'backend-api', 'feature/BMAD-132-reset-password');
      await branchRepository.createBranchMapping(issueKey, 'frontend-app', 'feature/BMAD-132-reset-password');
      await branchRepository.createBranchMapping(issueKey, 'mobile-app', 'feature/BMAD-132-reset-password');

      // Act
      const backendResult = await branchRepository.getIssueForBranch('backend-api', 'feature/BMAD-132-reset-password');
      const frontendResult = await branchRepository.getIssueForBranch('frontend-app', 'feature/BMAD-132-reset-password');
      const mobileResult = await branchRepository.getIssueForBranch('mobile-app', 'feature/BMAD-132-reset-password');

      // Assert
      expect(backendResult?.issue_key).toBe(issueKey);
      expect(frontendResult?.issue_key).toBe(issueKey);
      expect(mobileResult?.issue_key).toBe(issueKey);
    });
  });

  describe('Connection Pooling', () => {
    it('should support concurrent operations', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const operations = Array.from({ length: 10 }, (_, i) =>
        branchRepository.createBranchMapping(
          issueKey,
          `repo-${i % 3}`,
          `feature/BMAD-132-branch-${i}`
        )
      );

      // Act - Execute all operations concurrently
      const results = await Promise.all(operations);

      // Assert
      expect(results).toHaveLength(10);
      results.forEach((result) => {
        expect(result.issue_key).toBe(issueKey);
        expect(result.id).toBeDefined();
      });

      // Verify all mappings were created
      const allBranches = await branchRepository.getBranchesForIssue(issueKey);
      expect(allBranches.length).toBeGreaterThanOrEqual(3); // At least 3 unique (repo, branch) pairs
    });
  });
});
