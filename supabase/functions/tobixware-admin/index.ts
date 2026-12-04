const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

function getServiceKey(): string {
  const namedKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (namedKeys) {
    try {
      const parsed = JSON.parse(namedKeys) as Record<string, string>;
      if (parsed.default) return parsed.default;
    } catch {
      // Fall through to the legacy variable below.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const SERVICE_KEY = getServiceKey();
const DEFAULT_ORIGINS = [
  "https://jardamalejdicko.vercel.app",
  "https://you34cz.github.io",
  "https://benedikt.cc",
  "https://www.benedikt.cc",
  "https://jardamalejdicko.lol",
  "https://www.jardamalejdicko.lol",
];
const ALLOWED_ORIGINS = new Set(
  (Deno.env.get("TOBIXWARE_ALLOWED_ORIGINS") ?? DEFAULT_ORIGINS.join(","))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

class RpcError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super("Database request failed");
    this.status = status;
    this.code = code;
  }
}

function responseHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Max-Age": "600",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonResponse(
  origin: string | null,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(origin),
  });
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (contentType !== "application/json") {
    throw new HttpError(415, "Send a JSON request body.");
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    throw new HttpError(413, "Request body is too large.");
  }

  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Invalid JSON request body.");
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > 16_384) {
      await reader.cancel();
      throw new HttpError(413, "Request body is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let bodyText: string;
  try {
    bodyText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const body = JSON.parse(bodyText);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("Expected a JSON object");
    }
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Invalid JSON request body.");
  }
}

function requiredString(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new HttpError(400, `Invalid ${name}.`);
  }
  return value;
}

function optionalString(value: unknown, name: string, maxLength: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > maxLength) {
    throw new HttpError(400, `Invalid ${name}.`);
  }
  return value;
}

function positiveId(value: string | undefined): number {
  if (!value || !/^[1-9][0-9]{0,15}$/.test(value)) {
    throw new HttpError(400, "Invalid record ID.");
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new HttpError(400, "Invalid record ID.");
  return parsed;
}

function optionalExpiry(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 64 || !Number.isFinite(Date.parse(value))) {
    throw new HttpError(400, "Invalid expiry date.");
  }
  const date = new Date(value);
  if (date.getTime() <= Date.now()) throw new HttpError(400, "Expiry must be in the future.");
  return date.toISOString();
}

function positiveInteger(value: unknown, name: string, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    throw new HttpError(400, `Invalid ${name}.`);
  }
  return value;
}

function sessionToken(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([0-9a-f]{64})$/.exec(authorization);
  if (!match) throw new HttpError(401, "Your admin session has expired. Sign in again.");
  return match[1];
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function clientAddress(request: Request): string {
  const direct = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip");
  if (direct?.trim()) return direct.trim().slice(0, 128).toLowerCase();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const addresses = forwarded.split(",").map((address) => address.trim()).filter(Boolean);
    if (addresses.length) return addresses[addresses.length - 1].slice(0, 128).toLowerCase();
  }
  return "unknown";
}

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new HttpError(503, "The Tobixware service is not configured.");
  }
  let response: Response;
  try {
    const headers = new Headers({
      "apikey": SERVICE_KEY,
      "Content-Type": "application/json",
      "Accept": "application/json",
    });
    // Legacy service-role keys are JWTs. New sb_secret keys must be sent only
    // as apikey, because they are not JWT bearer tokens.
    if (SERVICE_KEY.startsWith("eyJ")) {
      headers.set("Authorization", `Bearer ${SERVICE_KEY}`);
    }
    response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(503, "The database could not be reached. Try again shortly.");
  }

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = responseText ? JSON.parse(responseText) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    throw new RpcError(response.status, typeof error.code === "string" ? error.code : "database_error");
  }
  return payload;
}

function normalizeRoute(request: Request): string {
  const path = new URL(request.url).pathname;
  const marker = "/tobixware-admin";
  const markerIndex = path.indexOf(marker);
  if (markerIndex < 0) return "/";
  return path.slice(markerIndex + marker.length).replace(/\/$/, "") || "/";
}

