import type { ColumnType } from 'kysely';

/**
 * Branch mapping table schema definition for Kysely
 * 
 * This schema matches the PostgreSQL branch_mapping table structure defined in
 * the Liquibase migration (002-create-branch-mapping-table.xml).
 */
export interface BranchMappingTable {
  /** Unique identifier for each branch mapping (UUID, Primary Key) */
  id: ColumnType<string, never, never>;
  /** Jira issue key (e.g., "BMAD-132") (VARCHAR(50), NOT NULL) */
  issue_key: string;
  /** Repository identifier (e.g., "backend-api", full URL, or name) (VARCHAR(255), NOT NULL) */
  repo: string;
  /** Git branch name (e.g., "feature/BMAD-132-reset-password") (VARCHAR(255), NOT NULL) */
  branch: string;
  /** When mapping was created (TIMESTAMP WITH TIME ZONE, NOT NULL, DEFAULT NOW() AT TIME ZONE 'UTC') */
  timestamp: ColumnType<Date, never, Date>;
}

/**
 * Branch mapping insert type (for creating new mappings)
 * 
 * Omit id (auto-generated) and timestamp (has default value).
 */
export interface BranchMappingInsert {
  issue_key: string;
  repo: string;
  branch: string;
}

/**
 * Branch mapping select type (all fields from database)
 */
export interface BranchMappingSelect {
  id: string;
  issue_key: string;
  repo: string;
  branch: string;
  timestamp: Date;
}
