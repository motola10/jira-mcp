import type { EventStoreTable } from './event-store.js';
import type { BranchMappingTable } from './branch-mapping.js';

/**
 * Database schema type definition for Kysely
 * 
 * This type includes all tables in the database schema.
 * Kysely uses this type to provide compile-time type safety for all queries.
 */
export interface Database {
  /** Event store table (append-only audit log) */
  event_store: EventStoreTable;
  /** Branch mapping table (branch-to-issue traceability) */
  branch_mapping: BranchMappingTable;
}

/**
 * Re-export table schema types for convenience
 */
export type { EventStoreTable } from './event-store.js';
export type { EventOperation, EventStatus } from './event-store.js';
export type { BranchMappingTable, BranchMappingInsert, BranchMappingSelect } from './branch-mapping.js';
