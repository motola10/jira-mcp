import type { ColumnType } from 'kysely';

/**
 * Operation type enum for event store
 */
export type EventOperation =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'TRANSITION'
  | 'ASSIGN_SPRINT'
  | 'REMOVE_SPRINT'
  | 'ROLLBACK';

/**
 * Event status enum for event store
 */
export type EventStatus = 'SUCCESS' | 'FAILED' | 'ROLLED_BACK';

/**
 * Event store table schema definition for Kysely
 * 
 * This schema matches the PostgreSQL event_store table structure defined in
 * the Liquibase migration (001-initial-schema.xml).
 */
export interface EventStoreTable {
  /** Unique identifier for each event (UUID, Primary Key) */
  event_id: ColumnType<string, never, never>;
  /** Idempotency key from MCP client, allows duplicate detection (VARCHAR(255), NOT NULL) */
  correlation_id: string;
  /** MCP tool that generated the event (e.g., "create_issue", "transition_issue") (VARCHAR(100), NOT NULL) */
  tool_name: string;
  /** Jira issue keys affected by this operation (e.g., ["BMAD-132"]) (TEXT[], NOT NULL, DEFAULT ARRAY[]::TEXT[]) */
  issue_keys: string[];
  /** Operation type (CREATE, UPDATE, DELETE, TRANSITION, ASSIGN_SPRINT, REMOVE_SPRINT, ROLLBACK) (VARCHAR(50), NOT NULL) */
  operation: EventOperation;
  /** Snapshot of Jira state before operation (empty for CREATE operations) (JSONB, NOT NULL, DEFAULT '{}'::JSONB) */
  before_state: Record<string, unknown>;
  /** Snapshot of Jira state after operation (includes error details if failed) (JSONB, NOT NULL, DEFAULT '{}'::JSONB) */
  after_state: Record<string, unknown>;
  /** Event status (SUCCESS, FAILED, ROLLED_BACK) (VARCHAR(20), NOT NULL) */
  status: EventStatus;
  /** Event creation time, used for chronological queries (TIMESTAMP WITH TIME ZONE, NOT NULL, DEFAULT NOW() AT TIME ZONE 'UTC') */
  timestamp: ColumnType<Date, never, Date>;
  /** For rollback tracking (references event being rolled back) (UUID, NULL, REFERENCES event_store(event_id)) */
  original_event_id: string | null;
}
