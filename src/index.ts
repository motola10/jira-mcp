import { MCPProtocolHandler } from './mcp/protocol/handler.js';
import { HttpSseTransportServer } from './mcp/transport/http-sse.js';
import { ToolRegistry } from './mcp/registry.js';
import { SchemaValidator } from './mcp/validator.js';
import { healthCheck } from './mcp/tools/health-check.js';
import { healthCheckSchemaToJSON } from './mcp/schemas/health-check.schema.js';
import { createCreateIssueHandler } from './mcp/tools/create-issue.js';
import { createIssueSchemaToJSON } from './mcp/schemas/create-issue.schema.js';
import { createUpdateIssueHandler } from './mcp/tools/update-issue.js';
import { updateIssueSchemaToJSON } from './mcp/schemas/update-issue.schema.js';
import { createDescribeIssueHandler } from './mcp/tools/describe-issue.js';
import { describeIssueSchemaToJSON } from './mcp/schemas/describe-issue.schema.js';
import { createDescribeIssuesHandler } from './mcp/tools/describe-issues.js';
import { describeIssuesSchemaToJSON } from './mcp/schemas/describe-issues.schema.js';
import { createDeleteIssueHandler } from './mcp/tools/delete-issue.js';
import { deleteIssueSchemaToJSON } from './mcp/schemas/delete-issue.schema.js';
import { createTransitionIssueHandler } from './mcp/tools/transition-issue.js';
import { transitionIssueSchemaToJSON } from './mcp/schemas/transition-issue.schema.js';
import { createTransitionIssuesHandler } from './mcp/tools/transition-issues.js';
import { transitionIssuesSchemaToJSON } from './mcp/schemas/transition-issues.schema.js';
import { createAssignToSprintHandler } from './mcp/tools/assign-to-sprint.js';
import { assignToSprintSchemaToJSON } from './mcp/schemas/assign-to-sprint.schema.js';
import { createRemoveFromSprintHandler } from './mcp/tools/remove-from-sprint.js';
import { removeFromSprintSchemaToJSON } from './mcp/schemas/remove-from-sprint.schema.js';
import { createRollbackActionHandler } from './mcp/tools/rollback-action.js';
import { rollbackActionSchemaToJSON } from './mcp/schemas/rollback-action.schema.js';
import { createRollbackBatchHandler } from './mcp/tools/rollback-batch.js';
import { rollbackBatchSchemaToJSON } from './mcp/schemas/rollback-batch.schema.js';
import { createListAiActionsHandler } from './mcp/tools/list-ai-actions.js';
import { listAiActionsSchemaToJSON } from './mcp/schemas/list-ai-actions.schema.js';
import { createListIssuesHandler } from './mcp/tools/list-issues.js';
import { listIssuesSchemaToJSON } from './mcp/schemas/list-issues.schema.js';
import { createGetSubtasksHandler } from './mcp/tools/get-subtasks.js';
import { getSubtasksSchemaToJSON } from './mcp/schemas/get-subtasks.schema.js';
import { createGetSubtasksBatchHandler } from './mcp/tools/get-subtasks-batch.js';
import { getSubtasksBatchSchemaToJSON } from './mcp/schemas/get-subtasks-batch.schema.js';
import { createListSubtasksHandler } from './mcp/tools/list-subtasks.js';
import { listSubtasksSchemaToJSON } from './mcp/schemas/list-subtasks.schema.js';
import { createAnalyzeUserActivityHandler } from './mcp/tools/analyze-user-activity.js';
import { analyzeUserActivitySchemaToJSON } from './mcp/schemas/analyze-user-activity.schema.js';
import { createValidateSprintHandler } from './mcp/tools/validate-sprint.js';
import { validateSprintSchemaToJSON } from './mcp/schemas/validate-sprint.schema.js';
import { createGetSprintHandler } from './mcp/tools/get-sprint.js';
import { getSprintSchemaToJSON } from './mcp/schemas/get-sprint.schema.js';
import { createLinkBranchToIssueHandler } from './mcp/tools/link-branch-to-issue.js';
import { linkBranchToIssueSchemaToJSON } from './mcp/schemas/link-branch-to-issue.schema.js';
import { createSearchUserHandler } from './mcp/tools/search-user.js';
import { searchUserSchemaToJSON } from './mcp/schemas/search-user.schema.js';
import { logger } from './utils/logger.js';
import { jiraConfig } from './config/index.js';
import { JiraClient } from './jira/client/client.js';
import { FieldNormalizer } from './jira/fields/normalizer.js';
import { TransitionMapper } from './jira/transitions/mapper.js';
import { EventRepository } from './db/repositories/event-repository.js';
import { BranchRepository } from './db/repositories/branch-repository.js';
import { EventLogger } from './core/events/logger.js';
import { ExecutionEngine } from './core/execution/engine.js';
import { IdempotencyManager } from './core/idempotency/manager.js';
import { RollbackEngine } from './core/rollback/engine.js';
import { EligibilityValidator } from './core/rollback/eligibility.js';
import { Compensator } from './core/rollback/compensator.js';
import { loadStatusMappings } from './config/status-mapping-loader.js';
import { StatusMappingService } from './jira/status-mapping/service.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import type { ToolHandler } from './types/mcp.js';

