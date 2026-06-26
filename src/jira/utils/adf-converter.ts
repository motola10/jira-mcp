/**
 * ADF (Atlassian Document Format) Converter
 * 
 * Converts plain text descriptions to Atlassian Document Format (ADF),
 * which is required by Jira's REST API v3 for description fields.
 * 
 * Reference: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
 */

/**
 * ADF Document Structure
 */
export interface ADFDocument {
  version: 1;
  type: 'doc';
  content: ADFNode[];
}

export interface ADFNode {
  type: string;
  content?: ADFNode[];
  text?: string;
  marks?: ADFMark[];
  [key: string]: unknown;
}

export interface ADFMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/**
 * Convert plain text to ADF format
 * 
 * Takes a plain text string and converts it to Atlassian Document Format.
 * Handles:
 * - Plain text paragraphs
 * - Line breaks (converted to separate paragraphs)
 * - Multiple consecutive blank lines (collapsed to single paragraph)
 * 
 * @param plainText - Plain text string to convert
 * @returns ADF document structure
 */
export function convertTextToADF(plainText: string): ADFDocument {
  if (!plainText || plainText.trim().length === 0) {
    // Return empty document for empty strings
    return {
      version: 1,
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [],
        },
      ],
    };
  }

  // Split text into lines and process
  const lines = plainText.split(/\r?\n/);
  const paragraphs: ADFNode[] = [];
  let currentParagraph: string[] = [];

  for (const line of lines) {
    const trimmedLine = line.trim();
    
    if (trimmedLine === '') {
      // Empty line - if we have content, finish current paragraph
      if (currentParagraph.length > 0) {
        paragraphs.push(createParagraphNode(currentParagraph.join(' ')));
        currentParagraph = [];
      }
      // If paragraph array is empty or last item wasn't empty, add empty paragraph
      // (Skip consecutive empty lines)
      if (paragraphs.length === 0 || paragraphs[paragraphs.length - 1].content?.length !== 0) {
        paragraphs.push(createParagraphNode(''));
      }
    } else {
      // Non-empty line - add to current paragraph
      currentParagraph.push(trimmedLine);
    }
  }

  // Add final paragraph if there's content
  if (currentParagraph.length > 0) {
    paragraphs.push(createParagraphNode(currentParagraph.join(' ')));
  }

  // If no paragraphs were created (shouldn't happen given empty check above), add empty paragraph
  if (paragraphs.length === 0) {
    paragraphs.push(createParagraphNode(''));
  }

  return {
    version: 1,
    type: 'doc',
    content: paragraphs,
  };
}

/**
 * Create an ADF paragraph node with text content
 * 
 * @param text - Text content for the paragraph
 * @returns ADF paragraph node
 */
function createParagraphNode(text: string): ADFNode {
  if (text === '') {
    // Empty paragraph
    return {
      type: 'paragraph',
      content: [],
    };
  }

  return {
    type: 'paragraph',
    content: [
      {
        type: 'text',
        text: text,
      },
    ],
  };
}
