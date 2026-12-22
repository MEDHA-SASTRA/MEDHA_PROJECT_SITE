"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const githubAnalytics = require("./github-analytics");

// Works identically whether mounted at <repo>/lib or <repo>/admin/lib
const ROOT_DIR = fs.existsSync(path.resolve(__dirname, "..", "..", "data"))
  ? path.resolve(__dirname, "..", "..")
  : path.resolve(__dirname, "..");
const DEFAULT_CONTENT_FILE = path.join(ROOT_DIR, "data", "content.json");
const DEFAULT_ANALYTICS_FILE = path.join(ROOT_DIR, "data", "analytics.json");

// Asia/Kolkata (IST) is strictly UTC+05:30 with no daylight saving shifts
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const TIMEZONE_NAME = "Asia/Kolkata";

function sanitizeSlug(str) {
  return String(str || "video")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function istDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function addIstDays(istDateStr, deltaDays) {
  const [y, m, d] = String(istDateStr).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + Number(deltaDays || 0)));
  return dt.toISOString().slice(0, 10);
}

function resolveRangeDates(rangePreset, now = new Date()) {
  const r = String(rangePreset || "30d").trim().toLowerCase();
  const end = istDateKey(now);
  if (r === "today") {
    return { range: "today", startDate: end, endDate: end, timezone: TIMEZONE_NAME };
  }
  if (r === "7d") {
    return { range: "7d", startDate: addIstDays(end, -6), endDate: end, timezone: TIMEZONE_NAME };
  }
  if (r === "30d") {
    return { range: "30d", startDate: addIstDays(end, -29), endDate: end, timezone: TIMEZONE_NAME };
  }
  return { range: "all", startDate: null, endDate: null, timezone: TIMEZONE_NAME };
}

function getAnalyticsFilePath() {
  return process.env.ANALYTICS_FILE ? path.resolve(process.env.ANALYTICS_FILE) : DEFAULT_ANALYTICS_FILE;
}

function getContentFilePath() {
  return process.env.CONTENT_FILE ? path.resolve(process.env.CONTENT_FILE) : DEFAULT_CONTENT_FILE;
}

function getRedisConfig() {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim().replace(/\/+$/, "");
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "").trim();
  return { enabled: Boolean(url && token), url, token };
}

function parseBlobStoreId(token) {
  const parts = String(token || "").split("_");
  return parts[3] || "";
}

function getBlobConfig() {
  const token = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  const apiBase = String(process.env.VERCEL_BLOB_API_URL || "https://vercel.com/api/blob").trim().replace(/\/+$/, "");
  const storeId = parseBlobStoreId(token);
  return { enabled: Boolean(token), token, apiBase, storeId, access: "private", apiVersion: "13" };
}

function isVercelRuntime() {
  return process.env.VERCEL === "1" || process.env.VERCEL === "true";
}

function getStorageStatus() {
  const gh = githubAnalytics.getAnalyticsRepoConfig();
  if (gh.enabled) {
    return {
      mode: "github-analytics",
      persistent: true,
      ownerRepo: gh.ownerRepo,
      branch: gh.branch,
      label: `Private GitHub Repository (${gh.ownerRepo})`
    };
  }
  if (gh.configured || gh.sameAsMain) {
    return {
      mode: "unconfigured-vercel",
      persistent: false,
      code: "config_missing",
      label: "Storage Configuration Missing",
      error: gh.sameAsMain
        ? "GITHUB_ANALYTICS_REPO cannot match GITHUB_REPO. Configure a separate private GitHub repository for analytics."
        : "Private GitHub analytics storage is incomplete. Set GITHUB_ANALYTICS_REPO, GITHUB_ANALYTICS_BRANCH, and GITHUB_ANALYTICS_TOKEN."
    };
  }
  const redis = getRedisConfig();
  if (redis.enabled) {
    return { mode: "upstash-redis", persistent: true, label: "Upstash Redis / Vercel KV (Persistent)" };
  }
  const blob = getBlobConfig();
  if (process.env.MEDHA_ALLOW_LEGACY_BLOB_ANALYTICS === "1" && blob.enabled) {
    return { mode: "vercel-blob", persistent: true, label: "Private Vercel Blob Storage (Legacy Opt-In)" };
  }
  if (isVercelRuntime()) {
    return {
      mode: "unconfigured-vercel",
      persistent: false,
      code: "config_missing",
      label: "Storage Configuration Missing",
      error: "Configure GITHUB_ANALYTICS_REPO, GITHUB_ANALYTICS_BRANCH, and GITHUB_ANALYTICS_TOKEN in Vercel Environment Variables."
    };
  }
  return { mode: "local-json", persistent: true, label: `Local JSON (${path.relative(ROOT_DIR, getAnalyticsFilePath()).replace(/\\/g, "/")})` };
}

function readContentSafe(contentOverride) {
  if (contentOverride && typeof contentOverride === "object") return contentOverride;
  const fp = getContentFilePath();
  if (!fs.existsSync(fp)) return { classes: [], terms: [], chapters: [], manuals: [] };
  return JSON.parse(fs.readFileSync(fp, "utf8"));
}

function normalizeVideoLanguage(lang, fallback = "en") {
  const raw = String(lang || "").trim().toLowerCase();
  if (raw === "ta" || raw === "tamil") return "ta";
  if (raw === "en" || raw === "english") return "en";
  if (raw === "unspecified") return "unspecified";
  return fallback;
}

function buildCatalogIndex(content) {
  const data = content || { classes: [], terms: [], chapters: [] };
  const classes = new Map();
  (data.classes || []).forEach(c => {
    const cls = Number(c.cls);
    classes.set(cls, {
      cls,
      id: c.id || `class-${cls}`,
      name: c.name || `Class ${cls}`,
      order: Number(c.order || cls)
    });
  });

  const terms = new Map();
  const termById = new Map();
  (data.terms || []).forEach(t => {
    const cls = Number(t.cls);
    const termKey = String(t.termKey);
    const termId = t.id || `class-${cls}-term-${termKey}`;
    const entry = { cls, termKey, termId, label: t.label || `Term ${termKey}`, order: Number(t.order || 0) };
    terms.set(`${cls}::${termKey}`, entry);
    termById.set(termId, entry);
  });

  const chapters = new Map();
  const videos = new Map();
  const manuals = new Map();
  (data.chapters || []).forEach(ch => {
    const cls = Number(ch.cls);
    const termKey = ch.termKey === null || ch.termKey === undefined ? "direct" : String(ch.termKey);
    const termEntry = terms.get(`${cls}::${termKey}`);
    const termId = termEntry ? termEntry.termId : (termKey === "direct" ? "direct" : `class-${cls}-term-${termKey}`);
    const termLabel = termEntry ? termEntry.label : (termKey === "full" ? "Full Syllabus" : (termKey === "direct" ? "Direct" : `Term ${termKey}`));
    const classEntry = classes.get(cls);
    const chObj = {
      id: ch.id,
      cls,
      className: classEntry ? classEntry.name : `Class ${cls}`,
      termKey,
      termId,
      termLabel,
      no: Number(ch.no || 0),
      title: ch.title || ch.id,
      order: Number(ch.order ?? ch.no ?? 0)
    };
    chapters.set(ch.id, chObj);

    ["low", "medium", "high"].forEach(lv => {
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        const videoId = v.id || `${ch.id}-${lv}-${sanitizeSlug(v.title)}`;
        videos.set(videoId, {
          videoId,
          title: v.title || videoId,
          cls,
          className: chObj.className,
          termKey,
          termId,
          termLabel,
          chapterId: ch.id,
          chapterNo: chObj.no,
          chapterTitle: chObj.title,
          level: lv,
          language: normalizeVideoLanguage(v.language, "en"),
          url: v.url || ""
        });
      });

      ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
        const manualId = m.id || `${ch.id}-${lv}-man-${sanitizeSlug(m.title)}`;
        manuals.set(manualId, {
          manualId,
          title: m.title || manualId,
          cls,
          className: chObj.className,
          termKey,
          termId,
          termLabel,
          chapterId: ch.id,
          chapterNo: chObj.no,
          chapterTitle: chObj.title,
          level: lv,
          language: normalizeVideoLanguage(m.language, "en"),
          url: m.url || ""
        });
      });
    });
  });

  (data.manuals || []).forEach(m => {
    if (!m || !m.id || manuals.has(m.id)) return;
    const cls = Number(m.cls || 0);
    const termKey = m.termKey === null || m.termKey === undefined ? "direct" : String(m.termKey);
    const termEntry = terms.get(`${cls}::${termKey}`);
    const chEntry = m.chapterId ? chapters.get(m.chapterId) : null;
    const classEntry = classes.get(cls);
    manuals.set(m.id, {
      manualId: m.id,
      title: m.title || m.id,
      cls,
      className: classEntry ? classEntry.name : `Class ${cls}`,
      termKey,
      termId: termEntry ? termEntry.termId : (termKey === "direct" ? "direct" : `class-${cls}-term-${termKey}`),
      termLabel: termEntry ? termEntry.label : (termKey === "full" ? "Full Syllabus" : (termKey === "direct" ? "Direct" : `Term ${termKey}`)),
      chapterId: m.chapterId || null,
      chapterNo: chEntry ? chEntry.no : 0,
      chapterTitle: chEntry ? chEntry.title : "",
      level: m.difficultyLevel || "low",
      language: normalizeVideoLanguage(m.language, "en"),
      url: m.url || ""
    });
  });

  return { classes, terms, termById, chapters, videos, manuals };
}

