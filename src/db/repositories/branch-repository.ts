import { logger } from '@/utils/logger.js';
import { getDatabase } from '../kysely.js';
import type { Database, BranchMappingSelect } from '../schema/index.js';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Branch Repository
 * 
 * Data access layer for branch mapping. Provides type-safe queries for branch
 * mapping operations using Kysely query builder.
 * 
 * Responsibilities:
 * - Create branch mappings (with UPSERT support for duplicate handling)
 * - Query branches for an issue (reverse lookup: multiple branches per issue)
 * - Query issue for a branch (forward lookup: which issue is this branch linked to)
 * - Support multiple branches per issue (one issue can have multiple branches)
 * - Support multiple repos (multi-repo projects)
 * - Use connection pooling for concurrent operations
 */
export class BranchRepository {
  private db: Kysely<Database>;

  /**
   * Create a new BranchRepository instance
   * 
   * @param db - Optional Kysely database instance (defaults to shared instance)
   */
  constructor(db?: Kysely<Database>) {
    this.db = db ?? getDatabase();
  }

  /**
   * Create a branch mapping (UPSERT pattern)
   * 
   * Inserts a new branch mapping or updates the timestamp if the (repo, branch)
   * combination already exists. This allows reassigning a branch to a different
   * issue by updating the timestamp.
   * 
   * @param issueKey - Jira issue key (e.g., "BMAD-132")
   * @param repo - Repository identifier (e.g., "backend-api", full URL, or name)
   * @param branch - Git branch name (e.g., "feature/BMAD-132-reset-password")
   * @returns Promise that resolves to the created/updated branch mapping
   * @throws Error if database operation fails or constraint violation
   */
  async createBranchMapping(
    issueKey: string,
    repo: string,
    branch: string
  ): Promise<BranchMappingSelect> {
    try {
      // UPSERT pattern: INSERT ... ON CONFLICT (repo, branch) DO UPDATE SET timestamp = NOW()
      const result = await this.db
        .insertInto('branch_mapping')
        .values({
          issue_key: issueKey,
          repo,
          branch,
        })
        .onConflict((oc) =>
          oc.columns(['repo', 'branch']).doUpdateSet({
            issue_key: issueKey,
            timestamp: sql`NOW() AT TIME ZONE 'UTC'`,
          })
        )
        .returningAll()
        .executeTakeFirstOrThrow();

      logger.debug({
        msg: 'Branch mapping created/updated successfully',
        id: result.id,
        issueKey: result.issue_key,
        repo: result.repo,
        branch: result.branch,
      });

      return this.mapRowToBranchMapping(result);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to create branch mapping',
        issueKey,
        repo,
        branch,
        error: errorMessage,
      });

      // Return human-readable error messages
      if (errorMessage.includes('violates check constraint')) {
        throw new Error(`Invalid issue key format: '${issueKey}'. Expected format: PROJECT-123`);
      }
      if (errorMessage.includes('connection')) {
        throw new Error('Database connection failed. Please check database configuration.');
      }

      throw new Error(`Failed to create branch mapping: ${errorMessage}`);
    }
  }

  /**
   * Get all branches for an issue (reverse lookup)
   * 
   * Returns all branches linked to the specified issue, ordered by timestamp
   * descending (latest branches first). Supports multiple branches per issue.
   * 
   * @param issueKey - Jira issue key to search for
   * @returns Promise that resolves to array of branch mappings (empty if none found)
   * @throws Error if database query fails
   */
  async getBranchesForIssue(issueKey: string): Promise<BranchMappingSelect[]> {
    try {
      const results = await this.db
        .selectFrom('branch_mapping')
        .selectAll()
        .where('issue_key', '=', issueKey)
        .orderBy('timestamp', 'desc')
        .execute();

      logger.debug({
        msg: 'Branches found for issue',
        issueKey,
        count: results.length,
      });

      return results.map((row) => this.mapRowToBranchMapping(row));
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to get branches for issue',
        issueKey,
        error: errorMessage,
      });

      if (errorMessage.includes('connection')) {
        throw new Error('Database connection failed. Please check database configuration.');
      }

      throw new Error(`Failed to query branches for issue: ${errorMessage}`);
    }
  }

  /**
   * Get issue for a branch (forward lookup)
   * 
   * Returns the issue key linked to the specified repository and branch.
   * Returns null if no mapping exists.
   * 
   * @param repo - Repository identifier
   * @param branch - Git branch name
   * @returns Promise that resolves to branch mapping if found, null otherwise
   * @throws Error if database query fails
   */
  async getIssueForBranch(
    repo: string,
    branch: string
  ): Promise<BranchMappingSelect | null> {
    try {
      const result = await this.db
        .selectFrom('branch_mapping')
        .selectAll()
        .where('repo', '=', repo)
        .where('branch', '=', branch)
        .executeTakeFirst();

      if (!result) {
        logger.debug({
          msg: 'Branch mapping not found',
          repo,
          branch,
        });
        return null;
      }

      logger.debug({
        msg: 'Branch mapping found',
        id: result.id,
        issueKey: result.issue_key,
        repo: result.repo,
        branch: result.branch,
      });

      return this.mapRowToBranchMapping(result);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to get issue for branch',
        repo,
        branch,
        error: errorMessage,
      });

      if (errorMessage.includes('connection')) {
        throw new Error('Database connection failed. Please check database configuration.');
      }

      throw new Error(`Failed to query issue for branch: ${errorMessage}`);
    }
  }

  /**
   * Map database row to BranchMappingSelect type
   * 
   * Converts Kysely query result to BranchMappingSelect interface, handling type conversions.
   * 
   * @param row - Database row from Kysely query
   * @returns BranchMappingSelect object
   */
  private mapRowToBranchMapping(row: {
    id: string;
    issue_key: string;
    repo: string;
    branch: string;
    timestamp: Date | string;
  }): BranchMappingSelect {
    return {
      id: String(row.id),
      issue_key: row.issue_key,
      repo: row.repo,
      branch: row.branch,
      timestamp: row.timestamp instanceof Date ? row.timestamp : new Date(String(row.timestamp)),
    };
  }
}
