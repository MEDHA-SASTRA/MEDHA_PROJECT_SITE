"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const analyticsStore = require("./analytics-store");
const githubMedia = require("./github-media");

const ADMIN_DIR = path.resolve(__dirname, "..");
const PROJECT_ROOT = fs.existsSync(path.resolve(ADMIN_DIR, "..", "data"))
  ? path.resolve(ADMIN_DIR, "..")
  : ADMIN_DIR;
const IS_VERCEL = process.env.VERCEL === "1" || process.env.VERCEL === "true";

const DATA_DIR = path.join(PROJECT_ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "content.json");
const VIDEOS_ROOT = path.join(PROJECT_ROOT, "src", "Videos");
const MANUALS_ROOT = path.join(PROJECT_ROOT, "manuals");
const AUTH_FILE = path.join(ADMIN_DIR, ".admin-auth.json");
const ENV_FILE = path.join(ADMIN_DIR, ".env");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  try {
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
        process.env[key] = val;
      }
    }
  } catch { /* ignore unreadable .env */ }
}

if (!IS_VERCEL) {
  loadEnvFile(path.join(PROJECT_ROOT, ".env"));
  loadEnvFile(ENV_FILE);
}

function saveEnvUpdates(updates) {
  if (IS_VERCEL) return;
  const existing = {};
  if (fs.existsSync(ENV_FILE)) {
    fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const eq = trimmed.indexOf("=");
      if (eq > 0) existing[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    });
  }
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === undefined || String(v).trim() === "") {
      delete existing[k];
      delete process.env[k];
    } else {
      const cleanVal = String(v).replace(/[\r\n]/g, "").trim();
      existing[k] = cleanVal;
      process.env[k] = cleanVal;
    }
  }
  const serialized = Object.entries(existing).map(([k, v]) => `${k}=${v}`).join("\n") + (Object.keys(existing).length ? "\n" : "");
  fs.writeFileSync(ENV_FILE, serialized, "utf8");
  try { fs.chmodSync(ENV_FILE, 0o600); } catch {}
}

const COOKIE_NAME = "medha_admin_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_RENEW_THRESHOLD_MS = 6 * 60 * 60 * 1000;
const BLOB_CLIENT_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes (ms timestamp for @vercel/blob/client)
const MULTIPART_THRESHOLD_BYTES = 12 * 1024 * 1024;
const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
const GITHUB_SAFE_LIMIT = 95 * 1024 * 1024;
const GITHUB_WARN_LIMIT = 50 * 1024 * 1024;
const BLOB_UPLOAD_LIMIT = 250 * 1024 * 1024;

const loginAttempts = new Map();
const publishJobs = new Map();
let customCloudDraftStore = null;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function emptyContentStructure() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    publishedAt: null,
    hasUnpublishedChanges: false,
    classes: [],
    terms: [],
    chapters: [],
    manuals: [],
    publishLog: []
  };
}

function normalizeContentShape(data) {
  const d = data && typeof data === "object" ? data : emptyContentStructure();
  if (!Array.isArray(d.classes)) d.classes = [];
  if (!Array.isArray(d.terms)) d.terms = [];
  if (!Array.isArray(d.chapters)) d.chapters = [];
  if (!Array.isArray(d.manuals)) d.manuals = [];
  if (!Array.isArray(d.publishLog)) d.publishLog = [];
  return d;
}

function buildMissingStagingError(stg) {
  if (stg && stg.sameAsMain) {
    return Object.assign(
      new Error("GITHUB_STAGING_REPO cannot be the same repository as GITHUB_REPO. Configure a separate private GitHub repository for staging."),
      { status: 503, code: "staging_repo_same_as_main" }
    );
  }
  return Object.assign(
    new Error("Private GitHub Staging Repository (GITHUB_STAGING_REPO) is not configured on Vercel. Set GITHUB_STAGING_REPO and GITHUB_TOKEN in Vercel Admin Environment Variables."),
    { status: 503, code: "staging_repo_not_configured" }
  );
}

/* ---- Cloud Draft & Job State Store (Private GitHub Staging / Vercel KV / Explicit Legacy Opt-In / Injected Test) ---- */
async function cloudGetJson(key, blobPath) {
  if (customCloudDraftStore) return customCloudDraftStore.get(key) || null;
  const stg = githubMedia.getStagingRepoConfig();
  if (stg.enabled) {
    await githubMedia.assertPrivateStagingRepo(stg);
    return await githubMedia.readRepoJson(stg, blobPath);
  }
  const redis = analyticsStore.getRedisConfig();
  if (redis.enabled) {
    const [raw] = await analyticsStore.execRedisPipeline([["GET", key]]);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }
  if (IS_VERCEL && process.env.MEDHA_ALLOW_LEGACY_BLOB_STAGING !== "1") {
    throw buildMissingStagingError(stg);
  }
  const blob = analyticsStore.getBlobConfig();
  if (blob.enabled) {
    const listRes = await analyticsStore.blobFetch("list", { prefix: blobPath, limit: 10 });
    const match = (listRes.blobs || []).find(b => b.pathname === blobPath);
    if (!match) return null;
    return await analyticsStore.blobFetch("get", { url: match.downloadUrl || match.url, useCache: false });
  }
  return null;
}

async function cloudSetJson(key, blobPath, obj) {
  if (customCloudDraftStore) {
    customCloudDraftStore.set(key, JSON.parse(JSON.stringify(obj)));
    return;
  }
  const stg = githubMedia.getStagingRepoConfig();
  if (stg.enabled) {
    await githubMedia.assertPrivateStagingRepo(stg);
    await githubMedia.commitRepoFile(stg, blobPath, JSON.stringify(obj, null, 2) + "\n", `Update staging state: ${blobPath}`);
    return;
  }
  const redis = analyticsStore.getRedisConfig();
  if (redis.enabled) {
    await analyticsStore.execRedisPipeline([["SET", key, JSON.stringify(obj)]]);
    return;
  }
  if (IS_VERCEL && process.env.MEDHA_ALLOW_LEGACY_BLOB_STAGING !== "1") {
    throw buildMissingStagingError(stg);
  }
  const blob = analyticsStore.getBlobConfig();
  if (blob.enabled) {
    const res = await analyticsStore.blobFetch("put", {
      pathname: blobPath,
      access: "private",
      allowOverwrite: true,
      contentType: "application/json",
      body: JSON.stringify(obj, null, 2)
    });
    if (!res.ok) {
      const text = res.text || "";
      if (res.status === 401 || res.status === 403 || /invalid.*token|forbidden|unauthorized/i.test(text)) {
        const err = new Error("Storage authentication failed. Configure GITHUB_STAGING_REPO for Blob-independent private staging.");
        err.status = 503;
        throw err;
      }
      if (res.status === 402 || res.status === 413 || /quota|storage limit|too large/i.test(text)) {
        const err = new Error("Storage quota exceeded. Configure GITHUB_STAGING_REPO for private GitHub staging.");
        err.status = 413;
        throw err;
      }
      throw new Error(`Persistent blob save failed (${res.status}): ${text}`);
    }
    return;
  }
  throw buildMissingStagingError(stg);
}

/* ---- GitHub REST API Helpers ---- */
function getGithubApiConfig() {
  const token = String(process.env.GITHUB_TOKEN || "").trim();
  const repoRaw = String(process.env.GITHUB_REPO || "").trim();
  const ownerRepo = repoRaw.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  const branch = String(process.env.GITHUB_BRANCH || "main").trim() || "main";
  return {
    enabled: Boolean(token && /^[^/]+\/[^/]+$/.test(ownerRepo)),
    hasToken: Boolean(token),
    token,
    ownerRepo,
    branch,
    githubRepoUrl: ownerRepo ? `https://github.com/${ownerRepo}` : ""
  };
}

async function githubApiRequest(urlPath, { method = "GET", body = null } = {}) {
  const cfg = getGithubApiConfig();
  if (!cfg.token) throw new Error("GITHUB_TOKEN is not configured.");
  const res = await fetch(`https://api.github.com${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MEDHA-Admin-Backend",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

async function githubReadFile(relPath) {
  const cfg = getGithubApiConfig();
  if (!cfg.ownerRepo || !cfg.token) return null;
  const res = await githubApiRequest(`/repos/${cfg.ownerRepo}/contents/${encodeURI(relPath)}?ref=${encodeURIComponent(cfg.branch)}`);
  if (res.status === 404) return null;
  if (!res.ok || !res.json) {
    if (res.status === 401 || (res.status === 403 && /token|credentials|expired|bad/i.test((res.json && res.json.message) || ""))) {
      throw new Error("GitHub publishing authorization has expired.");
    }
    throw new Error((res.json && res.json.message) || `GitHub read failed (${res.status})`);
  }
  const contentText = Buffer.from(String(res.json.content || "").replace(/\n/g, ""), "base64").toString("utf8");
  return { sha: res.json.sha, text: contentText };
}

async function githubCommitFile(relPath, contentTextOrBuf, message) {
  const cfg = getGithubApiConfig();
  if (!cfg.enabled) {
    throw new Error("GitHub API credentials missing. Set GITHUB_TOKEN, GITHUB_REPO (owner/repo), and GITHUB_BRANCH in environment variables.");
  }
  let existingSha = "";
  const existing = await githubApiRequest(`/repos/${cfg.ownerRepo}/contents/${encodeURI(relPath)}?ref=${encodeURIComponent(cfg.branch)}`);
  if (existing.ok && existing.json && existing.json.sha) {
    existingSha = existing.json.sha;
  } else if (existing.status !== 404) {
    if (existing.status === 401 || (existing.status === 403 && /token|credentials|expired|bad/i.test((existing.json && existing.json.message) || ""))) {
      throw new Error("GitHub publishing authorization has expired.");
    }
    throw new Error((existing.json && existing.json.message) || `GitHub inspect failed (${existing.status})`);
  }

  const b64 = Buffer.isBuffer(contentTextOrBuf)
    ? contentTextOrBuf.toString("base64")
    : Buffer.from(String(contentTextOrBuf), "utf8").toString("base64");

  const payload = {
    message,
    content: b64,
    branch: cfg.branch
  };
  if (existingSha) payload.sha = existingSha;

  const putRes = await githubApiRequest(`/repos/${cfg.ownerRepo}/contents/${encodeURI(relPath)}`, {
    method: "PUT",
    body: payload
  });
  if (!putRes.ok || !putRes.json || !putRes.json.commit) {
    if (putRes.status === 401 || (putRes.status === 403 && /token|credentials|expired|bad/i.test((putRes.json && putRes.json.message) || ""))) {
      throw new Error("GitHub publishing authorization has expired.");
    }
    throw new Error((putRes.json && putRes.json.message) || `GitHub commit failed (${putRes.status})`);
  }
  return {
    commitSha: putRes.json.commit.sha,
    commitUrl: putRes.json.commit.html_url || `${cfg.githubRepoUrl}/commit/${putRes.json.commit.sha}`
  };
}

async function loadContentAsync() {
  if (!IS_VERCEL) {
    if (!fs.existsSync(DATA_FILE)) return emptyContentStructure();
    return normalizeContentShape(readJsonFile(DATA_FILE));
  }

  const draft = await cloudGetJson("medha:cms:draft_content", "cms/draft-content.json");
  if (draft) return normalizeContentShape(draft);

  // Bootstrap from GitHub repository's live data/content.json
  const gh = getGithubApiConfig();
  if (gh.enabled) {
    try {
      const ghFile = await githubReadFile("data/content.json");
      if (ghFile && ghFile.text) {
        return normalizeContentShape(JSON.parse(ghFile.text));
      }
    } catch { /* fall through */ }
  }

  // Optional local fallback snapshot if present
  if (fs.existsSync(DATA_FILE)) {
    return normalizeContentShape(readJsonFile(DATA_FILE));
  }
  return emptyContentStructure();
}

async function saveContentAsync(data, markUnpublished = true) {
  data.updatedAt = new Date().toISOString();
  if (markUnpublished) data.hasUnpublishedChanges = true;
  if (!IS_VERCEL) {
    writeJsonAtomic(DATA_FILE, data);
    return;
  }
  await cloudSetJson("medha:cms:draft_content", "cms/draft-content.json", data);
}

// Synchronous compatibility helper retained for local callers/tests
function readContent() {
  if (!fs.existsSync(DATA_FILE)) return emptyContentStructure();
  return normalizeContentShape(readJsonFile(DATA_FILE));
}

function saveContent(data, markUnpublished = true) {
  data.updatedAt = new Date().toISOString();
  if (markUnpublished) data.hasUnpublishedChanges = true;
  writeJsonAtomic(DATA_FILE, data);
}

function sanitizeSlug(name, fallback = "item") {
  const clean = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function safeResolveInside(baseDir, relPath) {
  const cleanRel = String(relPath || "").replace(/^[/\\]+/, "");
  const resolved = path.resolve(baseDir, cleanRel);
  const normBase = path.resolve(baseDir) + path.sep;
  if (resolved !== path.resolve(baseDir) && !resolved.startsWith(normBase)) return null;
  return resolved;
}

function toProjectRel(absPath) {
  return path.relative(PROJECT_ROOT, absPath).replace(/\\/g, "/");
}

function slugId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

/* ---- Auth Helpers ---- */
let fallbackEphemeralSecret = crypto.randomBytes(32).toString("hex");

function getAuthConfig() {
  if (process.env.MEDHA_ADMIN_USER && (process.env.MEDHA_ADMIN_PASS || process.env.MEDHA_ADMIN_PASS_HASH)) {
    const salt = process.env.MEDHA_ADMIN_SALT || "env-medha-salt-v1";
    const hash = process.env.MEDHA_ADMIN_PASS_HASH
      ? String(process.env.MEDHA_ADMIN_PASS_HASH).trim()
      : crypto.scryptSync(process.env.MEDHA_ADMIN_PASS, salt, 64).toString("hex");
    return {
      source: "env",
      username: process.env.MEDHA_ADMIN_USER,
      salt,
      passwordHash: hash,
      sessionSecret: process.env.MEDHA_SESSION_SECRET || fallbackEphemeralSecret
    };
  }
  if (!IS_VERCEL && fs.existsSync(AUTH_FILE)) {
    try {
      const cfg = readJsonFile(AUTH_FILE);
      if (cfg && cfg.username && cfg.salt && cfg.passwordHash && cfg.sessionSecret) {
        return { source: "file", ...cfg };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, passwordHash: hash };
}

function verifyPassword(password, salt, expectedHex) {
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function signToken(username, secret) {
  const payloadObj = { u: username, exp: Date.now() + SESSION_TTL_MS };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function inspectToken(token, secret) {
  if (!token || typeof token !== "string") return { ok: false, reason: "missing" };
  const dot = token.indexOf(".");
  if (dot <= 0) return { ok: false, reason: "invalid" };
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  const bufA = Buffer.from(sig);
  const bufB = Buffer.from(expectedSig);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { ok: false, reason: "invalid" };
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || !parsed.u || !parsed.exp) return { ok: false, reason: "invalid" };
    if (Date.now() > parsed.exp) return { ok: false, reason: "expired", username: parsed.u };
    return { ok: true, username: parsed.u, exp: parsed.exp };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

function verifyToken(token, secret) {
  const res = inspectToken(token, secret);
  return res.ok ? res.username : null;
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  header.split(";").forEach(part => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return out;
}

function getAuthState(req) {
  const cfg = getAuthConfig();
  if (!cfg) return { authenticated: false, reason: "unconfigured", code: "unconfigured" };
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  const inspected = inspectToken(token, cfg.sessionSecret);
  if (inspected.ok && inspected.username === cfg.username) {
    const remainingMs = inspected.exp - Date.now();
    return {
      authenticated: true,
      username: inspected.username,
      exp: inspected.exp,
      needsRenewal: remainingMs < SESSION_RENEW_THRESHOLD_MS,
      secret: cfg.sessionSecret
    };
  }
  if (inspected.reason === "expired") {
    return { authenticated: false, reason: "expired", code: "session_expired" };
  }
  return { authenticated: false, reason: "missing_or_invalid", code: "auth_required" };
}

function getAuthenticatedUser(req) {
  const st = getAuthState(req);
  return st.authenticated ? st.username : null;
}

function setSessionCookie(req, res, token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const isHttps = IS_VERCEL || (req.headers && req.headers["x-forwarded-proto"] === "https");
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}${isHttps ? "; Secure" : ""}`
  );
}

