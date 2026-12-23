// Paired apps (docs/clients/pairing.md): pairing.json in the state folder, owner-only, holding each token's SHA-256
// and never the token. A revoked pairing stays as a tombstone, so a revoked token answers token_revoked and an
// unknown one token_invalid. Kept apart from tokens.json: a record there is a full /mcp client to existing code.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../runtime-file.js";
import { ApiError, PAIR_PREFIX } from "./guard.js";

export const SCOPES = ["ui.command_bar", "account.handoff", "agent.task", "events", "mcp"];
// What a pairing gets when it names no scopes. "mcp" only when asked for: MCP tool calls act at once, without the
// per-step approval, so the pairing window says so whenever it is part of a request (docs/clients/pairing.md).
export const DEFAULT_SCOPES = SCOPES.filter((s) => s !== "mcp");
const KEEP_REVOKED = 50;

export const tokenHash = (secret) => createHash("sha256").update(String(secret), "utf8").digest();

const sameHex = (a, b) => {
  const x = Buffer.from(String(a), "hex"), y = Buffer.from(String(b), "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/** The proof GET /pair/proof answers: HMAC-SHA256 keyed with the token's SHA-256 (32 bytes) over a port-bound message. */
export function proofOf(hashBytes, port, challenge) {
  return createHmac("sha256", hashBytes).update(`openskydive-pair-proof:v1:${port}:${challenge}`, "utf8").digest("hex");
}

export class PairStore {
  constructor(dir, { now = () => Date.now(), write = writeAtomic } = {}) {
    Object.assign(this, { file: join(dir, "pairing.json"), now, write });
  }

  load() {
    try {
      const doc = JSON.parse(readFileSync(this.file, "utf8"));
      return Array.isArray(doc?.clients) ? doc.clients : [];
    } catch { return []; }
  }

  save(clients) { this.write(this.file, { schema: 1, clients }); }

  /** A new token for an approved pairing; the secret is returned once and never stored. */
  issue({ client, client_name, client_version, platform, scopes }) {
    const secret = `${PAIR_PREFIX}${randomBytes(24).toString("hex")}`;
    const rec = {
      id: `pair_${randomBytes(6).toString("hex")}`, client, client_name, client_version: client_version ?? null, platform: platform ?? null,
      scopes: scopes.filter((s) => SCOPES.includes(s)), hash: tokenHash(secret).toString("hex"), prefix: secret.slice(0, 14),
      created_at: new Date(this.now()).toISOString(), revoked_at: null,
    };
    this.save([...this.load(), rec]);
    return { secret, record: publicView(rec) };
  }

  list() { return this.load().filter((c) => !c.revoked_at).map(publicView); }

  revoke(id) {
    const clients = this.load();
    const rec = clients.find((c) => c.id === id && !c.revoked_at);
    if (!rec) return null;
    rec.revoked_at = new Date(this.now()).toISOString();
    const revoked = clients.filter((c) => c.revoked_at);
    const drop = new Set(revoked.slice(0, Math.max(0, revoked.length - KEEP_REVOKED)).map((c) => c.id));
    this.save(clients.filter((c) => !drop.has(c.id)));
    return publicView(rec);
  }

  byId(id) { return this.load().find((c) => c.id === id) ?? null; }

  /** The live record of a paired token, or throws token_missing / token_invalid / token_revoked. */
  authenticate(secret) {
    if (secret === "") throw new ApiError(401, "token_missing", "A paired token is required (POST /pair/start)");
    if (!secret) throw new ApiError(401, "token_invalid", "This is not a paired token");
    const h = tokenHash(secret).toString("hex");
    const rec = this.load().find((c) => sameHex(c.hash, h));
    if (!rec) throw new ApiError(401, "token_invalid", "Unknown token; pair again");
    if (rec.revoked_at) throw new ApiError(401, "token_revoked", "This pairing was revoked in OpenSkydive; pair again");
    return rec;
  }
}

export function requireScope(rec, scope) {
  if (!rec.scopes.includes(scope)) throw new ApiError(403, "token_scope_denied", `This pairing does not include ${scope}`);
}

function publicView(c) {
  return { id: c.id, client: c.client, client_name: c.client_name, client_version: c.client_version, platform: c.platform,
    scopes: [...c.scopes], prefix: c.prefix, created_at: c.created_at, revoked_at: c.revoked_at };
}
