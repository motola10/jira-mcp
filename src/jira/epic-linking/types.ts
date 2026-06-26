/**
 * Epic linking type definitions
 * 
 * TypeScript types for epic linking functionality
 */

/**
 * Epic linking result
 */
export interface EpicLinkingResult {
  success: boolean;
  error?: {
    code: string;
    message: string;
  };
}