async function handle(request: Request): Promise<unknown> {
  const route = normalizeRoute(request);
  const method = request.method.toUpperCase();

  if (method === "POST" && route === "/login") {
    const body = await readJson(request);
    const username = requiredString(body.username, "username", 32);
    const password = requiredString(body.password, "password", 72);
    const attemptKey = await sha256Hex(`${username.trim().toLowerCase()}|${clientAddress(request)}`);
    return await rpc("tobixware_admin_login", {
      p_username: username,
      p_password: password,
      p_attempt_key: attemptKey,
    });
  }

  if (method === "POST" && route === "/loader/register") {
    const body = await readJson(request);
    const username = requiredString(body.username, "username", 32);
    const password = requiredString(body.password, "password", 72);
    const inviteCode = requiredString(body.inviteCode, "invite code", 128);
    // Supabase's edge proxy supplies the caller address. Hash it before passing
    // it to SQL; no raw IP address is stored in the registration throttle table.
    const attemptKey = await sha256Hex(`loader-register|${clientAddress(request)}`);
    const result = await rpc("tobixware_register_user", {
      p_username: username,
      p_password: password,
      p_invite_code: inviteCode,
      p_attempt_key: attemptKey,
    });
    if (result && typeof result === "object" && (result as Record<string, unknown>).code === "rate_limited") {
      throw new HttpError(429, "Too many registration attempts. Try again later.");
    }
    return result;
  }

  if (method === "POST" && route === "/loader/login") {
    const body = await readJson(request);
    const username = requiredString(body.username, "username", 32);
    const password = requiredString(body.password, "password", 72);
    const hwidHash = requiredString(body.hwidHash, "device identifier", 64);
    if (!/^[0-9a-f]{64}$/.test(hwidHash)) {
      throw new HttpError(400, "Invalid device identifier.");
    }
    // Limit by the proxy-observed source IP so callers cannot bypass the
    // database throttle by cycling through arbitrary usernames.
    const attemptKey = await sha256Hex(`loader-login|${clientAddress(request)}`);
    return await rpc("tobixware_loader_login", {
      p_username: username,
      p_password: password,
      p_hwid_hash: hwidHash,
      p_attempt_key: attemptKey,
    });
  }

  if (method === "GET" && route === "/session") {
    const token = sessionToken(request);
    const result = await rpc("tobixware_verify_admin_session", { p_session_token: token });
    if (!(result && typeof result === "object" && (result as Record<string, unknown>).ok === true)) {
      throw new HttpError(401, "Your admin session has expired. Sign in again.");
    }
    return result;
  }

  if (method === "POST" && route === "/logout") {
    const token = sessionToken(request);
    await rpc("tobixware_logout_admin", { p_session_token: token });
    return { ok: true };
  }

  const token = sessionToken(request);
  if (method === "GET" && route === "/admin/summary") {
    return await rpc("tobixware_admin_summary", { p_session_token: token });
  }
  if (method === "GET" && route === "/admin/users") {
    return await rpc("tobixware_admin_list_users", { p_session_token: token });
  }
  if (method === "POST" && route === "/admin/users") {
    const body = await readJson(request);
    return await rpc("tobixware_admin_create_user", {
      p_session_token: token,
      p_username: requiredString(body.username, "username", 32),
      p_invite_code: requiredString(body.inviteCode, "invite code", 128),
    });
  }

  let match = /^\/admin\/users\/([1-9][0-9]{0,15})\/(ban|unban)$/.exec(route);
  if (method === "POST" && match) {
    const body = await readJson(request);
    const reason = optionalString(body.reason, "ban reason", 500);
    return await rpc("tobixware_admin_set_ban", {
      p_session_token: token,
      p_user_id: positiveId(match[1]),
      p_banned: match[2] === "ban",
      p_reason: reason,
    });
  }
  match = /^\/admin\/users\/([1-9][0-9]{0,15})\/reset-password$/.exec(route);
  if (method === "POST" && match) {
    return await rpc("tobixware_admin_reset_password", {
      p_session_token: token,
      p_user_id: positiveId(match[1]),
    });
  }
  match = /^\/admin\/users\/([1-9][0-9]{0,15})\/reset-device$/.exec(route);
  if (method === "POST" && match) {
    return await rpc("tobixware_admin_reset_user_devices", {
      p_session_token: token,
      p_user_id: positiveId(match[1]),
    });
  }
  match = /^\/admin\/users\/([1-9][0-9]{0,15})\/license\/(enable|disable)$/.exec(route);
  if (method === "POST" && match) {
    return await rpc("tobixware_admin_set_user_license", {
      p_session_token: token,
      p_user_id: positiveId(match[1]),
      p_enabled: match[2] === "enable",
    });
  }

  if (method === "GET" && route === "/admin/invites") {
    return await rpc("tobixware_admin_list_invites", { p_session_token: token });
  }
  if (method === "POST" && route === "/admin/invites") {
    const body = await readJson(request);
    return await rpc("tobixware_admin_create_invite", {
      p_session_token: token,
      p_code: optionalString(body.code, "invite code", 64),
      p_max_usages: positiveInteger(body.maxUsages, "usage limit", 10_000),
      p_expires_at: optionalExpiry(body.expiresAt),
    });
  }
  match = /^\/admin\/invites\/([1-9][0-9]{0,15})\/(enable|disable)$/.exec(route);
  if (method === "POST" && match) {
    return await rpc("tobixware_admin_set_invite_disabled", {
      p_session_token: token,
      p_invite_id: positiveId(match[1]),
      p_disabled: match[2] === "disable",
    });
  }

  if (method === "GET" && route === "/admin/keys") {
    return await rpc("tobixware_admin_list_keys", { p_session_token: token });
  }
  if (method === "POST" && route === "/admin/keys") {
    const body = await readJson(request);
    return await rpc("tobixware_admin_create_key", {
      p_session_token: token,
      p_label: optionalString(body.label, "key label", 120),
      p_max_usages: positiveInteger(body.maxUsages, "usage limit", 100_000),
      p_expires_at: optionalExpiry(body.expiresAt),
    });
  }
  match = /^\/admin\/keys\/([1-9][0-9]{0,15})\/(enable|disable)$/.exec(route);
  if (method === "POST" && match) {
    return await rpc("tobixware_admin_set_key_disabled", {
      p_session_token: token,
      p_key_id: positiveId(match[1]),
      p_disabled: match[2] === "disable",
    });
  }

  if (method === "GET" && route === "/admin/hwids") {
    return await rpc("tobixware_admin_list_hwids", { p_session_token: token });
  }
  if (method === "GET" && route === "/admin/audit") {
    return await rpc("tobixware_admin_list_audit", { p_session_token: token });
  }

  throw new HttpError(404, "Route not found.");
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return jsonResponse(null, { ok: false, message: "Origin is not allowed." }, 403);
  }
  if (request.method.toUpperCase() === "OPTIONS") {
    return new Response(null, { status: 204, headers: responseHeaders(origin) });
  }

  try {
    const body = await handle(request);
    return jsonResponse(origin, body);
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse(origin, { ok: false, message: error.message }, error.status);
    }
    if (error instanceof RpcError) {
      if (error.code === "28000") {
        return jsonResponse(origin, { ok: false, message: "Your admin session has expired. Sign in again." }, 401);
      }
      if (error.code === "23505") {
        return jsonResponse(origin, { ok: false, message: "That value is already in use." }, 409);
      }
      console.error("Tobixware database operation failed", { status: error.status, code: error.code });
      return jsonResponse(origin, { ok: false, message: "The request could not be completed." }, 500);
    }
    console.error("Tobixware request failed", error instanceof Error ? error.name : "unknown_error");
    return jsonResponse(origin, { ok: false, message: "The request could not be completed." }, 500);
  }
});