/**
 * MCP Server Bootstrap
 * 
 * Entry point for the Jira MCP server.
 * Initializes the MCP protocol handler and sets up graceful shutdown.
 */

const SERVER_NAME = 'jira-mcp-server';
const SERVER_VERSION = '0.1.0';
const PROTOCOL_VERSION = '2024-11-05';

let protocolHandler: MCPProtocolHandler | null = null;
let httpSseServer: HttpSseTransportServer | null = null;
let isShuttingDown = false;

/**
 * Graceful shutdown handler
 */
async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    logger.warn({
      msg: 'Shutdown already in progress, forcing exit',
      signal,
    });
    process.exit(1);
  }

  isShuttingDown = true;
  logger.info({
    msg: 'Received shutdown signal',
    signal,
  });

  try {
    if (protocolHandler) {
      await protocolHandler.close();
    }
    if (httpSseServer) {
      await httpSseServer.close();
    }

    logger.info({
      msg: 'Graceful shutdown completed',
      signal,
    });

    process.exit(0);
  } catch (error) {
    logger.error({
      msg: 'Error during graceful shutdown',
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      signal,
    });

    // Force exit after timeout
    setTimeout(() => {
      logger.error({
        msg: 'Forcing exit after shutdown timeout',
        signal,
      });
      process.exit(1);
    }, 5000);
  }
}

/**
 * Main server startup function
 */
