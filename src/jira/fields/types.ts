/**
 * Field Mapping Types
 * 
 * Type definitions for Jira field normalization system.
 * Supports human-readable field names (e.g., "priority") to Jira custom field IDs (e.g., "customfield_10001").
 */

/**
 * Field Mapping Interface
 * 
 * Represents a mapping between a human-readable field name and a Jira field ID.
 * Supports both global and project-specific field mappings.
 */
export interface FieldMapping {
  /** Jira field ID (e.g., "customfield_10001", "priority", "summary") */
  field_id: string;
  /** Human-readable field name (e.g., "priority", "sprint", "epic_link") */
  field_name: string;
  /** Project key for project-specific fields (undefined for global fields) */
  project_key?: string;
  /** Field type for validation (e.g., "TEXT", "NUMBER", "USER", "SPRINT") */
  field_type?: string;
}

/**
 * Field Normalizer Error
 * 
 * Custom error class for field normalization failures.
 * Provides human-readable error messages for missing fields or cache refresh failures.
 */
export class FieldNormalizerError extends Error {
  constructor(
    message: string,
    public readonly fieldName: string,
    public readonly projectKey?: string
  ) {
    super(message);
    this.name = 'FieldNormalizerError';
    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, FieldNormalizerError);
    }
  }
}
