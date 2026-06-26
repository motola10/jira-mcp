import { describe, it, expect } from 'vitest';
import { convertTextToADF, type ADFDocument } from '@/jira/utils/adf-converter.js';

describe('convertTextToADF', () => {
  describe('Empty and whitespace handling', () => {
    it('should return empty paragraph for empty string', () => {
      // Arrange
      const input = '';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [],
          },
        ],
      });
    });

    it('should return empty paragraph for whitespace-only string', () => {
      // Arrange
      const input = '   \n\t  \n  ';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [],
          },
        ],
      });
    });
  });

  describe('Single paragraph', () => {
    it('should convert plain text to single paragraph', () => {
      // Arrange
      const input = 'This is a simple description';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'This is a simple description',
              },
            ],
          },
        ],
      });
    });

    it('should trim leading and trailing whitespace from lines', () => {
      // Arrange
      const input = '  This is a description with spaces  ';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'This is a description with spaces',
              },
            ],
          },
        ],
      });
    });
  });

  describe('Multiple paragraphs', () => {
    it('should split text into multiple paragraphs on blank lines', () => {
      // Arrange
      const input = 'First paragraph\n\nSecond paragraph\n\nThird paragraph';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'First paragraph',
              },
            ],
          },
          {
            type: 'paragraph',
            content: [],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Second paragraph',
              },
            ],
          },
          {
            type: 'paragraph',
            content: [],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Third paragraph',
              },
            ],
          },
        ],
      });
    });

    it('should join lines without blank lines into single paragraph', () => {
      // Arrange
      const input = 'First paragraph\nSecond paragraph\nThird paragraph';

      // Act
      const result = convertTextToADF(input);

      // Assert
      // Lines without blank lines between them are joined into one paragraph
      expect(result).toEqual({
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'First paragraph Second paragraph Third paragraph',
              },
            ],
          },
        ],
      });
    });

    it('should handle multiple consecutive blank lines', () => {
      // Arrange
      const input = 'First paragraph\n\n\nSecond paragraph';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content.length).toBeGreaterThanOrEqual(2);
      // Should have at least one empty paragraph between the two text paragraphs
      const emptyParagraphs = result.content.filter(
        (node) => node.type === 'paragraph' && (!node.content || node.content.length === 0)
      );
      expect(emptyParagraphs.length).toBeGreaterThanOrEqual(1);
    });

    it('should handle Windows-style line endings (\\r\\n)', () => {
      // Arrange
      const input = 'First paragraph\r\n\r\nSecond paragraph';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content.length).toBeGreaterThanOrEqual(2);
      expect(result.content[0]).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'First paragraph',
          },
        ],
      });
    });
  });

  describe('Multi-line paragraphs', () => {
    it('should join lines within a paragraph (no blank lines)', () => {
      // Arrange
      const input = 'Line one\nLine two\nLine three';

      // Act
      const result = convertTextToADF(input);

      // Assert
      // Since there are no blank lines, all lines should be joined into one paragraph
      expect(result.content.length).toBe(1);
      expect(result.content[0]).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Line one Line two Line three',
          },
        ],
      });
    });

    it('should handle mixed content with paragraphs and line breaks', () => {
      // Arrange
      const input = 'Paragraph one\n\nParagraph two with\nmultiple lines\n\nParagraph three';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content.length).toBeGreaterThanOrEqual(3);
      // Should have at least 3 paragraphs (one for each text block)
    });
  });

  describe('Edge cases', () => {
    it('should handle text starting with newline', () => {
      // Arrange
      const input = '\nThis is a paragraph';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content.length).toBeGreaterThanOrEqual(1);
      const lastParagraph = result.content[result.content.length - 1];
      expect(lastParagraph).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'This is a paragraph',
          },
        ],
      });
    });

    it('should handle text ending with newline', () => {
      // Arrange
      const input = 'This is a paragraph\n';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content.length).toBeGreaterThanOrEqual(1);
      const firstParagraph = result.content[0];
      expect(firstParagraph).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'This is a paragraph',
          },
        ],
      });
    });

    it('should handle text with only newlines', () => {
      // Arrange
      const input = '\n\n\n';

      // Act
      const result = convertTextToADF(input);

      // Assert
      // Should have at least one empty paragraph
      expect(result.content.length).toBeGreaterThanOrEqual(1);
      expect(result.content[0]).toMatchObject({
        type: 'paragraph',
        content: [],
      });
    });

    it('should handle special characters in text', () => {
      // Arrange
      const input = 'Description with special chars: !@#$%^&*()_+-=[]{}|;:\'",.<>?/`~';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content[0]).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Description with special chars: !@#$%^&*()_+-=[]{}|;:\'",.<>?/`~',
          },
        ],
      });
    });

    it('should handle unicode characters', () => {
      // Arrange
      const input = 'Description with unicode: 你好世界 🌍 émojis';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result.content[0]).toMatchObject({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Description with unicode: 你好世界 🌍 émojis',
          },
        ],
      });
    });
  });

  describe('ADF structure validation', () => {
    it('should return valid ADF document structure', () => {
      // Arrange
      const input = 'Test description';

      // Act
      const result = convertTextToADF(input);

      // Assert
      expect(result).toHaveProperty('version', 1);
      expect(result).toHaveProperty('type', 'doc');
      expect(result).toHaveProperty('content');
      expect(Array.isArray(result.content)).toBe(true);
    });

    it('should ensure all paragraph nodes have correct structure', () => {
      // Arrange
      const input = 'Paragraph one\n\nParagraph two';

      // Act
      const result = convertTextToADF(input);

      // Assert
      for (const node of result.content) {
        expect(node).toHaveProperty('type', 'paragraph');
        if (node.content && node.content.length > 0) {
          // If paragraph has content, it should be text nodes
          for (const textNode of node.content) {
            expect(textNode).toHaveProperty('type', 'text');
            expect(textNode).toHaveProperty('text');
            expect(typeof textNode.text).toBe('string');
          }
        }
      }
    });
  });
});