async function main(): Promise<void> {
  try {
    // Log server startup
    logger.info({
      msg: 'Starting MCP server',
      server: {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      protocolVersion: PROTOCOL_VERSION,
    });

    // Initialize Jira Client
    const jiraClient = new JiraClient({
      baseUrl: jiraConfig.baseUrl,
      email: jiraConfig.email,
      apiToken: jiraConfig.apiToken,
    });

    logger.info({
      msg: 'Jira client initialized',
      baseUrl: jiraConfig.baseUrl,
    });

    // Initialize Field Normalizer
    const fieldNormalizer = new FieldNormalizer(jiraClient);

    // Populate field mapping cache at startup
    try {
      await fieldNormalizer.refreshCache();
      logger.info({
        msg: 'Field normalizer initialized and cache populated',
      });
    } catch (error) {
      // Log error but don't fail startup - cache will be refreshed on first use
      logger.error({
        msg: 'Failed to populate field mapping cache at startup',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      logger.warn({
        msg: 'Server will continue without initial cache - cache will be refreshed on first field normalization',
      });
    }

    // Initialize Transition Mapper
    const transitionMapper = new TransitionMapper(jiraClient);

    logger.info({
      msg: 'Transition mapper initialized',
    });

    // Initialize Status Mapping Service
    // Note: Service will be used by Story 5.3 (Analyze User Activity Tool)
    let statusMappingService: StatusMappingService;
    try {
      // Resolve path to status-mapping.yaml config file
      const currentDir = dirname(fileURLToPath(import.meta.url));
      const configFilePath = join(currentDir, 'config', 'status-mapping.yaml');

      // Load status mappings from YAML file
      const statusMappings = await loadStatusMappings(configFilePath);

      // Initialize service with loaded mappings
      // Service is initialized and validated at startup, will be passed to tools in Story 5.3
      statusMappingService = new StatusMappingService(statusMappings);

      logger.info({
        msg: 'Status mapping service initialized',
      });
    } catch (error) {
      logger.error({
        msg: 'Failed to initialize status mapping service',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      // Fail fast on startup if status mapping configuration is invalid
      throw new Error(
        `Status mapping service initialization failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    // Initialize Event Repository
    const eventRepository = new EventRepository();

    logger.info({
      msg: 'Event repository initialized',
    });

    // Initialize Branch Repository
    const branchRepository = new BranchRepository();

    logger.info({
      msg: 'Branch repository initialized',
    });

    // Initialize Event Logger
    const eventLogger = new EventLogger(eventRepository);

    logger.info({
      msg: 'Event logger initialized',
    });

    // Initialize Idempotency Manager
    const idempotencyManager = new IdempotencyManager(eventRepository);

    logger.info({
      msg: 'Idempotency manager initialized',
    });

    // Create Tool Registry
    const toolRegistry = new ToolRegistry();

    // Create Schema Validator
    const schemaValidator = new SchemaValidator(toolRegistry);

    // Initialize Execution Engine
    const executionEngine = new ExecutionEngine(eventLogger, toolRegistry, jiraClient, idempotencyManager);

    logger.info({
      msg: 'Execution engine initialized',
    });

    // Initialize Rollback Engine components
    const eligibilityValidator = new EligibilityValidator(jiraClient, transitionMapper);
    const compensator = new Compensator();
    const rollbackEngine = new RollbackEngine(
      eventRepository,
      executionEngine,
      eligibilityValidator,
      compensator
    );

    logger.info({
      msg: 'Rollback engine initialized',
    });

    /**
     * Wrap tool handler with Execution Engine
     * 
     * For mutating tools, registers the original handler with Execution Engine
     * and returns a wrapper that calls Execution Engine.
     * The Execution Engine will call the original handler internally.
     * For non-mutating tools, returns the handler as-is.
     * 
     * @param toolName - Tool name
     * @param originalHandler - Original tool handler
     * @param isMutating - Whether this is a mutating tool (requires event logging)
     * @returns Wrapped tool handler
     */
    const wrapToolHandler = (toolName: string, originalHandler: ToolHandler, isMutating: boolean): ToolHandler => {
      if (!isMutating) {
        return originalHandler;
      }

      // Register original handler with Execution Engine
      executionEngine.registerOriginalHandler(toolName, originalHandler);

      // Return wrapper that calls Execution Engine
      return async (args: unknown): Promise<import('./types/mcp.js').ToolResult> => {
        // Extract correlation_id from args if provided
        const argsObj = args as Record<string, unknown>;
        const correlationId = argsObj.correlation_id as string | undefined;

        // Execute through Execution Engine
        // Execution Engine will call the original handler directly
        return await executionEngine.executeTool(toolName, argsObj, correlationId);
      };
    };

    // Register health check tool
    toolRegistry.registerTool({
      name: 'health_check',
      description: 'Check the health status of the MCP server. Returns server status, version, and basic server information.',
      inputSchema: healthCheckSchemaToJSON(),
      handler: healthCheck,
    });

    logger.info({
      msg: 'Health check tool registered',
      toolName: 'health_check',
    });

    // Register create issue tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'create_issue',
      description: 'Create a new Jira issue (Epic, Story, Task, or Bug). Returns the created issue key. **Assignee:** Requires account ID format (e.g., "557058:abc123def456"). Use `search_user` tool to find account IDs.',
      inputSchema: createIssueSchemaToJSON(),
      handler: wrapToolHandler(
        'create_issue',
        createCreateIssueHandler(jiraClient, fieldNormalizer, jiraConfig),
        true
      ),
    });

    logger.info({
      msg: 'Create issue tool registered',
      toolName: 'create_issue',
    });

    // Register update issue tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'update_issue',
      description: 'Update existing Jira issue fields (summary, description, priority, labels, assignee, epic_key, parent_key, sprint_id) after creation. Supports partial updates (only provided fields are updated). **Assignee:** Accepts account ID (recommended), email address, or display name. Email/name are converted to account ID internally. Use `search_user` tool to find account IDs. Jira API only supports account ID format.',
      inputSchema: updateIssueSchemaToJSON(),
      handler: wrapToolHandler(
        'update_issue',
        createUpdateIssueHandler(jiraClient, fieldNormalizer, jiraConfig),
        true
      ),
    });

    logger.info({
      msg: 'Update issue tool registered',
      toolName: 'update_issue',
    });

    // Register describe issue tool
    toolRegistry.registerTool({
      name: 'describe_issue',
      description: 'Retrieve complete issue details from Jira. Returns normalized, AI-friendly issue information including issue_key, issue_type, summary, description, status, assignee, priority, sprint, and labels.',
      inputSchema: describeIssueSchemaToJSON(),
      handler: createDescribeIssueHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'Describe issue tool registered',
      toolName: 'describe_issue',
    });

    // Register describe issues tool (batch, read-only)
    toolRegistry.registerTool({
      name: 'describe_issues',
      description: 'Describe multiple Jira issues in one call. Returns an object keyed by issue_key with normalized issue data or error per key. Max 50 keys per request. Read-only; partial results on 404/403.',
      inputSchema: describeIssuesSchemaToJSON(),
      handler: createDescribeIssuesHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'Describe issues tool registered',
      toolName: 'describe_issues',
    });

    // Register delete issue tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'delete_issue',
      description: 'Delete or archive a Jira issue. Behavior depends on Jira configuration (delete vs archive). Returns deletion confirmation.',
      inputSchema: deleteIssueSchemaToJSON(),
      handler: wrapToolHandler(
        'delete_issue',
        createDeleteIssueHandler(jiraClient, fieldNormalizer),
        true
      ),
    });

    logger.info({
      msg: 'Delete issue tool registered',
      toolName: 'delete_issue',
    });

    // Register transition issue tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'transition_issue',
      description: 'Transition a Jira issue through workflow states using human-readable status names. The tool resolves the status name to the appropriate Jira transition ID and executes the transition.',
      inputSchema: transitionIssueSchemaToJSON(),
      handler: wrapToolHandler(
        'transition_issue',
        createTransitionIssueHandler(jiraClient, transitionMapper),
        true
      ),
    });

    logger.info({
      msg: 'Transition issue tool registered',
      toolName: 'transition_issue',
    });

    // Register transition issues tool (batch, mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'transition_issues',
      description: 'Transition multiple Jira issues to the same target status in one call. Returns batch results (succeeded/failed per issue). Uses event logging and optional correlation_id for idempotency. Max 50 keys per request.',
      inputSchema: transitionIssuesSchemaToJSON(),
      handler: wrapToolHandler(
        'transition_issues',
        createTransitionIssuesHandler(jiraClient, transitionMapper),
        true
      ),
    });

    logger.info({
      msg: 'Transition issues tool registered',
      toolName: 'transition_issues',
    });

    // Register assign to sprint tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'assign_to_sprint',
      description: 'Assign a Jira issue to an active sprint. The tool validates that the sprint exists and is active before assignment.',
      inputSchema: assignToSprintSchemaToJSON(),
      handler: wrapToolHandler(
        'assign_to_sprint',
        createAssignToSprintHandler(jiraConfig),
        true
      ),
    });

    logger.info({
      msg: 'Assign to sprint tool registered',
      toolName: 'assign_to_sprint',
    });

    // Register remove from sprint tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'remove_from_sprint',
      description: 'Remove a Jira issue from its current sprint and return it to the backlog. If the issue is already in the backlog, the operation returns success (idempotent behavior).',
      inputSchema: removeFromSprintSchemaToJSON(),
      handler: wrapToolHandler(
        'remove_from_sprint',
        createRemoveFromSprintHandler(jiraConfig),
        true
      ),
    });

    logger.info({
      msg: 'Remove from sprint tool registered',
      toolName: 'remove_from_sprint',
    });

    // Register rollback action tool (mutating - but handled specially by RollbackEngine)
    // Note: Rollback operations create their own rollback events, so we don't wrap with Execution Engine
    // The RollbackEngine handles event logging internally
    toolRegistry.registerTool({
      name: 'rollback_action',
      description: 'Rollback a single AI action using the rollback_action MCP tool. Undoes mistakes or restores previous Jira state when needed.',
      inputSchema: rollbackActionSchemaToJSON(),
      handler: createRollbackActionHandler(rollbackEngine),
    });

    logger.info({
      msg: 'Rollback action tool registered',
      toolName: 'rollback_action',
    });

    // Register rollback batch tool (mutating - but handled specially by RollbackEngine)
    // Note: Rollback operations create their own rollback events, so we don't wrap with Execution Engine
    // The RollbackEngine handles event logging internally
    toolRegistry.registerTool({
      name: 'rollback_batch',
      description: 'Rollback multiple AI actions within a time range using the rollback_batch MCP tool. Undoes multiple operations efficiently.',
      inputSchema: rollbackBatchSchemaToJSON(),
      handler: createRollbackBatchHandler(rollbackEngine),
    });

    logger.info({
      msg: 'Rollback batch tool registered',
      toolName: 'rollback_batch',
    });

    // Register list AI actions tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'list_ai_actions',
      description: 'Query the audit trail to review what actions were executed and when. Returns actions with action_id, tool, status, and timestamp. Supports optional filtering by issue_key and time range.',
      inputSchema: listAiActionsSchemaToJSON(),
      handler: createListAiActionsHandler(eventRepository),
    });

    logger.info({
      msg: 'List AI actions tool registered',
      toolName: 'list_ai_actions',
    });

    // Register list issues tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'list_issues',
      description: 'Query and discover Jira issues using filters. Returns list of issues with standard fields: issue_key, issue_type, status, assignee, priority, sprint_id, summary. Supports filtering by project, issue types, sprint, backlog, assignee, and status.',
      inputSchema: listIssuesSchemaToJSON(),
      handler: createListIssuesHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'List issues tool registered',
      toolName: 'list_issues',
    });

    // Register get subtasks tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'get_subtasks',
      description:
        'Query issue relationships (subtasks of stories, stories in epics). Use include_standard_fields to get assignee and optional priority/sprint_id.',
      inputSchema: getSubtasksSchemaToJSON(),
      handler: createGetSubtasksHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'Get subtasks tool registered',
      toolName: 'get_subtasks',
    });

    // Register get subtasks batch tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'get_subtasks_batch',
      description:
        'Fetch subtasks (or epic children) for multiple parent issues in one call. Returns an object keyed by parent issue key with arrays of subtasks. Max 50 parent keys per request.',
      inputSchema: getSubtasksBatchSchemaToJSON(),
      handler: createGetSubtasksBatchHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'Get subtasks batch tool registered',
      toolName: 'get_subtasks_batch',
    });

    // Register list subtasks tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'list_subtasks',
      description:
        'List subtasks in a project with optional filters (sprint_id, status, assignee_id, parent_key) and pagination. Returns standard fields (issue_key, issue_type, status, assignee, priority, sprint_id, summary) per subtask and total/page/limit metadata.',
      inputSchema: listSubtasksSchemaToJSON(),
      handler: createListSubtasksHandler(jiraClient, fieldNormalizer),
    });

    logger.info({
      msg: 'List subtasks tool registered',
      toolName: 'list_subtasks',
    });

    // Register analyze user activity tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'analyze_user_activity',
      description: 'Analyze a user\'s assigned work using workflow-derived categories. Returns issues grouped by status categories: not_started, in_progress, and blocked_or_pending.',
      inputSchema: analyzeUserActivitySchemaToJSON(),
      handler: createAnalyzeUserActivityHandler(jiraClient, statusMappingService),
    });

    logger.info({
      msg: 'Analyze user activity tool registered',
      toolName: 'analyze_user_activity',
    });

    // Register validate sprint tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'validate_sprint',
      description: 'Validate sprint readiness and health. Returns status and issues that need attention (missing assignee, missing story points, etc.).',
      inputSchema: validateSprintSchemaToJSON(),
      handler: createValidateSprintHandler(jiraClient, jiraConfig),
    });

    logger.info({
      msg: 'Validate sprint tool registered',
      toolName: 'validate_sprint',
    });

    // Register get sprint tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'get_sprint',
      description:
        'Get sprint metadata by ID or by name. Provide either sprint_id, or both sprint_name and board_id. Returns sprint_id, name, state, start_date, end_date, goal, origin_board_id, complete_date (when closed). Burn-down and velocity are not included (per Jira API availability).',
      inputSchema: getSprintSchemaToJSON(),
      handler: createGetSprintHandler(jiraClient),
    });

    logger.info({
      msg: 'Get sprint tool registered',
      toolName: 'get_sprint',
    });

    // Register link branch to issue tool (mutating - wrapped with Execution Engine)
    toolRegistry.registerTool({
      name: 'link_branch_to_issue',
      description: 'Link a code branch to a Jira issue for traceability. Validates that the issue exists before storing the mapping.',
      inputSchema: linkBranchToIssueSchemaToJSON(),
      handler: wrapToolHandler(
        'link_branch_to_issue',
        createLinkBranchToIssueHandler(jiraClient, branchRepository),
        true
      ),
    });

    logger.info({
      msg: 'Link branch to issue tool registered',
      toolName: 'link_branch_to_issue',
    });

    // Register search user tool (non-mutating - read-only query)
    toolRegistry.registerTool({
      name: 'search_user',
      description: 'Search for Jira users by email address or display name. Returns array of user objects with accountId, displayName, emailAddress, and active status.',
      inputSchema: searchUserSchemaToJSON(),
      handler: createSearchUserHandler(jiraClient),
    });

    logger.info({
      msg: 'Search user tool registered',
      toolName: 'search_user',
    });

    const mcpTransport = (process.env.MCP_TRANSPORT ?? 'stdio').toLowerCase();

    if (mcpTransport === 'sse') {
      const port = Number(process.env.PORT ?? 3000);
      const apiKey = process.env.MCP_API_KEY;
      if (!apiKey || apiKey.trim() === '') {
        logger.warn({
          msg: 'MCP_TRANSPORT=sse but MCP_API_KEY is not set; /sse and /messages are unauthenticated',
        });
      }
      httpSseServer = new HttpSseTransportServer(
        { name: SERVER_NAME, version: SERVER_VERSION },
        PROTOCOL_VERSION,
        toolRegistry,
        schemaValidator,
        apiKey
      );
      await httpSseServer.start(port);
    } else {
      // Default: stdio (existing behaviour)
      protocolHandler = new MCPProtocolHandler(
        {
          name: SERVER_NAME,
          version: SERVER_VERSION,
        },
        PROTOCOL_VERSION
      );
      protocolHandler.setToolRegistry(toolRegistry);
      protocolHandler.setValidator(schemaValidator);
      await protocolHandler.initialize();
    }

    // Register signal handlers for graceful shutdown
    process.on('SIGTERM', () => {
      shutdown('SIGTERM').catch((error) => {
        logger.error({
          msg: 'Unhandled error in SIGTERM handler',
          error: error instanceof Error ? error.message : String(error),
        });
        process.exit(1);
      });
    });

    process.on('SIGINT', () => {
      shutdown('SIGINT').catch((error) => {
        logger.error({
          msg: 'Unhandled error in SIGINT handler',
          error: error instanceof Error ? error.message : String(error),
        });
        process.exit(1);
      });
    });

    // Handle uncaught errors
    process.on('uncaughtException', (error) => {
      logger.error({
        msg: 'Uncaught exception',
        error: error.message,
        stack: error.stack,
      });
      shutdown('uncaughtException').catch(() => {
        process.exit(1);
      });
    });

    process.on('unhandledRejection', (reason) => {
      logger.error({
        msg: 'Unhandled promise rejection',
        reason: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      });
      shutdown('unhandledRejection').catch(() => {
        process.exit(1);
      });
    });
  } catch (error) {
    logger.error({
      msg: 'Failed to start MCP server',
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    process.exit(1);
  }
}

// Start the server
main().catch((error) => {
  logger.error({
    msg: 'Fatal error in main function',
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exit(1);
});
