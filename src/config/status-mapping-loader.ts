/**
 * Status Mapping Configuration Loader
 * 
 * Loads and validates status-to-category mapping configuration from YAML file.
 */

import { readFile } from 'fs/promises';
import { load } from 'js-yaml';
import { StatusCategory, type StatusMapping, type StatusMappingConfig } from '../jira/status-mapping/types.js';
import { logger } from '../utils/logger.js';

/**
 * Validates project key format
 * 
 * Jira project keys must be uppercase letters and numbers only.
 * 
 * @param projectKey - Project key to validate
 * @returns true if valid, false otherwise
 */
function isValidProjectKey(projectKey: string): boolean {
  // Jira project keys are uppercase letters and numbers only
  return /^[A-Z0-9]+$/.test(projectKey);
}

/**
 * Validates a single status mapping entry
 * 
 * @param mapping - Mapping entry to validate
 * @param index - Index of mapping in array (for error messages)
 * @throws Error if mapping is invalid
 */
function validateMapping(mapping: unknown, index: number): void {
  if (typeof mapping !== 'object' || mapping === null) {
    throw new Error(`Mapping at index ${index}: must be an object`);
  }

  const map = mapping as Record<string, unknown>;

  // Validate status_name (required)
  if (!('status_name' in map)) {
    throw new Error(`Mapping at index ${index}: missing required field 'status_name'`);
  }

  if (typeof map.status_name !== 'string' || map.status_name.trim() === '') {
    throw new Error(`Mapping at index ${index}: 'status_name' must be a non-empty string`);
  }

  // Validate category (required)
  if (!('category' in map)) {
    throw new Error(`Mapping at index ${index}: missing required field 'category'`);
  }

  if (typeof map.category !== 'string') {
    throw new Error(`Mapping at index ${index}: 'category' must be a string`);
  }

  const category = map.category;
  const validCategories: string[] = Object.values(StatusCategory);
  if (!validCategories.includes(category)) {
    throw new Error(
      `Mapping at index ${index}: 'category' must be one of: ${validCategories.join(', ')}. Got: ${category}`
    );
  }

  // Validate project_key (optional, but if provided must be valid format)
  if ('project_key' in map && map.project_key !== null && map.project_key !== undefined) {
    if (typeof map.project_key !== 'string') {
      throw new Error(`Mapping at index ${index}: 'project_key' must be a string if provided`);
    }

    if (map.project_key.trim() === '') {
      throw new Error(`Mapping at index ${index}: 'project_key' cannot be an empty string`);
    }

    if (!isValidProjectKey(map.project_key)) {
      throw new Error(
        `Mapping at index ${index}: 'project_key' must be uppercase letters and numbers only. Got: ${map.project_key}`
      );
    }
  }
}

/**
 * Loads status mappings from YAML configuration file
 * 
 * @param filePath - Path to YAML configuration file
 * @returns Promise resolving to validated status mapping configuration
 * @throws Error if file cannot be read, YAML is invalid, or configuration is invalid
 */
export async function loadStatusMappings(filePath: string): Promise<StatusMappingConfig> {
  try {
    // Read YAML file
    const fileContent = await readFile(filePath, 'utf-8');

    // Parse YAML
    let parsed: unknown;
    try {
      parsed = load(fileContent);
    } catch (yamlError) {
      throw new Error(
        `Failed to parse YAML file: ${yamlError instanceof Error ? yamlError.message : String(yamlError)}`
      );
    }

    // Validate structure (must be an array)
    if (!Array.isArray(parsed)) {
      throw new Error('Configuration file must contain an array of mappings');
    }

    if (parsed.length === 0) {
      throw new Error('Configuration file must contain at least one mapping');
    }

    // Validate each mapping entry
    const validatedMappings: StatusMappingConfig = [];

    for (let i = 0; i < parsed.length; i++) {
      validateMapping(parsed[i], i);

      const mapping = parsed[i] as Record<string, unknown>;
      const statusMapping: StatusMapping = {
        status_name: mapping.status_name as string,
        category: mapping.category as StatusCategory,
      };

      // Add project_key only if provided
      if ('project_key' in mapping && mapping.project_key !== null && mapping.project_key !== undefined) {
        statusMapping.project_key = mapping.project_key as string;
      }

      validatedMappings.push(statusMapping);
    }

    logger.info({
      msg: 'Status mappings loaded successfully',
      filePath,
      mappingCount: validatedMappings.length,
      projectSpecificCount: validatedMappings.filter((m) => m.project_key !== undefined).length,
      globalCount: validatedMappings.filter((m) => m.project_key === undefined).length,
    });

    return validatedMappings;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Status mapping configuration file not found: ${filePath}`);
    }

    throw error;
  }
}
