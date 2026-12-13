import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type CreateMurasakiMcpServerOptions, createMurasakiMcpServer } from "./server.js";

const MAX_MCP_BODY_BYTES = 4 * 1024 * 1024;

export interface StartMurasakiLoopbackMcpServerOptions extends CreateMurasakiMcpServerOptions {
  port?: number;
  bearerToken?: string;
}

export interface MurasakiLoopbackMcpServer {
  url: string;
  port: number;
  bearerToken: string;
  close: () => Promise<void>;
}

function constantTimeTokenMatch(expectedToken: string, authHeader: string | undefined): boolean {
  if (!authHeader?.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_MCP_BODY_BYTES) {
      throw new Error("MCP request body exceeded maximum size limit (4MB).");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return undefined;
  }
  return JSON.parse(raw) as unknown;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

/**
 * Start a stateless Streamable HTTP MCP server bound strictly to 127.0.0.1 with
 * per-session random Bearer token authentication, sharing Workbench singleton services.
 */
export async function startMurasakiLoopbackMcpServer(
  options: StartMurasakiLoopbackMcpServerOptions = {},
): Promise<MurasakiLoopbackMcpServer> {
  const bearerToken = options.bearerToken ?? randomBytes(32).toString("hex");
  const { port: requestedPort = 0, bearerToken: _ignoredToken, ...serverOptions } = options;
  const approvedConflictContinuations =
    serverOptions.approvedConflictContinuations ?? new Map<string, number>();

  const httpServer = createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/health" && req.method === "GET") {
      sendJson(res, 200, { ok: true, transport: "streamable-http" });
      return;
    }

    if (reqUrl.pathname !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    if (!constantTimeTokenMatch(bearerToken, req.headers.authorization)) {
      sendJson(res, 401, {
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized: invalid or missing Bearer token." },
        id: null,
      });
      return;
    }

    let parsedBody: unknown;
    if (req.method === "POST") {
      try {
        parsedBody = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, {
          jsonrpc: "2.0",
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : "Invalid JSON body",
          },
          id: null,
        });
        return;
      }
    }

    const reqAbort = new AbortController();
    req.on("aborted", () => {
      reqAbort.abort();
    });

    const requestApproval = serverOptions.requestInlineApproval;
    const requestQuestions = serverOptions.requestUserQuestions;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    const mcpServer = createMurasakiMcpServer({
      ...serverOptions,
      approvedConflictContinuations,
      ...(requestApproval
        ? {
            requestInlineApproval: (input) =>
              requestApproval({
                ...input,
                signal: input.signal
                  ? AbortSignal.any([reqAbort.signal, input.signal])
                  : reqAbort.signal,
              }),
          }
        : {}),
      ...(requestQuestions
        ? {
            requestUserQuestions: (input) =>
              requestQuestions({
                ...input,
                signal: input.signal
                  ? AbortSignal.any([reqAbort.signal, input.signal])
                  : reqAbort.signal,
              }),
          }
        : {}),
    });

    res.on("close", () => {
      if (!res.writableEnded) {
        reqAbort.abort();
      }
      void transport.close().catch(() => undefined);
      void mcpServer.close().catch(() => undefined);
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      sendJson(res, 500, {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "Internal MCP transport error",
        },
        id: null,
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(requestedPort, "127.0.0.1", () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo | null;
  if (!addr) {
    throw new Error("Failed to resolve loopback address for Murasaki HTTP MCP server.");
  }

  return {
    url: `http://127.0.0.1:${addr.port}/mcp`,
    port: addr.port,
    bearerToken,
    close: async () => {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}