function clearSessionCookie(req, res) {
  const isHttps = IS_VERCEL || (req.headers && req.headers["x-forwarded-proto"] === "https");
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${isHttps ? "; Secure" : ""}`
  );
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry) return { allowed: true };
  if (entry.lockUntil && now < entry.lockUntil) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.lockUntil - now) / 1000) };
  }
  if (entry.lockUntil && now >= entry.lockUntil) loginAttempts.delete(ip);
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const entry = loginAttempts.get(ip) || { count: 0, lockUntil: 0 };
  entry.count += 1;
  if (entry.count >= 5) {
    entry.lockUntil = Date.now() + 60 * 1000;
    entry.count = 0;
  }
  loginAttempts.set(ip, entry);
}

function clearFailedLogins(ip) {
  loginAttempts.delete(ip);
}

/* ---- HTTP Helpers ---- */
function sendJson(res, statusCode, body) {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(json);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body !== undefined) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body) && req.body !== null) {
      return req.body;
    }
    if (typeof req.body === "string") {
      if (!req.body.trim()) return {};
      return JSON.parse(req.body);
    }
  }
  return await new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function runGit(args) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: PROJECT_ROOT, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || stdout || err.message));
      resolve((stdout || "").trim());
    });
  });
}

const LEVEL_DISPLAY = { low: "Easy Level", medium: "Medium Level", high: "High Level" };
function formatLevelDisplay(lv) {
  return LEVEL_DISPLAY[String(lv || "").toLowerCase()] || "Easy Level";
}

function collectDraftItems(data) {
  const pending = [];
  data.classes.filter(c => c.status === "draft").forEach(c => pending.push({ type: "Class", label: c.name || `Class ${c.cls}` }));
  data.terms.filter(t => t.status === "draft").forEach(t => pending.push({ type: "Term", label: `Class ${t.cls} · ${t.label}` }));
  data.chapters.forEach(ch => {
    if (ch.status === "draft") pending.push({ type: "Chapter", label: `Class ${ch.cls} · Ch ${ch.no}: ${ch.title}` });
    ["low", "medium", "high"].forEach(lv => {
      const lvLabel = formatLevelDisplay(lv);
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        if (v.pendingReplacement) {
          pending.push({ type: `Replacement Pending (${lvLabel})`, label: `Class ${ch.cls} · ${ch.title} · ${v.title} -> ${v.pendingReplacement.targetRelPath}` });
        } else if (v.status === "draft") {
          pending.push({ type: `Video (${lvLabel})`, label: `Class ${ch.cls} · ${ch.title} · ${v.title}` });
        }
      });
      ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
        if (m.pendingReplacement) {
          pending.push({ type: `GeoGebra Manual Replacement (${lvLabel})`, label: `Class ${ch.cls} · ${ch.title} · ${m.title} -> ${m.pendingReplacement.targetRelPath}` });
        } else if (m.status === "draft") {
          pending.push({ type: `GeoGebra Manual (${lvLabel})`, label: `Class ${ch.cls} · ${ch.title} · ${m.title}` });
        }
      });
    });
  });
  data.manuals.forEach(m => {
    if (m.pendingReplacement) {
      pending.push({ type: "GeoGebra Manual Replacement", label: `Class ${m.cls} · ${m.title} -> ${m.pendingReplacement.targetRelPath}` });
    } else if (m.status === "draft") {
      pending.push({ type: "GeoGebra Manual", label: `Class ${m.cls} · ${m.title}` });
    }
  });
  return pending;
}

function scanLargeMediaFiles(dataOverride = null) {
  const warnings = [];
  const blockers = [];
  const seenPaths = new Set();
  const addEntry = (rel, sz) => {
    if (!rel || seenPaths.has(rel)) return;
    seenPaths.add(rel);
    if (sz > GITHUB_SAFE_LIMIT) blockers.push({ path: rel, sizeBytes: sz });
    else if (sz > GITHUB_WARN_LIMIT) warnings.push({ path: rel, sizeBytes: sz });
  };
  if (dataOverride) {
    (dataOverride.chapters || []).forEach(ch => {
      ["low", "medium", "high"].forEach(lv => {
        ((ch.levels && ch.levels[lv]) || []).forEach(v => {
          const cand = v && (v.pendingReplacement || v.stagedMedia);
          if (cand && cand.targetRelPath && cand.sizeBytes) addEntry(cand.targetRelPath, Number(cand.sizeBytes));
        });
        ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
          const cand = m && (m.pendingReplacement || m.stagedMedia);
          if (cand && cand.targetRelPath && cand.sizeBytes) addEntry(cand.targetRelPath, Number(cand.sizeBytes));
        });
      });
    });
    (dataOverride.manuals || []).forEach(m => {
      const cand = m && (m.pendingReplacement || m.stagedMedia);
      if (cand && cand.targetRelPath && cand.sizeBytes) addEntry(cand.targetRelPath, Number(cand.sizeBytes));
    });
  }
  if (!IS_VERCEL) {
    const checkFile = absPath => {
      let st;
      try { st = fs.statSync(absPath); } catch { return; }
      if (!st.isFile()) return;
      addEntry(toProjectRel(absPath), st.size);
    };
    const walk = dir => {
      if (!fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full);
        else checkFile(full);
      }
    };
    walk(VIDEOS_ROOT);
    walk(MANUALS_ROOT);
  }
  return { warnings, blockers };
}

function isUrlSafe(u) {
  const s = String(u || "").trim();
  if (!s) return false;
  if (/^(?:javascript|vbscript|data):/i.test(s)) return false;
  return true;
}

const ALLOWED_VIDEO_LANGUAGES = new Set(["en", "ta"]);
function inferMediaMime(fileUrl, upstreamType = "") {
  const raw = String(upstreamType || "").split(";")[0].trim().toLowerCase();
  if (raw && raw !== "application/octet-stream" && raw !== "binary/octet-stream") {
    return upstreamType;
  }
  const clean = String(fileUrl || "").split("?")[0].toLowerCase();
  if (clean.endsWith(".pdf")) return "application/pdf";
  if (clean.endsWith(".webm")) return "video/webm";
  if (clean.endsWith(".mov")) return "video/quicktime";
  if (clean.endsWith(".m4v")) return "video/x-m4v";
  return "video/mp4";
}

function hasValidVideoSignature(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (ext === ".webm") {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  // ISO BMFF / MP4 / MOV / M4V box markers within first 32 bytes
  const head = buf.subarray(0, Math.min(buf.length, 32)).toString("latin1");
  return /(ftyp|moov|mdat|free|wide|skip|pnot)/.test(head);
}

function parseVideoLanguageStrict(val, defaultVal = "en") {
  if (val === undefined || val === null || String(val).trim() === "") {
    return { ok: true, value: defaultVal };
  }
  const norm = String(val).trim().toLowerCase();
  if (!ALLOWED_VIDEO_LANGUAGES.has(norm)) {
    return { ok: false, error: "Invalid video language. Allowed values: en (English), ta (Tamil)." };
  }
  return { ok: true, value: norm };
}

function cleanVideoRefCount(data, relPath) {
  const norm = relPath.replace(/^[/\\]+/, "").toLowerCase();
  let count = 0;
  for (const ch of data.chapters) {
    for (const lv of ["low", "medium", "high"]) {
      for (const v of ((ch.levels && ch.levels[lv]) || [])) {
        if (String(v.url || "").replace(/^[/\\]+/, "").toLowerCase() === norm) count++;
      }
    }
  }
  return count;
}

function cleanManualRefCount(data, relPath) {
  const norm = String(relPath || "").replace(/^[/\\]+/, "").toLowerCase();
  if (!norm) return 0;
  let count = (data.manuals || []).filter(m => String(m.url || "").replace(/^[/\\]+/, "").toLowerCase() === norm).length;
  for (const ch of (data.chapters || [])) {
    for (const lv of ["low", "medium", "high"]) {
      for (const m of ((ch.levelManuals && ch.levelManuals[lv]) || [])) {
        if (String(m.url || "").replace(/^[/\\]+/, "").toLowerCase() === norm) count++;
      }
    }
  }
  return count;
}

function isManagedPrivateBlobUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || "").trim());
    if (!/\.blob\.vercel-storage\.com$/i.test(u.hostname)) return false;
    const rel = u.pathname.replace(/^\/+/, "");
    return rel.startsWith("videos/") || rel.startsWith("manuals/");
  } catch {
    return false;
  }
}

function tryDeleteManagedAsset(baseRoot, relUrl) {
  if (IS_VERCEL) return;
  const cleanRel = String(relUrl || "").replace(/^[/\\]+/, "");
  if (!cleanRel || /^https?:\/\//i.test(cleanRel)) return;
  const abs = safeResolveInside(PROJECT_ROOT, cleanRel);
  if (!abs) return;
  const resolvedBase = path.resolve(baseRoot) + path.sep;
  if (!abs.startsWith(resolvedBase)) return;
  try {
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) fs.unlinkSync(abs);
  } catch { /* ignore cleanup errors */ }
}

async function tryDeleteManagedAssetAsync(baseRoot, relUrl) {
  const raw = String(relUrl || "").trim();
  if (!raw) return;
  if (isManagedPrivateBlobUrl(raw)) {
    try {
      await analyticsStore.blobFetch("del", { url: raw });
    } catch { /* ignore cleanup errors */ }
    return;
  }
  tryDeleteManagedAsset(baseRoot, raw);
}

function computeStats(data) {
  let totalVideos = 0;
  let englishVideos = 0;
  let tamilVideos = 0;
  let totalChapterManuals = 0;
  const recentUploads = [];
  data.chapters.forEach(ch => {
    ["low", "medium", "high"].forEach(lv => {
      const lvDisplay = formatLevelDisplay(lv);
      const arr = (ch.levels && ch.levels[lv]) || [];
      totalVideos += arr.length;
      arr.forEach(v => {
        const lang = v.language === "ta" ? "ta" : "en";
        if (lang === "ta") tamilVideos += 1;
        else englishVideos += 1;
        const langLabel = lang === "ta" ? "தமிழ்" : "English";
        recentUploads.push({
          kind: "video",
          id: v.id,
          title: v.title,
          language: lang,
          meta: `Class ${ch.cls} · Ch ${ch.no}: ${ch.title} · ${lvDisplay} · ${langLabel}`,
          status: v.status || "published",
          uploadedAt: v.uploadedAt || data.updatedAt || "",
          storage: v.storage || "local",
          url: v.url
        });
      });

      const manArr = (ch.levelManuals && ch.levelManuals[lv]) || [];
      totalChapterManuals += manArr.length;
      manArr.forEach(m => {
        const lang = m.language === "ta" ? "ta" : "en";
        const langLabel = lang === "ta" ? "தமிழ்" : "English";
        recentUploads.push({
          kind: "chapter-manual",
          id: m.id,
          title: m.title,
          language: lang,
          meta: `Class ${ch.cls} · Ch ${ch.no}: ${ch.title} · ${lvDisplay} · ${langLabel}`,
          status: m.status || "published",
          uploadedAt: m.updatedAt || m.uploadedAt || data.updatedAt || "",
          storage: m.storage || "local",
          url: m.url
        });
      });
    });
  });
  data.manuals.forEach(m => {
    recentUploads.push({
      kind: "manual",
      id: m.id,
      title: m.title,
      meta: `Class ${m.cls}${m.termKey ? ` · ${m.termKey === "full" ? "Full Syllabus" : "Term " + m.termKey}` : ""}`,
      status: m.status || "published",
      uploadedAt: m.uploadedAt || data.updatedAt || "",
      url: m.url
    });
  });
  recentUploads.sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || "")));

  const migration = githubMedia.computeMigrationStats(data);
  return {
    totalClasses: data.classes.length,
    totalTerms: data.terms.length,
    totalChapters: data.chapters.length,
    totalVideos,
    englishVideos,
    tamilVideos,
    githubVideos: migration.githubVideoCount,
    legacyBlobVideos: migration.remainingBlobCount,
    pendingReplacementCount: migration.pendingReplacementCount,
    migration,
    totalChapterManuals,
    totalManuals: data.manuals.length + totalChapterManuals,
    totalStandaloneManuals: data.manuals.length,
    pendingCount: collectDraftItems(data).length,
    recentUploads: recentUploads.slice(0, 12)
  };
}

function streamRawUploadToFile(req, destPath, { maxBytes, allowedExts, requirePdfHeader }) {
  return new Promise((resolve, reject) => {
    const ext = path.extname(destPath).toLowerCase();
    if (!allowedExts.includes(ext)) {
      req.resume();
      return reject(Object.assign(new Error(`Unsupported file format (${ext}). Allowed: ${allowedExts.join(", ")}`), { statusCode: 400 }));
    }
    const declaredLen = Math.max(Number(req.headers["content-length"] || 0), Number(req.headers["x-declared-size"] || 0));
    if (declaredLen > maxBytes) {
      req.resume();
      return reject(Object.assign(new Error("File exceeds GitHub's 100 MB limit (95 MB safe cap). Please use External Storage URL instead."), { statusCode: 413 }));
    }

    ensureDir(path.dirname(destPath));
    const tmpPath = `${destPath}.part-${Date.now()}`;
    const ws = fs.createWriteStream(tmpPath);
    let received = 0;
    let firstChunkChecked = false;
    let aborted = false;

    const cleanup = () => {
      try { ws.destroy(); } catch {}
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    };

    req.on("data", chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > maxBytes) {
        aborted = true;
        cleanup();
        req.resume();
        reject(Object.assign(new Error("File exceeds maximum upload limit."), { statusCode: 413 }));
        return;
      }
      if (requirePdfHeader && !firstChunkChecked) {
        firstChunkChecked = true;
        if (!chunk.slice(0, 5).toString("latin1").startsWith("%PDF-")) {
          aborted = true;
          cleanup();
          req.resume();
          reject(Object.assign(new Error("Invalid PDF file signature."), { statusCode: 400 }));
          return;
        }
      } else if (!requirePdfHeader && allowedExts.includes(".mp4") && !firstChunkChecked) {
        firstChunkChecked = true;
        if (!hasValidVideoSignature(chunk, ext)) {
          aborted = true;
          cleanup();
          req.resume();
          reject(Object.assign(new Error("Invalid video file container. Please upload a valid browser-compatible MP4 (H.264/AAC) or WebM video."), { statusCode: 400 }));
          return;
        }
      }
      if (!ws.write(chunk)) {
        req.pause();
        ws.once("drain", () => req.resume());
      }
    });

    req.on("end", () => {
      if (aborted) return;
      if (received === 0) {
        cleanup();
        return reject(Object.assign(new Error("Empty file upload."), { statusCode: 400 }));
      }
      ws.end(() => {
        try {
          fs.renameSync(tmpPath, destPath);
          resolve({ sizeBytes: received });
        } catch (err) {
          cleanup();
          reject(err);
        }
      });
    });

    req.on("error", err => {
      if (aborted) return;
      aborted = true;
      cleanup();
      reject(err);
    });
  });
}

const SAFE_GIT_ADD_PATHS = [
  "data/content.json",
  "script.js",
  "index.html",
  "style.css",
  "vercel.json",
  ".gitignore",
  "manuals",
  "src"
];

async function getRepoMeta() {
  if (IS_VERCEL) {
    const gh = getGithubApiConfig();
    return {
      available: gh.enabled,
      mode: "github-api",
      branch: gh.branch,
      remoteUrl: gh.githubRepoUrl,
      ownerRepo: gh.ownerRepo,
      githubRepoUrl: gh.githubRepoUrl,
      hasGithubToken: gh.hasToken
    };
  }
  let branch = "main";
  let remoteUrl = "";
  let githubRepoUrl = "";
  let ownerRepo = "";
  let available = true;
  try {
    branch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
    remoteUrl = await runGit(["remote", "get-url", "origin"]);
    const m = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    if (m) {
      ownerRepo = m[1];
      githubRepoUrl = `https://github.com/${ownerRepo}`;
    }
  } catch {
    available = false;
  }
  return { available, mode: "git-cli", branch, remoteUrl, ownerRepo, githubRepoUrl, hasGithubToken: getGithubApiConfig().hasToken };
}

async function stageSafePublishFiles() {
  const existingPaths = SAFE_GIT_ADD_PATHS.filter(rel => fs.existsSync(path.join(PROJECT_ROOT, rel)));
  if (!existingPaths.length) return [];
  await runGit(["add", "--", ...existingPaths]);
  const stagedRaw = await runGit(["diff", "--cached", "--name-only"]);
  return stagedRaw ? stagedRaw.split(/\r?\n/).filter(Boolean) : [];
}

async function getSafeDeployConfigAsync() {
  let overrides = {};
  if (IS_VERCEL) {
    try { overrides = (await cloudGetJson("medha:cms:deploy_config", "cms/deploy-config.json")) || {}; } catch {}
  }
  const liveUrl = (overrides.liveUrl || process.env.MEDHA_LIVE_URL || "").trim().replace(/\/+$/, "");
  const vercelProjectId = (overrides.vercelProjectId || process.env.MEDHA_STUDENT_PROJECT_ID || "").trim();
  const vercelTeamId = (overrides.vercelTeamId || process.env.MEDHA_VERCEL_TEAM_ID || "").trim();
  return {
    liveUrl,
    vercelProjectId,
    vercelTeamId,
    hasVercelToken: Boolean((process.env.MEDHA_VERCEL_TOKEN || "").trim()),
    hasGithubToken: Boolean((process.env.GITHUB_TOKEN || "").trim()),
    githubRepo: (process.env.GITHUB_REPO || "").trim(),
    githubBranch: (process.env.GITHUB_BRANCH || "main").trim()
  };
}

function normalizeHttpUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, ""));
  } catch {
    return "";
  }
}

async function fetchJsonSafe(url, headers = {}) {
  const res = await fetch(url, { headers, cache: "no-store" });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, text, json };
}

async function verifyLiveStudentSite(baseUrl, expectedPublishedAt) {
  const cleanBase = normalizeHttpUrl(baseUrl);
  if (!cleanBase) return { ok: false, reason: "Invalid or missing production website URL." };
  const stamp = Date.now();
  const contentRes = await fetchJsonSafe(`${cleanBase}/data/content.json?v=${stamp}`);
  if (!contentRes.ok || !contentRes.json) {
    return {
      ok: false,
      status: contentRes.status,
      reason: `GET ${cleanBase}/data/content.json returned HTTP ${contentRes.status}${contentRes.text && contentRes.text.includes("DEPLOYMENT_NOT_FOUND") ? " (DEPLOYMENT_NOT_FOUND)" : ""}`
    };
  }
  if (expectedPublishedAt && contentRes.json.publishedAt !== expectedPublishedAt) {
    return {
      ok: false,
      reason: `Live content.json publishedAt (${contentRes.json.publishedAt || "none"}) does not match published snapshot (${expectedPublishedAt}).`
    };
  }
  const scriptRes = await fetchJsonSafe(`${cleanBase}/script.js?v=${stamp}`);
  if (!scriptRes.ok) {
    return { ok: false, reason: `GET ${cleanBase}/script.js returned HTTP ${scriptRes.status}.` };
  }
  if (!scriptRes.text.includes("loadDynamicContent")) {
    return { ok: false, reason: "Live script.js is missing dynamic content.json loader (loadDynamicContent)." };
  }
  return {
    ok: true,
    liveUrl: cleanBase,
    publishedAt: contentRes.json.publishedAt,
    chaptersCount: Array.isArray(contentRes.json.chapters) ? contentRes.json.chapters.length : 0
  };
}

async function verifyLiveMediaPaths(baseUrl, relPaths = []) {
  const cleanBase = normalizeHttpUrl(baseUrl);
  if (!cleanBase || !Array.isArray(relPaths) || !relPaths.length) return { checked: 0, failures: [] };
  const failures = [];
  const sample = relPaths.filter(p => p && !/^https?:\/\//i.test(p)).slice(0, 12);
  for (const rel of sample) {
    const cleanRel = String(rel).replace(/^\/+/, "");
    const target = `${cleanBase}/${cleanRel.split("/").map(encodeURIComponent).join("/")}`;
    try {
      const r = await fetch(target, { method: "HEAD", cache: "no-store" });
      if (!r.ok && r.status !== 206) {
        failures.push(`${cleanRel} (HTTP ${r.status})`);
      }
    } catch (err) {
      failures.push(`${cleanRel} (${err.message || "fetch error"})`);
    }
  }
  return { checked: sample.length, failures };
}

function setStage(job, key, status, detail = "") {
  const s = job.stages.find(x => x.key === key);
  if (s) {
    s.status = status;
    if (detail !== undefined) s.detail = detail;
  }
  job.updatedAt = new Date().toISOString();
}

async function promoteAllDraftsAsync(data, { summary, markGitPushed, applyStaged = true }) {
  let promoted = 0;
  const verifyMediaPaths = [];
  data.classes.forEach(c => { if (c.status !== "published") { c.status = "published"; promoted++; } });
  data.terms.forEach(t => { if (t.status !== "published") { t.status = "published"; promoted++; } });
  data.chapters.forEach(ch => {
    if (ch.status !== "published") { ch.status = "published"; promoted++; }
    ["low", "medium", "high"].forEach(lv => {
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        if (applyStaged && v.pendingReplacement) {
          if (githubMedia.isBlobUrl(v.url)) v.migratedFromBlob = true;
          v.url = v.pendingReplacement.targetRelPath;
          v.storage = "local";
          v.sizeBytes = Number(v.pendingReplacement.sizeBytes || v.sizeBytes || 0);
          if (v.pendingReplacement.sha256) v.sha256 = v.pendingReplacement.sha256;
          v.uploadedAt = v.pendingReplacement.uploadedAt || new Date().toISOString();
          verifyMediaPaths.push(v.url);
          delete v.pendingReplacement;
          promoted++;
        }
        if (applyStaged && v.stagedMedia) {
          verifyMediaPaths.push(v.url);
          delete v.stagedMedia;
        }
        if (v.status !== "published") {
          v.status = "published";
          if (!verifyMediaPaths.includes(v.url) && v.storage === "local") verifyMediaPaths.push(v.url);
          promoted++;
        }
      });
      ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
        if (applyStaged && m.pendingReplacement) {
          m.url = m.pendingReplacement.targetRelPath;
          m.storage = "local";
          m.sizeBytes = Number(m.pendingReplacement.sizeBytes || m.sizeBytes || 0);
          if (m.pendingReplacement.sha256) m.sha256 = m.pendingReplacement.sha256;
          m.updatedAt = m.pendingReplacement.uploadedAt || new Date().toISOString();
          verifyMediaPaths.push(m.url);
          delete m.pendingReplacement;
          promoted++;
        }
        if (applyStaged && m.stagedMedia) {
          verifyMediaPaths.push(m.url);
          delete m.stagedMedia;
        }
        if (m.status !== "published") {
          m.status = "published";
          if (!verifyMediaPaths.includes(m.url) && m.storage !== "external") verifyMediaPaths.push(m.url);
          promoted++;
        }
      });
    });
  });
  data.manuals.forEach(m => {
    if (applyStaged && m.pendingReplacement) {
      m.url = m.pendingReplacement.targetRelPath;
      m.storage = "local";
      m.sizeBytes = Number(m.pendingReplacement.sizeBytes || m.sizeBytes || 0);
      if (m.pendingReplacement.sha256) m.sha256 = m.pendingReplacement.sha256;
      m.uploadedAt = m.pendingReplacement.uploadedAt || new Date().toISOString();
      verifyMediaPaths.push(m.url);
      delete m.pendingReplacement;
      promoted++;
    }
    if (applyStaged && m.stagedMedia) {
      verifyMediaPaths.push(m.url);
      delete m.stagedMedia;
    }
    if (m.status !== "published") { m.status = "published"; promoted++; }
  });

  const now = new Date().toISOString();
  data.publishedAt = now;
  data.hasUnpublishedChanges = false;
  data.updatedAt = now;

  const logEntry = {
    id: slugId("pub"),
    publishedAt: now,
    summary: summary || (promoted ? `Published ${promoted} update(s) to student site.` : "Published latest content snapshot."),
    gitCommitted: Boolean(markGitPushed),
    gitPushed: Boolean(markGitPushed)
  };
  data.publishLog.unshift(logEntry);
  data.publishLog = data.publishLog.slice(0, 30);
  await saveContentAsync(data, false);
  return { promoted, now, logEntry, verifyMediaPaths: [...new Set(verifyMediaPaths)] };
}

