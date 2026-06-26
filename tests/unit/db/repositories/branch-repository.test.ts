import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { BranchRepository } from '@/db/repositories/branch-repository.js';
import { getDatabase } from '@/db/kysely.js';
import type { Kysely } from 'kysely';
import type { Database } from '@/db/schema/index.js';
import { sql } from 'kysely';

// Mock Kysely database
vi.mock('@/db/kysely.js', () => ({
  getDatabase: vi.fn(),
}));

// Mock logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('BranchRepository', () => {
  let branchRepository: BranchRepository;
  let mockDb: Kysely<Database>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock Kysely database instance
    mockDb = {
      insertInto: vi.fn().mockReturnThis(),
      selectFrom: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      selectAll: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      onConflict: vi.fn().mockReturnThis(),
      returningAll: vi.fn().mockReturnThis(),
      execute: vi.fn(),
      executeTakeFirst: vi.fn(),
      executeTakeFirstOrThrow: vi.fn(),
      fn: {
        now: vi.fn(),
      },
    } as unknown as Kysely<Database>;

    (getDatabase as MockedFunction<typeof getDatabase>).mockReturnValue(mockDb);

    branchRepository = new BranchRepository();
  });

  describe('createBranchMapping', () => {
    it('should create branch mapping successfully', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';
      const mockTimestamp = new Date('2025-01-26T10:00:00Z');
      const mockId = '550e8400-e29b-41d4-a716-446655440000';

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId,
          issue_key: issueKey,
          repo,
          branch,
          timestamp: mockTimestamp,
        }),
      };

      const mockConflictBuilder = {
        columns: vi.fn().mockReturnThis(),
        doUpdateSet: vi.fn().mockReturnThis(),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );
      (mockQueryBuilder.onConflict as MockedFunction<any>).mockImplementation((fn) => {
        const conflictBuilder = fn(mockConflictBuilder);
        return mockQueryBuilder;
      });

      // Act
      const result = await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Assert
      expect(result).toEqual({
        id: mockId,
        issue_key: issueKey,
        repo,
        branch,
        timestamp: mockTimestamp,
      });
      expect(mockDb.insertInto).toHaveBeenCalledWith('branch_mapping');
      expect(mockQueryBuilder.values).toHaveBeenCalledWith({
        issue_key: issueKey,
        repo,
        branch,
      });
    });

    it('should handle duplicate mapping (UPSERT: updates timestamp)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';
      const mockTimestamp = new Date('2025-01-26T11:00:00Z');
      const mockId = '550e8400-e29b-41d4-a716-446655440000';

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId,
          issue_key: issueKey,
          repo,
          branch,
          timestamp: mockTimestamp,
        }),
      };

      const mockConflictBuilder = {
        columns: vi.fn().mockReturnThis(),
        doUpdateSet: vi.fn().mockReturnThis(),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );
      (mockQueryBuilder.onConflict as MockedFunction<any>).mockImplementation((fn) => {
        const conflictBuilder = fn(mockConflictBuilder);
        return mockQueryBuilder;
      });

      // Act
      const result = await branchRepository.createBranchMapping(issueKey, repo, branch);

      // Assert
      expect(result).toEqual({
        id: mockId,
        issue_key: issueKey,
        repo,
        branch,
        timestamp: mockTimestamp,
      });
      expect(mockConflictBuilder.columns).toHaveBeenCalledWith(['repo', 'branch']);
      expect(mockConflictBuilder.doUpdateSet).toHaveBeenCalledWith({
        issue_key: issueKey,
        timestamp: sql`NOW() AT TIME ZONE 'UTC'`,
      });
    });

    it('should support multiple branches per issue', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch1 = 'feature/BMAD-132-reset-password';
      const branch2 = 'feature/BMAD-132-ui-update';
      const mockTimestamp = new Date('2025-01-26T10:00:00Z');
      const mockId1 = '550e8400-e29b-41d4-a716-446655440001';
      const mockId2 = '550e8400-e29b-41d4-a716-446655440002';

      const mockQueryBuilder1 = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId1,
          issue_key: issueKey,
          repo,
          branch: branch1,
          timestamp: mockTimestamp,
        }),
      };

      const mockQueryBuilder2 = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId2,
          issue_key: issueKey,
          repo,
          branch: branch2,
          timestamp: mockTimestamp,
        }),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>)
        .mockReturnValueOnce(mockQueryBuilder1 as any)
        .mockReturnValueOnce(mockQueryBuilder2 as any);

      // Act
      const result1 = await branchRepository.createBranchMapping(issueKey, repo, branch1);
      const result2 = await branchRepository.createBranchMapping(issueKey, repo, branch2);

      // Assert
      expect(result1.branch).toBe(branch1);
      expect(result2.branch).toBe(branch2);
      expect(result1.issue_key).toBe(issueKey);
      expect(result2.issue_key).toBe(issueKey);
    });

    it('should support multiple repos', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo1 = 'backend-api';
      const repo2 = 'frontend-app';
      const branch = 'feature/BMAD-132-reset-password';
      const mockTimestamp = new Date('2025-01-26T10:00:00Z');
      const mockId1 = '550e8400-e29b-41d4-a716-446655440001';
      const mockId2 = '550e8400-e29b-41d4-a716-446655440002';

      const mockQueryBuilder1 = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId1,
          issue_key: issueKey,
          repo: repo1,
          branch,
          timestamp: mockTimestamp,
        }),
      };

      const mockQueryBuilder2 = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockResolvedValue({
          id: mockId2,
          issue_key: issueKey,
          repo: repo2,
          branch,
          timestamp: mockTimestamp,
        }),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>)
        .mockReturnValueOnce(mockQueryBuilder1 as any)
        .mockReturnValueOnce(mockQueryBuilder2 as any);

      // Act
      const result1 = await branchRepository.createBranchMapping(issueKey, repo1, branch);
      const result2 = await branchRepository.createBranchMapping(issueKey, repo2, branch);

      // Assert
      expect(result1.repo).toBe(repo1);
      expect(result2.repo).toBe(repo2);
      expect(result1.issue_key).toBe(issueKey);
      expect(result2.issue_key).toBe(issueKey);
    });

    it('should handle database error (connection error)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockRejectedValue(
          new Error('connection timeout')
        ),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(
        branchRepository.createBranchMapping(issueKey, repo, branch)
      ).rejects.toThrow('Database connection failed. Please check database configuration.');
    });

    it('should handle constraint violation (invalid issue key format)', async () => {
      // Arrange
      const issueKey = 'INVALID-KEY';
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      const mockQueryBuilder = {
        values: vi.fn().mockReturnThis(),
        onConflict: vi.fn().mockReturnThis(),
        returningAll: vi.fn().mockReturnThis(),
        executeTakeFirstOrThrow: vi.fn().mockRejectedValue(
          new Error('violates check constraint branch_mapping_issue_key_format')
        ),
      };

      (mockDb.insertInto as MockedFunction<typeof mockDb.insertInto>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(
        branchRepository.createBranchMapping(issueKey, repo, branch)
      ).rejects.toThrow(`Invalid issue key format: '${issueKey}'. Expected format: PROJECT-123`);
    });
  });

  describe('getBranchesForIssue', () => {
    it('should return all branches for issue (multiple branches per issue)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const mockTimestamp1 = new Date('2025-01-26T11:00:00Z');
      const mockTimestamp2 = new Date('2025-01-26T10:00:00Z');
      const mockBranches = [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          issue_key: issueKey,
          repo: 'backend-api',
          branch: 'feature/BMAD-132-reset-password',
          timestamp: mockTimestamp1,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440002',
          issue_key: issueKey,
          repo: 'backend-api',
          branch: 'feature/BMAD-132-ui-update',
          timestamp: mockTimestamp2,
        },
      ];

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockBranches),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0].branch).toBe('feature/BMAD-132-reset-password');
      expect(result[1].branch).toBe('feature/BMAD-132-ui-update');
      expect(mockDb.selectFrom).toHaveBeenCalledWith('branch_mapping');
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('issue_key', '=', issueKey);
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
    });

    it('should return branches ordered by timestamp DESC (latest first)', async () => {
      // Arrange
      const issueKey = 'BMAD-132';
      const mockTimestamp1 = new Date('2025-01-26T11:00:00Z');
      const mockTimestamp2 = new Date('2025-01-26T10:00:00Z');
      const mockBranches = [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          issue_key: issueKey,
          repo: 'backend-api',
          branch: 'feature/BMAD-132-latest',
          timestamp: mockTimestamp1,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440002',
          issue_key: issueKey,
          repo: 'backend-api',
          branch: 'feature/BMAD-132-older',
          timestamp: mockTimestamp2,
        },
      ];

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockBranches),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0].timestamp.getTime()).toBeGreaterThan(result[1].timestamp.getTime());
    });

    it('should return empty array when no branches found for issue', async () => {
      // Arrange
      const issueKey = 'BMAD-999';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue([]),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await branchRepository.getBranchesForIssue(issueKey);

      // Assert
      expect(result).toEqual([]);
    });

    it('should handle database error', async () => {
      // Arrange
      const issueKey = 'BMAD-132';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        execute: vi.fn().mockRejectedValue(new Error('connection timeout')),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(branchRepository.getBranchesForIssue(issueKey)).rejects.toThrow(
        'Database connection failed. Please check database configuration.'
      );
    });
  });

  describe('getIssueForBranch', () => {
    it('should return issue for branch (forward lookup)', async () => {
      // Arrange
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';
      const issueKey = 'BMAD-132';
      const mockTimestamp = new Date('2025-01-26T10:00:00Z');
      const mockMapping = {
        id: '550e8400-e29b-41d4-a716-446655440000',
        issue_key: issueKey,
        repo,
        branch,
        timestamp: mockTimestamp,
      };

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(mockMapping),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await branchRepository.getIssueForBranch(repo, branch);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.issue_key).toBe(issueKey);
      expect(result?.repo).toBe(repo);
      expect(result?.branch).toBe(branch);
      expect(mockDb.selectFrom).toHaveBeenCalledWith('branch_mapping');
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('repo', '=', repo);
    });

    it('should return null when branch mapping not found', async () => {
      // Arrange
      const repo = 'backend-api';
      const branch = 'feature/non-existent-branch';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(null),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act
      const result = await branchRepository.getIssueForBranch(repo, branch);

      // Assert
      expect(result).toBeNull();
    });

    it('should handle database error', async () => {
      // Arrange
      const repo = 'backend-api';
      const branch = 'feature/BMAD-132-reset-password';

      const mockQueryBuilder = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockRejectedValue(new Error('connection timeout')),
      };

      (mockDb.selectFrom as MockedFunction<typeof mockDb.selectFrom>).mockReturnValue(
        mockQueryBuilder as any
      );

      // Act & Assert
      await expect(branchRepository.getIssueForBranch(repo, branch)).rejects.toThrow(
        'Database connection failed. Please check database configuration.'
      );
    });
  });
});
