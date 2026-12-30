import { appFromUa, isGenericName } from "./client-name.js";

// One log line per MCP HTTP request: JSON-RPC methods, peer address, user agent and, on initialize,
// the client's self-reported name. The HTTP service is stateless, so a tools/call carries no client
// name of its own; this line is what proves which client (and which host) sent each request.

function explicitClient(req) {
  const header = req.headers?.["x-openskydive-client"];
  if (typeof header === "string" && header.trim()) return header.trim().slice(0, 60);
  if (typeof req.url === "string" && req.url.includes("?")) {
    try {
      const q = new URL(req.url, "http://127.0.0.1").searchParams.get("client");
      if (q && q.trim()) return q.trim().slice(0, 60);
    } catch { /* ignore malformed url */ }
  }
  return null;
}

export function mcpLine(req, body, token = null) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const methods = msgs.map((m) => (m.method === "tools/call" ? `tools/call:${m.params?.name}` : m.method ?? "response"));
  const info = msgs.find((m) => m.method === "initialize")?.params?.clientInfo;
  const explicit = explicitClient(req);
  const generic = !info || isGenericName(info.name);
  const named = generic ? explicit ?? appFromUa(req) : null;
  const client = named ? ` client=${named}` : info ? ` client=${info.name}/${info.version ?? "?"}` : "";
  const tok = token?.id ? ` token=${token.id}` : "";
  const ua = String(req.headers?.["user-agent"] ?? "-").slice(0, 60);
  return `mcp ${methods.join(",") || req.method} from ${req.socket?.remoteAddress ?? "?"} ua=${ua}${client}${tok}`;
}