/* ---- Bounded Deduplication, Session Watch-Cap & Rate Limiter ---- */
const seenEvents = new Map();
const sessionWatchTotals = new Map();
const rateBuckets = new Map();

const MAX_SEEN_SIZE = 10000;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BATCH_SECONDS = 1800;
const MAX_SESSION_SECONDS = 14400;
const REPORT_CACHE_TTL_MS = 5 * 60 * 1000;
const reportDaysCache = new Map();

function checkRateLimit(ip, maxPerMinute = 150) {
  const key = String(ip || "unknown");
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + 60000 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= maxPerMinute;
}

function markSeenLocal(key) {
  if (!key) return false;
  const now = Date.now();
  if (seenEvents.size >= MAX_SEEN_SIZE) {
    for (const [k, exp] of seenEvents.entries()) {
      if (exp <= now || seenEvents.size >= MAX_SEEN_SIZE) {
        seenEvents.delete(k);
      }
      if (seenEvents.size < MAX_SEEN_SIZE * 0.8) break;
    }
  }
  const prev = seenEvents.get(key);
  if (prev && prev > now) return true;
  seenEvents.set(key, now + EVENT_TTL_MS);
  return false;
}

function clampSessionWatch(sessionId, deltaSec) {
  const now = Date.now();
  if (sessionWatchTotals.size > 5000) {
    for (const [k, v] of sessionWatchTotals.entries()) {
      if (v.exp <= now) sessionWatchTotals.delete(k);
    }
  }
  let entry = sessionWatchTotals.get(sessionId);
  if (!entry || entry.exp <= now) {
    entry = { sec: 0, exp: now + EVENT_TTL_MS };
    sessionWatchTotals.set(sessionId, entry);
  }
  const remaining = Math.max(0, MAX_SESSION_SECONDS - entry.sec);
  const allowed = Math.min(deltaSec, remaining);
  entry.sec += allowed;
  return Number(allowed.toFixed(1));
}

function hashVisitorId(rawId) {
  const clean = String(rawId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(clean)) return "";
  return "v_" + crypto.createHash("sha256").update(`medha-anon-salt::${clean}`).digest("hex").slice(0, 16);
}

/* ---- Local File Storage (Serialized Mutex + Atomic Write) ---- */
let fileWriteQueue = Promise.resolve();
let customRedisTransport = null;
let customBlobTransport = null;

function emptyStore() {
  return { version: 1, updatedAt: new Date().toISOString(), days: {} };
}

function ensureDayBucket(store, day) {
  if (!store.days[day]) {
    store.days[day] = githubAnalytics.createEmptyDayBucket(day);
  } else {
    store.days[day] = githubAnalytics.normalizeDayBucket(day, store.days[day]);
  }
  return store.days[day];
}

function readLocalStoreSync() {
  const fp = getAnalyticsFilePath();
  if (!fs.existsSync(fp)) return emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof parsed.days !== "object") return emptyStore();
    return parsed;
  } catch {
    return emptyStore();
  }
}

