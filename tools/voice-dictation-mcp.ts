#!/usr/bin/env bun
/**
 * sigmashake-voice-dictation — stdio MCP server.
 *
 * A Model Context Protocol server (JSON-RPC 2.0 over newline-delimited stdio)
 * that exposes the plugin's rule-dictation function to AI agents: turn plain
 * English into a governance `.rules` draft via the deterministic template
 * matcher. Zero dependencies — Bun's fetch + stdin only.
 *
 * The matcher itself lives in the SSG core; this server is a thin MCP front
 * over the same `/api/rules/dictate*` daemon routes the browser plugin uses.
 *
 * Run:  bun tools/voice-dictation-mcp.ts
 * Register (.mcp.json):
 *   { "mcpServers": { "voice-dictation":
 *       { "command": "bun", "args": ["tools/voice-dictation-mcp.ts"] } } }
 *
 * Tools (read-only — never writes a rule file):
 *   list_dictation_templates — available rule templates with slot schemas
 *   dictate_rule             — match plain-English text to a template; returns a DSL preview
 *
 * Env: SSG_BASE_URL (default http://127.0.0.1:7901), SSG_TOKEN
 */

const BASE_URL = (process.env.SSG_BASE_URL ?? "http://127.0.0.1:7901").replace(/\/+$/, "");

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "sigmashake-voice-dictation", version: "0.1.0" };

interface RpcRequest {
  jsonrpc?: string;
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "list_dictation_templates",
    description:
      "List the governance rule templates the deterministic dictation matcher can fill, with their slot schemas.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "dictate_rule",
    description:
      "Run the deterministic matcher on plain-English text and return a .rules DSL preview. Does not write any file.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "plain-English description of the rule" },
        template_id: { type: "string", description: "optional template to force" },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

function ssgHeaders(json: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  const tok = process.env.SSG_TOKEN;
  if (tok) headers["X-SigmaShake-Token"] = tok;
  if (json) headers["content-type"] = "application/json";
  return headers;
}

async function ssgRequest(method: string, path: string, body?: unknown): Promise<unknown> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: ssgHeaders(body !== undefined),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* keep raw text */
    }
    return { ok: res.ok, status: res.status, path, data };
  } catch (err) {
    return {
      ok: false,
      path,
      error: `${err instanceof Error ? err.message : String(err)} — is the SSG daemon running on ${BASE_URL}?`,
    };
  }
}

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id: RpcRequest["id"], value: unknown): void {
  send({ jsonrpc: "2.0", id, result: value });
}

function rpcError(id: RpcRequest["id"], code: number, message: string): void {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function toolText(value: unknown): Record<string, unknown> {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === "list_dictation_templates") {
    return ssgRequest("GET", "/api/rules/dictate/templates");
  }
  if (name === "dictate_rule") {
    const text = typeof args.text === "string" ? args.text : "";
    if (!text) return { ok: false, error: "`text` is required" };
    const body: Record<string, string> = { text };
    if (typeof args.template_id === "string") body.template_id = args.template_id;
    return ssgRequest("POST", "/api/rules/dictate", body);
  }
  return null;
}

async function handle(req: RpcRequest): Promise<void> {
  switch (req.method) {
    case "initialize":
      result(req.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    case "notifications/initialized":
      return;
    case "tools/list":
      result(req.id, { tools: TOOLS });
      return;
    case "tools/call": {
      const name = (req.params?.name as string) ?? "";
      const args = (req.params?.arguments as Record<string, unknown>) ?? {};
      if (!TOOLS.some((t) => t.name === name)) {
        rpcError(req.id, -32602, `unknown tool: ${name}`);
        return;
      }
      result(req.id, toolText(await callTool(name, args)));
      return;
    }
    default:
      if (req.id !== undefined && req.id !== null) {
        rpcError(req.id, -32601, `unknown method: ${req.method}`);
      }
  }
}

async function main(): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of process.stdin) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
      if (!line) continue;
      let req: RpcRequest;
      try {
        req = JSON.parse(line) as RpcRequest;
      } catch {
        continue;
      }
      await handle(req);
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `voice-dictation-mcp fatal: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
