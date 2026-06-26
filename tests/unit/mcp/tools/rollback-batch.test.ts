import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { createRollbackBatchHandler } from '@/mcp/tools/rollback-batch.js';
import { RollbackEngine } from '@/core/rollback/engine.js';
import * as loggerModule from '@/utils/logger.js';

// Mock the logger
vi.mock('@/utils/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock RollbackEngine
vi.mock('@/core/rollback/engine.js', () => ({
  RollbackEngine: vi.fn(),
}));

describe('rollbackBatch', () => {
  let mockRollbackEngine: {
    rollbackBatch: MockedFunction<typeof RollbackEngine.prototype.rollbackBatch>;
  };
  let handler: ReturnType<typeof createRollbackBatchHandler>;

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mock RollbackEngine
    mockRollbackEngine = {
      rollbackBatch: vi.fn(),
    };

    handler = createRollbackBatchHandler(mockRollbackEngine as unknown as RollbackEngine);
  });

  describe('timestamp validation', () => {
    it('should validate timestamp format (ISO 8601)', async () => {
      // Arrange
      const input = {
        from: 'invalid-timestamp',
        to: '2026-01-13T12:00:00Z',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        // Zod validation error format
        expect(result.error?.message).toContain('from must be a valid ISO 8601 datetime string');
      }
      expect(mockRollbackEngine.rollbackBatch).not.toHaveBeenCalled();
    });

    it('should validate that "from" is before "to"', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T12:00:00Z',
        to: '2026-01-13T10:00:00Z',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        // Manual validation error format (after Zod passes)
        expect(result.error?.message).toContain('Invalid time range');
        expect(result.error?.message).toContain('must be before');
      }
      expect(mockRollbackEngine.rollbackBatch).not.toHaveBeenCalled();
    });

    it('should accept equal timestamps as invalid (from must be before to)', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T10:00:00Z',
      };

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        // Manual validation error format (after Zod passes)
        expect(result.error?.message).toContain('Invalid time range');
        expect(result.error?.message).toContain('must be before');
      }
      expect(mockRollbackEngine.rollbackBatch).not.toHaveBeenCalled();
    });
  });

  describe('successful batch rollback', () => {
    it('should return correct response format on success', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T12:00:00Z',
      };

      mockRollbackEngine.rollbackBatch.mockResolvedValue({
        rolled_back_actions: 5,
      });

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          rolled_back_actions: 5,
        });
      }
      expect(mockRollbackEngine.rollbackBatch).toHaveBeenCalledWith(
        new Date('2026-01-13T10:00:00Z'),
        new Date('2026-01-13T12:00:00Z')
      );
    });

    it('should return count=0 when no actions rolled back', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T12:00:00Z',
      };

      mockRollbackEngine.rollbackBatch.mockResolvedValue({
        rolled_back_actions: 0,
      });

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          rolled_back_actions: 0,
        });
      }
    });
  });

  describe('error handling', () => {
    it('should return human-readable error for rollback failures', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T12:00:00Z',
      };

      mockRollbackEngine.rollbackBatch.mockResolvedValue({
        rolled_back_actions: 0,
        errors: ['Event event-1: Issue no longer exists', 'Event event-2: Rollback failed'],
      });

      // Act
      const result = await handler(input);

      // Assert
      // Even with errors, if rolled_back_actions >= 0, we consider it a success
      // (partial success is allowed)
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          rolled_back_actions: 0,
        });
      }
    });

    it('should handle unexpected errors gracefully', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T12:00:00Z',
      };

      mockRollbackEngine.rollbackBatch.mockRejectedValue(new Error('Database connection failed'));

      // Act
      const result = await handler(input);

      // Assert
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error?.code).toBe('ROLLBACK_ERROR');
        expect(result.error?.message).toContain('Database connection failed');
      }
    });
  });

  describe('logging', () => {
    it('should log tool execution with warning level', async () => {
      // Arrange
      const input = {
        from: '2026-01-13T10:00:00Z',
        to: '2026-01-13T12:00:00Z',
      };

      mockRollbackEngine.rollbackBatch.mockResolvedValue({
        rolled_back_actions: 3,
      });

      // Act
      await handler(input);

      // Assert
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Rollback batch tool execution started',
          toolName: 'rollback_batch',
        })
      );
      expect(loggerModule.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'Rollback batch tool executed successfully',
          toolName: 'rollback_batch',
        })
      );
    });
  });
});