function collectPendingStagedTransfers(data) {
  const transfers = [];
  (data.chapters || []).forEach(ch => {
    ["low", "medium", "high"].forEach(lv => {
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        const stgInfo = v && (v.pendingReplacement || v.stagedMedia);
        if (stgInfo && stgInfo.stagedBlobSha && stgInfo.stagedPath) {
          transfers.push({
            kind: "video",
            itemId: v.id,
            title: v.title,
            stagedPath: stgInfo.stagedPath,
            stagedBlobSha: stgInfo.stagedBlobSha,
            targetRelPath: stgInfo.targetRelPath || v.url,
            sha256: stgInfo.sha256 || "",
            sizeBytes: Number(stgInfo.sizeBytes || 0),
            transferred: false,
            targetBlobSha: ""
          });
        }
      });
      ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
        const stgInfo = m && (m.pendingReplacement || m.stagedMedia);
        if (stgInfo && stgInfo.stagedBlobSha && stgInfo.stagedPath) {
          transfers.push({
            kind: "chapter-manual",
            itemId: m.id,
            title: m.title,
            stagedPath: stgInfo.stagedPath,
            stagedBlobSha: stgInfo.stagedBlobSha,
            targetRelPath: stgInfo.targetRelPath || m.url,
            sha256: stgInfo.sha256 || "",
            sizeBytes: Number(stgInfo.sizeBytes || 0),
            transferred: false,
            targetBlobSha: ""
          });
        }
      });
    });
  });
  (data.manuals || []).forEach(m => {
    const stgInfo = m && (m.pendingReplacement || m.stagedMedia);
    if (stgInfo && stgInfo.stagedBlobSha && stgInfo.stagedPath) {
      transfers.push({
        kind: "manual",
        itemId: m.id,
        title: m.title,
        stagedPath: stgInfo.stagedPath,
        stagedBlobSha: stgInfo.stagedBlobSha,
        targetRelPath: stgInfo.targetRelPath || m.url,
        sha256: stgInfo.sha256 || "",
        sizeBytes: Number(stgInfo.sizeBytes || 0),
        transferred: false,
        targetBlobSha: ""
      });
    }
  });
  return transfers;
}

