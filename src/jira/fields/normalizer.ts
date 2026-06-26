import { logger } from '../../utils/logger.js';
import { JiraClient } from '../client/client.js';
import { FieldCache } from './cache.js';
import { FieldNormalizerError, type FieldMapping } from './types.js';

/**
 * Jira API Field Response Type
 * 
 * Represents a field from the Jira API `/rest/api/3/field` endpoint
 */
interface JiraFieldResponse {
  id: string;
  name: string;
  custom: boolean;
  schema?: {
    type?: string;
    system?: string;
    items?: string;
  };
}

/**
 * Field Normalizer
 * 
 * Normalizes human-readable field names (e.g., "priority") to Jira custom field IDs (e.g., "customfield_10001").
 * Caches field mappings at startup and refreshes on cache miss.
 */
export class FieldNormalizer {
  private readonly cache: FieldCache;
  private readonly client: JiraClient;

  /**
   * Initialize Field Normalizer with Jira Client
   * 
   * @param client - JiraClient instance for API calls
   */
  constructor(client: JiraClient) {
    this.cache = new FieldCache();
    this.client = client;
  }

  /**
   * Normalize field name to Jira field ID
   * 
   * @param fieldName - Human-readable field name (e.g., "priority", "sprint")
   * @param projectKey - Optional project key for project-specific fields
   * @returns Promise resolving to Jira field ID
   * @throws FieldNormalizerError if field not found
   */
  async normalizeFieldName(fieldName: string, projectKey?: string): Promise<string> {
    // Check cache first
    const cachedFieldId = this.cache.getFieldId(fieldName, projectKey);
    if (cachedFieldId) {
      return cachedFieldId;
    }

    // Check common fields (stable mappings)
    const commonFieldId = this.getCommonFieldId(fieldName);
    if (commonFieldId) {
      // Cache the common field mapping
      this.cache.setFieldMapping({
        field_id: commonFieldId,
        field_name: fieldName,
        field_type: this.getCommonFieldType(fieldName),
      });
      return commonFieldId;
    }

    // Cache miss - try to refresh cache
    logger.debug({
      msg: 'Field cache miss, refreshing cache',
      fieldName,
      projectKey,
    });

    try {
      await this.refreshCache();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to refresh field cache',
        fieldName,
        projectKey,
        error: errorMessage,
      });
      throw new FieldNormalizerError(
        `Unable to refresh field mappings from Jira API: ${errorMessage}`,
        fieldName,
        projectKey
      );
    }

    // Retry lookup after cache refresh
    const refreshedFieldId = this.cache.getFieldId(fieldName, projectKey);
    if (refreshedFieldId) {
      return refreshedFieldId;
    }

    // Field still not found after refresh
    const availableFields = this.cache.getAllMappings()
      .map(m => m.field_name)
      .slice(0, 10) // Limit to first 10 for error message
      .join(', ');
    
    const errorMessage = projectKey
      ? `Field '${fieldName}' not found for project '${projectKey}'. Available fields: ${availableFields}`
      : `Field '${fieldName}' not found. Available fields: ${availableFields}`;

    throw new FieldNormalizerError(errorMessage, fieldName, projectKey);
  }

  /**
   * Refresh field mapping cache from Jira API
   * 
   * Queries `/rest/api/3/field` endpoint and populates cache with field mappings.
   * 
   * @throws Error if API call fails
   */
  async refreshCache(): Promise<void> {
    logger.info({
      msg: 'Refreshing field mapping cache from Jira API',
    });

    try {
      const fields = await this.client.request<JiraFieldResponse[]>('GET', 'field');

      // Clear existing cache
      this.cache.clearCache();

      // Populate cache with field mappings
      for (const field of fields) {
        // Normalize field name (lowercase, replace spaces with underscores)
        const normalizedName = this.normalizeFieldNameString(field.name);

        // Store mapping
        const mapping: FieldMapping = {
          field_id: field.id,
          field_name: normalizedName,
          field_type: field.schema?.type,
        };

        this.cache.setFieldMapping(mapping);

        // Also store with original field name (exact match)
        if (normalizedName !== field.name.toLowerCase()) {
          this.cache.setFieldMapping({
            ...mapping,
            field_name: field.name.toLowerCase(),
          });
        }
      }

      logger.info({
        msg: 'Field mapping cache refreshed successfully',
        fieldCount: fields.length,
      });
    } catch (error) {
      logger.error({
        msg: 'Failed to refresh field mapping cache',
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Get common field ID (stable mappings for standard Jira fields)
   * 
   * @param fieldName - Human-readable field name
   * @returns Field ID if common field, null otherwise
   */
  private getCommonFieldId(fieldName: string): string | null {
    const commonFields: Record<string, string> = {
      'summary': 'summary',
      'description': 'description',
      'assignee': 'assignee',
      'priority': 'priority',
      'labels': 'labels',
    };

    const normalizedName = fieldName.toLowerCase().trim();
    return commonFields[normalizedName] ?? null;
  }

  /**
   * Get common field type
   * 
   * @param fieldName - Human-readable field name
   * @returns Field type string
   */
  private getCommonFieldType(fieldName: string): string {
    const normalizedName = fieldName.toLowerCase().trim();
    
    switch (normalizedName) {
      case 'summary':
      case 'description':
        return 'string';
      case 'assignee':
        return 'user';
      case 'priority':
        return 'option';
      case 'labels':
        return 'array';
      default:
        return 'unknown';
    }
  }

  /**
   * Discover Epic Link field ID dynamically
   * 
   * Queries Jira API `/rest/api/3/field` endpoint to find Epic Link field.
   * Supports multiple field name variations and caches the result per project.
   * 
   * @param projectKey - Optional project key for project-specific caching
   * @returns Promise resolving to Epic Link field ID
   * @throws FieldNormalizerError if Epic Link field not found
   */
  async discoverEpicLinkField(projectKey?: string): Promise<string> {
    // Check cache first
    const cachedFieldId = this.cache.getFieldId('epic_link', projectKey);
    if (cachedFieldId) {
      logger.debug({
        msg: 'Epic Link field found in cache',
        fieldId: cachedFieldId,
        projectKey,
      });
      return cachedFieldId;
    }

    logger.debug({
      msg: 'Epic Link field cache miss, discovering from Jira API',
      projectKey,
    });

    try {
      // Query Jira API for all fields
      const fields = await this.client.request<JiraFieldResponse[]>('GET', 'field');

      // Epic Link field name variations to search for
      const epicLinkNameVariations = [
        'Epic Link',
        'Epic',
        'Epic Name',
        'Epic Link Field',
      ];

      // Search for Epic Link field
      let epicLinkField: JiraFieldResponse | null = null;
      for (const field of fields) {
        const fieldNameLower = field.name.toLowerCase();
        for (const variation of epicLinkNameVariations) {
          if (fieldNameLower === variation.toLowerCase()) {
            // Validate field schema type is epic link compatible
            // Epic Link fields typically have schema.type === 'string' or schema.system === 'epic'
            const schemaType = field.schema?.type;
            const schemaSystem = field.schema?.system;
            
            // Accept if it's an epic link field (system === 'epic') or if it's a string type
            // (some Jira instances use string type for epic link fields)
            if (schemaSystem === 'epic' || schemaType === 'string' || schemaType === 'option') {
              epicLinkField = field;
              break;
            }
          }
        }
        if (epicLinkField) {
          break;
        }
      }

      // If not found by name, try to find by schema system === 'epic'
      if (!epicLinkField) {
        for (const field of fields) {
          if (field.schema?.system === 'epic') {
            epicLinkField = field;
            break;
          }
        }
      }

      // If still not found, fallback to standard field ID
      if (!epicLinkField) {
        logger.warn({
          msg: 'Epic Link field not found via discovery, using fallback',
          projectKey,
        });
        // Fallback to common Epic Link field ID
        const fallbackFieldId = 'customfield_10014';
        
        // Cache the fallback for future use
        this.cache.setFieldMapping({
          field_id: fallbackFieldId,
          field_name: 'epic_link',
          field_type: 'epic',
          project_key: projectKey,
        });
        
        return fallbackFieldId;
      }

      // Cache discovered field ID per project
      const mapping: FieldMapping = {
        field_id: epicLinkField.id,
        field_name: 'epic_link',
        field_type: epicLinkField.schema?.type || 'epic',
        project_key: projectKey,
      };
      this.cache.setFieldMapping(mapping);

      logger.info({
        msg: 'Epic Link field discovered and cached',
        fieldId: epicLinkField.id,
        fieldName: epicLinkField.name,
        projectKey,
      });

      return epicLinkField.id;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({
        msg: 'Failed to discover Epic Link field',
        projectKey,
        error: errorMessage,
      });
      
      // Fallback to standard field ID on discovery failure
      const fallbackFieldId = 'customfield_10014';
      logger.warn({
        msg: 'Using fallback Epic Link field ID due to discovery failure',
        fallbackFieldId,
        projectKey,
      });
      
      // Cache the fallback for future use
      this.cache.setFieldMapping({
        field_id: fallbackFieldId,
        field_name: 'epic_link',
        field_type: 'epic',
        project_key: projectKey,
      });
      
      return fallbackFieldId;
    }
  }

  /**
   * Discover Sprint field ID dynamically
   *
   * Used for list_issues, get_subtasks, get_subtasks_batch when returning sprint_id.
   * Finds the Sprint custom field by name or schema and caches the result.
   *
   * @param projectKey - Optional project key for project-specific caching
   * @returns Promise resolving to Sprint field ID (e.g. customfield_10020)
   */
  async discoverSprintField(projectKey?: string): Promise<string> {
    const cachedFieldId = this.cache.getFieldId('sprint', projectKey);
    if (cachedFieldId) {
      logger.debug({
        msg: 'Sprint field found in cache',
        fieldId: cachedFieldId,
        projectKey,
      });
      return cachedFieldId;
    }

    logger.debug({
      msg: 'Sprint field cache miss, discovering from Jira API',
      projectKey,
    });

    try {
      const fields = await this.client.request<JiraFieldResponse[]>('GET', 'field');
      const sprintNameVariations = ['Sprint', 'Sprint(s)', 'Sprints'];
      let sprintField: JiraFieldResponse | null = null;

      for (const field of fields) {
        const nameLower = field.name.toLowerCase();
        if (sprintNameVariations.some((v) => nameLower === v.toLowerCase())) {
          sprintField = field;
          break;
        }
      }
      if (!sprintField) {
        for (const field of fields) {
          if (field.schema?.system === 'sprint' || field.name.toLowerCase().includes('sprint')) {
            sprintField = field;
            break;
          }
        }
      }
      if (!sprintField) {
        const fallback = 'customfield_10020';
        this.cache.setFieldMapping({
          field_id: fallback,
          field_name: 'sprint',
          field_type: 'array',
          project_key: projectKey,
        });
        return fallback;
      }

      this.cache.setFieldMapping({
        field_id: sprintField.id,
        field_name: 'sprint',
        field_type: sprintField.schema?.type ?? 'array',
        project_key: projectKey,
      });
      return sprintField.id;
    } catch (error) {
      const fallback = 'customfield_10020';
      logger.warn({
        msg: 'Sprint field discovery failed, using fallback',
        fallback,
        error: error instanceof Error ? error.message : String(error),
      });
      this.cache.setFieldMapping({
        field_id: fallback,
        field_name: 'sprint',
        field_type: 'array',
        project_key: projectKey,
      });
      return fallback;
    }
  }

  /**
   * Normalize field name string (lowercase, replace spaces with underscores)
   * 
   * @param fieldName - Field name to normalize
   * @returns Normalized field name
   */
  private normalizeFieldNameString(fieldName: string): string {
    return fieldName
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '');
  }
}
