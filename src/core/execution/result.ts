import type { ToolResult as MCPToolResult } from '@/types/mcp.js';

/**
 * Execution result interface
 * 
 * Represents the result of executing a command, including success/failure status
 * and result data or error information.
 */
export interface ExecutionResult {
  /** Whether the execution was successful */
  success: boolean;
  /** Result data (if successful) */
  data?: Record<string, unknown>;
  /** Error information (if failed) */
  error?: {
    code: string;
    message: string;
  };
}

/**
 * Tool result interface (MCP tool response format)
 * 
 * This matches the ToolResult type from MCP types.
 */
export interface ToolResult {
  success: boolean;
  data?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
  };
}

/**
 * Convert ToolResult to ExecutionResult
 * 
 * @param toolResult - Tool result from tool handler (MCP ToolResult format)
 * @returns Execution result
 */
export function toolResultToExecutionResult(toolResult: MCPToolResult): ExecutionResult {
  if (toolResult.success) {
    // Convert unknown data to Record<string, unknown>
    const data = toolResult.data && typeof toolResult.data === 'object' && !Array.isArray(toolResult.data)
      ? (toolResult.data as Record<string, unknown>)
      : undefined;
    
    return {
      success: true,
      data,
    };
  } else {
    return {
      success: false,
      error: toolResult.error,
    };
  }
}