function writeLocalStoreSync(store) {
  const fp = getAnalyticsFilePath();
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  store.updatedAt = new Date().toISOString();
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

function mutateLocalStore(mutator) {
  const task = fileWriteQueue.then(() => {
    const store = readLocalStoreSync();
    mutator(store);
    writeLocalStoreSync(store);
    return store;
  });
  fileWriteQueue = task.catch(() => {});
  return task;
}

function getBlobSdk() {
  if (process.env.VERCEL_BLOB_API_URL || process.env.MEDHA_FORCE_FETCH_BLOB === "1") return null;
  try {
    return require("@vercel/blob");
  } catch {
    return null;
  }
}

/* ---- Private Vercel Blob Storage Adapter ---- */
async function blobFetch(op, opts = {}) {
  if (typeof customBlobTransport === "function") {
    return await customBlobTransport(op, opts);
  }
  const cfg = getBlobConfig();
  if (!cfg.enabled) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");

  const sdk = getBlobSdk();
  if (sdk && !opts.head) {
    if (op === "put") {
      const pathname = String(opts.pathname || "").replace(/^\/+/, "");
      const access = opts.access || "private";
      if (access !== "private") {
        throw new Error('MEDHA Private Blob Store requires access: "private".');
      }
      const bodyVal = (typeof opts.body === "string" || Buffer.isBuffer(opts.body))
        ? opts.body
        : JSON.stringify(opts.body);
      try {
        const result = await sdk.put(pathname, bodyVal, {
          token: cfg.token,
          access: "private",
          addRandomSuffix: Boolean(opts.addRandomSuffix),
          allowOverwrite: Boolean(opts.allowOverwrite),
          contentType: opts.contentType || "application/json"
        });
        return { ok: true, status: 200, json: result, text: JSON.stringify(result) };
      } catch (err) {
        const msg = (err && err.message) || "Vercel Blob SDK put failed";
        if (/already exists|overwrite|precondition/i.test(msg)) {
          return { ok: false, status: 409, json: null, text: msg };
        }
        return { ok: false, status: /bad_request|bad request/i.test(msg) ? 400 : 500, json: null, text: msg };
      }
    }

    if (op === "list") {
      try {
        return await sdk.list({
          token: cfg.token,
          prefix: opts.prefix || "",
          limit: Number(opts.limit || 1000),
          cursor: opts.cursor || undefined
        });
      } catch (err) {
        const msg = (err && err.message) || "";
        if (/\b403\b|blocked|suspend|forbidden|quota/i.test(msg)) {
          throw Object.assign(new Error(msg), { status: 403, code: "blob_store_blocked" });
        }
        throw err;
      }
    }

    if (op === "head") {
      let target = String(opts.url || "");
      if (!target && opts.pathname && cfg.storeId) {
        const cleanPath = String(opts.pathname).replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
        target = `https://${cfg.storeId}.private.blob.vercel-storage.com/${cleanPath}`;
      }
      try {
        const meta = await sdk.head(target, { token: cfg.token });
        return meta || null;
      } catch (err) {
        const msg = (err && err.message) || "";
        if (/not found|404|does not exist/i.test(msg)) return null;
        if (/blocked|suspend|403/i.test(msg)) {
          throw Object.assign(new Error(msg), { status: 403, code: "blob_store_blocked" });
        }
        throw err;
      }
    }

    if (op === "get") {
      let target = String(opts.url || "");
      if (!target && opts.pathname) target = String(opts.pathname).replace(/^\/+/, "");
      try {
        const res = await sdk.get(target, {
          token: cfg.token,
          access: "private",
          useCache: opts.useCache !== false,
          headers: opts.range ? { Range: String(opts.range) } : undefined
        });
        if (!res) return null;
        if (opts.raw) {
          return {
            status: res.statusCode || 200,
            headers: res.headers,
            body: res.stream,
            blob: res.blob
          };
        }
        if (!res.stream) return null;
        const text = await new Response(res.stream).text();
        try { return JSON.parse(text); } catch { return null; }
      } catch (err) {
        const msg = (err && err.message) || "";
        if (opts.raw && /\b416\b/.test(msg)) {
          return { status: 416, headers: new Headers({ "accept-ranges": "bytes" }), body: null };
        }
        if (/\b403\b|blocked|suspend/i.test(msg)) {
          throw Object.assign(new Error(msg), { status: 403, code: "blob_store_blocked" });
        }
        throw err;
      }
    }

    if (op === "del") {
      const urls = Array.isArray(opts.urls) ? opts.urls.filter(Boolean) : (opts.url ? [opts.url] : []);
      if (!urls.length) return { ok: true, deleted: 0 };
      await sdk.del(urls, { token: cfg.token });
      return { ok: true, status: 200 };
    }
  }

  if (op === "put") {
    const pathname = String(opts.pathname || "").replace(/^\/+/, "");
    const access = opts.access || "private";
    if (access !== "private") {
      throw new Error('MEDHA Private Blob Store requires access: "private".');
    }
    const qs = new URLSearchParams({ pathname });
    const headers = {
      Authorization: `Bearer ${cfg.token}`,
      "x-api-version": cfg.apiVersion,
      "x-vercel-blob-access": access,
      "x-add-random-suffix": opts.addRandomSuffix ? "1" : "0",
      "x-allow-overwrite": opts.allowOverwrite ? "1" : "0",
      "x-content-type": opts.contentType || "application/json",
      "Content-Type": opts.contentType || "application/json"
    };
    if (cfg.storeId) headers["x-vercel-blob-store-id"] = cfg.storeId;
    const res = await fetch(`${cfg.apiBase}/?${qs.toString()}`, {
      method: "PUT",
      headers,
      body: (typeof opts.body === "string" || Buffer.isBuffer(opts.body)) ? opts.body : JSON.stringify(opts.body)
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { ok: res.ok, status: res.status, json, text };
  }

  if (op === "list") {
    const qs = new URLSearchParams({
      prefix: opts.prefix || "",
      limit: String(opts.limit || 1000)
    });
    if (opts.cursor) qs.set("cursor", opts.cursor);
    const headers = {
      Authorization: `Bearer ${cfg.token}`,
      "x-api-version": cfg.apiVersion
    };
    if (cfg.storeId) headers["x-vercel-blob-store-id"] = cfg.storeId;
    const res = await fetch(`${cfg.apiBase}?${qs.toString()}`, {
      method: "GET",
      headers,
      cache: "no-store"
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json && json.error && json.error.message) || `Vercel Blob list failed (${res.status})`;
      const err = new Error(msg);
      if (res.status === 403) {
        err.status = 403;
        err.code = "blob_store_blocked";
      }
      throw err;
    }
    return json;
  }

  if (op === "head") {
    let fetchUrl = String(opts.url || "");
    if (!fetchUrl && opts.pathname && cfg.storeId) {
      const cleanPath = String(opts.pathname).replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
      fetchUrl = `https://${cfg.storeId}.private.blob.vercel-storage.com/${cleanPath}`;
    }
    const res = await fetch(fetchUrl, {
      method: "HEAD",
      headers: { Authorization: `Bearer ${cfg.token}` },
      cache: "no-store"
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const blocked = res.status === 403 && /blocked|suspend/i.test(txt);
      throw Object.assign(new Error(txt || `Vercel Blob head failed (${res.status})`), {
        status: res.status,
        code: blocked ? "blob_store_blocked" : "blob_head_failed"
      });
    }
    let pathname = "";
    try { pathname = new URL(fetchUrl).pathname.replace(/^\/+/, ""); } catch {}
    return {
      url: fetchUrl,
      pathname,
      size: Number(res.headers.get("content-length") || 0),
      contentType: res.headers.get("content-type") || "application/octet-stream"
    };
  }

  if (op === "get") {
    let fetchUrl = String(opts.url || "");
    if (!fetchUrl && opts.pathname && cfg.storeId) {
      const cleanPath = String(opts.pathname).replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
      fetchUrl = `https://${cfg.storeId}.private.blob.vercel-storage.com/${cleanPath}`;
    }
    if (opts.useCache === false && fetchUrl) {
      try {
        const u = new URL(fetchUrl);
        u.searchParams.set("cache", "0");
        fetchUrl = u.toString();
      } catch {}
    }
    const getHeaders = { Authorization: `Bearer ${cfg.token}` };
    if (opts.range) getHeaders.Range = String(opts.range);
    const res = await fetch(fetchUrl, {
      method: opts.head ? "HEAD" : "GET",
      headers: getHeaders,
      cache: "no-store"
    });
    if (res.status === 404) return null;
    if (opts.raw && res.status === 416) return res;
    if (!res.ok && res.status !== 206) {
      const txt = await res.text().catch(() => "");
      const isBlocked = res.status === 403 && /blocked|suspend|quota|limit/i.test(txt);
      throw Object.assign(new Error(txt || `Vercel Blob read failed (${res.status})`), {
        status: res.status,
        code: isBlocked ? "blob_store_blocked" : "blob_read_failed"
      });
    }
    if (opts.raw) return res;
    return await res.json().catch(() => null);
  }

  if (op === "del") {
    const urls = Array.isArray(opts.urls) ? opts.urls.filter(Boolean) : (opts.url ? [opts.url] : []);
    if (!urls.length) return { ok: true, deleted: 0 };
    const headers = {
      Authorization: `Bearer ${cfg.token}`,
      "x-api-version": cfg.apiVersion,
      "Content-Type": "application/json"
    };
    if (cfg.storeId) headers["x-vercel-blob-store-id"] = cfg.storeId;
    const res = await fetch(`${cfg.apiBase}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ urls })
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Vercel Blob delete failed (${res.status}): ${text || "unknown error"}`);
    }
    return { ok: true, status: res.status };
  }

  throw new Error("Unsupported blob operation");
}

function stableEventBlobSuffix(dedupeKey) {
  if (dedupeKey) {
    return crypto.createHash("sha256").update(dedupeKey).digest("hex").slice(0, 24);
  }
  return `${Date.now().toString(36)}-${crypto.randomBytes(8).toString("hex")}`;
}

async function appendBlobEvent({ day, action, dedupeKey, payload }) {
  const pathname = `analytics/events/${day}/${action}-${stableEventBlobSuffix(dedupeKey)}.json`;
  const res = await blobFetch("put", {
    pathname,
    access: "private",
    allowOverwrite: false,
    contentType: "application/json",
    body: JSON.stringify({ day, action, ts: new Date().toISOString(), ...payload })
  });
  if (!res.ok) {
    if (res.status === 409 || res.status === 412 || /already exists|overwrite/i.test(res.text || "")) {
      return { ok: true, deduplicated: true };
    }
    throw new Error(`Vercel Blob write failed (${res.status}): ${res.text || "unknown error"}`);
  }
  return { ok: true };
}

async function readBlobDaysStore(startDate, endDate) {
  const store = emptyStore();
  let cursor = "";
  const blobsToRead = [];

  do {
    const page = await blobFetch("list", { prefix: "analytics/events/", limit: 1000, cursor });
    const list = Array.isArray(page.blobs) ? page.blobs : [];
    for (const b of list) {
      const m = String(b.pathname || "").match(/^analytics\/events\/(\d{4}-\d{2}-\d{2})\//);
      if (!m) continue;
      const d = m[1];
      if (startDate && d < startDate) continue;
      if (endDate && d > endDate) continue;
      blobsToRead.push(b);
    }
    cursor = page.hasMore ? page.cursor : "";
  } while (cursor);

  const CHUNK = 20;
  let corruptCount = 0;
  for (let i = 0; i < blobsToRead.length; i += CHUNK) {
    const slice = blobsToRead.slice(i, i + CHUNK);
    const items = await Promise.all(slice.map(b => blobFetch("get", { url: b.downloadUrl || b.url, useCache: false })));
    for (const ev of items) {
      if (!ev || !ev.day) { corruptCount += 1; continue; }
      const b = ensureDayBucket(store, ev.day);
      if (ev.action === "visit") {
        if (ev.countVisit !== false) b.visits += 1;
        if (ev.visitorHash && !b.visitors.includes(ev.visitorHash)) b.visitors.push(ev.visitorHash);
      } else if (ev.action === "class" && ev.cls !== undefined) {
        const k = String(ev.cls);
        b.classOpens[k] = (b.classOpens[k] || 0) + 1;
      } else if (ev.action === "term" && ev.termKey) {
        b.termOpens[ev.termKey] = (b.termOpens[ev.termKey] || 0) + 1;
      } else if (ev.action === "chapter" && ev.chapterId) {
        b.chapterOpens[ev.chapterId] = (b.chapterOpens[ev.chapterId] || 0) + 1;
      } else if (ev.action === "video-click" && ev.videoId) {
        b.videoClicks[ev.videoId] = (b.videoClicks[ev.videoId] || 0) + 1;
      } else if (ev.action === "watch-time" && ev.videoId) {
        if (ev.sessionCounted) {
          b.videoSessions[ev.videoId] = (b.videoSessions[ev.videoId] || 0) + 1;
        }
        if (ev.watchSeconds > 0) {
          b.videoWatchSec[ev.videoId] = Number(((b.videoWatchSec[ev.videoId] || 0) + Number(ev.watchSeconds)).toFixed(1));
        }
      }
    }
  }
  return store;
}

/* ---- Upstash Redis / Vercel KV REST Storage ---- */
async function execRedisPipeline(commands) {
  if (typeof customRedisTransport === "function") {
    return await customRedisTransport(commands);
  }
  const cfg = getRedisConfig();
  if (!cfg.enabled) throw new Error("Redis REST credentials are not configured.");
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(commands)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(json)) {
    throw new Error(`Analytics KV request failed (HTTP ${res.status})`);
  }
  for (const item of json) {
    if (item && item.error) throw new Error(item.error);
  }
  return json.map(item => (item && "result" in item ? item.result : item));
}

async function acquireRedisEventLock(eventKey) {
  if (!eventKey) return true;
  const [res] = await execRedisPipeline([["SET", `medha:ana:seen:${eventKey}`, "1", "EX", 86400, "NX"]]);
  return res === "OK";
}

function pairsToObject(arr, asFloat = false) {
  const out = {};
  if (!Array.isArray(arr)) return out;
  for (let i = 0; i < arr.length; i += 2) {
    const k = String(arr[i]);
    const val = asFloat ? Number(arr[i + 1] || 0) : parseInt(arr[i + 1] || "0", 10);
    out[k] = Number.isFinite(val) ? val : 0;
  }
  return out;
}

function enumerateIstDatesBetween(startDate, endDate) {
  const out = [];
  if (!startDate || !endDate || startDate > endDate) return out;
  let cur = startDate;
  let guard = 0;
  while (cur <= endDate && guard < 400) {
    out.push(cur);
    cur = addIstDays(cur, 1);
    guard += 1;
  }
  return out;
}

async function readAllDaysStore(startDate, endDate, { forceRefresh = false } = {}) {
  const status = getStorageStatus();
  if (!status.persistent) {
    const err = new Error(status.error);
    err.status = 503;
    err.code = status.code || "config_missing";
    throw err;
  }

  if (status.mode === "github-analytics") {
    const cacheKey = `${status.ownerRepo}::${startDate || "all"}::${endDate || "all"}`;
    const cached = !forceRefresh ? reportDaysCache.get(cacheKey) : null;
    if (cached && (Date.now() - cached.cachedAtMs) < REPORT_CACHE_TTL_MS) {
      return {
        ...cached.store,
        cacheMeta: {
          cached: true,
          source: "cache",
          cachedAt: cached.cachedAtIso,
          syncedAt: cached.cachedAtIso,
          cacheAgeSec: Math.max(0, Math.round((Date.now() - cached.cachedAtMs) / 1000))
        }
      };
    }

    const ghCfg = githubAnalytics.getAnalyticsRepoConfig();
    const out = emptyStore();
    let historicalMigrated = false;

    try {
      const lifeRes = await githubAnalytics.readAnalyticsFileWithSha(ghCfg, githubAnalytics.LIFETIME_PATH);
      if (lifeRes.exists && lifeRes.data) {
        historicalMigrated = Boolean(lifeRes.data.historicalMigrated);
      }
    } catch (lifeErr) {
      if (lifeErr && (lifeErr.code === "auth_failed" || lifeErr.code === "rate_limited")) throw lifeErr;
    }

    if (startDate && endDate) {
      const daysWanted = enumerateIstDatesBetween(startDate, endDate);
      out.days = await githubAnalytics.readDailyBucketsRange(ghCfg, daysWanted);
    } else {
      const tree = await githubAnalytics.listRepoAnalyticsTree(ghCfg);
      const dayList = [];
      for (const ent of tree) {
        if (!ent || ent.type !== "blob" || !ent.path) continue;
        const m = String(ent.path).match(/^analytics\/daily\/(\d{4})\/(\d{2})\/(\d{2})\.json$/);
        if (m) {
          const d = `${m[1]}-${m[2]}-${m[3]}`;
          if ((!startDate || d >= startDate) && (!endDate || d <= endDate)) {
            dayList.push(d);
          }
        }
      }
      out.days = await githubAnalytics.readDailyBucketsRange(ghCfg, dayList);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    out.updatedAt = nowIso;
    out.historicalMigrated = historicalMigrated;
    out.cacheMeta = {
      cached: false,
      source: "live",
      cachedAt: nowIso,
      syncedAt: nowIso,
      cacheAgeSec: 0
    };
    reportDaysCache.set(cacheKey, { store: out, cachedAtMs: nowMs, cachedAtIso: nowIso });
    return out;
  }

  if (status.mode === "upstash-redis") {
    const [allDays] = await execRedisPipeline([["SMEMBERS", "medha:ana:days"]]);
    const filteredDays = (allDays || [])
      .filter(d => (!startDate || d >= startDate) && (!endDate || d <= endDate))
      .sort();
    const store = emptyStore();
    if (!filteredDays.length) return store;

    const cmds = [];
    filteredDays.forEach(d => {
      cmds.push(["GET", `medha:ana:d:${d}:visits`]);
      cmds.push(["SMEMBERS", `medha:ana:d:${d}:visitors`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:classOpens`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:termOpens`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:chapterOpens`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:videoClicks`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:videoSessions`]);
      cmds.push(["HGETALL", `medha:ana:d:${d}:videoWatch`]);
    });
    const results = await execRedisPipeline(cmds);
    filteredDays.forEach((d, idx) => {
      const base = idx * 8;
      store.days[d] = {
        visits: parseInt(results[base] || "0", 10) || 0,
        visitors: Array.isArray(results[base + 1]) ? results[base + 1] : [],
        classOpens: pairsToObject(results[base + 2], false),
        termOpens: pairsToObject(results[base + 3], false),
        chapterOpens: pairsToObject(results[base + 4], false),
        videoClicks: pairsToObject(results[base + 5], false),
        videoSessions: pairsToObject(results[base + 6], false),
        videoWatchSec: pairsToObject(results[base + 7], true)
      };
    });
    return store;
  }

  if (status.mode === "vercel-blob") {
    return await readBlobDaysStore(startDate, endDate);
  }

  const raw = await fileWriteQueue.then(() => readLocalStoreSync());
  const out = { version: raw.version || 1, updatedAt: raw.updatedAt, days: {} };
  Object.keys(raw.days || {}).sort().forEach(d => {
    if ((!startDate || d >= startDate) && (!endDate || d <= endDate)) {
      out.days[d] = raw.days[d];
    }
  });
  return out;
}

/* ---- Validated Tracking Writers ---- */
function validateEventItem(action, body, catalog) {
  const eventId = typeof body.eventId === "string" && /^[A-Za-z0-9_.:-]{6,100}$/.test(body.eventId.trim())
    ? body.eventId.trim()
    : "";

  if (action === "visit") {
    const vHash = hashVisitorId(body.visitorId);
    if (!vHash) {
      throw Object.assign(new Error("Invalid anonymous visitorId."), { status: 400 });
    }
    const countVisit = body.countVisit !== false;
    const countPageView = body.pageView !== false;
    return { action, eventId, dedupeKey: eventId ? `visit:${eventId}` : "", vHash, countVisit, countPageView };
  }

  if (action === "class") {
    const clsNum = body.cls !== undefined ? Number(body.cls) : Number(String(body.classId || "").replace(/^class-/, ""));
    if (!Number.isFinite(clsNum) || !catalog.classes.has(clsNum)) {
      throw Object.assign(new Error("Unknown or invalid class."), { status: 400 });
    }
    return { action, eventId, dedupeKey: eventId ? `cls:${eventId}` : "", clsNum };
  }

  if (action === "term") {
    const clsNum = Number(body.cls);
    const rawTerm = String(body.termKey !== undefined ? body.termKey : (body.termId || "")).replace(/^class-\d+-term-/, "");
    const tKey = `${clsNum}::${rawTerm}`;
    if (!Number.isFinite(clsNum) || !catalog.terms.has(tKey)) {
      throw Object.assign(new Error("Unknown or invalid class/term."), { status: 400 });
    }
    return { action, eventId, dedupeKey: eventId ? `term:${eventId}` : "", clsNum, tKey };
  }

  if (action === "chapter") {
    const chapterId = String(body.chapterId || "").trim();
    if (!chapterId || !catalog.chapters.has(chapterId)) {
      throw Object.assign(new Error("Unknown or invalid chapterId."), { status: 400 });
    }
    return { action, eventId, dedupeKey: eventId ? `ch:${eventId}` : "", chapterId };
  }

  if (action === "video-click") {
    const videoId = String(body.videoId || "").trim();
    if (!videoId || !catalog.videos.has(videoId)) {
      throw Object.assign(new Error("Unknown or invalid videoId."), { status: 400 });
    }
    const catVideo = catalog.videos.get(videoId);
    const language = normalizeVideoLanguage(body.language, catVideo.language || "en");
    return { action, eventId, dedupeKey: eventId ? `vc:${eventId}` : "", videoId, language };
  }

  if (action === "manual-open" || action === "manual-download") {
    const manualId = String(body.manualId || "").trim();
    if (!manualId || !catalog.manuals.has(manualId)) {
      throw Object.assign(new Error("Unknown or invalid manualId."), { status: 400 });
    }
    const catManual = catalog.manuals.get(manualId);
    const language = normalizeVideoLanguage(body.language, catManual.language || "en");
    const prefix = action === "manual-open" ? "mo" : "md";
    return { action, eventId, dedupeKey: eventId ? `${prefix}:${eventId}` : "", manualId, language };
  }

  if (action === "watch-time") {
    const videoId = String(body.videoId || "").trim();
    if (!videoId || !catalog.videos.has(videoId)) {
      throw Object.assign(new Error("Unknown or invalid videoId."), { status: 400 });
    }
    const catVideo = catalog.videos.get(videoId);
    const language = normalizeVideoLanguage(body.language, catVideo.language || "en");
    const sessionId = String(body.sessionId || "").trim();
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(sessionId)) {
      throw Object.assign(new Error("Invalid video sessionId."), { status: 400 });
    }
    const batchSeq = Number(body.batchSeq);
    if (!Number.isInteger(batchSeq) || batchSeq < 0 || batchSeq > 50000) {
      throw Object.assign(new Error("Invalid batchSeq."), { status: 400 });
    }
    const rawSec = Number(body.watchSeconds || 0);
    if (!Number.isFinite(rawSec) || rawSec < 0 || rawSec > MAX_BATCH_SECONDS) {
      throw Object.assign(new Error(`watchSeconds must be between 0 and ${MAX_BATCH_SECONDS}.`), { status: 400 });
    }
    const isNewSession = Boolean(body.isNewSession);
    const completed = Boolean(body.completed);
    const batchKey = `wt:${sessionId}:${batchSeq}:${isNewSession ? 1 : 0}:${completed ? 1 : 0}`;
    return { action, eventId, dedupeKey: batchKey, videoId, language, sessionId, batchSeq, rawSec, isNewSession, completed };
  }

  throw Object.assign(new Error("Unsupported analytics action."), { status: 404 });
}

function applyValidatedEventToBucket(b, parsed, nowIso) {
  b.lastEventAt = nowIso;
  b.storedEventCount = Number(b.storedEventCount || 0) + 1;

  if (parsed.action === "visit") {
    if (parsed.countVisit) b.visits = Number(b.visits || 0) + 1;
    if (parsed.countPageView) b.pageViews = Number(b.pageViews || 0) + 1;
    if (!Array.isArray(b.visitors)) b.visitors = [];
    if (!b.visitors.includes(parsed.vHash)) b.visitors.push(parsed.vHash);
    return;
  }
  if (parsed.action === "class") {
    const k = String(parsed.clsNum);
    b.classOpens[k] = Number(b.classOpens[k] || 0) + 1;
    return;
  }
  if (parsed.action === "term") {
    b.termOpens[parsed.tKey] = Number(b.termOpens[parsed.tKey] || 0) + 1;
    return;
  }
  if (parsed.action === "chapter") {
    b.chapterOpens[parsed.chapterId] = Number(b.chapterOpens[parsed.chapterId] || 0) + 1;
    return;
  }
  if (parsed.action === "video-click") {
    b.videoClicks[parsed.videoId] = Number(b.videoClicks[parsed.videoId] || 0) + 1;
    return;
  }
  if (parsed.action === "manual-open") {
    if (!b.manualOpens) b.manualOpens = {};
    b.manualOpens[parsed.manualId] = Number(b.manualOpens[parsed.manualId] || 0) + 1;
    return;
  }
  if (parsed.action === "manual-download") {
    if (!b.manualDownloads) b.manualDownloads = {};
    b.manualDownloads[parsed.manualId] = Number(b.manualDownloads[parsed.manualId] || 0) + 1;
    return;
  }
  if (parsed.action === "watch-time") {
    const safeSec = parsed.rawSec > 0 ? clampSessionWatch(parsed.sessionId, parsed.rawSec) : 0;
    if (parsed.isNewSession) {
      b.videoSessions[parsed.videoId] = Number(b.videoSessions[parsed.videoId] || 0) + 1;
    }
    if (parsed.completed) {
      if (!b.videoCompletes) b.videoCompletes = {};
      b.videoCompletes[parsed.videoId] = Number(b.videoCompletes[parsed.videoId] || 0) + 1;
    }
    if (safeSec > 0) {
      b.videoWatchSec[parsed.videoId] = Number((Number(b.videoWatchSec[parsed.videoId] || 0) + safeSec).toFixed(1));
    }
  }
}

async function recordBatch(payload, { content, now } = {}) {
  const status = getStorageStatus();
  if (!status.persistent) {
    throw Object.assign(new Error(status.error), { status: 503, code: status.code || "config_missing" });
  }

  const body = payload && typeof payload === "object" ? payload : {};
  const batchId = typeof body.batchId === "string" && /^[A-Za-z0-9_.:-]{6,96}$/.test(body.batchId.trim())
    ? body.batchId.trim()
    : "";
  if (!batchId) {
    throw Object.assign(new Error("Valid batchId is required for batch analytics."), { status: 400 });
  }
  if (!Array.isArray(body.events) || body.events.length === 0 || body.events.length > 60) {
    throw Object.assign(new Error("Batch must contain between 1 and 60 events."), { status: 400 });
  }

  const catalog = buildCatalogIndex(readContentSafe(content));
  const nowDate = now || new Date();
  const defaultDay = istDateKey(nowDate);
  const nowIso = nowDate instanceof Date ? nowDate.toISOString() : new Date(nowDate).toISOString();

  const byDay = new Map();
  for (const rawEv of body.events) {
    if (!rawEv || typeof rawEv !== "object") {
      throw Object.assign(new Error("Invalid event item in batch."), { status: 400 });
    }
    const action = String(rawEv.action || rawEv.type || "").trim().toLowerCase();
    const parsed = validateEventItem(action, rawEv, catalog);
    const evDay = (typeof rawEv.ts === "string" && !Number.isNaN(Date.parse(rawEv.ts)))
      ? istDateKey(new Date(rawEv.ts))
      : defaultDay;
    if (!byDay.has(evDay)) byDay.set(evDay, []);
    byDay.get(evDay).push(parsed);
  }

  if (markSeenLocal(`batch:${batchId}`)) {
    return { ok: true, batchId, deduplicated: true, applied: 0 };
  }

  if (status.mode === "github-analytics") {
    const ghCfg = githubAnalytics.getAnalyticsRepoConfig();
    let totalApplied = 0;
    let wasDup = false;

    for (const [evDay, parsedEvents] of byDay.entries()) {
      const dayRes = await githubAnalytics.coalesceDayMutation(ghCfg, evDay, bucket => {
        if (Array.isArray(bucket.processedBatches) && bucket.processedBatches.includes(batchId)) {
          return { mutated: false, response: { deduplicated: true, applied: 0 } };
        }
        // Keep updater pure so 409 optimistic concurrency retries apply deterministically from fresh SHA
        const seenInBatch = new Set();
        let applied = 0;
        for (const p of parsedEvents) {
          if (p.action === "watch-time" && !p.isNewSession && !p.completed && p.rawSec <= 0) continue;
          if (p.dedupeKey) {
            if (seenInBatch.has(p.dedupeKey)) continue;
            seenInBatch.add(p.dedupeKey);
          }
          applyValidatedEventToBucket(bucket, p, nowIso);
          applied += 1;
        }
        bucket.processedBatches = (bucket.processedBatches || []).concat(batchId).slice(-500);
        return { mutated: true, response: { deduplicated: false, applied } };
      });
      if (dayRes && dayRes.deduplicated) wasDup = true;
      totalApplied += Number((dayRes && dayRes.applied) || 0);
    }

    reportDaysCache.clear();
    return { ok: true, batchId, deduplicated: wasDup && totalApplied === 0, applied: totalApplied };
  }

  // Fallback for local-json or non-GitHub test modes
  if (status.mode === "local-json") {
    let applied = 0;
    let deduplicated = false;
    await mutateLocalStore(store => {
      for (const [evDay, parsedEvents] of byDay.entries()) {
        const b = ensureDayBucket(store, evDay);
        if (Array.isArray(b.processedBatches) && b.processedBatches.includes(batchId)) {
          deduplicated = true;
          continue;
        }
        for (const p of parsedEvents) {
          if (p.action === "watch-time" && !p.isNewSession && !p.completed && p.rawSec <= 0) continue;
          applyValidatedEventToBucket(b, p, nowIso);
          applied += 1;
        }
        b.processedBatches = (b.processedBatches || []).concat(batchId).slice(-500);
      }
    });
    return { ok: true, batchId, deduplicated: deduplicated && applied === 0, applied };
  }

  let applied = 0;
  for (const rawEv of body.events) {
    const action = String(rawEv.action || rawEv.type || "").trim().toLowerCase();
    await recordEvent(action, rawEv, { content, now: nowDate });
    applied += 1;
  }
  return { ok: true, batchId, deduplicated: false, applied };
}

async function recordEvent(action, payload, { content, now } = {}) {
  const status = getStorageStatus();
  if (!status.persistent) {
    const err = new Error(status.error);
    err.status = 503;
    err.code = status.code || "config_missing";
    throw err;
  }

  const body = payload && typeof payload === "object" ? payload : {};
  const catalog = buildCatalogIndex(readContentSafe(content));
  const nowDate = now || new Date();
  const day = istDateKey(nowDate);
  const nowIso = nowDate instanceof Date ? nowDate.toISOString() : new Date(nowDate).toISOString();
  const parsed = validateEventItem(action, body, catalog);

  if (parsed.action === "watch-time" && !parsed.isNewSession && !parsed.completed && parsed.rawSec <= 0) {
    return { ok: true, ignored: true };
  }

  if (parsed.dedupeKey && markSeenLocal(parsed.dedupeKey)) {
    return { ok: true, deduplicated: true };
  }

  let allowNewSession = false;
  if (parsed.action === "watch-time") {
    allowNewSession = parsed.isNewSession && !markSeenLocal(`wtstart:${parsed.sessionId}`);
  }

  if (status.mode === "github-analytics") {
    const ghCfg = githubAnalytics.getAnalyticsRepoConfig();
    const res = await githubAnalytics.coalesceDayMutation(ghCfg, day, bucket => {
      const evCopy = Object.assign({}, parsed);
      if (parsed.action === "watch-time") evCopy.isNewSession = allowNewSession;
      applyValidatedEventToBucket(bucket, evCopy, nowIso);
      return { mutated: true, response: { ok: true } };
    });
    reportDaysCache.clear();
    if (parsed.action === "watch-time") {
      return { ok: true, videoId: parsed.videoId, recordedSeconds: parsed.rawSec, sessionCounted: allowNewSession };
    }
    return res;
  }

  if (action === "visit") {
    const { vHash, countVisit, eventId } = parsed;

    if (status.mode === "upstash-redis") {
      if (eventId && !(await acquireRedisEventLock(`visit:${eventId}`))) {
        return { ok: true, deduplicated: true };
      }
      const cmds = [
        ["SADD", "medha:ana:days", day],
        ["SADD", `medha:ana:d:${day}:visitors`, vHash]
      ];
      if (countVisit) cmds.push(["INCR", `medha:ana:d:${day}:visits`]);
      await execRedisPipeline(cmds);
    } else if (status.mode === "vercel-blob") {
      return await appendBlobEvent({
        day,
        action: "visit",
        dedupeKey: eventId ? `visit:${eventId}` : "",
        payload: { visitorHash: vHash, countVisit }
      });
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        applyValidatedEventToBucket(b, parsed, nowIso);
      });
    }
    return { ok: true };
  }

  if (action === "class") {
    const { clsNum, eventId } = parsed;
    if (status.mode === "upstash-redis") {
      if (eventId && !(await acquireRedisEventLock(`cls:${eventId}`))) return { ok: true, deduplicated: true };
      await execRedisPipeline([
        ["SADD", "medha:ana:days", day],
        ["HINCRBY", `medha:ana:d:${day}:classOpens`, String(clsNum), 1]
      ]);
    } else if (status.mode === "vercel-blob") {
      return await appendBlobEvent({
        day,
        action: "class",
        dedupeKey: eventId ? `cls:${eventId}` : "",
        payload: { cls: clsNum }
      });
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        applyValidatedEventToBucket(b, parsed, nowIso);
      });
    }
    return { ok: true, cls: clsNum };
  }

  if (action === "term") {
    const { clsNum, tKey, eventId } = parsed;
    if (status.mode === "upstash-redis") {
      if (eventId && !(await acquireRedisEventLock(`term:${eventId}`))) return { ok: true, deduplicated: true };
      await execRedisPipeline([
        ["SADD", "medha:ana:days", day],
        ["HINCRBY", `medha:ana:d:${day}:termOpens`, tKey, 1]
      ]);
    } else if (status.mode === "vercel-blob") {
      return await appendBlobEvent({
        day,
        action: "term",
        dedupeKey: eventId ? `term:${eventId}` : "",
        payload: { cls: clsNum, termKey: tKey }
      });
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        applyValidatedEventToBucket(b, parsed, nowIso);
      });
    }
    return { ok: true, termKey: tKey };
  }

  if (action === "chapter") {
    const { chapterId, eventId } = parsed;
    if (status.mode === "upstash-redis") {
      if (eventId && !(await acquireRedisEventLock(`ch:${eventId}`))) return { ok: true, deduplicated: true };
      await execRedisPipeline([
        ["SADD", "medha:ana:days", day],
        ["HINCRBY", `medha:ana:d:${day}:chapterOpens`, chapterId, 1]
      ]);
    } else if (status.mode === "vercel-blob") {
      return await appendBlobEvent({
        day,
        action: "chapter",
        dedupeKey: eventId ? `ch:${eventId}` : "",
        payload: { chapterId }
      });
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        applyValidatedEventToBucket(b, parsed, nowIso);
      });
    }
    return { ok: true, chapterId };
  }

  if (action === "video-click") {
    const { videoId, language, eventId } = parsed;
    if (status.mode === "upstash-redis") {
      if (eventId && !(await acquireRedisEventLock(`vc:${eventId}`))) return { ok: true, deduplicated: true };
      await execRedisPipeline([
        ["SADD", "medha:ana:days", day],
        ["HINCRBY", `medha:ana:d:${day}:videoClicks`, videoId, 1]
      ]);
    } else if (status.mode === "vercel-blob") {
      return await appendBlobEvent({
        day,
        action: "video-click",
        dedupeKey: eventId ? `vc:${eventId}` : "",
        payload: { videoId, language }
      });
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        applyValidatedEventToBucket(b, parsed, nowIso);
      });
    }
    return { ok: true, videoId, language };
  }

  if (action === "watch-time") {
    const { videoId, language, sessionId, batchSeq, rawSec, dedupeKey } = parsed;
    const safeWatchSec = rawSec > 0 ? clampSessionWatch(sessionId, rawSec) : 0;

    if (status.mode === "upstash-redis") {
      if (!(await acquireRedisEventLock(dedupeKey))) return { ok: true, deduplicated: true };
      let sessionStartGranted = false;
      if (allowNewSession) {
        sessionStartGranted = await acquireRedisEventLock(`wtstart:${sessionId}`);
      }
      const cmds = [["SADD", "medha:ana:days", day]];
      if (sessionStartGranted) cmds.push(["HINCRBY", `medha:ana:d:${day}:videoSessions`, videoId, 1]);
      if (safeWatchSec > 0) cmds.push(["HINCRBYFLOAT", `medha:ana:d:${day}:videoWatch`, videoId, safeWatchSec]);
      if (cmds.length > 1) await execRedisPipeline(cmds);
    } else if (status.mode === "vercel-blob") {
      const res = await appendBlobEvent({
        day,
        action: "watch-time",
        dedupeKey,
        payload: {
          videoId,
          language,
          sessionId,
          batchSeq,
          sessionCounted: allowNewSession,
          watchSeconds: safeWatchSec
        }
      });
      if (res.deduplicated) return res;
    } else {
      await mutateLocalStore(store => {
        const b = ensureDayBucket(store, day);
        const evCopy = Object.assign({}, parsed, { isNewSession: allowNewSession, rawSec: safeWatchSec });
        applyValidatedEventToBucket(b, evCopy, nowIso);
      });
    }
    return { ok: true, videoId, recordedSeconds: safeWatchSec, sessionCounted: allowNewSession };
  }

  if (action === "manual-open" || action === "manual-download") {
    const { manualId, language } = parsed;
    await mutateLocalStore(store => {
      const b = ensureDayBucket(store, day);
      applyValidatedEventToBucket(b, parsed, nowIso);
    });
    return { ok: true, manualId, language };
  }

  const err = new Error("Unsupported analytics action.");
  err.status = 404;
  throw err;
}

/* ---- Dynamic Aggregation & Reporting ---- */
async function buildAnalyticsReport({ range = "30d", cls = "all", term = "all", chapter = "all", level = "all", language = "all", forceRefresh = false, content, now } = {}) {
  const { range: resolvedRange, startDate, endDate, timezone } = resolveRangeDates(range, now || new Date());
  const store = await readAllDaysStore(startDate, endDate, { forceRefresh: Boolean(forceRefresh) });
  const contentObj = readContentSafe(content);
  const catalog = buildCatalogIndex(contentObj);
  const storage = getStorageStatus();

  const uniqueVisitorSet = new Set();
  let totalVisits = 0;
  let totalPageViews = 0;
  let totalVideoCompletes = 0;

  const classMap = new Map();
  Array.from(catalog.classes.values())
    .sort((a, b) => a.order - b.order)
    .forEach(c => {
      classMap.set(c.cls, {
        cls: c.cls,
        classId: c.id,
        name: c.name,
        opens: 0,
        termOpens: 0,
        chapterOpens: 0,
        videoClicks: 0,
        videosPlayed: 0,
        totalWatchSeconds: 0,
        avgWatchSeconds: 0,
        watchHours: 0,
        manualOpens: 0,
        manualDownloads: 0
      });
    });

  const termMap = new Map();
  Array.from(catalog.terms.values())
    .sort((a, b) => (a.cls - b.cls) || (a.order - b.order))
    .forEach(t => {
      termMap.set(`${t.cls}::${t.termKey}`, {
        cls: t.cls,
        termKey: t.termKey,
        termId: t.termId,
        label: t.label,
        opens: 0
      });
    });

  const chapterMap = new Map();
  Array.from(catalog.chapters.values())
    .sort((a, b) => (a.cls - b.cls) || (a.order - b.order))
    .forEach(ch => {
      chapterMap.set(ch.id, {
        chapterId: ch.id,
        cls: ch.cls,
        className: ch.className,
        termKey: ch.termKey,
        termId: ch.termId,
        termLabel: ch.termLabel,
        no: ch.no,
        title: ch.title,
        opens: 0,
        videoClicks: 0,
        videosPlayed: 0,
        totalWatchSeconds: 0,
        avgWatchSeconds: 0,
        manualOpens: 0,
        manualDownloads: 0
      });
    });

  const manualMap = new Map();
  catalog.manuals.forEach(m => {
    manualMap.set(m.manualId, {
      manualId: m.manualId,
      title: m.title,
      cls: m.cls,
      className: m.className,
      termKey: m.termKey,
      termId: m.termId,
      termLabel: m.termLabel,
      chapterId: m.chapterId,
      chapterNo: m.chapterNo,
      chapterTitle: m.chapterTitle,
      difficultyLevel: m.level,
      language: m.language || "en",
      url: m.url,
      opens: 0,
      downloads: 0
    });
  });

  const videoMap = new Map();
  catalog.videos.forEach(v => {
    videoMap.set(v.videoId, {
      videoId: v.videoId,
      title: v.title,
      cls: v.cls,
      className: v.className,
      termKey: v.termKey,
      termId: v.termId,
      termLabel: v.termLabel,
      chapterId: v.chapterId,
      chapterNo: v.chapterNo,
      chapterTitle: v.chapterTitle,
      difficultyLevel: v.level,
      language: v.language || "en",
      url: v.url,
      clicks: 0,
      playbackSessions: 0,
      totalWatchSeconds: 0,
      avgWatchSeconds: 0
    });
  });

  const dailyTrend = [];
  const sortedStoredDays = Object.keys(store.days).sort();

  sortedStoredDays.forEach(day => {
    const b = store.days[day] || {};
    const dayVisitors = Array.isArray(b.visitors) ? b.visitors : [];
    dayVisitors.forEach(v => uniqueVisitorSet.add(v));
    const dayVisits = Number(b.visits || 0);
    totalVisits += dayVisits;
    totalPageViews += Number(b.pageViews || b.visits || 0);

    Object.entries(b.classOpens || {}).forEach(([clsStr, cnt]) => {
      const cObj = classMap.get(Number(clsStr));
      if (cObj) cObj.opens += Number(cnt || 0);
    });

    Object.entries(b.termOpens || {}).forEach(([tKey, cnt]) => {
      const tObj = termMap.get(tKey);
      const count = Number(cnt || 0);
      if (tObj) {
        tObj.opens += count;
        const cObj = classMap.get(tObj.cls);
        if (cObj) cObj.termOpens += count;
      }
    });

    Object.entries(b.chapterOpens || {}).forEach(([chId, cnt]) => {
      const chObj = chapterMap.get(chId);
      const count = Number(cnt || 0);
      if (chObj) {
        chObj.opens += count;
        const cObj = classMap.get(chObj.cls);
        if (cObj) cObj.chapterOpens += count;
      }
    });

    Object.entries(b.videoClicks || {}).forEach(([vidId, cnt]) => {
      const vObj = videoMap.get(vidId);
      const count = Number(cnt || 0);
      if (vObj) {
        vObj.clicks += count;
        const chObj = chapterMap.get(vObj.chapterId);
        if (chObj) chObj.videoClicks += count;
        const cObj = classMap.get(vObj.cls);
        if (cObj) cObj.videoClicks += count;
      }
    });

    Object.entries(b.videoSessions || {}).forEach(([vidId, cnt]) => {
      const vObj = videoMap.get(vidId);
      const count = Number(cnt || 0);
      if (vObj) {
        vObj.playbackSessions += count;
        const chObj = chapterMap.get(vObj.chapterId);
        if (chObj) chObj.videosPlayed += count;
        const cObj = classMap.get(vObj.cls);
        if (cObj) cObj.videosPlayed += count;
      }
    });

    Object.entries(b.videoWatchSec || {}).forEach(([vidId, sec]) => {
      const vObj = videoMap.get(vidId);
      const val = Number(sec || 0);
      if (vObj) {
        vObj.totalWatchSeconds = Number((vObj.totalWatchSeconds + val).toFixed(1));
        const chObj = chapterMap.get(vObj.chapterId);
        if (chObj) chObj.totalWatchSeconds = Number((chObj.totalWatchSeconds + val).toFixed(1));
        const cObj = classMap.get(vObj.cls);
        if (cObj) cObj.totalWatchSeconds = Number((cObj.totalWatchSeconds + val).toFixed(1));
      }
    });

    Object.entries(b.videoCompletes || {}).forEach(([vidId, cnt]) => {
      const count = Number(cnt || 0);
      totalVideoCompletes += count;
      const vObj = videoMap.get(vidId);
      if (vObj) vObj.completes = Number(vObj.completes || 0) + count;
    });

    Object.entries(b.manualOpens || {}).forEach(([manId, cnt]) => {
      const count = Number(cnt || 0);
      const mObj = manualMap.get(manId);
      if (mObj) {
        mObj.opens += count;
        if (mObj.chapterId) {
          const chObj = chapterMap.get(mObj.chapterId);
          if (chObj) chObj.manualOpens += count;
        }
        const cObj = classMap.get(mObj.cls);
        if (cObj) cObj.manualOpens += count;
      }
    });

    Object.entries(b.manualDownloads || {}).forEach(([manId, cnt]) => {
      const count = Number(cnt || 0);
      const mObj = manualMap.get(manId);
      if (mObj) {
        mObj.downloads += count;
        if (mObj.chapterId) {
          const chObj = chapterMap.get(mObj.chapterId);
          if (chObj) chObj.manualDownloads += count;
        }
        const cObj = classMap.get(mObj.cls);
        if (cObj) cObj.manualDownloads += count;
      }
    });
  });

  const todayIst = istDateKey(now || new Date());
  const earliestRecorded = sortedStoredDays.length ? sortedStoredDays[0] : null;
  const latestRecorded = sortedStoredDays.length ? sortedStoredDays[sortedStoredDays.length - 1] : null;
  const trendStart = startDate || earliestRecorded || todayIst;
  const trendEnd = endDate || todayIst;
  if (trendStart && trendEnd && trendStart <= trendEnd) {
    let cur = trendStart;
    let guard = 0;
    while (cur <= trendEnd && guard < 400) {
      const b = store.days[cur] || {};
      const dayVisitors = Array.isArray(b.visitors) ? b.visitors : [];
      dailyTrend.push({
        date: cur,
        visits: Number(b.visits || 0),
        uniqueVisitors: dayVisitors.length
      });
      cur = addIstDays(cur, 1);
      guard += 1;
    }
  }

  for (const c of classMap.values()) {
    c.avgWatchSeconds = c.videosPlayed > 0 ? Math.round(c.totalWatchSeconds / c.videosPlayed) : 0;
    c.watchHours = Number((c.totalWatchSeconds / 3600).toFixed(2));
  }
  for (const ch of chapterMap.values()) {
    ch.avgWatchSeconds = ch.videosPlayed > 0 ? Math.round(ch.totalWatchSeconds / ch.videosPlayed) : 0;
  }
  for (const v of videoMap.values()) {
    v.avgWatchSeconds = v.playbackSessions > 0 ? Math.round(v.totalWatchSeconds / v.playbackSessions) : 0;
  }

  let classesList = Array.from(classMap.values());
  let termsList = Array.from(termMap.values());
  let chaptersList = Array.from(chapterMap.values());
  let videosList = Array.from(videoMap.values());
  let manualsList = Array.from(manualMap.values());

  const hasClassFilter = cls !== "all" && cls !== "" && cls !== undefined;
  const hasTermFilter = term !== "all" && term !== "" && term !== undefined;
  const hasChapterFilter = chapter !== "all" && chapter !== "" && chapter !== undefined;
  const hasLevelFilter = level !== "all" && level !== "" && level !== undefined;
  const hasLanguageFilter = language !== "all" && language !== "" && language !== undefined;

  if (hasClassFilter) {
    const clsNum = Number(cls);
    classesList = classesList.filter(c => c.cls === clsNum);
    termsList = termsList.filter(t => t.cls === clsNum);
    chaptersList = chaptersList.filter(ch => ch.cls === clsNum);
    videosList = videosList.filter(v => v.cls === clsNum);
    manualsList = manualsList.filter(m => m.cls === clsNum);
  }
  if (hasTermFilter) {
    const tStr = String(term);
    termsList = termsList.filter(t => String(t.termKey) === tStr);
    chaptersList = chaptersList.filter(ch => String(ch.termKey) === tStr);
    videosList = videosList.filter(v => String(v.termKey) === tStr);
    manualsList = manualsList.filter(m => String(m.termKey) === tStr);
  }
  if (hasChapterFilter) {
    chaptersList = chaptersList.filter(ch => ch.chapterId === chapter);
    videosList = videosList.filter(v => v.chapterId === chapter);
    manualsList = manualsList.filter(m => m.chapterId === chapter);
  }
  if (hasLevelFilter) {
    const lv = String(level).toLowerCase();
    videosList = videosList.filter(v => v.difficultyLevel === lv);
    manualsList = manualsList.filter(m => m.difficultyLevel === lv);
  }
  if (hasLanguageFilter) {
    const langNorm = normalizeVideoLanguage(language, "");
    videosList = videosList.filter(v => normalizeVideoLanguage(v.language, "en") === langNorm);
    manualsList = manualsList.filter(m => normalizeVideoLanguage(m.language, "en") === langNorm);
  }

  const difficultyMap = {
    low: { level: "low", label: "Easy Level", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 },
    medium: { level: "medium", label: "Medium Level", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 },
    high: { level: "high", label: "High Level", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 }
  };
  const languageMap = {
    en: { language: "en", label: "English", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 },
    ta: { language: "ta", label: "Tamil (தமிழ்)", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 }
  };
  videosList.forEach(v => {
    const d = difficultyMap[v.difficultyLevel];
    if (d) {
      d.clicks += v.clicks;
      d.playbackSessions += v.playbackSessions;
      d.totalWatchSeconds = Number((d.totalWatchSeconds + v.totalWatchSeconds).toFixed(1));
    }
    const langKey = normalizeVideoLanguage(v.language, "unspecified");
    if (!languageMap[langKey]) {
      languageMap[langKey] = { language: langKey, label: "Unspecified", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 };
    }
    const lObj = languageMap[langKey];
    lObj.clicks += v.clicks;
    lObj.playbackSessions += v.playbackSessions;
    lObj.totalWatchSeconds = Number((lObj.totalWatchSeconds + v.totalWatchSeconds).toFixed(1));
  });
  manualsList.forEach(m => {
    const d = difficultyMap[m.difficultyLevel];
    if (d) {
      d.manualOpens += m.opens;
      d.manualDownloads += m.downloads;
    }
    const langKey = normalizeVideoLanguage(m.language, "en");
    if (!languageMap[langKey]) {
      languageMap[langKey] = { language: langKey, label: langKey === "ta" ? "Tamil (தமிழ்)" : "English", clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 };
    }
    const lObj = languageMap[langKey];
    lObj.manualOpens += m.opens;
    lObj.manualDownloads += m.downloads;
  });
  for (const d of Object.values(difficultyMap)) {
    d.avgWatchSeconds = d.playbackSessions > 0 ? Math.round(d.totalWatchSeconds / d.playbackSessions) : 0;
  }
  for (const lObj of Object.values(languageMap)) {
    lObj.watchHours = Number((lObj.totalWatchSeconds / 3600).toFixed(2));
    lObj.avgWatchSeconds = lObj.playbackSessions > 0 ? Math.round(lObj.totalWatchSeconds / lObj.playbackSessions) : 0;
  }

  const totalClassOpens = classesList.reduce((s, c) => s + c.opens, 0);
  const totalTermOpens = termsList.reduce((s, t) => s + t.opens, 0);
  const totalChapterOpens = chaptersList.reduce((s, ch) => s + ch.opens, 0);
  const totalVideoClicks = videosList.reduce((s, v) => s + v.clicks, 0);
  const totalVideosPlayed = videosList.reduce((s, v) => s + v.playbackSessions, 0);
  const filteredCompletes = videosList.reduce((s, v) => s + Number(v.completes || 0), 0);
  const totalWatchSeconds = Number(videosList.reduce((s, v) => s + v.totalWatchSeconds, 0).toFixed(1));
  const avgWatchSeconds = totalVideosPlayed > 0 ? Math.round(totalWatchSeconds / totalVideosPlayed) : 0;
  const totalManualOpens = manualsList.reduce((s, m) => s + m.opens, 0);
  const totalManualDownloads = manualsList.reduce((s, m) => s + m.downloads, 0);

  return {
    range: resolvedRange,
    timezone,
    startDate,
    endDate,
    earliestDate: earliestRecorded,
    latestDate: latestRecorded || todayIst,
    filtered: hasClassFilter || hasTermFilter || hasChapterFilter || hasLevelFilter || hasLanguageFilter,
    updatedAt: new Date().toISOString(),
    historicalMigrated: Boolean(store.historicalMigrated),
    cacheMeta: store.cacheMeta || {
      cached: false,
      source: "live",
      cachedAt: new Date().toISOString(),
      syncedAt: new Date().toISOString(),
      cacheAgeSec: 0
    },
    storage,
    summary: {
      totalVisits,
      totalPageViews,
      uniqueVisitors: uniqueVisitorSet.size,
      uniqueVisitorLabel: "Estimated Unique Visitors (anonymous)",
      totalClassOpens,
      totalTermOpens,
      totalChapterOpens,
      totalVideoClicks,
      totalVideosPlayed,
      totalVideoCompletes: filteredCompletes || totalVideoCompletes,
      totalWatchSeconds,
      totalWatchHours: Number((totalWatchSeconds / 3600).toFixed(2)),
      avgWatchSeconds,
      totalManualOpens,
      totalManualDownloads
    },
    dailyTrend,
    classes: classesList,
    terms: termsList,
    chapters: chaptersList,
    videos: videosList,
    manuals: manualsList,
    difficulty: difficultyMap,
    languages: languageMap
  };
}

async function getAnalyticsDiagnostics() {
  const storage = getStorageStatus();
  const base = {
    checkedAt: new Date().toISOString(),
    storage,
    storageConnected: false,
    diagnosticCode: storage.code || null,
    retryAfterSec: null,
    historicalMigrated: false,
    totalStoredEvents: 0,
    lastEventAt: null,
    earliestDate: null,
    latestDate: null,
    error: null
  };
  if (!storage.persistent) {
    base.diagnosticCode = storage.code || "config_missing";
    base.error = storage.error || "Persistent storage is not configured.";
    return base;
  }

  try {
    if (storage.mode === "github-analytics") {
      const ghCfg = githubAnalytics.getAnalyticsRepoConfig();
      const access = await githubAnalytics.verifyRepoAccess(ghCfg);
      if (!access.ok) {
        return {
          ...base,
          storageConnected: false,
          diagnosticCode: access.code || "storage_unavailable",
          retryAfterSec: access.retryAfterSec || null,
          error: access.error || "Unable to connect to GitHub analytics repository."
        };
      }

      const tree = await githubAnalytics.listRepoAnalyticsTree(ghCfg);
      const dayPaths = [];
      let hasLifetime = false;
      for (const ent of tree) {
        if (!ent || ent.type !== "blob" || !ent.path) continue;
        const p = String(ent.path);
        if (p === githubAnalytics.LIFETIME_PATH) hasLifetime = true;
        const m = p.match(/^analytics\/daily\/(\d{4})\/(\d{2})\/(\d{2})\.json$/);
        if (m) dayPaths.push({ day: `${m[1]}-${m[2]}-${m[3]}`, path: p });
      }
      dayPaths.sort((a, b) => a.day.localeCompare(b.day));

      let historicalMigrated = false;
      let totalStoredEvents = 0;
      let lastEventAt = null;
      if (hasLifetime) {
        const lifeRes = await githubAnalytics.readAnalyticsFileWithSha(ghCfg, githubAnalytics.LIFETIME_PATH);
        if (lifeRes.exists && lifeRes.data) {
          historicalMigrated = Boolean(lifeRes.data.historicalMigrated);
          totalStoredEvents = Number(lifeRes.data.storedEventCount || 0);
          lastEventAt = lifeRes.data.lastEventAt || null;
        }
      }

      // If lifetime summary doesn't cover latest active days yet, inspect most recent daily files
      const recentDays = dayPaths.slice(-3);
      if (recentDays.length > 0 && (!hasLifetime || totalStoredEvents === 0)) {
        const recentMap = await githubAnalytics.readDailyBucketsRange(ghCfg, recentDays.map(x => x.day));
        for (const b of Object.values(recentMap)) {
          const evSum = Number(b.storedEventCount || 0) ||
            (Number(b.visits || 0) +
              Object.values(b.classOpens || {}).reduce((s, x) => s + Number(x || 0), 0) +
              Object.values(b.termOpens || {}).reduce((s, x) => s + Number(x || 0), 0) +
              Object.values(b.chapterOpens || {}).reduce((s, x) => s + Number(x || 0), 0) +
              Object.values(b.videoClicks || {}).reduce((s, x) => s + Number(x || 0), 0) +
              Object.values(b.videoSessions || {}).reduce((s, x) => s + Number(x || 0), 0));
          totalStoredEvents += evSum;
          const bTs = b.lastEventAt || b.updatedAt;
          if (bTs && (!lastEventAt || bTs > lastEventAt)) lastEventAt = bTs;
        }
      } else if (dayPaths.length > 0) {
        const latestDayMap = await githubAnalytics.readDailyBucketsRange(ghCfg, [dayPaths[dayPaths.length - 1].day]);
        const latestBucket = latestDayMap[dayPaths[dayPaths.length - 1].day];
        if (latestBucket) {
          const bTs = latestBucket.lastEventAt || latestBucket.updatedAt;
          if (bTs && (!lastEventAt || bTs > lastEventAt)) lastEventAt = bTs;
          if (totalStoredEvents === 0) totalStoredEvents = Number(latestBucket.storedEventCount || 0);
        }
      }

      return {
        ...base,
        storageConnected: true,
        diagnosticCode: totalStoredEvents > 0 || dayPaths.length > 0 ? "connected_receiving" : "connected_no_recent",
        historicalMigrated,
        totalStoredEvents,
        lastEventAt,
        earliestDate: dayPaths.length ? dayPaths[0].day : null,
        latestDate: dayPaths.length ? dayPaths[dayPaths.length - 1].day : null
      };
    }

    if (storage.mode === "vercel-blob") {
      let cursor = "";
      let totalStoredEvents = 0;
      let lastEventAt = null;
      let earliestDate = null;
      let latestDate = null;
      do {
        const page = await blobFetch("list", { prefix: "analytics/events/", limit: 1000, cursor });
        const list = Array.isArray(page.blobs) ? page.blobs : [];
        for (const b of list) {
          totalStoredEvents += 1;
          const m = String(b.pathname || "").match(/^analytics\/events\/(\d{4}-\d{2}-\d{2})\//);
          if (m) {
            const d = m[1];
            if (!earliestDate || d < earliestDate) earliestDate = d;
            if (!latestDate || d > latestDate) latestDate = d;
          }
          if (b.uploadedAt) {
            const iso = new Date(b.uploadedAt).toISOString();
            if (!lastEventAt || iso > lastEventAt) lastEventAt = iso;
          }
        }
        cursor = page.hasMore ? page.cursor : "";
      } while (cursor);
      return {
        ...base,
        storageConnected: true,
        totalStoredEvents,
        lastEventAt,
        earliestDate,
        latestDate
      };
    }

    if (storage.mode === "upstash-redis") {
      const [allDays] = await execRedisPipeline([["SMEMBERS", "medha:ana:days"]]);
      const sorted = (allDays || []).slice().sort();
      return {
        ...base,
        storageConnected: true,
        totalStoredEvents: sorted.length,
        earliestDate: sorted[0] || null,
        latestDate: sorted[sorted.length - 1] || null
      };
    }

    const raw = readLocalStoreSync();
    const sorted = Object.keys(raw.days || {}).sort();
    let count = 0;
    for (const d of sorted) {
      const b = raw.days[d] || {};
      count += Number(b.visits || 0);
      for (const mapObj of [b.classOpens, b.termOpens, b.chapterOpens, b.videoClicks, b.videoSessions]) {
        for (const v of Object.values(mapObj || {})) count += Number(v || 0);
      }
    }
    return {
      ...base,
      storageConnected: true,
      totalStoredEvents: count,
      lastEventAt: raw.updatedAt || null,
      earliestDate: sorted[0] || null,
      latestDate: sorted[sorted.length - 1] || null
    };
  } catch (err) {
    return {
      ...base,
      storageConnected: false,
      diagnosticCode: (err && err.code) || "storage_unavailable",
      retryAfterSec: (err && err.retryAfterSec) || null,
      error: (err && err.message) || "Failed to connect to analytics storage."
    };
  }
}

function resetInMemoryGuardsForTest() {
  seenEvents.clear();
  sessionWatchTotals.clear();
  rateBuckets.clear();
  reportDaysCache.clear();
}

module.exports = {
  recordBatch,
  recordEvent,
  buildAnalyticsReport,
  getAnalyticsDiagnostics,
  checkRateLimit,
  getStorageStatus,
  resolveRangeDates,
  istDateKey,
  addIstDays,
  buildCatalogIndex,
  blobFetch,
  getBlobConfig,
  getRedisConfig,
  execRedisPipeline,
  setRedisTransportForTest: fn => { customRedisTransport = fn; },
  setBlobTransportForTest: fn => { customBlobTransport = fn; },
  resetInMemoryGuardsForTest
};
