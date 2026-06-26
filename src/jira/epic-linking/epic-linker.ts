/**
 * Epic Linker Interface
 * 
 * Unified interface for epic linking that supports both Classic and Next-Gen projects.
 * 
 * Classic projects use Epic Link custom field for epic linking.
 * Next-Gen projects use parent-child relationships (parent field) for epic linking.
 */
export interface EpicLinker {
  /**
   * Link a story to an epic
   * 
   * @param storyKey - Story issue key (e.g., "SCRUM-1")
   * @param epicKey - Epic issue key (e.g., "SCRUM-10")
   * @param projectKey - Project key (e.g., "SCRUM")
   * @returns Promise that resolves when epic link is set
   * @throws Error if epic linking fails
   */
  linkStoryToEpic(storyKey: string, epicKey: string, projectKey: string): Promise<void>;

  /**
   * Remove epic link from a story
   * 
   * @param storyKey - Story issue key
   * @param projectKey - Project key
   * @returns Promise that resolves when epic link is removed
   * @throws Error if epic link removal fails
   */
  removeEpicLink(storyKey: string, projectKey: string): Promise<void>;

  /**
   * Get epic link field name/ID for the project
   * 
   * @param projectKey - Project key
   * @returns Promise resolving to field ID or field name for epic linking
   */
  getEpicLinkField(projectKey: string): Promise<string>;

  /**
   * Prepare fields object for epic linking during issue creation
   * 
   * This method adds the epic link field to the fields object that will be used
   * when creating an issue. For Classic projects, this sets the Epic Link custom field.
   * For Next-Gen projects, this sets the parent field.
   * 
   * @param fields - Fields object to modify (will be mutated)
   * @param epicKey - Epic issue key
   * @param projectKey - Project key
   * @returns Promise that resolves when fields are prepared
   * @throws Error if field preparation fails
   */
  prepareEpicLinkFields(fields: Record<string, unknown>, epicKey: string, projectKey: string): Promise<void>;
}