async function processVercelMediaTransferAndCommit(job) {
  if (!Array.isArray(job.pendingTransfers) || job.githubCommitted) return false;
  const mainCfg = githubMedia.getMainRepoConfig();
  const stgCfg = githubMedia.getStagingRepoConfig();
  if (!mainCfg.enabled) throw new Error("Main GitHub repository credentials missing.");

  const remaining = job.pendingTransfers.filter(t => !t.transferred);
  if (remaining.length > 0) {
    if (!stgCfg.enabled) throw new Error("Private staging repository (GITHUB_STAGING_REPO) is required to transfer staged media.");
    const batch = remaining.slice(0, 2);
    for (const tr of batch) {
      const buf = await githubMedia.readGitBlob(stgCfg, tr.stagedBlobSha);
      if (tr.sizeBytes > 0 && buf.length !== tr.sizeBytes) {
        throw new Error(`Staged media size verification failed for ${tr.title} (${buf.length} vs ${tr.sizeBytes} bytes).`);
      }
      if (tr.sha256) {
        const digest = crypto.createHash("sha256").update(buf).digest("hex");
        if (digest !== tr.sha256.toLowerCase()) {
          throw new Error(`SHA-256 verification failed for staged media ${tr.title}.`);
        }
      }
      const created = await githubMedia.createGitBlob(mainCfg, buf);
      tr.targetBlobSha = created.sha;
      tr.transferred = true;
    }
    const doneCount = job.pendingTransfers.filter(t => t.transferred).length;
    setStage(job, "commit", "running", `Verified & transferred ${doneCount} of ${job.pendingTransfers.length} media file(s) to GitHub...`);
    if (doneCount < job.pendingTransfers.length) return true;
  }

  // All staged files are now verified blobs on main repo -> apply metadata & create ONE atomic commit
  const data = await loadContentAsync();
  const { promoted, now, verifyMediaPaths } = await promoteAllDraftsAsync(data, {
    summary: job.commitMessage,
    markGitPushed: true,
    applyStaged: true
  });
  job.publishedAt = now;
  job.verifyMediaPaths = verifyMediaPaths;
  setStage(job, "save", "done", `Promoted ${promoted} item(s) and updated content metadata.`);

  const entries = job.pendingTransfers.map(tr => ({ path: tr.targetRelPath, sha: tr.targetBlobSha }));
  entries.push({ path: "data/content.json", content: Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8") });

  const msg = job.commitMessage || `MEDHA Content Update (${now.slice(0, 10)})`;
  const ghCommit = await githubMedia.commitTreeChanges(mainCfg, entries, msg);
  job.commitSha = ghCommit.commitSha;
  job.shortSha = ghCommit.commitSha.slice(0, 7);
  job.commitUrl = ghCommit.commitUrl;
  job.githubCommitted = true;

  // Clean up temporary staged files AND compact ephemeral private staging history so deleted blobs do not grow unbounded
  if (stgCfg.enabled && job.pendingTransfers.length) {
    const deletePaths = job.pendingTransfers.map(tr => tr.stagedPath);
    try {
      const compRes = await githubMedia.compactStagingHistory(stgCfg, mainCfg, { deletePaths });
      if (!compRes || !compRes.compacted) {
        await githubMedia.commitTreeChanges(
          stgCfg,
          deletePaths.map(p => ({ path: p, delete: true })),
          `Clean up ${job.pendingTransfers.length} published staged asset(s)`
        );
      }
    } catch { /* non-fatal staging cleanup */ }
  }

  setStage(job, "commit", "done", `Committed ${entries.length} file(s) in atomic commit ${job.shortSha}.`);
  setStage(job, "push", "done", `Pushed to GitHub (${mainCfg.ownerRepo}@${mainCfg.branch}).`);
  setStage(job, "triggered", "running", "Waiting for Vercel student deployment...");
  return false;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function runPublishJobLocal(job, { commitMessage, commitAndPush }) {
  const cfg = await getSafeDeployConfigAsync();
  const repoMeta = await getRepoMeta();

  try {
    setStage(job, "save", "running", "Promoting drafts and saving data/content.json...");
    const data = await loadContentAsync();
    const mediaCheck = scanLargeMediaFiles(data);
    if (commitAndPush && mediaCheck.blockers.length) {
      throw new Error("Local media exceeds GitHub's 100 MB limit (95 MB cap): " + mediaCheck.blockers.map(b => b.path).join(", "));
    }
    const { promoted, now } = await promoteAllDraftsAsync(data, {
      summary: commitMessage,
      markGitPushed: commitAndPush
    });
    job.publishedAt = now;
    setStage(job, "save", "done", `Saved data/content.json (${promoted} draft item${promoted === 1 ? "" : "s"} promoted).`);

    if (!commitAndPush) {
      setStage(job, "commit", "skipped", "Local publish only.");
      job.finished = true;
      job.overallStatus = "success";
      return;
    }

    setStage(job, "commit", "running", "Staging website files & content.json...");
    const stagedFiles = await stageSafePublishFiles();
    let commitSha = "";
    if (stagedFiles.length) {
      const msg = commitMessage || `MEDHA Content Update (${now.slice(0, 10)})`;
      const out = await runGit(["commit", "-m", msg]);
      job.gitOutput += out + "\n";
      commitSha = await runGit(["rev-parse", "HEAD"]);
      setStage(job, "commit", "done", `Committed ${stagedFiles.length} file(s) as ${commitSha.slice(0, 7)}.`);
    } else {
      commitSha = await runGit(["rev-parse", "HEAD"]);
      setStage(job, "commit", "done", `Working changes already committed (${commitSha.slice(0, 7)}).`);
    }
    job.commitSha = commitSha;
    job.shortSha = commitSha.slice(0, 7);
    if (repoMeta.githubRepoUrl) job.commitUrl = `${repoMeta.githubRepoUrl}/commit/${commitSha}`;

    setStage(job, "push", "running", `Pushing ${repoMeta.branch} to origin...`);
    const pushOut = await runGit(["push", "origin", repoMeta.branch]);
    if (pushOut) job.gitOutput += pushOut + "\n";
    setStage(job, "push", "done", `Pushed ${job.shortSha} to origin/${repoMeta.branch}.`);

    const vercelToken = (process.env.MEDHA_VERCEL_TOKEN || "").trim();
    const projectId = cfg.vercelProjectId;
    const teamParam = cfg.vercelTeamId ? `&teamId=${encodeURIComponent(cfg.vercelTeamId)}` : "";
    let resolvedLiveUrl = cfg.liveUrl;

    const stillTransferring = await processVercelMediaTransferAndCommit(job);
  if (stillTransferring) return job;
  if (job.finished) return job;

  if (vercelToken && projectId) {
      setStage(job, "triggered", "running", "Waiting for Vercel to detect GitHub commit...");
      let dep = null;
      const deadline = Date.now() + 180 * 1000;
      while (Date.now() < deadline) {
        const listRes = await fetchJsonSafe(
          `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=10${teamParam}`,
          { Authorization: `Bearer ${vercelToken}` }
        );
        if (listRes.ok && listRes.json && Array.isArray(listRes.json.deployments)) {
          dep = listRes.json.deployments.find(d => d.meta && d.meta.githubCommitSha === commitSha) || null;
          if (dep) break;
        } else if (listRes.status === 401 || listRes.status === 403) {
          throw new Error("Deployment verification authorization has expired.");
        }
        await sleep(2500);
      }
      if (!dep) {
        setStage(job, "triggered", "warning", `Commit ${job.shortSha} pushed, but Vercel deployment was not detected within 3 minutes.`);
        job.overallStatus = "warning";
        job.finished = true;
        return;
      }
      job.deploymentId = dep.uid;
      job.inspectorUrl = dep.inspectorUrl || "";
      job.deploymentUrl = dep.url ? `https://${dep.url}` : "";
      const initSt = dep.readyState || dep.state || "QUEUED";
      job.deploymentState = initSt;
      if (initSt === "QUEUED" || initSt === "INITIALIZING") {
        setStage(job, "triggered", "running", `Waiting for Vercel deployment (${initSt})...`);
      } else {
        setStage(job, "triggered", "done", `Deployment triggered (${dep.uid}).`);
        setStage(job, "building", "running", `Vercel deployment state: ${initSt}`);
      }
      while (Date.now() < deadline) {
        const detRes = await fetchJsonSafe(
          `https://api.vercel.com/v13/deployments/${encodeURIComponent(dep.uid)}${teamParam ? "?" + teamParam.slice(1) : ""}`,
          { Authorization: `Bearer ${vercelToken}` }
        );
        if (detRes.ok && detRes.json) {
          dep = detRes.json;
          const st = dep.readyState || dep.status || dep.state;
          job.deploymentState = st;
          if (st === "QUEUED" || st === "INITIALIZING") {
            setStage(job, "triggered", "running", `Waiting for Vercel deployment (${st})...`);
          } else {
            setStage(job, "triggered", "done", `Deployment triggered (${dep.uid}).`);
            setStage(job, "building", "running", `Vercel build status: ${st}`);
          }
          if (st === "READY") break;
          if (st === "ERROR" || st === "CANCELED") {
            setStage(job, "building", "error", `Vercel deployment ${st}. Inspect build logs in Vercel.`);
            job.overallStatus = "error";
            job.error = `Vercel deployment ${st}`;
            job.finished = true;
            return;
          }
        }
        await sleep(3000);
      }

      const finalState = dep.readyState || dep.status || dep.state;
      if (finalState !== "READY") {
        setStage(job, "building", "warning", `Vercel build still in state ${finalState}. Check Vercel dashboard.`);
        job.overallStatus = "warning";
        job.finished = true;
        return;
      }
      setStage(job, "building", "done", "Vercel build completed cleanly.");
      const aliases = Array.isArray(dep.alias) ? dep.alias : [];
      if (dep.target !== "production") {
        setStage(job, "ready", "warning", `Deployment is READY as preview (target=${dep.target}), not production.`);
        job.overallStatus = "warning";
        job.finished = true;
        return;
      }
      if (!resolvedLiveUrl && aliases.length) resolvedLiveUrl = `https://${aliases[0]}`;
      job.productionUrl = resolvedLiveUrl || job.deploymentUrl;
      setStage(job, "ready", "done", `Production deployment READY${aliases.length ? ` (${aliases.join(", ")})` : ""}.`);
    } else {
      if (!resolvedLiveUrl) {
        setStage(job, "triggered", "warning", `Pushed ${job.shortSha} to GitHub. Configure Live Student URL and MEDHA_VERCEL_TOKEN + MEDHA_STUDENT_PROJECT_ID to verify rollout.`);
        job.overallStatus = "warning";
        job.finished = true;
        return;
      }
      setStage(job, "triggered", "done", `GitHub push delivered (${job.shortSha}); checking ${resolvedLiveUrl}...`);
      setStage(job, "building", "running", "Waiting for live site content.json to update...");
      const pollDeadline = Date.now() + 120 * 1000;
      let propagated = false;
      while (Date.now() < pollDeadline) {
        if ((await verifyLiveStudentSite(resolvedLiveUrl, now)).ok) { propagated = true; break; }
        await sleep(3500);
      }
      if (!propagated) {
        setStage(job, "building", "warning", `Timed out waiting for ${resolvedLiveUrl}/data/content.json to match ${job.shortSha}.`);
        job.overallStatus = "warning";
        job.finished = true;
        return;
      }
      setStage(job, "building", "done", "Vercel deployment rolled out.");
      setStage(job, "ready", "done", `Deployment live at ${resolvedLiveUrl}.`);
      job.productionUrl = resolvedLiveUrl;
    }

    if (resolvedLiveUrl) {
      setStage(job, "verified", "running", `Verifying ${resolvedLiveUrl}/data/content.json...`);
      const liveCheck = await verifyLiveStudentSite(resolvedLiveUrl, now);
      if (!liveCheck.ok) {
        setStage(job, "verified", "error", liveCheck.reason);
        job.overallStatus = "error";
        job.error = liveCheck.reason;
        job.finished = true;
        return;
      }
      job.productionUrl = liveCheck.liveUrl;
      setStage(job, "verified", "done", `Verified live website (${liveCheck.chaptersCount} chapters at ${liveCheck.liveUrl}).`);
    } else {
      setStage(job, "verified", "warning", "Deployment READY, but Live Student URL not set.");
      job.overallStatus = "warning";
      job.finished = true;
      return;
    }

    job.overallStatus = "success";
    job.finished = true;
  } catch (err) {
    const active = job.stages.find(s => s.status === "running");
    if (active) { active.status = "error"; active.detail = err.message; }
    job.overallStatus = "error";
    job.error = err.message;
    job.finished = true;
  }
}

async function advanceVercelPublishJob(job) {
  if (job.finished) return job;
  const cfg = await getSafeDeployConfigAsync();
  const vercelToken = (process.env.MEDHA_VERCEL_TOKEN || "").trim();
  const projectId = cfg.vercelProjectId;
  const teamParam = cfg.vercelTeamId ? `&teamId=${encodeURIComponent(cfg.vercelTeamId)}` : "";
  let resolvedLiveUrl = cfg.liveUrl || job.productionUrl;

  if (Date.now() - new Date(job.startedAt).getTime() > 120 * 1000) {
    job.slowWarning = true;
  }
  if (Date.now() - new Date(job.startedAt).getTime() > 480 * 1000) {
    setStage(job, "building", "warning", "Deployment is taking longer than expected. Check Vercel dashboard.");
    job.overallStatus = "warning";
    job.finished = true;
    return job;
  }

  const stillTransferring = await processVercelMediaTransferAndCommit(job);
  if (stillTransferring) return job;
  if (job.finished) return job;

  if (vercelToken && projectId) {
    if (!job.deploymentId) {
      const listRes = await fetchJsonSafe(
        `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=10${teamParam}`,
        { Authorization: `Bearer ${vercelToken}` }
      );
      if (!listRes.ok) {
        if (listRes.status === 401 || listRes.status === 403) {
          setStage(job, "triggered", "error", "Deployment verification authorization has expired.");
          job.overallStatus = "error";
          job.error = "Deployment verification authorization has expired.";
          job.finished = true;
        }
        return job;
      }
      const dep = (listRes.json && listRes.json.deployments || []).find(d => d.meta && d.meta.githubCommitSha === job.commitSha);
      if (!dep) {
        job.deploymentState = "WAITING";
        setStage(job, "triggered", "running", "Waiting for Vercel to detect GitHub commit...");
        return job;
      }
      job.deploymentId = dep.uid;
      job.inspectorUrl = dep.inspectorUrl || "";
      job.deploymentUrl = dep.url ? `https://${dep.url}` : "";
      const initState = dep.readyState || dep.status || dep.state || "QUEUED";
      job.deploymentState = initState;
      if (initState === "BUILDING") {
        setStage(job, "triggered", "done", `Student deployment triggered (${dep.uid}).`);
        setStage(job, "building", "running", "Vercel student build in progress (BUILDING)...");
      } else if (initState === "QUEUED" || initState === "INITIALIZING") {
        setStage(job, "triggered", "running", `Vercel detected commit (${dep.uid}); status: ${initState}`);
      } else {
        setStage(job, "triggered", "done", `Student deployment detected (${dep.uid}: ${initState}).`);
      }
    }

    const detRes = await fetchJsonSafe(
      `https://api.vercel.com/v13/deployments/${encodeURIComponent(job.deploymentId)}${teamParam ? "?" + teamParam.slice(1) : ""}`,
      { Authorization: `Bearer ${vercelToken}` }
    );
    if (detRes.ok && detRes.json) {
      const dep = detRes.json;
      const st = dep.readyState || dep.status || dep.state;
      job.deploymentState = st;
      if (st === "ERROR" || st === "CANCELED") {
        const failKey = job.stages.find(s => s.key === "building" && s.status === "running") ? "building" : "triggered";
        setStage(job, failKey, "error", `Vercel deployment ${st}. Check Vercel build logs.`);
        job.overallStatus = "error";
        job.error = `Vercel deployment ${st}`;
        job.finished = true;
        return job;
      }
      if (st === "QUEUED" || st === "INITIALIZING") {
        setStage(job, "triggered", "running", `Waiting for Vercel deployment (${st})...`);
        return job;
      }
      if (st !== "READY") {
        setStage(job, "triggered", "done", `Deployment triggered (${job.deploymentId}).`);
        setStage(job, "building", "running", `Vercel build status: ${st}`);
        return job;
      }
      setStage(job, "triggered", "done", `Deployment triggered (${job.deploymentId}).`);
      setStage(job, "building", "done", "Vercel student build completed cleanly.");
      const aliases = Array.isArray(dep.alias) ? dep.alias : [];
      if (dep.target !== "production") {
        setStage(job, "ready", "warning", `Deployment is READY as preview (target=${dep.target}), not production.`);
        job.overallStatus = "warning";
        job.finished = true;
        return job;
      }
      if (!resolvedLiveUrl && aliases.length) resolvedLiveUrl = `https://${aliases[0]}`;
      job.productionUrl = resolvedLiveUrl || job.deploymentUrl;
      setStage(job, "ready", "done", `Production deployment READY${aliases.length ? ` (${aliases.join(", ")})` : ""}.`);
    }
  } else {
    setStage(job, "triggered", "done", `GitHub commit ${job.shortSha} pushed.`);
    if (!resolvedLiveUrl) {
      setStage(job, "building", "warning", "Set MEDHA_LIVE_URL and MEDHA_VERCEL_TOKEN + MEDHA_STUDENT_PROJECT_ID to verify live Vercel rollout.");
      job.overallStatus = "warning";
      job.finished = true;
      return job;
    }
    const check = await verifyLiveStudentSite(resolvedLiveUrl, job.publishedAt);
    if (!check.ok) {
      setStage(job, "building", "running", `Waiting for ${resolvedLiveUrl} to serve new content.json...`);
      return job;
    }
    setStage(job, "building", "done", "Live site updated.");
    setStage(job, "ready", "done", `Live at ${check.liveUrl}.`);
    job.productionUrl = check.liveUrl;
  }

  if (resolvedLiveUrl) {
    setStage(job, "verified", "running", `Verifying ${resolvedLiveUrl}/data/content.json...`);
    const liveCheck = await verifyLiveStudentSite(resolvedLiveUrl, job.publishedAt);
    if (!liveCheck.ok) {
      setStage(job, "verified", "error", liveCheck.reason);
      job.overallStatus = "error";
      job.error = liveCheck.reason;
      job.finished = true;
      return job;
    }
    if (Array.isArray(job.verifyMediaPaths) && job.verifyMediaPaths.length) {
      const mediaVerify = await verifyLiveMediaPaths(resolvedLiveUrl, job.verifyMediaPaths);
      if (mediaVerify.failures.length) {
        setStage(job, "verified", "warning", `Site live, but media check failed: ${mediaVerify.failures.join(", ")}`);
        job.overallStatus = "warning";
        job.finished = true;
        return job;
      }
    }
    job.productionUrl = liveCheck.liveUrl;
    setStage(job, "verified", "done", `Verified live student site (${liveCheck.chaptersCount} chapters).`);
    job.overallStatus = "success";
    job.finished = true;
  } else {
    setStage(job, "verified", "warning", "Deployment READY, but Live Student URL is not configured.");
    job.overallStatus = "warning";
    job.finished = true;
  }
  return job;
}

function getCapabilities() {
  const stg = githubMedia.getStagingRepoConfig();
  return {
    isVercel: IS_VERCEL,
    directBlobUpload: false,
    chunkedGithubUpload: !IS_VERCEL || stg.enabled,
    stagingRepoConfigured: stg.enabled,
    stagingRepoSameAsMain: stg.sameAsMain,
    githubApiPublishing: getGithubApiConfig().enabled,
    storage: analyticsStore.getStorageStatus(),
    maxDirectBodyBytes: IS_VERCEL ? 4 * 1024 * 1024 : GITHUB_SAFE_LIMIT,
    chunkSizeBytes: githubMedia.CHUNK_SIZE_BYTES,
    githubWarnLimitBytes: githubMedia.GITHUB_WARN_LIMIT,
    githubHardLimitBytes: githubMedia.GITHUB_SAFE_LIMIT,
    blobMaxBytes: BLOB_UPLOAD_LIMIT,
    multipartThresholdBytes: MULTIPART_THRESHOLD_BYTES,
    multipartPartBytes: MULTIPART_PART_BYTES,
    sessionTtlMs: SESSION_TTL_MS
  };
}

/* ---- Main API Router (Shared by Local Server & Vercel Serverless) ---- */
async function handleApi(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  // Public student-website analytics collection endpoints (rate-limited, catalog-validated)
  const TRACK_PREFIX = "/api/analytics/";
  if (method === "POST" && pathname.startsWith(TRACK_PREFIX)) {
    const action = pathname.slice(TRACK_PREFIX.length);
    if (["batch", "visit", "class", "term", "chapter", "video-click", "watch-time"].includes(action)) {
      const origin = req.headers.origin;
      const hostHeader = req.headers.host;
      if (origin && hostHeader) {
        try {
          if (new URL(origin).host !== hostHeader) {
            return sendJson(res, 403, { error: "Cross-origin tracking rejected." });
          }
        } catch {
          return sendJson(res, 403, { error: "Invalid Origin header." });
        }
      }
      const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "local";
      if (!analyticsStore.checkRateLimit(ip)) {
        res.setHeader("Retry-After", "60");
        return sendJson(res, 429, { error: "Analytics rate limit exceeded.", code: "rate_limited", retryAfterSec: 60 });
      }
      try {
        const body = await readJsonBody(req, action === "batch" ? 32 * 1024 : 16 * 1024);
        const content = await loadContentAsync();
        const result = action === "batch"
          ? await analyticsStore.recordBatch(body, { content })
          : await analyticsStore.recordEvent(action, body, { content });
        return sendJson(res, 200, result);
      } catch (err) {
        if (err && err.retryAfterSec) res.setHeader("Retry-After", String(err.retryAfterSec));
        return sendJson(res, (err && err.status) || 400, {
          error: (err && err.message) || "Invalid analytics payload.",
          ...(err && err.code ? { code: err.code } : {}),
          ...(err && err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {})
        });
      }
    }
  }

  // CSRF defense-in-depth for mutating admin requests
  if (["POST", "PUT", "DELETE", "PATCH"].includes(method)) {
    const xrw = req.headers["x-requested-with"];
    const origin = req.headers.origin;
    const hostHeader = req.headers.host;
    if (xrw !== "MEDHA-Admin") {
      return sendJson(res, 403, { error: "Missing CSRF protection header." });
    }
    if (origin && hostHeader) {
      try {
        if (new URL(origin).host !== hostHeader) {
          return sendJson(res, 403, { error: "Cross-origin request rejected." });
        }
      } catch {
        return sendJson(res, 403, { error: "Invalid Origin header." });
      }
    }
  }

  // Auth routes
  if (pathname === "/api/auth/session" && method === "GET") {
    const cfg = getAuthConfig();
    if (!cfg) {
      return sendJson(res, 200, {
        authenticated: false,
        setupRequired: !IS_VERCEL,
        envMissing: IS_VERCEL,
        username: null,
        sessionExpired: false,
        capabilities: getCapabilities()
      });
    }
    const authState = getAuthState(req);
    if (authState.authenticated && authState.needsRenewal) {
      setSessionCookie(req, res, signToken(authState.username, authState.secret));
    }
    return sendJson(res, 200, {
      authenticated: authState.authenticated,
      setupRequired: false,
      envMissing: false,
      username: authState.authenticated ? authState.username : null,
      sessionExpired: authState.reason === "expired",
      sessionExpiresAt: authState.authenticated ? new Date(authState.exp).toISOString() : null,
      capabilities: getCapabilities()
    });
  }

  if (pathname === "/api/auth/setup" && method === "POST") {
    if (IS_VERCEL) {
      return sendJson(res, 403, { error: "Configure MEDHA_ADMIN_USER, MEDHA_ADMIN_PASS, and MEDHA_SESSION_SECRET in Vercel Environment Variables." });
    }
    if (getAuthConfig()) {
      return sendJson(res, 400, { error: "Admin account is already configured." });
    }
    const body = await readJsonBody(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (username.length < 3) return sendJson(res, 400, { error: "Username must be at least 3 characters." });
    if (password.length < 6) return sendJson(res, 400, { error: "Password must be at least 6 characters." });

    const { salt, passwordHash } = hashPassword(password);
    const sessionSecret = crypto.randomBytes(32).toString("hex");
    writeJsonAtomic(AUTH_FILE, { username, salt, passwordHash, sessionSecret, createdAt: new Date().toISOString() });
    try { fs.chmodSync(AUTH_FILE, 0o600); } catch {}
    const token = signToken(username, sessionSecret);
    setSessionCookie(req, res, token);
    return sendJson(res, 201, { authenticated: true, username, capabilities: getCapabilities() });
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "local";
    const rl = checkLoginRateLimit(ip);
    if (!rl.allowed) return sendJson(res, 429, { error: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` });

    const cfg = getAuthConfig();
    if (!cfg) {
      return sendJson(res, 400, {
        error: IS_VERCEL
          ? "Admin credentials missing in Vercel Environment Variables (MEDHA_ADMIN_USER / MEDHA_ADMIN_PASS)."
          : "Admin account setup required first."
      });
    }
    const body = await readJsonBody(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const userBuf = Buffer.from(username);
    const cfgUserBuf = Buffer.from(cfg.username);
    const userOk = userBuf.length === cfgUserBuf.length && crypto.timingSafeEqual(userBuf, cfgUserBuf);
    const passOk = verifyPassword(password, cfg.salt, cfg.passwordHash);
    if (!userOk || !passOk) {
      recordFailedLogin(ip);
      return sendJson(res, 401, { error: "Invalid username or password." });
    }
    clearFailedLogins(ip);
    const token = signToken(cfg.username, cfg.sessionSecret);
    setSessionCookie(req, res, token);
    return sendJson(res, 200, { authenticated: true, username: cfg.username, capabilities: getCapabilities() });
  }

  if (pathname === "/api/auth/logout" && method === "POST") {
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // Require authentication for all remaining /api endpoints
  const authState = getAuthState(req);
  if (!authState.authenticated) {
    if (authState.code === "session_expired") {
      return sendJson(res, 401, {
        error: "Your session has expired. Please log in again.",
        code: "session_expired"
      });
    }
    return sendJson(res, 401, { error: "Authentication required.", code: "auth_required" });
  }
  const authUser = authState.username;

  // Sliding session renewal so active work does not drop mid-upload
  if (authState.needsRenewal || pathname === "/api/auth/refresh") {
    const freshToken = signToken(authUser, authState.secret);
    setSessionCookie(req, res, freshToken);
    if (pathname === "/api/auth/refresh" && method === "POST") {
      return sendJson(res, 200, {
        authenticated: true,
        username: authUser,
        sessionExpiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
        capabilities: getCapabilities()
      });
    }
  }

  if (pathname === "/api/auth/change-password" && method === "POST") {
    const cfg = getAuthConfig();
    if (!cfg || cfg.source !== "file") {
      return sendJson(res, 400, { error: "Password changes are managed via Vercel / server environment variables in this mode." });
    }
    const body = await readJsonBody(req);
    if (!verifyPassword(String(body.currentPassword || ""), cfg.salt, cfg.passwordHash)) {
      return sendJson(res, 401, { error: "Current password is incorrect." });
    }
    const nextPass = String(body.newPassword || "");
    if (nextPass.length < 6) return sendJson(res, 400, { error: "New password must be at least 6 characters." });
    const { salt, passwordHash } = hashPassword(nextPass);
    cfg.salt = salt;
    cfg.passwordHash = passwordHash;
    cfg.updatedAt = new Date().toISOString();
    const { source, ...toWrite } = cfg;
    writeJsonAtomic(AUTH_FILE, toWrite);
    return sendJson(res, 200, { ok: true });
  }

  /* ---- Dashboard & Content Overview ---- */
  if (pathname === "/api/content" && method === "GET") {
    const data = await loadContentAsync();
    return sendJson(res, 200, {
      content: data,
      stats: computeStats(data),
      draftItems: collectDraftItems(data),
      mediaCheck: scanLargeMediaFiles(data),
      capabilities: getCapabilities()
    });
  }

  /* ---- Staging History Maintenance (Private Staging Repo Only) ---- */
  if (pathname === "/api/staging/compact" && method === "POST") {
    const stg = githubMedia.getStagingRepoConfig();
    if (!stg.enabled) {
      const cfgErr = buildMissingStagingError(stg);
      return sendJson(res, 503, { error: cfgErr.message, code: cfgErr.code });
    }
    const comp = await githubMedia.compactStagingHistory(stg, githubMedia.getMainRepoConfig());
    return sendJson(res, 200, { ok: true, ...comp });
  }

  /* ---- Direct-to-Storage Upload Token (Legacy Compat Only Unless Legacy Opt-In Set) ---- */
  if (pathname === "/api/blob/upload-token" && method === "POST") {
    const stg = githubMedia.getStagingRepoConfig();
    if (IS_VERCEL && process.env.MEDHA_ALLOW_LEGACY_BLOB_STAGING !== "1") {
      if (!stg.enabled) {
        const cfgErr = buildMissingStagingError(stg);
        return sendJson(res, 503, { error: cfgErr.message, code: cfgErr.code });
      }
      return sendJson(res, 503, { error: "Direct Vercel Blob uploads are disabled. Use chunked GitHub uploads (/api/media/upload/init).", code: "blob_uploads_disabled" });
    }
    const blobCfg = analyticsStore.getBlobConfig();
    if (!blobCfg.enabled) {
      return sendJson(res, 503, { error: "Storage authentication failed. Contact the administrator.", code: "storage_auth_failed" });
    }
    const body = await readJsonBody(req);
    const kind = body.kind === "manual" ? "manual" : "video";
    const fileName = String(body.fileName || (kind === "manual" ? "manual.pdf" : "video.mp4"));
    const ext = path.extname(fileName).toLowerCase();
    const allowedExts = kind === "manual" ? [".pdf"] : [".mp4", ".webm", ".mov", ".m4v"];
    if (!allowedExts.includes(ext)) {
      return sendJson(res, 400, { error: `Unsupported format (${ext}). Allowed: ${allowedExts.join(", ")}` });
    }
    const cls = Number(body.cls || 0);
    const folder = kind === "manual" ? `manuals/Class_${cls || "general"}` : `videos/Class_${cls || "general"}`;
    let targetPath;
    if (body.pathname) {
      // Allow token renewal for an in-progress multipart upload using the exact validated media path
      const requested = String(body.pathname).replace(/^\/+/, "").trim();
      const expectedPrefix = kind === "manual" ? "manuals/" : "videos/";
      const safePathRe = /^(videos|manuals)\/Class_(?:[1-9]|1[0-2]|general)\/[a-z0-9_-]+\.(mp4|webm|mov|m4v|pdf)$/i;
      if (!requested.startsWith(expectedPrefix) || !safePathRe.test(requested) || path.extname(requested).toLowerCase() !== ext) {
        return sendJson(res, 400, { error: "Invalid upload pathname for token renewal." });
      }
      targetPath = requested;
    } else {
      const baseName = sanitizeSlug(path.basename(fileName, ext), kind);
      targetPath = `${folder}/${baseName}_${Date.now().toString(36)}${ext}`;
    }

    const extMimeMap = {
      ".pdf": "application/pdf",
      ".mp4": "video/mp4",
      ".webm": "video/webm",
      ".mov": "video/quicktime",
      ".m4v": "video/x-m4v"
    };
    const expectedContentType = extMimeMap[ext] || (kind === "manual" ? "application/pdf" : "video/mp4");
    const validUntil = Date.now() + BLOB_CLIENT_TOKEN_TTL_MS;

    try {
      const { generateClientTokenFromReadWriteToken } = require("@vercel/blob/client");
      const clientToken = await generateClientTokenFromReadWriteToken({
        token: blobCfg.token,
        pathname: targetPath,
        validUntil,
        addRandomSuffix: false,
        allowOverwrite: false,
        allowedContentTypes: kind === "manual"
          ? ["application/pdf"]
          : ["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"],
        maximumSizeInBytes: BLOB_UPLOAD_LIMIT
      });
      const qs = new URLSearchParams({ pathname: targetPath }).toString();
      return sendJson(res, 200, {
        clientToken,
        pathname: targetPath,
        uploadUrl: `${blobCfg.apiBase}/?${qs}`,
        multipartUrl: `${blobCfg.apiBase}/mpu?${qs}`,
        apiVersion: blobCfg.apiVersion || "13",
        storeId: blobCfg.storeId || "",
        access: "private",
        contentType: expectedContentType,
        validUntil,
        expiresInMs: BLOB_CLIENT_TOKEN_TTL_MS,
        maxBytes: BLOB_UPLOAD_LIMIT,
        multipartThresholdBytes: MULTIPART_THRESHOLD_BYTES,
        multipartPartBytes: MULTIPART_PART_BYTES
      });
    } catch (err) {
      const msg = (err && err.message) || "";
      if (/invalid.*token|token/i.test(msg)) {
        return sendJson(res, 500, { error: "Storage authentication failed. Contact the administrator.", code: "storage_auth_failed" });
      }
      return sendJson(res, 500, { error: msg || "Failed to generate Blob upload token." });
    }
  }

function readRawChunkBody(req, maxBytes) {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) return Promise.reject(Object.assign(new Error("Chunk exceeds maximum size limit."), { statusCode: 413 }));
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", c => {
      total += c.length;
      if (total > maxBytes) {
        req.resume();
        return reject(Object.assign(new Error("Chunk exceeds maximum size limit."), { statusCode: 413 }));
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

  /* ---- Authenticated Private Blob Media Preview Proxy ---- */
  if (pathname === "/api/blob/preview" && (method === "GET" || method === "HEAD")) {
    const targetUrl = String(parsedUrl.searchParams.get("url") || "").trim();
    if (!isManagedPrivateBlobUrl(targetUrl)) {
      return sendJson(res, 403, { error: "Only managed video and manual Blob URLs can be previewed." });
    }
    try {
      let upstream = await analyticsStore.blobFetch("get", {
        url: targetUrl,
        useCache: false,
        raw: true,
        head: method === "HEAD",
        range: (req.headers && req.headers.range) || ""
      });
      if (!upstream) {
        return sendJson(res, 404, { error: "Private media blob not found." });
      }
      if (method === "HEAD" && upstream.status && (upstream.status === 405 || upstream.status === 400 || upstream.status === 501)) {
        const meta = await analyticsStore.blobFetch("head", { url: targetUrl });
        if (meta) {
          res.statusCode = 200;
          res.setHeader("Content-Type", inferMediaMime(targetUrl, meta.contentType));
          res.setHeader("Content-Length", String(meta.size || 0));
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Cache-Control", "private, no-store");
          return res.end();
        }
      }
      if (upstream.headers && typeof upstream.headers.get === "function") {
        res.statusCode = upstream.status || 200;
        if (res.statusCode === 416) {
          const cr = upstream.headers.get("content-range");
          if (cr) res.setHeader("Content-Range", cr);
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Cache-Control", "private, no-store");
          return res.end();
        }
        res.setHeader("Content-Type", inferMediaMime(targetUrl, upstream.headers.get("content-type")));
        res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
        for (const h of ["content-length", "content-range"]) {
          const val = upstream.headers.get(h);
          if (val) res.setHeader(h, val);
        }
        res.setHeader("Cache-Control", "private, no-store");
        if (method === "HEAD" || !upstream.body) return res.end();
        const { Readable } = require("stream");
        return await new Promise((resolve, reject) => {
          const stream = Readable.fromWeb(upstream.body);
          stream.on("error", reject);
          res.once("close", () => {
            try { stream.destroy(); } catch {}
            resolve();
          });
          res.once("finish", resolve);
          stream.pipe(res);
        });
      }
      // Support Buffer/string response from mocked transports cleanly
      const buf = Buffer.isBuffer(upstream.body || upstream)
        ? (upstream.body || upstream)
        : Buffer.from(typeof upstream === "string" ? upstream : JSON.stringify(upstream));
      res.statusCode = 200;
      res.setHeader("Content-Type", inferMediaMime(targetUrl, upstream.contentType));
      res.setHeader("Content-Length", String(buf.length));
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "private, no-store");
      if (method === "HEAD") return res.end();
      return res.end(buf);
    } catch (err) {
      if (err && (err.code === "blob_store_blocked" || err.status === 403)) {
        return sendJson(res, 503, {
          error: "Private Vercel Blob store is blocked or suspended (quota/plan restriction). Unblock or upgrade the store in Vercel Storage.",
          code: "blob_store_blocked"
        });
      }
      return sendJson(res, 502, { error: err.message || "Failed to preview private media blob." });
    }
  }

  /* ---- Direct Chunked GitHub Upload & Staged Preview ---- */
  if (pathname === "/api/media/upload/init" && method === "POST") {
    const body = await readJsonBody(req);
    const rawKind = body.kind === "chapter-manual" ? "chapter-manual" : (body.kind === "manual" ? "manual" : "video");
    const chapterId = body.chapterId ? String(body.chapterId) : "";
    const isChapterManual = rawKind === "chapter-manual" || (rawKind === "manual" && Boolean(chapterId) && Boolean(body.level));
    const kind = isChapterManual ? "chapter-manual" : rawKind;
    const isPdf = kind === "manual" || kind === "chapter-manual";
    const fileName = String(body.fileName || (isPdf ? "manual.pdf" : "video.mp4")).trim();
    const ext = path.extname(fileName).toLowerCase();
    const allowedExts = isPdf ? [".pdf"] : Array.from(githubMedia.ALLOWED_VIDEO_EXTS);
    if (!allowedExts.includes(ext)) {
      return sendJson(res, 400, { error: `Unsupported file format (${ext}). Allowed: ${allowedExts.join(", ")}` });
    }
    const totalSize = Number(body.totalSize || 0);
    if (!Number.isFinite(totalSize) || totalSize <= 0) {
      return sendJson(res, 400, { error: "Selected file is empty (0 bytes)." });
    }
    if (totalSize > GITHUB_SAFE_LIMIT) {
      return sendJson(res, 413, { error: "File exceeds GitHub's 100 MiB file limit (95 MiB safe cap). Re-encode/compress manually before uploading." });
    }
    const sha256 = String(body.sha256 || "").trim().toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
      return sendJson(res, 400, { error: "Invalid SHA-256 checksum." });
    }
    if (IS_VERCEL) {
      const stg = githubMedia.getStagingRepoConfig();
      if (!stg.enabled) {
        const cfgErr = buildMissingStagingError(stg);
        return sendJson(res, 503, { error: cfgErr.message, code: cfgErr.code });
      }
      await githubMedia.assertPrivateStagingRepo(stg);
    }

    const data = await loadContentAsync();
    let cls = Number(body.cls || 0);
    let termKey = (body.termKey === null || body.termKey === "" || body.termKey === undefined)
      ? null
      : (/^\d+$/.test(String(body.termKey)) ? Number(body.termKey) : String(body.termKey));
    let chNo = 1;
    const replaceVideoId = body.replaceVideoId ? String(body.replaceVideoId) : "";
    const replaceManualId = body.replaceManualId ? String(body.replaceManualId) : "";
    let level = String(body.level || "low").toLowerCase();
    let language = "en";
    let title = String(body.title || "").trim();
    let description = String(body.description || "").trim();

    if (kind === "video") {
      if (!["low", "medium", "high"].includes(level)) return sendJson(res, 400, { error: "Invalid difficulty level." });
      const ch = data.chapters.find(x => x.id === chapterId);
      if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
      cls = Number(ch.cls);
      termKey = ch.termKey ?? null;
      chNo = Number(ch.no || 1);
      if (replaceVideoId) {
        const existing = ((ch.levels && ch.levels[level]) || []).find(v => v.id === replaceVideoId);
        if (!existing) return sendJson(res, 404, { error: "Target video to replace was not found." });
        title = title || existing.title;
        language = existing.language === "ta" ? "ta" : "en";
      } else {
        const langRes = parseVideoLanguageStrict(body.language, "en");
        if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });
        language = langRes.value;
      }
      title = title || path.basename(fileName, ext).replace(/[_-]+/g, " ");
    } else if (kind === "chapter-manual") {
      if (!["low", "medium", "high"].includes(level)) return sendJson(res, 400, { error: "Invalid difficulty level." });
      const ch = data.chapters.find(x => x.id === chapterId);
      if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
      cls = Number(ch.cls);
      termKey = ch.termKey ?? null;
      chNo = Number(ch.no || 1);
      if (replaceManualId) {
        let existing = ((ch.levelManuals && ch.levelManuals[level]) || []).find(m => m.id === replaceManualId);
        if (!existing) {
          for (const lvKey of ["low", "medium", "high"]) {
            const hit = ((ch.levelManuals && ch.levelManuals[lvKey]) || []).find(m => m.id === replaceManualId);
            if (hit) { existing = hit; level = lvKey; break; }
          }
        }
        if (!existing) return sendJson(res, 404, { error: "Target GeoGebra Manual to replace was not found." });
        title = existing.title || title;
        description = existing.description || description;
        language = existing.language === "ta" ? "ta" : "en";
      } else {
        const langRes = parseVideoLanguageStrict(body.language, "en");
        if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });
        language = langRes.value;
      }
      title = title || path.basename(fileName, ".pdf").replace(/[_-]+/g, " ");
    } else {
      if (!data.classes.some(c => Number(c.cls) === cls)) return sendJson(res, 404, { error: "Target class not found." });
      title = title || path.basename(fileName, ".pdf").replace(/[_-]+/g, " ");
    }

    const fpSeed = [kind, chapterId || cls, termKey ?? "", level, language, replaceVideoId || replaceManualId || fileName, totalSize, sha256].join("::");
    const uploadId = "up_" + crypto.createHash("sha256").update(fpSeed).digest("hex").slice(0, 18);

    const existing = await githubMedia.readUploadSession(IS_VERCEL, PROJECT_ROOT, uploadId);
    if (existing && Number(existing.totalSize) === totalSize && existing.fileName === fileName) {
      const doneIdx = Object.keys(existing.parts || {}).map(Number).filter(Number.isInteger);
      return sendJson(res, 200, {
        resumed: true,
        uploadId,
        chunkSize: existing.chunkSize,
        totalChunks: existing.totalChunks,
        existingChunks: doneIdx,
        targetRelPath: existing.targetRelPath
      });
    }

    const chunkSize = Math.min(githubMedia.CHUNK_SIZE_BYTES, Math.max(256 * 1024, Number(body.chunkSize || githubMedia.CHUNK_SIZE_BYTES)));
    const totalChunks = Math.max(1, Math.ceil(totalSize / chunkSize));
    const uniqueSuffix = sha256 ? sha256.slice(0, 6) : Date.now().toString(36);
    const hasPathCollision = candidate => {
      const norm = String(candidate || "").replace(/^\/+/, "").toLowerCase();
      for (const chItem of (data.chapters || [])) {
        for (const lvKey of ["low", "medium", "high"]) {
          for (const vItem of ((chItem.levels && chItem.levels[lvKey]) || [])) {
            if (!vItem || vItem.id === replaceVideoId) continue;
            const u1 = String(vItem.url || "").replace(/^\/+/, "").toLowerCase();
            const u2 = vItem.pendingReplacement ? String(vItem.pendingReplacement.targetRelPath || "").replace(/^\/+/, "").toLowerCase() : "";
            if (u1 === norm || u2 === norm) return true;
          }
          for (const gmItem of ((chItem.levelManuals && chItem.levelManuals[lvKey]) || [])) {
            if (!gmItem || gmItem.id === replaceManualId) continue;
            const u1 = String(gmItem.url || "").replace(/^\/+/, "").toLowerCase();
            const u2 = gmItem.pendingReplacement ? String(gmItem.pendingReplacement.targetRelPath || "").replace(/^\/+/, "").toLowerCase() : "";
            if (u1 === norm || u2 === norm) return true;
          }
        }
      }
      for (const mItem of (data.manuals || [])) {
        if (!mItem || mItem.id === replaceManualId) continue;
        const u1 = String(mItem.url || "").replace(/^\/+/, "").toLowerCase();
        const u2 = mItem.pendingReplacement ? String(mItem.pendingReplacement.targetRelPath || "").replace(/^\/+/, "").toLowerCase() : "";
        if (u1 === norm || u2 === norm) return true;
      }
      return false;
    };
    const pathArgs = { kind, cls, termKey, chNo, level, language, fileName };
    let targetRelPath = githubMedia.buildTargetRepoPath({ ...pathArgs, uniqueSuffix: (replaceVideoId || replaceManualId) ? "" : uniqueSuffix });
    if (hasPathCollision(targetRelPath)) {
      targetRelPath = githubMedia.buildTargetRepoPath({ ...pathArgs, uniqueSuffix });
    }

    const meta = {
      uploadId,
      kind,
      cls,
      termKey,
      chapterId,
      chNo,
      level,
      language,
      title,
      description,
      fileName,
      totalSize,
      chunkSize,
      totalChunks,
      sha256,
      replaceVideoId,
      replaceManualId,
      targetRelPath,
      parts: {},
      createdAt: new Date().toISOString()
    };
    await githubMedia.saveUploadSession(IS_VERCEL, PROJECT_ROOT, meta);
    return sendJson(res, 201, {
      resumed: false,
      uploadId,
      chunkSize,
      totalChunks,
      existingChunks: [],
      targetRelPath
    });
  }

  if (pathname === "/api/media/upload/chunk" && method === "POST") {
    const uploadId = String(req.headers["x-upload-id"] || "").trim();
    const chunkIndex = Number(req.headers["x-chunk-index"]);
    const chunkSha256 = String(req.headers["x-chunk-sha256"] || "").trim();
    if (!uploadId || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
      return sendJson(res, 400, { error: "Missing uploadId or invalid chunkIndex." });
    }
    const meta = await githubMedia.readUploadSession(IS_VERCEL, PROJECT_ROOT, uploadId);
    if (!meta) return sendJson(res, 404, { error: "Upload session not found or expired." });
    if (chunkIndex >= Number(meta.totalChunks)) {
      return sendJson(res, 400, { error: "Chunk index out of bounds." });
    }
    let chunkBuf;
    try {
      chunkBuf = await readRawChunkBody(req, githubMedia.MAX_CHUNK_BODY_BYTES);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { error: err.message });
    }
    if (!chunkBuf.length) return sendJson(res, 400, { error: "Empty chunk payload." });

    try {
      const resChunk = await githubMedia.storeChunkData(IS_VERCEL, PROJECT_ROOT, meta, chunkIndex, chunkBuf, chunkSha256);
      return sendJson(res, 200, { ok: true, ...resChunk, uploadedCount: Object.keys(meta.parts || {}).length, totalChunks: meta.totalChunks });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message || "Failed to store upload chunk." });
    }
  }

  if (pathname === "/api/media/upload/finalize" && method === "POST") {
    const body = await readJsonBody(req);
    const uploadId = String(body.uploadId || "").trim();
    const meta = await githubMedia.readUploadSession(IS_VERCEL, PROJECT_ROOT, uploadId);
    if (!meta) return sendJson(res, 404, { error: "Upload session not found." });

    let assembled;
    try {
      assembled = await githubMedia.assembleAndVerifyUpload(IS_VERCEL, PROJECT_ROOT, meta);
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message || "Failed to verify and reconstruct uploaded file.", code: err.code });
    }

    const data = await loadContentAsync();
    const nowIso = new Date().toISOString();

    if (meta.kind === "video") {
      const ch = data.chapters.find(x => x.id === meta.chapterId);
      if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
      if (!ch.levels) ch.levels = { low: [], medium: [], high: [] };
      if (!Array.isArray(ch.levels[meta.level])) ch.levels[meta.level] = [];

      let savedVideo;
      if (meta.replaceVideoId) {
        const existing = ch.levels[meta.level].find(v => v.id === meta.replaceVideoId);
        if (!existing) return sendJson(res, 404, { error: "Target video to replace no longer exists." });
        existing.pendingReplacement = {
          targetRelPath: assembled.targetRelPath,
          stagedRepo: assembled.stagedRepo || "",
          stagedPath: assembled.stagedPath || "",
          stagedBlobSha: assembled.stagedBlobSha || "",
          sizeBytes: assembled.sizeBytes,
          sha256: assembled.sha256,
          fileName: meta.fileName,
          uploadedAt: nowIso,
          verified: true
        };
        savedVideo = existing;
      } else {
        const dup = ch.levels[meta.level].find(v =>
          (assembled.sha256 && v.sha256 === assembled.sha256 && (v.language || "en") === meta.language) ||
          String(v.url || "").toLowerCase() === assembled.targetRelPath.toLowerCase()
        );
        if (dup) {
          return sendJson(res, 200, { item: dup, duplicatePrevented: true, assembled, content: data, stats: computeStats(data) });
        }
        const nextOrder = ch.levels[meta.level].reduce((m, v) => Math.max(m, Number(v.order || 0)), 0) + 1;
        savedVideo = {
          id: slugId("vid"),
          title: meta.title,
          language: meta.language,
          url: assembled.targetRelPath,
          storage: "local",
          migratedFromBlob: false,
          sizeBytes: assembled.sizeBytes,
          sha256: assembled.sha256,
          order: nextOrder,
          status: "draft",
          uploadedAt: nowIso,
          ...(assembled.stagedBlobSha ? {
            stagedMedia: {
              stagedRepo: assembled.stagedRepo,
              stagedPath: assembled.stagedPath,
              stagedBlobSha: assembled.stagedBlobSha,
              targetRelPath: assembled.targetRelPath,
              sizeBytes: assembled.sizeBytes,
              sha256: assembled.sha256
            }
          } : {})
        };
        ch.levels[meta.level].push(savedVideo);
      }
      if (!ch.added) ch.added = analyticsStore.istDateKey();
      await saveContentAsync(data, true);
      return sendJson(res, 201, { item: savedVideo, assembled, content: data, stats: computeStats(data) });
    }

    if (meta.kind === "chapter-manual") {
      const ch = data.chapters.find(x => x.id === meta.chapterId);
      if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
      if (!ch.levelManuals) ch.levelManuals = { low: [], medium: [], high: [] };
      if (!Array.isArray(ch.levelManuals[meta.level])) ch.levelManuals[meta.level] = [];

      let savedManual;
      if (meta.replaceManualId) {
        const existing = ch.levelManuals[meta.level].find(m => m.id === meta.replaceManualId);
        if (!existing) return sendJson(res, 404, { error: "Target GeoGebra Manual to replace no longer exists." });
        existing.pendingReplacement = {
          targetRelPath: assembled.targetRelPath,
          stagedRepo: assembled.stagedRepo || "",
          stagedPath: assembled.stagedPath || "",
          stagedBlobSha: assembled.stagedBlobSha || "",
          sizeBytes: assembled.sizeBytes,
          sha256: assembled.sha256,
          fileName: meta.fileName,
          uploadedAt: nowIso,
          verified: true
        };
        existing.updatedAt = nowIso;
        savedManual = existing;
      } else {
        const dup = ch.levelManuals[meta.level].find(m =>
          ((assembled.sha256 && m.sha256 === assembled.sha256) && (m.language || "en") === meta.language) ||
          String(m.url || "").toLowerCase() === assembled.targetRelPath.toLowerCase()
        );
        if (dup) {
          return sendJson(res, 200, { item: dup, duplicatePrevented: true, assembled, content: data, stats: computeStats(data) });
        }
        const nextOrder = ch.levelManuals[meta.level].reduce((m, x) => Math.max(m, Number(x.order || 0)), 0) + 1;
        savedManual = {
          id: slugId("gman"),
          title: meta.title,
          description: meta.description || "",
          url: assembled.targetRelPath,
          language: meta.language === "ta" ? "ta" : "en",
          difficultyLevel: meta.level,
          storage: "local",
          sizeBytes: assembled.sizeBytes,
          sha256: assembled.sha256,
          order: nextOrder,
          status: "draft",
          uploadedAt: nowIso,
          updatedAt: nowIso,
          ...(assembled.stagedBlobSha ? {
            stagedMedia: {
              stagedRepo: assembled.stagedRepo,
              stagedPath: assembled.stagedPath,
              stagedBlobSha: assembled.stagedBlobSha,
              targetRelPath: assembled.targetRelPath,
              sizeBytes: assembled.sizeBytes,
              sha256: assembled.sha256
            }
          } : {})
        };
        ch.levelManuals[meta.level].push(savedManual);
      }
      if (!ch.added) ch.added = analyticsStore.istDateKey();
      await saveContentAsync(data, true);
      return sendJson(res, 201, { item: savedManual, assembled, content: data, stats: computeStats(data) });
    }

    // Standalone Manual PDF finalize
    let savedManual;
    if (meta.replaceManualId) {
      const existing = data.manuals.find(m => m.id === meta.replaceManualId);
      if (!existing) return sendJson(res, 404, { error: "Manual to replace not found." });
      existing.title = meta.title || existing.title;
      existing.pendingReplacement = {
        targetRelPath: assembled.targetRelPath,
        stagedRepo: assembled.stagedRepo || "",
        stagedPath: assembled.stagedPath || "",
        stagedBlobSha: assembled.stagedBlobSha || "",
        sizeBytes: assembled.sizeBytes,
        sha256: assembled.sha256,
        fileName: meta.fileName,
        uploadedAt: nowIso,
        verified: true
      };
      savedManual = existing;
    } else {
      const dup = data.manuals.find(m =>
        Number(m.cls) === Number(meta.cls) &&
        ((assembled.sha256 && m.sha256 === assembled.sha256) || String(m.url || "").toLowerCase() === assembled.targetRelPath.toLowerCase())
      );
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, assembled, content: data, stats: computeStats(data) });
      }
      const nextOrder = data.manuals.filter(m => Number(m.cls) === Number(meta.cls)).reduce((m, x) => Math.max(m, Number(x.order || 0)), 0) + 1;
      savedManual = {
        id: slugId("man"),
        title: meta.title,
        url: assembled.targetRelPath,
        storage: "local",
        cls: Number(meta.cls),
        termKey: meta.termKey ?? null,
        chapterId: meta.chapterId || null,
        sizeBytes: assembled.sizeBytes,
        sha256: assembled.sha256,
        order: nextOrder,
        status: "draft",
        uploadedAt: nowIso,
        ...(assembled.stagedBlobSha ? {
          stagedMedia: {
            stagedRepo: assembled.stagedRepo,
            stagedPath: assembled.stagedPath,
            stagedBlobSha: assembled.stagedBlobSha,
            targetRelPath: assembled.targetRelPath,
            sizeBytes: assembled.sizeBytes,
            sha256: assembled.sha256
          }
        } : {})
      };
      data.manuals.push(savedManual);
    }
    await saveContentAsync(data, true);
    return sendJson(res, 201, { item: savedManual, assembled, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/media/upload/") && method === "GET") {
    const uploadId = decodeURIComponent(pathname.slice("/api/media/upload/".length));
    const meta = await githubMedia.readUploadSession(IS_VERCEL, PROJECT_ROOT, uploadId);
    if (!meta) return sendJson(res, 404, { error: "Upload session not found." });
    return sendJson(res, 200, {
      uploadId: meta.uploadId,
      totalSize: meta.totalSize,
      totalChunks: meta.totalChunks,
      chunkSize: meta.chunkSize,
      uploadedChunks: Object.keys(meta.parts || {}).map(Number).filter(Number.isInteger),
      targetRelPath: meta.targetRelPath
    });
  }

  if (pathname.startsWith("/api/media/upload/") && method === "DELETE") {
    const uploadId = decodeURIComponent(pathname.slice("/api/media/upload/".length));
    await githubMedia.cancelUploadSession(IS_VERCEL, PROJECT_ROOT, uploadId);
    return sendJson(res, 200, { ok: true });
  }

  /* ---- Authenticated GitHub Staged & Source Media Preview Proxy (With Range Support) ---- */
  if (pathname === "/api/github/preview" && (method === "GET" || method === "HEAD")) {
    const videoId = String(parsedUrl.searchParams.get("videoId") || "").trim();
    const manualId = String(parsedUrl.searchParams.get("manualId") || "").trim();
    const chapterManualId = String(parsedUrl.searchParams.get("chapterManualId") || "").trim();
    const relParam = String(parsedUrl.searchParams.get("path") || "").trim().replace(/^\/+/, "");
    const data = await loadContentAsync();

    let stgInfo = null;
    let resolvedRel = relParam;
    if (videoId) {
      for (const ch of (data.chapters || [])) {
        for (const lv of ["low", "medium", "high"]) {
          const v = ((ch.levels && ch.levels[lv]) || []).find(x => x.id === videoId);
          if (v) {
            stgInfo = v.pendingReplacement || v.stagedMedia || null;
            resolvedRel = (stgInfo && stgInfo.targetRelPath) || String(v.url || "").replace(/^\/+/, "");
            break;
          }
        }
        if (resolvedRel || stgInfo) break;
      }
    } else if (chapterManualId) {
      for (const ch of (data.chapters || [])) {
        for (const lv of ["low", "medium", "high"]) {
          const gm = ((ch.levelManuals && ch.levelManuals[lv]) || []).find(x => x.id === chapterManualId);
          if (gm) {
            stgInfo = gm.pendingReplacement || gm.stagedMedia || null;
            resolvedRel = (stgInfo && stgInfo.targetRelPath) || String(gm.url || "").replace(/^\/+/, "");
            break;
          }
        }
        if (resolvedRel || stgInfo) break;
      }
    } else if (manualId) {
      const m = (data.manuals || []).find(x => x.id === manualId);
      if (m) {
        stgInfo = m.pendingReplacement || m.stagedMedia || null;
        resolvedRel = (stgInfo && stgInfo.targetRelPath) || String(m.url || "").replace(/^\/+/, "");
      }
    }

    const sendBufferWithRange = (buf, fileLabel) => {
      const mime = inferMediaMime(fileLabel);
      const total = buf.length;
      const rangeHdr = (req.headers && req.headers.range) || "";
      res.setHeader("Content-Type", mime);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "private, no-store");
      if (rangeHdr) {
        const m = String(rangeHdr).match(/bytes=(\d+)-(\d*)/);
        if (!m) {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${total}`);
          return res.end();
        }
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start >= total || end < start) {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${total}`);
          return res.end();
        }
        const slice = buf.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(slice.length));
        return res.end(method === "HEAD" ? undefined : slice);
      }
      res.statusCode = 200;
      res.setHeader("Content-Length", String(total));
      return res.end(method === "HEAD" ? undefined : buf);
    };

    if (stgInfo && stgInfo.stagedBlobSha && IS_VERCEL) {
      try {
        const stgCfg = githubMedia.getStagingRepoConfig();
        const buf = await githubMedia.readGitBlob(stgCfg, stgInfo.stagedBlobSha);
        return sendBufferWithRange(buf, resolvedRel || stgInfo.stagedPath);
      } catch (err) {
        return sendJson(res, err.status || 502, { error: err.message || "Failed to read staged GitHub media." });
      }
    }

    if (resolvedRel && !/^https?:\/\//i.test(resolvedRel)) {
      if (!resolvedRel.startsWith("src/Videos/") && !resolvedRel.startsWith("manuals/")) {
        return sendJson(res, 403, { error: "Forbidden preview path." });
      }
      if (!IS_VERCEL) {
        const abs = safeResolveInside(PROJECT_ROOT, resolvedRel);
        if (!abs || !fs.existsSync(abs)) return sendJson(res, 404, { error: "Media file not found locally." });
        const st = fs.statSync(abs);
        const total = st.size;
        const mime = inferMediaMime(resolvedRel);
        const rangeHdr = (req.headers && req.headers.range) || "";
        res.setHeader("Content-Type", mime);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Cache-Control", "private, no-store");
        let start = 0, end = Math.max(0, total - 1), code = 200;
        if (rangeHdr) {
          const m = String(rangeHdr).match(/bytes=(\d+)-(\d*)/);
          if (!m || Number(m[1]) >= total) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${total}`);
            return res.end();
          }
          start = Number(m[1]);
          end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
          code = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        }
        res.statusCode = code;
        res.setHeader("Content-Length", String(total ? end - start + 1 : 0));
        if (method === "HEAD") return res.end();
        return await new Promise((resolve, reject) => {
          const rs = fs.createReadStream(abs, { start, end });
          rs.on("error", reject);
          res.once("close", () => { try { rs.destroy(); } catch {} resolve(); });
          rs.pipe(res);
        });
      }
      const mainCfg = githubMedia.getMainRepoConfig();
      const f = await githubMedia.readRepoFile(mainCfg, resolvedRel);
      if (!f || !f.buffer) return sendJson(res, 404, { error: "Media file not found in GitHub repository." });
      return sendBufferWithRange(f.buffer, resolvedRel);
    }
    return sendJson(res, 404, { error: "GitHub media asset not found." });
  }

  /* ---- Classes CRUD (Part 2: No standard 9-chapter auto-population or button) ---- */
  if (pathname === "/api/classes" && method === "POST") {
    const body = await readJsonBody(req);
    const cls = Number(body.cls);
    const name = String(body.name || `Class ${cls}`).trim();
    const status = body.status === "published" ? "published" : "draft";
    if (!Number.isInteger(cls) || cls < 1 || cls > 12) {
      return sendJson(res, 400, { error: "Class number must be an integer between 1 and 12." });
    }
    const data = await loadContentAsync();
    if (data.classes.some(c => Number(c.cls) === cls)) {
      return sendJson(res, 409, { error: `Class ${cls} already exists.` });
    }
    const nextOrder = data.classes.reduce((m, c) => Math.max(m, Number(c.order || 0)), 0) + 1;
    const created = { id: `class-${cls}`, cls, name, order: nextOrder, status };
    data.classes.push(created);

    await saveContentAsync(data);
    return sendJson(res, 201, { item: created, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/classes/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/classes/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    const target = data.classes.find(c => c.id === id);
    if (!target) return sendJson(res, 404, { error: "Class not found." });

    if (body.name !== undefined) {
      const name = String(body.name || "").trim();
      if (!name) return sendJson(res, 400, { error: "Class name cannot be empty." });
      target.name = name;
    }
    if (body.order !== undefined) target.order = Number(body.order) || target.order;
    if (body.status === "draft" || body.status === "published") target.status = body.status;

    await saveContentAsync(data);
    return sendJson(res, 200, { item: target, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/classes/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/classes/".length));
    const data = await loadContentAsync();
    const idx = data.classes.findIndex(c => c.id === id);
    if (idx === -1) return sendJson(res, 404, { error: "Class not found." });
    const clsNum = data.classes[idx].cls;

    data.classes.splice(idx, 1);
    data.terms = data.terms.filter(t => Number(t.cls) !== Number(clsNum));
    data.chapters = data.chapters.filter(ch => Number(ch.cls) !== Number(clsNum));
    data.manuals = data.manuals.filter(m => Number(m.cls) !== Number(clsNum));
    await saveContentAsync(data);
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Terms CRUD ---- */
  if (pathname === "/api/terms" && method === "POST") {
    const body = await readJsonBody(req);
    const cls = Number(body.cls);
    const label = String(body.label || "").trim();
    const status = body.status === "published" ? "published" : "draft";
    if (!label) return sendJson(res, 400, { error: "Term label is required." });

    const data = await loadContentAsync();
    if (!data.classes.some(c => Number(c.cls) === cls)) {
      return sendJson(res, 404, { error: `Class ${cls} does not exist.` });
    }
    const existing = data.terms.filter(t => Number(t.cls) === cls);
    let termKey = body.termKey !== undefined && String(body.termKey).trim() !== ""
      ? (/^\d+$/.test(String(body.termKey).trim()) ? Number(body.termKey) : sanitizeSlug(body.termKey, "term"))
      : null;

    if (termKey === null) {
      const m = label.match(/^term\s+(\d+)$/i);
      if (m) termKey = Number(m[1]);
      else if (/^full\s+syllabus$/i.test(label)) termKey = "full";
      else termKey = sanitizeSlug(label.toLowerCase(), `t${existing.length + 1}`);
    }
    if (existing.some(t => String(t.termKey) === String(termKey))) {
      termKey = `${termKey}-${existing.length + 1}`;
    }

    const nextOrder = existing.reduce((m, t) => Math.max(m, Number(t.order || 0)), 0) + 1;
    const item = { id: slugId(`class-${cls}-term`), cls, termKey, label, order: nextOrder, status };
    data.terms.push(item);
    await saveContentAsync(data);
    return sendJson(res, 201, { item, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/terms/reorder" && method === "POST") {
    const body = await readJsonBody(req);
    const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
    const data = await loadContentAsync();
    orderedIds.forEach((id, i) => {
      const t = data.terms.find(x => x.id === id);
      if (t) t.order = i + 1;
    });
    await saveContentAsync(data);
    return sendJson(res, 200, { content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/terms/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/terms/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    const target = data.terms.find(t => t.id === id);
    if (!target) return sendJson(res, 404, { error: "Term not found." });

    if (body.label !== undefined) {
      const lbl = String(body.label || "").trim();
      if (!lbl) return sendJson(res, 400, { error: "Term label cannot be empty." });
      target.label = lbl;
    }
    if (body.order !== undefined) target.order = Number(body.order) || target.order;
    if (body.status === "draft" || body.status === "published") target.status = body.status;

    await saveContentAsync(data);
    return sendJson(res, 200, { item: target, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/terms/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/terms/".length));
    const data = await loadContentAsync();
    const idx = data.terms.findIndex(t => t.id === id);
    if (idx === -1) return sendJson(res, 404, { error: "Term not found." });
    const removed = data.terms.splice(idx, 1)[0];

    data.chapters.forEach(ch => {
      if (Number(ch.cls) === Number(removed.cls) && String(ch.termKey) === String(removed.termKey)) ch.termKey = null;
    });
    data.manuals.forEach(m => {
      if (Number(m.cls) === Number(removed.cls) && String(m.termKey) === String(removed.termKey)) m.termKey = null;
    });
    await saveContentAsync(data);
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Chapters CRUD ---- */
  if (pathname === "/api/chapters" && method === "POST") {
    const body = await readJsonBody(req);
    const cls = Number(body.cls);
    const title = String(body.title || "").trim();
    if (!cls || !title) return sendJson(res, 400, { error: "Class and chapter title are required." });

    const data = await loadContentAsync();
    if (!data.classes.some(c => Number(c.cls) === cls)) {
      return sendJson(res, 404, { error: `Class ${cls} does not exist.` });
    }
    const rawTerm = body.termKey;
    const termKey = (rawTerm === undefined || rawTerm === null || rawTerm === "")
      ? null
      : (/^\d+$/.test(String(rawTerm)) ? Number(rawTerm) : String(rawTerm));

    const peerChapters = data.chapters.filter(ch => Number(ch.cls) === cls && String(ch.termKey ?? "") === String(termKey ?? ""));
    const nextNo = body.no ? Number(body.no) : peerChapters.reduce((m, c) => Math.max(m, Number(c.no || 0)), 0) + 1;
    const nextOrder = peerChapters.reduce((m, c) => Math.max(m, Number(c.order || 0)), 0) + 1;

    const item = {
      id: slugId(`c${cls}-ch`),
      cls,
      termKey,
      no: nextNo,
      title,
      topic: String(body.topic || "").trim(),
      image: String(body.image || "src/cards/default.svg").trim(),
      desc: String(body.desc || "").trim(),
      order: nextOrder,
      status: body.status === "published" ? "published" : "draft",
      added: body.added || analyticsStore.istDateKey(),
      levels: { low: [], medium: [], high: [] }
    };
    data.chapters.push(item);
    await saveContentAsync(data);
    return sendJson(res, 201, { item, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/chapters/reorder" && method === "POST") {
    const body = await readJsonBody(req);
    const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
    const data = await loadContentAsync();
    orderedIds.forEach((id, i) => {
      const ch = data.chapters.find(x => x.id === id);
      if (ch) { ch.order = i + 1; ch.no = i + 1; }
    });
    await saveContentAsync(data);
    return sendJson(res, 200, { content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/chapters/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/chapters/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === id);
    if (!ch) return sendJson(res, 404, { error: "Chapter not found." });

    if (body.title !== undefined) {
      const title = String(body.title || "").trim();
      if (!title) return sendJson(res, 400, { error: "Chapter title cannot be empty." });
      ch.title = title;
    }
    if (body.no !== undefined) ch.no = Number(body.no) || ch.no;
    if (body.order !== undefined) ch.order = Number(body.order) || ch.order;
    if (body.topic !== undefined) ch.topic = String(body.topic || "").trim();
    if (body.image !== undefined) ch.image = String(body.image || "src/cards/default.svg").trim();
    if (body.desc !== undefined) ch.desc = String(body.desc || "").trim();
    if (body.termKey !== undefined) {
      const rt = body.termKey;
      ch.termKey = (rt === null || rt === "") ? null : (/^\d+$/.test(String(rt)) ? Number(rt) : String(rt));
    }
    if (body.status === "draft" || body.status === "published") ch.status = body.status;

    await saveContentAsync(data);
    return sendJson(res, 200, { item: ch, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/chapters/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/chapters/".length));
    const data = await loadContentAsync();
    const idx = data.chapters.findIndex(x => x.id === id);
    if (idx === -1) return sendJson(res, 404, { error: "Chapter not found." });
    data.chapters.splice(idx, 1);
    data.manuals.forEach(m => { if (m.chapterId === id) m.chapterId = null; });
    await saveContentAsync(data);
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Video Management ---- */
  if (pathname === "/api/videos/register" && method === "POST") {
    const body = await readJsonBody(req);
    const { chapterId, level = "low", title, url, sizeBytes = 0, replaceVideoId, status, language } = body;
    if (!["low", "medium", "high"].includes(level)) return sendJson(res, 400, { error: "Invalid difficulty level." });
    const langRes = parseVideoLanguageStrict(language, "en");
    if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });
    const cleanUrl = String(url || "").trim();
    if (!cleanUrl || !isUrlSafe(cleanUrl)) return sendJson(res, 400, { error: "Valid uploaded video URL required." });
    const cleanTitle = String(title || "").trim() || "Video";

    let verifiedSizeBytes = Number(sizeBytes) || 0;
    const blobCfg = analyticsStore.getBlobConfig();
    if (blobCfg.enabled && !customCloudDraftStore && isManagedPrivateBlobUrl(cleanUrl)) {
      try {
        const meta = await analyticsStore.blobFetch("head", { url: cleanUrl });
        if (!meta) {
          return sendJson(res, 400, { error: "Uploaded video was not found in Private Blob storage. Please retry the upload." });
        }
        const remoteSize = Number(meta.size || 0);
        if (remoteSize <= 0) {
          return sendJson(res, 400, { error: "Uploaded video in storage is empty (0 bytes)." });
        }
        if (verifiedSizeBytes > 0 && Math.abs(remoteSize - verifiedSizeBytes) > 4096) {
          return sendJson(res, 400, { error: `Upload size mismatch (expected ${verifiedSizeBytes} bytes, stored ${remoteSize} bytes). Please retry.` });
        }
        verifiedSizeBytes = remoteSize;
      } catch (err) {
        if (err && (err.code === "blob_store_blocked" || err.status === 403)) {
          return sendJson(res, 503, { error: "Private Blob storage is currently blocked/suspended. Please resolve storage access before registering videos.", code: "blob_store_blocked" });
        }
        return sendJson(res, 502, { error: `Unable to verify uploaded Blob asset: ${(err && err.message) || "storage check failed"}` });
      }
    } else if (verifiedSizeBytes <= 0 && !replaceVideoId) {
      return sendJson(res, 400, { error: "Uploaded video file size must be greater than 0 bytes." });
    }

    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
    if (!ch.levels) ch.levels = { low: [], medium: [], high: [] };
    if (!Array.isArray(ch.levels[level])) ch.levels[level] = [];

    const itemStatus = status === "published" ? "published" : "draft";
    let savedVideo;
    let oldUrl = "";
    if (replaceVideoId) {
      const existing = ch.levels[level].find(v => v.id === replaceVideoId);
      if (!existing) return sendJson(res, 404, { error: "Video to replace not found." });
      oldUrl = existing.url || "";
      existing.title = cleanTitle;
      existing.language = language !== undefined ? langRes.value : (existing.language === "ta" ? "ta" : "en");
      existing.url = cleanUrl;
      existing.storage = "blob";
      existing.sizeBytes = verifiedSizeBytes;
      existing.status = itemStatus;
      existing.uploadedAt = new Date().toISOString();
      savedVideo = existing;
    } else {
      const dup = ch.levels[level].find(v => String(v.url || "").trim().toLowerCase() === cleanUrl.toLowerCase());
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
      }
      const nextOrder = ch.levels[level].reduce((m, v) => Math.max(m, Number(v.order || 0)), 0) + 1;
      savedVideo = {
        id: slugId("vid"),
        title: cleanTitle,
        language: langRes.value,
        url: cleanUrl,
        storage: "blob",
        sizeBytes: verifiedSizeBytes,
        order: nextOrder,
        status: itemStatus,
        uploadedAt: new Date().toISOString()
      };
      ch.levels[level].push(savedVideo);
    }
    if (!ch.added) ch.added = analyticsStore.istDateKey();
    await saveContentAsync(data);
    if (oldUrl && oldUrl !== cleanUrl && cleanVideoRefCount(data, oldUrl) === 0) {
      await tryDeleteManagedAssetAsync(VIDEOS_ROOT, oldUrl);
    }
    return sendJson(res, 201, { item: savedVideo, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/videos/upload" && method === "POST") {
    if (IS_VERCEL) {
      return sendJson(res, 400, { error: "On Vercel, upload files directly via /api/blob/upload-token + /api/videos/register or provide an external Video URL." });
    }
    const chapterId = decodeURIComponent(req.headers["x-chapter-id"] || "");
    const level = String(req.headers["x-level"] || "low").toLowerCase();
    const langHeader = req.headers["x-video-language"];
    const langRes = parseVideoLanguageStrict(langHeader, "en");
    if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });
    const rawFileName = decodeURIComponent(req.headers["x-file-name"] || "video.mp4");
    const title = decodeURIComponent(req.headers["x-title"] || "").trim() || path.basename(rawFileName, path.extname(rawFileName)).replace(/[_-]+/g, " ");
    const replaceVideoId = decodeURIComponent(req.headers["x-replace-video-id"] || "");
    const status = req.headers["x-status"] === "published" ? "published" : "draft";

    if (!["low", "medium", "high"].includes(level)) return sendJson(res, 400, { error: "Invalid difficulty level. Use low, medium, or high." });
    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });

    const termFolder = ch.termKey ? (ch.termKey === "full" ? "Full_Syllabus" : `Term_${sanitizeSlug(ch.termKey)}`) : "Direct";
    const chFolder = `Chapter_${Number(ch.no || 1)}`;
    const ext = path.extname(rawFileName).toLowerCase() || ".mp4";
    const baseName = sanitizeSlug(path.basename(rawFileName, ext), "video");
    const uniqueName = `${baseName}_${Date.now().toString(36)}${ext}`;
    const destDir = path.join(VIDEOS_ROOT, `Class_${Number(ch.cls)}`, termFolder, chFolder);
    const destPath = safeResolveInside(VIDEOS_ROOT, path.relative(VIDEOS_ROOT, path.join(destDir, uniqueName)));
    if (!destPath) return sendJson(res, 400, { error: "Invalid upload destination." });

    let uploadRes;
    try {
      uploadRes = await streamRawUploadToFile(req, destPath, {
        maxBytes: GITHUB_SAFE_LIMIT,
        allowedExts: [".mp4", ".webm", ".mov", ".m4v"],
        requirePdfHeader: false
      });
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { error: err.message });
    }

    const relUrl = toProjectRel(destPath);
    if (!ch.levels) ch.levels = { low: [], medium: [], high: [] };
    if (!Array.isArray(ch.levels[level])) ch.levels[level] = [];

    let savedVideo;
    if (replaceVideoId) {
      const existing = ch.levels[level].find(v => v.id === replaceVideoId);
      if (!existing) return sendJson(res, 404, { error: "Video to replace not found in this level." });
      const oldUrl = existing.url;
      existing.title = title;
      existing.language = langHeader !== undefined ? langRes.value : (existing.language === "ta" ? "ta" : "en");
      existing.url = relUrl;
      existing.storage = "local";
      existing.sizeBytes = uploadRes.sizeBytes;
      existing.status = status;
      existing.uploadedAt = new Date().toISOString();
      savedVideo = existing;
      if (oldUrl && oldUrl !== relUrl && cleanVideoRefCount(data, oldUrl) === 0) await tryDeleteManagedAssetAsync(VIDEOS_ROOT, oldUrl);
    } else {
      const dup = ch.levels[level].find(v => String(v.url || "").trim().toLowerCase() === relUrl.toLowerCase());
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
      }
      const nextOrder = ch.levels[level].reduce((m, v) => Math.max(m, Number(v.order || 0)), 0) + 1;
      savedVideo = {
        id: slugId("vid"),
        title,
        language: langRes.value,
        url: relUrl,
        storage: "local",
        sizeBytes: uploadRes.sizeBytes,
        order: nextOrder,
        status,
        uploadedAt: new Date().toISOString()
      };
      ch.levels[level].push(savedVideo);
    }

    if (!ch.added) ch.added = analyticsStore.istDateKey();
    await saveContentAsync(data);
    return sendJson(res, 201, { item: savedVideo, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/videos/external" && method === "POST") {
    const body = await readJsonBody(req);
    const { chapterId, level = "low", title, url, replaceVideoId, status, language } = body;
    if (!["low", "medium", "high"].includes(level)) return sendJson(res, 400, { error: "Invalid difficulty level." });
    const langRes = parseVideoLanguageStrict(language, "en");
    if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });
    const cleanUrl = String(url || "").trim();
    if (!cleanUrl || !isUrlSafe(cleanUrl)) return sendJson(res, 400, { error: "Please enter a valid video URL." });
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return sendJson(res, 400, { error: "Video title is required." });

    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });
    if (!ch.levels) ch.levels = { low: [], medium: [], high: [] };
    if (!Array.isArray(ch.levels[level])) ch.levels[level] = [];

    const itemStatus = status === "published" ? "published" : "draft";
    let savedVideo;
    if (replaceVideoId) {
      const existing = ch.levels[level].find(v => v.id === replaceVideoId);
      if (!existing) return sendJson(res, 404, { error: "Video to replace not found." });
      const oldUrl = existing.url;
      existing.title = cleanTitle;
      existing.language = language !== undefined ? langRes.value : (existing.language === "ta" ? "ta" : "en");
      existing.url = cleanUrl;
      existing.storage = /^https?:\/\//i.test(cleanUrl) ? "external" : "local";
      existing.status = itemStatus;
      existing.uploadedAt = new Date().toISOString();
      savedVideo = existing;
      if (oldUrl && oldUrl !== cleanUrl && cleanVideoRefCount(data, oldUrl) === 0) await tryDeleteManagedAssetAsync(VIDEOS_ROOT, oldUrl);
    } else {
      const dup = ch.levels[level].find(v => String(v.url || "").trim().toLowerCase() === cleanUrl.toLowerCase());
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
      }
      const nextOrder = ch.levels[level].reduce((m, v) => Math.max(m, Number(v.order || 0)), 0) + 1;
      savedVideo = {
        id: slugId("vid"),
        title: cleanTitle,
        language: langRes.value,
        url: cleanUrl,
        storage: /^https?:\/\//i.test(cleanUrl) ? "external" : "local",
        order: nextOrder,
        status: itemStatus,
        uploadedAt: new Date().toISOString()
      };
      ch.levels[level].push(savedVideo);
    }
    if (!ch.added) ch.added = analyticsStore.istDateKey();
    await saveContentAsync(data);
    return sendJson(res, 201, { item: savedVideo, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/videos/reorder" && method === "POST") {
    const body = await readJsonBody(req);
    const { chapterId, level, orderedIds } = body;
    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch || !ch.levels || !Array.isArray(ch.levels[level])) return sendJson(res, 404, { error: "Chapter or video level not found." });
    const list = ch.levels[level];
    const map = new Map(list.map(v => [v.id, v]));
    const reordered = [];
    (orderedIds || []).forEach((id, idx) => {
      const v = map.get(id);
      if (v) { v.order = idx + 1; reordered.push(v); map.delete(id); }
    });
    for (const leftover of map.values()) {
      leftover.order = reordered.length + 1;
      reordered.push(leftover);
    }
    ch.levels[level] = reordered;
    await saveContentAsync(data);
    return sendJson(res, 200, { content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/videos/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/videos/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    let foundCh = null, foundLv = null, foundIdx = -1;
    for (const ch of data.chapters) {
      for (const lv of ["low", "medium", "high"]) {
        const arr = (ch.levels && ch.levels[lv]) || [];
        const i = arr.findIndex(v => v.id === id);
        if (i !== -1) { foundCh = ch; foundLv = lv; foundIdx = i; break; }
      }
      if (foundIdx !== -1) break;
    }
    if (foundIdx === -1) return sendJson(res, 404, { error: "Video not found." });

    const video = foundCh.levels[foundLv][foundIdx];
    if (body.title !== undefined) {
      const t = String(body.title || "").trim();
      if (!t) return sendJson(res, 400, { error: "Video title cannot be empty." });
      video.title = t;
    }
    if (body.url !== undefined && isUrlSafe(body.url)) {
      video.url = String(body.url).trim();
      video.storage = /^https?:\/\//i.test(video.url) ? "external" : "local";
    }
    if (body.status === "draft" || body.status === "published") video.status = body.status;
    if (body.language !== undefined) {
      const langRes = parseVideoLanguageStrict(body.language, "");
      if (!langRes.ok || !langRes.value) return sendJson(res, 400, { error: langRes.error || "Invalid video language." });
      video.language = langRes.value;
    }
    if (body.level && ["low", "medium", "high"].includes(body.level) && body.level !== foundLv) {
      foundCh.levels[foundLv].splice(foundIdx, 1);
      if (!Array.isArray(foundCh.levels[body.level])) foundCh.levels[body.level] = [];
      video.order = foundCh.levels[body.level].length + 1;
      foundCh.levels[body.level].push(video);
    }
    await saveContentAsync(data);
    return sendJson(res, 200, { item: video, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/videos/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/videos/".length));
    const data = await loadContentAsync();
    let removed = null;
    for (const ch of data.chapters) {
      for (const lv of ["low", "medium", "high"]) {
        const arr = (ch.levels && ch.levels[lv]) || [];
        const i = arr.findIndex(v => v.id === id);
        if (i !== -1) { removed = arr.splice(i, 1)[0]; break; }
      }
      if (removed) break;
    }
    if (!removed) return sendJson(res, 404, { error: "Video not found." });
    await saveContentAsync(data);
    if (removed.url && cleanVideoRefCount(data, removed.url) === 0) await tryDeleteManagedAssetAsync(VIDEOS_ROOT, removed.url);
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Video Playback Verification & Recoverable Metadata Repair ---- */
  if (pathname === "/api/videos/verify-playback" && method === "POST") {
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    let targetVid = null;
    if (body.videoId) {
      for (const ch of (data.chapters || [])) {
        for (const lv of ["low", "medium", "high"]) {
          const found = ((ch.levels && ch.levels[lv]) || []).find(v => v.id === body.videoId);
          if (found) { targetVid = found; break; }
        }
        if (targetVid) break;
      }
    }
    const vidUrl = String((targetVid && targetVid.url) || body.url || "").trim();
    const vidStatus = (targetVid && targetVid.status) || body.status || "draft";
    if (!vidUrl || !isUrlSafe(vidUrl)) {
      return sendJson(res, 400, { ok: false, error: "Valid video URL or videoId is required." });
    }

    const result = {
      ok: false,
      url: vidUrl,
      status: vidStatus,
      storageOk: false,
      rangeOk: false,
      studentProxyOk: null,
      sizeBytes: Number((targetVid && targetVid.sizeBytes) || 0),
      contentType: "",
      error: null
    };

    if (isManagedPrivateBlobUrl(vidUrl)) {
      try {
        const meta = await analyticsStore.blobFetch("head", { url: vidUrl });
        if (!meta) {
          result.error = "Video file not found in Private Blob storage.";
          return sendJson(res, 200, result);
        }
        result.sizeBytes = Number(meta.size || result.sizeBytes || 0);
        result.contentType = inferMediaMime(vidUrl, meta.contentType);
        result.storageOk = result.sizeBytes > 0;

        const rangeRes = await analyticsStore.blobFetch("get", {
          url: vidUrl,
          raw: true,
          useCache: false,
          range: "bytes=0-63"
        });
        if (rangeRes && (rangeRes.status === 206 || rangeRes.status === 200 || Buffer.isBuffer(rangeRes) || rangeRes.body)) {
          result.rangeOk = true;
        }
      } catch (err) {
        result.error = (err && (err.code === "blob_store_blocked" || err.status === 403))
          ? "Private Blob store is currently blocked or suspended on Vercel (HTTP 403)."
          : ((err && err.message) || "Failed to verify Private Blob video.");
        return sendJson(res, 200, result);
      }

      const cfg = await getSafeDeployConfigAsync();
      if (vidStatus === "published" && cfg.liveUrl) {
        try {
          const p = new URL(vidUrl).pathname.replace(/^\/+/, "");
          const proxyUrl = `${cfg.liveUrl}/api/media?path=${encodeURIComponent(decodeURIComponent(p))}`;
          const pr = await fetch(proxyUrl, { method: "GET", headers: { Range: "bytes=0-63" } });
          const prType = String(pr.headers.get("content-type") || "");
          if ((pr.status === 206 || pr.status === 200) && !prType.includes("json")) {
            result.studentProxyOk = true;
          } else {
            result.studentProxyOk = false;
            const errBody = await pr.json().catch(() => null);
            result.error = (errBody && errBody.error) || `Student proxy returned HTTP ${pr.status}.`;
          }
        } catch (err) {
          result.studentProxyOk = false;
          result.error = `Student proxy check failed: ${(err && err.message) || "network error"}`;
        }
      }
      result.ok = result.storageOk && result.rangeOk && (result.studentProxyOk !== false);
      return sendJson(res, 200, result);
    }

    if (/^https?:\/\//i.test(vidUrl)) {
      result.storageOk = true;
      result.ok = true;
      result.note = "External video URL configured.";
      return sendJson(res, 200, result);
    }

    const relClean = vidUrl.replace(/^\/+/, "");
    const abs = safeResolveInside(PROJECT_ROOT, relClean);
    if (abs && fs.existsSync(abs)) {
      const st = fs.statSync(abs);
      result.sizeBytes = st.size;
      result.contentType = inferMediaMime(relClean);
      result.storageOk = st.size > 0;
      result.rangeOk = st.size > 0;
      result.ok = st.size > 0;
    } else {
      result.error = "Local project video file was not found on disk.";
    }
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/videos/repair" && method === "POST") {
    const data = await loadContentAsync();
    let repairedCount = 0;
    let checkedCount = 0;
    const issues = [];

    for (const ch of (data.chapters || [])) {
      for (const lv of ["low", "medium", "high"]) {
        for (const v of ((ch.levels && ch.levels[lv]) || [])) {
          if (!v) continue;
          checkedCount += 1;
          let changed = false;
          if (!v.language || (v.language !== "en" && v.language !== "ta")) {
            v.language = "en";
            changed = true;
          }
          const rawUrl = String(v.url || "").trim();
          if (rawUrl.startsWith("/api/media?") || rawUrl.startsWith("api/media?")) {
            try {
              const u = new URL(rawUrl.startsWith("/") ? `https://medha.local${rawUrl}` : `https://medha.local/${rawUrl}`);
              const mp = u.searchParams.get("path");
              const blobCfg = analyticsStore.getBlobConfig();
              if (mp && blobCfg.storeId) {
                const decodedP = decodeURIComponent(mp).replace(/^\/+/, "");
                v.url = `https://${blobCfg.storeId}.private.blob.vercel-storage.com/${decodedP.split("/").map(encodeURIComponent).join("/")}`;
                v.storage = "blob";
                changed = true;
              }
            } catch {}
          } else if (/\.blob\.vercel-storage\.com\//i.test(rawUrl)) {
            if (v.storage !== "blob") { v.storage = "blob"; changed = true; }
          } else if (/^https?:\/\//i.test(rawUrl)) {
            if (v.storage !== "external") { v.storage = "external"; changed = true; }
          } else {
            if (!v.storage) { v.storage = "local"; changed = true; }
            const cleanRel = rawUrl.replace(/^\/+/, "");
            if (cleanRel === "src/Videos/Class_6/Class_6_Video4.mp4" && fs.existsSync(path.join(PROJECT_ROOT, "src/Videos/Class_6/class_6_ Video4.mp4"))) {
              v.url = "src/Videos/Class_6/class_6_ Video4.mp4";
              changed = true;
            } else if (cleanRel && !IS_VERCEL) {
              const abs = safeResolveInside(PROJECT_ROOT, cleanRel);
              if (!abs || !fs.existsSync(abs)) {
                issues.push({ id: v.id, title: v.title, kind: "missing_local_file", url: rawUrl });
              }
            }
          }
          if (changed) repairedCount += 1;
        }
      }
    }
    if (repairedCount > 0) await saveContentAsync(data);
    return sendJson(res, 200, { ok: true, checkedCount, repairedCount, issues, content: data, stats: computeStats(data) });
  }

  /* ---- Integrated Chapter GeoGebra Manual Management ---- */
  if (pathname === "/api/chapter-manuals/assign" && method === "POST") {
    const body = await readJsonBody(req);
    const { sourceManualId, chapterId, level = "low", language = "en", title, description, status } = body;
    if (!["low", "medium", "high"].includes(String(level).toLowerCase())) {
      return sendJson(res, 400, { error: "Invalid difficulty level." });
    }
    const lv = String(level).toLowerCase();
    const langRes = parseVideoLanguageStrict(language, "en");
    if (!langRes.ok) return sendJson(res, 400, { error: langRes.error });

    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch) return sendJson(res, 404, { error: "Target chapter not found." });

    let srcManual = null;
    if (sourceManualId) {
      srcManual = data.manuals.find(m => m.id === sourceManualId);
      if (!srcManual) return sendJson(res, 404, { error: "Source standalone GeoGebra Manual not found." });
    }
    const resolvedUrl = String((srcManual && srcManual.url) || body.url || "").trim();
    if (!resolvedUrl || !isUrlSafe(resolvedUrl)) {
      return sendJson(res, 400, { error: "Valid PDF source file path or URL is required." });
    }
    const resolvedTitle = String(title || (srcManual && srcManual.title) || "GeoGebra Manual").trim();
    const resolvedDesc = String(description !== undefined ? description : ((srcManual && srcManual.description) || "")).trim();

    if (!ch.levelManuals) ch.levelManuals = { low: [], medium: [], high: [] };
    if (!Array.isArray(ch.levelManuals[lv])) ch.levelManuals[lv] = [];

    const normUrl = resolvedUrl.replace(/^\/+/, "").toLowerCase();
    const dup = ch.levelManuals[lv].find(m =>
      String(m.url || "").replace(/^\/+/, "").toLowerCase() === normUrl &&
      (m.language || "en") === langRes.value
    );
    if (dup) {
      return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
    }

    let resolvedSize = Number((srcManual && srcManual.sizeBytes) || body.sizeBytes || 0);
    if (!resolvedSize && !IS_VERCEL && !/^https?:\/\//i.test(resolvedUrl)) {
      const abs = safeResolveInside(PROJECT_ROOT, resolvedUrl.replace(/^\/+/, ""));
      if (abs && fs.existsSync(abs)) {
        try { resolvedSize = fs.statSync(abs).size; } catch {}
      }
    }

    const nowIso = new Date().toISOString();
    const nextOrder = ch.levelManuals[lv].reduce((m, x) => Math.max(m, Number(x.order || 0)), 0) + 1;
    const assigned = {
      id: slugId("gman"),
      title: resolvedTitle,
      description: resolvedDesc,
      url: resolvedUrl,
      language: langRes.value,
      difficultyLevel: lv,
      storage: /^https?:\/\//i.test(resolvedUrl) ? "external" : "local",
      sizeBytes: resolvedSize,
      ...(srcManual && srcManual.sha256 ? { sha256: srcManual.sha256 } : {}),
      ...(srcManual ? { sourceManualId: srcManual.id } : {}),
      order: nextOrder,
      status: status === "published" ? "published" : "draft",
      uploadedAt: nowIso,
      updatedAt: nowIso
    };
    ch.levelManuals[lv].push(assigned);
    if (!ch.added) ch.added = analyticsStore.istDateKey();
    await saveContentAsync(data, assigned.status !== "published");
    return sendJson(res, 201, { item: assigned, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/chapter-manuals/reorder" && method === "POST") {
    const body = await readJsonBody(req);
    const { chapterId, level, orderedIds } = body;
    const data = await loadContentAsync();
    const ch = data.chapters.find(x => x.id === chapterId);
    if (!ch || !ch.levelManuals || !Array.isArray(ch.levelManuals[level])) {
      return sendJson(res, 404, { error: "Chapter or GeoGebra Manual difficulty level not found." });
    }
    const list = ch.levelManuals[level];
    const map = new Map(list.map(m => [m.id, m]));
    const reordered = [];
    (orderedIds || []).forEach((id, idx) => {
      const m = map.get(id);
      if (m) { m.order = idx + 1; reordered.push(m); map.delete(id); }
    });
    for (const leftover of map.values()) {
      leftover.order = reordered.length + 1;
      reordered.push(leftover);
    }
    ch.levelManuals[level] = reordered;
    await saveContentAsync(data);
    return sendJson(res, 200, { content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/chapter-manuals/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/chapter-manuals/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    let foundCh = null, foundLv = null, foundIdx = -1;
    for (const ch of data.chapters) {
      for (const lv of ["low", "medium", "high"]) {
        const arr = (ch.levelManuals && ch.levelManuals[lv]) || [];
        const i = arr.findIndex(m => m.id === id);
        if (i !== -1) { foundCh = ch; foundLv = lv; foundIdx = i; break; }
      }
      if (foundIdx !== -1) break;
    }
    if (foundIdx === -1) return sendJson(res, 404, { error: "GeoGebra Manual not found." });

    const manual = foundCh.levelManuals[foundLv][foundIdx];
    if (body.title !== undefined) {
      const t = String(body.title || "").trim();
      if (!t) return sendJson(res, 400, { error: "GeoGebra Manual title cannot be empty." });
      manual.title = t;
    }
    if (body.description !== undefined) {
      manual.description = String(body.description || "").trim();
    }
    if (body.status === "draft" || body.status === "published") manual.status = body.status;
    if (body.language !== undefined) {
      const langRes = parseVideoLanguageStrict(body.language, "");
      if (!langRes.ok || !langRes.value) return sendJson(res, 400, { error: langRes.error || "Invalid language." });
      manual.language = langRes.value;
    }
    if (body.level && ["low", "medium", "high"].includes(String(body.level).toLowerCase()) && body.level !== foundLv) {
      const nextLv = String(body.level).toLowerCase();
      foundCh.levelManuals[foundLv].splice(foundIdx, 1);
      if (!foundCh.levelManuals) foundCh.levelManuals = { low: [], medium: [], high: [] };
      if (!Array.isArray(foundCh.levelManuals[nextLv])) foundCh.levelManuals[nextLv] = [];
      manual.difficultyLevel = nextLv;
      manual.order = foundCh.levelManuals[nextLv].length + 1;
      foundCh.levelManuals[nextLv].push(manual);
    }
    manual.updatedAt = new Date().toISOString();
    await saveContentAsync(data);
    return sendJson(res, 200, { item: manual, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/chapter-manuals/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/chapter-manuals/".length));
    const data = await loadContentAsync();
    let removed = null;
    for (const ch of data.chapters) {
      for (const lv of ["low", "medium", "high"]) {
        const arr = (ch.levelManuals && ch.levelManuals[lv]) || [];
        const i = arr.findIndex(m => m.id === id);
        if (i !== -1) { removed = arr.splice(i, 1)[0]; break; }
      }
      if (removed) break;
    }
    if (!removed) return sendJson(res, 404, { error: "GeoGebra Manual not found." });
    await saveContentAsync(data);
    if (removed.url && cleanManualRefCount(data, removed.url) === 0) {
      await tryDeleteManagedAssetAsync(MANUALS_ROOT, removed.url);
    }
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Manual Management ---- */
  if (pathname === "/api/manuals/register" && method === "POST") {
    const body = await readJsonBody(req);
    const cls = Number(body.cls);
    const termKey = (body.termKey === null || body.termKey === "" || body.termKey === undefined)
      ? null
      : (/^\d+$/.test(String(body.termKey)) ? Number(body.termKey) : String(body.termKey));
    const chapterId = body.chapterId || null;
    const cleanUrl = String(body.url || "").trim();
    if (!cleanUrl || !isUrlSafe(cleanUrl)) return sendJson(res, 400, { error: "Valid manual PDF URL required." });
    const title = String(body.title || "").trim() || "Manual PDF";
    const status = body.status === "published" ? "published" : "draft";

    const data = await loadContentAsync();
    if (!data.classes.some(c => Number(c.cls) === cls)) return sendJson(res, 404, { error: "Target class not found." });

    let savedManual;
    let oldUrl = "";
    if (body.replaceManualId) {
      const existing = data.manuals.find(m => m.id === body.replaceManualId);
      if (!existing) return sendJson(res, 404, { error: "Manual to replace not found." });
      oldUrl = existing.url || "";
      existing.title = title;
      existing.url = cleanUrl;
      existing.cls = cls;
      existing.termKey = termKey;
      existing.chapterId = chapterId;
      existing.sizeBytes = Number(body.sizeBytes) || 0;
      existing.status = status;
      existing.uploadedAt = new Date().toISOString();
      savedManual = existing;
    } else {
      const dup = data.manuals.find(m =>
        Number(m.cls) === cls &&
        String(m.chapterId || "") === String(chapterId || "") &&
        String(m.url || "").trim().toLowerCase() === cleanUrl.toLowerCase()
      );
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
      }
      const nextOrder = data.manuals.filter(m => Number(m.cls) === cls).reduce((m, x) => Math.max(m, Number(x.order || 0)), 0) + 1;
      savedManual = {
        id: slugId("man"),
        title,
        url: cleanUrl,
        cls,
        termKey,
        chapterId,
        sizeBytes: Number(body.sizeBytes) || 0,
        order: nextOrder,
        status,
        uploadedAt: new Date().toISOString()
      };
      data.manuals.push(savedManual);
    }
    await saveContentAsync(data);
    if (oldUrl && oldUrl !== cleanUrl && cleanManualRefCount(data, oldUrl) === 0) {
      await tryDeleteManagedAssetAsync(MANUALS_ROOT, oldUrl);
    }
    return sendJson(res, 201, { item: savedManual, content: data, stats: computeStats(data) });
  }

  if (pathname === "/api/manuals/upload" && method === "POST") {
    if (IS_VERCEL) {
      return sendJson(res, 400, { error: "On Vercel, upload large PDFs directly via /api/blob/upload-token + /api/manuals/register." });
    }
    const cls = Number(req.headers["x-class"]);
    const rawTerm = req.headers["x-term-key"] ? decodeURIComponent(req.headers["x-term-key"]) : "";
    const termKey = rawTerm === "" ? null : (/^\d+$/.test(rawTerm) ? Number(rawTerm) : rawTerm);
    const chapterId = req.headers["x-chapter-id"] ? decodeURIComponent(req.headers["x-chapter-id"]) : null;
    const rawFileName = decodeURIComponent(req.headers["x-file-name"] || "manual.pdf");
    const title = decodeURIComponent(req.headers["x-title"] || "").trim() || path.basename(rawFileName, path.extname(rawFileName)).replace(/[_-]+/g, " ");
    const replaceManualId = req.headers["x-replace-manual-id"] ? decodeURIComponent(req.headers["x-replace-manual-id"]) : "";
    const status = req.headers["x-status"] === "published" ? "published" : "draft";

    const data = await loadContentAsync();
    if (!data.classes.some(c => Number(c.cls) === cls)) return sendJson(res, 404, { error: "Target class not found." });

    const folderParts = [`Class_${cls}`];
    if (termKey !== null && termKey !== undefined) {
      folderParts.push(termKey === "full" ? "Full_Syllabus" : `Term_${sanitizeSlug(termKey)}`);
    }
    const baseName = sanitizeSlug(path.basename(rawFileName, ".pdf"), "manual");
    const uniqueName = `${baseName}_${Date.now().toString(36)}.pdf`;
    const destPath = safeResolveInside(MANUALS_ROOT, path.join(...folderParts, uniqueName));
    if (!destPath) return sendJson(res, 400, { error: "Invalid upload path." });

    let uploadRes;
    try {
      uploadRes = await streamRawUploadToFile(req, destPath, {
        maxBytes: GITHUB_SAFE_LIMIT,
        allowedExts: [".pdf"],
        requirePdfHeader: true
      });
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { error: err.message });
    }

    const relUrl = toProjectRel(destPath);
    let savedManual;
    if (replaceManualId) {
      const existing = data.manuals.find(m => m.id === replaceManualId);
      if (!existing) return sendJson(res, 404, { error: "Manual to replace not found." });
      const oldUrl = existing.url;
      existing.title = title;
      existing.url = relUrl;
      existing.cls = cls;
      existing.termKey = termKey;
      existing.chapterId = chapterId || null;
      existing.sizeBytes = uploadRes.sizeBytes;
      existing.status = status;
      existing.uploadedAt = new Date().toISOString();
      savedManual = existing;
      if (oldUrl && oldUrl !== relUrl && cleanManualRefCount(data, oldUrl) === 0) await tryDeleteManagedAssetAsync(MANUALS_ROOT, oldUrl);
    } else {
      const dup = data.manuals.find(m =>
        Number(m.cls) === cls &&
        String(m.chapterId || "") === String(chapterId || "") &&
        String(m.url || "").trim().toLowerCase() === cleanUrl.toLowerCase()
      );
      if (dup) {
        return sendJson(res, 200, { item: dup, duplicatePrevented: true, content: data, stats: computeStats(data) });
      }
      const nextOrder = data.manuals.filter(m => Number(m.cls) === cls).reduce((m, x) => Math.max(m, Number(x.order || 0)), 0) + 1;
      savedManual = {
        id: slugId("man"),
        title,
        url: relUrl,
        cls,
        termKey,
        chapterId: chapterId || null,
        sizeBytes: uploadRes.sizeBytes,
        order: nextOrder,
        status,
        uploadedAt: new Date().toISOString()
      };
      data.manuals.push(savedManual);
    }

    await saveContentAsync(data);
    return sendJson(res, 201, { item: savedManual, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/manuals/") && method === "PUT") {
    const id = decodeURIComponent(pathname.slice("/api/manuals/".length));
    const body = await readJsonBody(req);
    const data = await loadContentAsync();
    const m = data.manuals.find(x => x.id === id);
    if (!m) return sendJson(res, 404, { error: "Manual not found." });

    if (body.title !== undefined) {
      const t = String(body.title || "").trim();
      if (!t) return sendJson(res, 400, { error: "Manual title cannot be empty." });
      m.title = t;
    }
    if (body.cls !== undefined) m.cls = Number(body.cls);
    if (body.termKey !== undefined) {
      m.termKey = (body.termKey === null || body.termKey === "") ? null : (/^\d+$/.test(String(body.termKey)) ? Number(body.termKey) : String(body.termKey));
    }
    if (body.chapterId !== undefined) m.chapterId = body.chapterId || null;
    if (body.order !== undefined) m.order = Number(body.order) || m.order;
    if (body.status === "draft" || body.status === "published") m.status = body.status;

    await saveContentAsync(data);
    return sendJson(res, 200, { item: m, content: data, stats: computeStats(data) });
  }

  if (pathname.startsWith("/api/manuals/") && method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/manuals/".length));
    const data = await loadContentAsync();
    const idx = data.manuals.findIndex(x => x.id === id);
    if (idx === -1) return sendJson(res, 404, { error: "Manual not found." });
    const removed = data.manuals.splice(idx, 1)[0];
    await saveContentAsync(data);
    if (removed.url && cleanManualRefCount(data, removed.url) === 0) await tryDeleteManagedAssetAsync(MANUALS_ROOT, removed.url);
    return sendJson(res, 200, { ok: true, content: data, stats: computeStats(data) });
  }

  /* ---- Publish & Git/GitHub API/Vercel Workflow ---- */
  if (pathname === "/api/publish/config" && method === "GET") {
    const repoMeta = await getRepoMeta();
    return sendJson(res, 200, { ...(await getSafeDeployConfigAsync()), repo: repoMeta });
  }

  if (pathname === "/api/publish/config" && method === "POST") {
    const body = await readJsonBody(req);
    const updates = {};
    const cloudUpdates = {};
    if (body.liveUrl !== undefined) {
      const cleaned = body.liveUrl ? normalizeHttpUrl(body.liveUrl) : "";
      if (body.liveUrl && !cleaned) return sendJson(res, 400, { error: "Please enter a valid http:// or https:// production URL." });
      updates.MEDHA_LIVE_URL = cleaned;
      cloudUpdates.liveUrl = cleaned;
    }
    if (body.vercelProjectId !== undefined) {
      const cleanedProj = String(body.vercelProjectId || "").replace(/[\r\n]/g, "").trim();
      if (cleanedProj && !/^[A-Za-z0-9_-]{3,80}$/.test(cleanedProj)) {
        return sendJson(res, 400, { error: "Invalid Student Project ID format (expected prj_...)." });
      }
      updates.MEDHA_STUDENT_PROJECT_ID = cleanedProj;
      cloudUpdates.vercelProjectId = cleanedProj;
    }
    if (body.vercelTeamId !== undefined) {
      const cleanedTeam = String(body.vercelTeamId || "").replace(/[\r\n]/g, "").trim();
      if (cleanedTeam && !/^[A-Za-z0-9_-]{3,80}$/.test(cleanedTeam)) {
        return sendJson(res, 400, { error: "Invalid Vercel Team ID format (expected team_...)." });
      }
      updates.MEDHA_VERCEL_TEAM_ID = cleanedTeam;
      cloudUpdates.vercelTeamId = cleanedTeam;
    }
    if (body.vercelToken !== undefined && String(body.vercelToken).trim() !== "") {
      if (!IS_VERCEL) updates.MEDHA_VERCEL_TOKEN = String(body.vercelToken).replace(/[\r\n]/g, "").trim();
    }
    if (IS_VERCEL) {
      const existing = (await cloudGetJson("medha:cms:deploy_config", "cms/deploy-config.json")) || {};
      await cloudSetJson("medha:cms:deploy_config", "cms/deploy-config.json", Object.assign({}, existing, cloudUpdates));
    } else {
      saveEnvUpdates(updates);
    }
    const repoMeta = await getRepoMeta();
    return sendJson(res, 200, { ok: true, ...(await getSafeDeployConfigAsync()), repo: repoMeta });
  }

  if (pathname === "/api/publish/status" && method === "GET") {
    const data = await loadContentAsync();
    const repoMeta = await getRepoMeta();
    let gitStatus = "";
    if (!IS_VERCEL && repoMeta.available) {
      try { gitStatus = await runGit(["status", "--short", "data", "manuals", "src", "script.js", "vercel.json"]); } catch {}
    }
    return sendJson(res, 200, {
      publishedAt: data.publishedAt,
      updatedAt: data.updatedAt,
      hasUnpublishedChanges: Boolean(data.hasUnpublishedChanges),
      draftItems: collectDraftItems(data),
      mediaCheck: scanLargeMediaFiles(data),
      migration: githubMedia.computeMigrationStats(data),
      publishLog: (data.publishLog || []).slice(0, 10),
      deployConfig: await getSafeDeployConfigAsync(),
      capabilities: getCapabilities(),
      git: {
        available: repoMeta.available,
        mode: repoMeta.mode,
        branch: repoMeta.branch,
        githubRepoUrl: repoMeta.githubRepoUrl,
        status: gitStatus
      }
    });
  }

  if (pathname === "/api/publish/start" && method === "POST") {
    const body = await readJsonBody(req);
    const commitMessage = String(body.commitMessage || "").trim();
    const commitAndPush = body.commitAndPush !== false;
    const jobId = slugId("job");
    const job = {
      id: jobId,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      finished: false,
      overallStatus: "running",
      commitSha: "",
      shortSha: "",
      commitUrl: "",
      deploymentId: "",
      deploymentUrl: "",
      inspectorUrl: "",
      productionUrl: "",
      gitOutput: "",
      error: "",
      stages: [
        { key: "save", label: "Saving content", status: "pending", detail: "" },
        { key: "commit", label: "Committing changes", status: "pending", detail: "" },
        { key: "push", label: "Pushing to GitHub", status: "pending", detail: "" },
        { key: "triggered", label: "Vercel deployment triggered", status: "pending", detail: "" },
        { key: "building", label: "Vercel building", status: "pending", detail: "" },
        { key: "ready", label: "Deployment ready", status: "pending", detail: "" },
        { key: "verified", label: "Live website verified", status: "pending", detail: "" }
      ]
    };

    if (!IS_VERCEL) {
      publishJobs.set(jobId, job);
      if (publishJobs.size > 20) publishJobs.delete(publishJobs.keys().next().value);
      setImmediate(() => { runPublishJobLocal(job, { commitMessage, commitAndPush }); });
      return sendJson(res, 202, { jobId, job });
    }

    // Vercel Serverless Mode: Stage/transfer pending media blobs into main GitHub repo & commit atomically
    try {
      setStage(job, "save", "running", "Validating drafts and pending media replacements...");
      const data = await loadContentAsync();
      const mediaCheck = scanLargeMediaFiles(data);
      if (commitAndPush && mediaCheck.blockers.length) {
        throw new Error("Media exceeds GitHub's 100 MiB file limit: " + mediaCheck.blockers.map(b => b.path).join(", "));
      }

      if (!commitAndPush) {
        const { promoted, now } = await promoteAllDraftsAsync(data, { summary: commitMessage, markGitPushed: false, applyStaged: true });
        job.publishedAt = now;
        setStage(job, "save", "done", `Promoted ${promoted} item(s).`);
        setStage(job, "commit", "skipped", "Saved to private staging only.");
        job.finished = true;
        job.overallStatus = "success";
        await cloudSetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`, job);
        return sendJson(res, 202, { jobId, job });
      }

      job.commitMessage = commitMessage;
      const pendingTransfers = collectPendingStagedTransfers(data);
      if (pendingTransfers.length > 0) {
        job.pendingTransfers = pendingTransfers;
        job.githubCommitted = false;
        setStage(job, "save", "done", `Prepared ${pendingTransfers.length} staged media file(s) for GitHub publishing.`);
        setStage(job, "commit", "running", `Transferring ${pendingTransfers.length} verified media file(s) to GitHub...`);
        await processVercelMediaTransferAndCommit(job);
        await cloudSetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`, job);
        return sendJson(res, 202, { jobId, job });
      }

      const { promoted, now, verifyMediaPaths } = await promoteAllDraftsAsync(data, {
        summary: commitMessage,
        markGitPushed: commitAndPush,
        applyStaged: true
      });
      job.publishedAt = now;
      job.verifyMediaPaths = verifyMediaPaths;
      setStage(job, "save", "done", `Promoted ${promoted} draft item(s).`);

      setStage(job, "commit", "running", "Committing data/content.json via GitHub API...");
      const msg = commitMessage || `MEDHA Content Update (${now.slice(0, 10)})`;
      const ghCommit = await githubCommitFile("data/content.json", JSON.stringify(data, null, 2) + "\n", msg);
      job.commitSha = ghCommit.commitSha;
      job.shortSha = ghCommit.commitSha.slice(0, 7);
      job.commitUrl = ghCommit.commitUrl;
      job.githubCommitted = true;
      setStage(job, "commit", "done", `Committed data/content.json as ${job.shortSha}.`);
      setStage(job, "push", "done", `Pushed to GitHub (${getGithubApiConfig().branch}).`);
      setStage(job, "triggered", "running", "Waiting for Vercel student deployment...");

      await cloudSetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`, job);
      return sendJson(res, 202, { jobId, job });
    } catch (err) {
      const active = job.stages.find(s => s.status === "running");
      if (active) { active.status = "error"; active.detail = err.message; }
      job.overallStatus = "error";
      job.error = err.message;
      job.finished = true;
      try { await cloudSetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`, job); } catch {}
      return sendJson(res, 202, { jobId, job });
    }
  }

  if (pathname.startsWith("/api/publish/job/") && method === "GET") {
    const jobId = decodeURIComponent(pathname.slice("/api/publish/job/".length));
    if (!IS_VERCEL) {
      const job = publishJobs.get(jobId);
      if (!job) return sendJson(res, 404, { error: "Publish job not found." });
      return sendJson(res, 200, { job });
    }
    const job = await cloudGetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`);
    if (!job) return sendJson(res, 404, { error: "Publish job not found." });
    if (!job.finished) {
      await advanceVercelPublishJob(job);
      await cloudSetJson(`medha:cms:job:${jobId}`, `cms/jobs/${jobId}.json`, job);
    }
    return sendJson(res, 200, { job });
  }

  if (pathname === "/api/publish" && method === "POST") {
    const body = await readJsonBody(req);
    const commitAndPush = Boolean(body.commitAndPush);
    const customMsg = String(body.commitMessage || "").trim();

    const data = await loadContentAsync();
    const mediaCheck = scanLargeMediaFiles(data);
    if (commitAndPush && mediaCheck.blockers.length) {
      return sendJson(res, 413, {
        error: "One or more local media files exceed GitHub's 100 MB limit (95 MB safe cap).",
        blockers: mediaCheck.blockers
      });
    }

    const { promoted, now, logEntry } = await promoteAllDraftsAsync(data, {
      summary: customMsg,
      markGitPushed: commitAndPush
    });

    let gitOutput = "";
    let commitSha = "";
    if (commitAndPush) {
      try {
        if (IS_VERCEL) {
          const msg = customMsg || `MEDHA Content Update (${now.slice(0, 10)})`;
          const ghCommit = await githubCommitFile("data/content.json", JSON.stringify(data, null, 2) + "\n", msg);
          commitSha = ghCommit.commitSha;
          gitOutput = `Committed via GitHub API: ${ghCommit.commitSha}`;
        } else {
          const repoMeta = await getRepoMeta();
          const stagedFiles = await stageSafePublishFiles();
          if (stagedFiles.length) {
            const msg = customMsg || `MEDHA Content Update (${now.slice(0, 10)})`;
            gitOutput += await runGit(["commit", "-m", msg]) + "\n";
            commitSha = await runGit(["rev-parse", "HEAD"]);
            gitOutput += await runGit(["push", "origin", repoMeta.branch]) + "\n";
          } else {
            commitSha = await runGit(["rev-parse", "HEAD"]);
            gitOutput = "No staged changes in content files to commit.";
          }
        }
      } catch (err) {
        logEntry.gitPushed = false;
        await saveContentAsync(data, false);
        return sendJson(res, 500, {
          error: `Content saved, but GitHub push failed: ${err.message}`,
          content: data,
          stats: computeStats(data),
          gitOutput
        });
      }
    }

    return sendJson(res, 200, {
      ok: true,
      promoted,
      commitSha,
      logEntry,
      gitOutput: gitOutput.trim(),
      content: data,
      stats: computeStats(data)
    });
  }

  /* ---- Self-Hosted Internal Analytics Reporting & Diagnostics (Admin Authenticated) ---- */
  if (method === "GET" && pathname === "/api/analytics/diagnostics") {
    try {
      const diag = await analyticsStore.getAnalyticsDiagnostics();
      const verifyStudent = parsedUrl.searchParams.get("verifyStudent") !== "0";
      const cfg = await getSafeDeployConfigAsync();
      let aggregationOk = false;
      let aggregationError = null;
      if (diag.storageConnected) {
        try {
          await analyticsStore.buildAnalyticsReport({ range: "today", content: await loadContentAsync() });
          aggregationOk = true;
        } catch (aggErr) {
          aggregationError = (aggErr && aggErr.message) || "Failed to read/aggregate analytics events.";
        }
      }

      let studentCheck = { checked: false, ok: null, state: "not_checked", detail: "Student URL not configured." };
      if (verifyStudent && cfg.liveUrl) {
        const probe = await fetchJsonSafe(`${cfg.liveUrl}/api/analytics/health`);
        if (probe.ok && probe.json && probe.json.ok) {
          studentCheck = {
            checked: true,
            ok: true,
            state: "healthy",
            storageMode: probe.json.storage && probe.json.storage.mode,
            catalogChapters: probe.json.catalogChapters || 0,
            detail: `Student /api/analytics/health OK (${probe.json.catalogChapters || 0} chapters).`
          };
        } else {
          studentCheck = {
            checked: true,
            ok: false,
            state: "error",
            status: probe.status || 0,
            detail: (probe.json && probe.json.error) || `Student /api/analytics/health returned HTTP ${probe.status || "error"}`
          };
        }
      } else if (verifyStudent && !IS_VERCEL) {
        const localContent = await loadContentAsync();
        studentCheck = {
          checked: true,
          ok: diag.storageConnected,
          state: diag.storageConnected ? "healthy" : "error",
          catalogChapters: (localContent.chapters || []).length,
          detail: "Shared local server tracking active."
        };
      }

      let diagnosticState = "storage_unavailable";
      let diagnosticLabel = "Storage unavailable.";
      if (!diag.storage.persistent) {
        diagnosticState = "invalid_config";
        diagnosticLabel = diag.storage.error || "Storage configuration missing.";
      } else if (!diag.storageConnected) {
        const dCode = diag.diagnosticCode || "";
        if (dCode === "auth_failed") {
          diagnosticState = "auth_failed";
          diagnosticLabel = diag.error || "GitHub analytics authentication failed.";
        } else if (dCode === "rate_limited") {
          diagnosticState = "rate_limited";
          diagnosticLabel = diag.error || "GitHub analytics API rate limited.";
        } else if (dCode === "config_missing") {
          diagnosticState = "invalid_config";
          diagnosticLabel = diag.error || "Storage configuration missing.";
        } else {
          diagnosticState = "storage_failure";
          diagnosticLabel = diag.error || "Analytics storage connection unavailable.";
        }
      } else if (!aggregationOk) {
        const isRate = /rate limit|429/i.test(aggregationError || "");
        const isAuth = /authentication|bad credentials|401/i.test(aggregationError || "");
        const isBlobQuota = /403|blocked|suspend|quota/i.test(aggregationError || "") && diag.storage.mode === "vercel-blob";
        diagnosticState = isRate ? "rate_limited" : isAuth ? "auth_failed" : isBlobQuota ? "blob_quota_restricted" : "storage_failure";
        diagnosticLabel = aggregationError || "Analytics read or aggregation failure.";
      } else if (studentCheck.checked && !studentCheck.ok) {
        diagnosticState = "student_api_failure";
        diagnosticLabel = studentCheck.detail || "Student tracking API synchronization check failed.";
      } else if (IS_VERCEL && !cfg.liveUrl && diag.totalStoredEvents === 0) {
        diagnosticState = "sync_pending";
        diagnosticLabel = "Storage connected, waiting for Student LIVE_URL verification or first events.";
      } else if (diag.totalStoredEvents > 0) {
        diagnosticState = "connected_receiving";
        diagnosticLabel = "Connected and receiving batched analytics events.";
      } else {
        diagnosticState = "connected_empty";
        diagnosticLabel = "Connected to analytics repository; no recent events recorded yet.";
      }

      return sendJson(res, 200, {
        ...diag,
        aggregationOk,
        aggregationError,
        studentCheck,
        diagnosticState,
        diagnosticLabel
      });
    } catch (err) {
      return sendJson(res, 500, {
        diagnosticState: "storage_failure",
        diagnosticLabel: err.message || "Diagnostics check failed.",
        storageConnected: false,
        error: err.message
      });
    }
  }

  if (method === "GET" && ["/api/analytics/summary", "/api/analytics/classes", "/api/analytics/chapters", "/api/analytics/videos", "/api/analytics/manuals"].includes(pathname)) {
    try {
      const range = parsedUrl.searchParams.get("range") || "30d";
      const cls = parsedUrl.searchParams.get("cls") || "all";
      const term = parsedUrl.searchParams.get("term") || "all";
      const chapter = parsedUrl.searchParams.get("chapter") || "all";
      const level = parsedUrl.searchParams.get("level") || "all";
      const language = parsedUrl.searchParams.get("language") || "all";
      const forceRefresh = parsedUrl.searchParams.get("refresh") === "1";

      const report = await analyticsStore.buildAnalyticsReport({
        range,
        cls,
        term,
        chapter,
        level,
        language,
        forceRefresh,
        content: await loadContentAsync()
      });

      if (pathname === "/api/analytics/classes") {
        return sendJson(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, updatedAt: report.updatedAt, cacheMeta: report.cacheMeta, storage: report.storage, classes: report.classes });
      }
      if (pathname === "/api/analytics/chapters") {
        return sendJson(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, updatedAt: report.updatedAt, cacheMeta: report.cacheMeta, storage: report.storage, chapters: report.chapters });
      }
      if (pathname === "/api/analytics/videos") {
        return sendJson(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, updatedAt: report.updatedAt, cacheMeta: report.cacheMeta, storage: report.storage, videos: report.videos, difficulty: report.difficulty, languages: report.languages });
      }
      if (pathname === "/api/analytics/manuals") {
        return sendJson(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, updatedAt: report.updatedAt, cacheMeta: report.cacheMeta, storage: report.storage, manuals: report.manuals, difficulty: report.difficulty, languages: report.languages });
      }
      return sendJson(res, 200, report);
    } catch (err) {
      const msg = (err && err.message) || "Failed to generate analytics report.";
      const eCode = (err && err.code) || "";
      const isExpectedStorageUnavailable = ["config_missing", "auth_failed", "rate_limited", "storage_unavailable", "blob_store_blocked"].includes(eCode) ||
        [401, 403, 429, 503].includes(Number(err && err.status)) ||
        /403|blocked|suspend|quota|rate limit|authentication|not configured/i.test(msg);
      if (isExpectedStorageUnavailable) {
        const range = parsedUrl.searchParams.get("range") || "30d";
        return sendJson(res, 200, {
          unavailable: true,
          unavailableCode: eCode || "storage_unavailable",
          unavailableReason: msg,
          retryAfterSec: (err && err.retryAfterSec) || null,
          range,
          timezone: "Asia/Kolkata",
          updatedAt: new Date().toISOString(),
          storage: analyticsStore.getStorageStatus(),
          classes: [],
          terms: [],
          chapters: [],
          videos: [],
          difficulty: {},
          languages: {}
        });
      }
      return sendJson(res, err.status || 500, { error: msg });
    }
  }

  return sendJson(res, 404, { error: "API endpoint not found." });
}

module.exports = {
  handleApi,
  readContent,
  saveContent,
  loadContentAsync,
  saveContentAsync,
  DATA_FILE,
  ADMIN_DIR,
  PROJECT_ROOT,
  analyticsStore,
  safeResolveInside,
  setCloudDraftStoreForTest: map => { customCloudDraftStore = map; }
};
