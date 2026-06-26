import express, { type Request, type Response } from 'express';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { InitializedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { logger } from '@/utils/logger.js';
import { configureServerWithTools } from '../protocol/handler.js';
import type { ToolRegistry } from '../registry.js';
import type { SchemaValidator } from '../validator.js';

const MESSAGES_ENDPOINT = '/messages';

interface SseSession {
  transport: SSEServerTransport;
  server: Server;
}

/**
 * HTTP+SSE transport server for remote MCP consumption.
 * Serves GET /sse (SSE stream), POST /messages (JSON-RPC), GET /health (liveness).
 * When MCP_API_KEY is set, /sse and /messages require x-api-key header or token query param.
 */
export class HttpSseTransportServer {
  private app: express.Express;
  private server: ReturnType<express.Express['listen']> | null = null;
  private readonly sessions = new Map<string, SseSession>();
  private readonly serverInfo: { name: string; version: string };
  private readonly protocolVersion: string;
  private readonly toolRegistry: ToolRegistry;
  private readonly schemaValidator: SchemaValidator;
  private readonly apiKey: string | undefined;

  constructor(
    serverInfo: { name: string; version: string },
    protocolVersion: string,
    toolRegistry: ToolRegistry,
    schemaValidator: SchemaValidator,
    apiKey?: string
  ) {
    this.serverInfo = serverInfo;
    this.protocolVersion = protocolVersion;
    this.toolRegistry = toolRegistry;
    this.schemaValidator = schemaValidator;
    this.apiKey = apiKey && apiKey.trim() !== '' ? apiKey : undefined;

    this.app = express();
    // Do not use express.json() globally: POST /messages is handled by the SDK's
    // handlePostMessage which reads the raw body with getRawBody(req). Parsing the
    // body here would consume the stream and cause "stream is not readable".

    const authMiddleware = (req: Request, res: Response, next: express.NextFunction): void => {
      if (!this.apiKey) {
        next();
        return;
      }
      const headerKey = req.headers['x-api-key'];
      const queryKey = typeof req.query.token === 'string' ? req.query.token : undefined;
      const provided = headerKey ?? queryKey;
      if (provided !== this.apiKey) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      next();
    };

    this.app.get('/health', (_req: Request, res: Response) => {
      res.status(200).json({ status: 'ok', transport: 'sse' });
    });

    this.app.get('/sse', authMiddleware, (_req: Request, res: Response) => {
      void this.handleSseConnection(res);
    });

    this.app.post(MESSAGES_ENDPOINT, authMiddleware, (req: Request, res: Response) => {
      this.handlePostMessage(req, res);
    });
  }

  private createMcpServer(): Server {
    const server = new Server(
      {
        name: this.serverInfo.name,
        version: this.serverInfo.version,
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    server.setNotificationHandler(InitializedNotificationSchema, (): void => {
      logger.info({
        msg: 'MCP client initialized notification received (SSE)',
      });
    });

    server.oninitialized = (): void => {
      logger.info({
        msg: 'MCP initialization handshake completed (SSE)',
        serverInfo: this.serverInfo,
        protocolVersion: this.protocolVersion,
      });
    };

    server.onerror = (error: Error): void => {
      logger.error({
        msg: 'MCP protocol error (SSE)',
        error: error.message,
        stack: error.stack,
      });
    };

    server.fallbackRequestHandler = (request): Promise<never> => {
      logger.warn({
        msg: 'Unhandled MCP request received (SSE)',
        method: request.method,
      });
      return Promise.reject(new Error(`Unsupported request method: ${request.method}`));
    };

    server.fallbackNotificationHandler = (): Promise<void> => Promise.resolve();

    configureServerWithTools(server, this.toolRegistry, this.schemaValidator);
    return server;
  }

  private async handleSseConnection(res: Response): Promise<void> {
    const transport = new SSEServerTransport(MESSAGES_ENDPOINT, res);
    const server = this.createMcpServer();

    const sessionId = transport.sessionId;
    this.sessions.set(sessionId, { transport, server });

    res.on('close', () => {
      this.sessions.delete(sessionId);
      server.close().catch((err) => {
        logger.warn({
          msg: 'Error closing MCP server on SSE disconnect',
          error: err instanceof Error ? err.message : String(err),
        });
      });
      transport.close().catch(() => {});
    });

    await server.connect(transport);
  }

  private handlePostMessage(req: Request, res: Response): void {
    const sessionId =
      typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId query parameter' });
      return;
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    session.transport.handlePostMessage(req, res).catch((err) => {
      logger.error({
        msg: 'Error handling POST message',
        sessionId,
        error: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        res.status(500).end('Internal Server Error');
      }
    });
  }

  start(port: number): Promise<void> {
    return new Promise((resolve) => {
      this.server = this.app.listen(port, () => {
        logger.info({
          msg: 'HTTP+SSE transport listening',
          port,
          hasAuth: Boolean(this.apiKey),
        });
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    for (const [sessionId, { transport, server }] of this.sessions) {
      this.sessions.delete(sessionId);
      await server.close().catch(() => {});
      await transport.close().catch(() => {});
    }
    if (this.server) {
      await new Promise<void>((resolve, reject) => {
        this.server!.close((err) => (err ? reject(err) : resolve()));
      });
      this.server = null;
    }
    logger.info({
      msg: 'HTTP+SSE transport server closed',
    });
  }
}
