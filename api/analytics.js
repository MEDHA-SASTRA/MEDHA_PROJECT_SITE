"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const store = require("../lib/analytics-store");

const CONTENT_FILE = path.resolve(__dirname, "..", "data", "content.json");

function loadBundledContentSafe() {
  try {
    if (fs.existsSync(CONTENT_FILE)) {
      return JSON.parse(fs.readFileSync(CONTENT_FILE, "utf8"));
    }
  } catch {}
  return null;
}

const TRACK_ACTIONS = new Set(["batch", "visit", "class", "term", "chapter", "video-click", "watch-time", "manual-open", "manual-download"]);
const REPORT_ACTIONS = new Set(["summary", "classes", "chapters", "videos", "manuals"]);

function getClientIp(req) {
  const fwd = String((req.headers && req.headers["x-forwarded-for"]) || "").split(",")[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || "unknown";
}

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAuthorizedReportRequest(req) {
  const expectedToken = String(process.env.ADMIN_API_TOKEN || "").trim();
  if (!expectedToken) return false;
  const authHeader = String((req.headers && req.headers.authorization) || "").trim();
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    return safeEqual(token, expectedToken);
  }
  return false;
}

async function parsePayload(req, maxBytes = 32 * 1024) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    return req.body.trim() ? JSON.parse(req.body) : {};
  }
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error("Payload too large.");
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error("Invalid JSON body.");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

module.exports = async function handler(req, res) {
  const host = (req.headers && req.headers.host) || "localhost";
  const urlObj = new URL(req.url || "/api/analytics", `https://${host}`);
  let action = String(urlObj.searchParams.get("action") || "").trim().toLowerCase();
  if (!action) {
    const m = urlObj.pathname.match(/\/api\/analytics\/([a-z0-9-]+)$/i);
    if (m) action = m[1].toLowerCase();
  }

  if (req.method === "GET" && action === "health") {
    try {
      const content = loadBundledContentSafe();
      const diag = await store.getAnalyticsDiagnostics();
      const chaptersCount = (content && Array.isArray(content.chapters)) ? content.chapters.length : 0;
      const healthy = Boolean(diag.storageConnected && chaptersCount > 0);
      return send(res, healthy ? 200 : 503, {
        ok: healthy,
        storageConnected: Boolean(diag.storageConnected),
        diagnosticCode: diag.diagnosticCode || (healthy ? "connected" : "storage_unavailable"),
        retryAfterSec: diag.retryAfterSec || null,
        historicalMigrated: Boolean(diag.historicalMigrated),
        storage: {
          mode: diag.storage && diag.storage.mode,
          label: diag.storage && diag.storage.label,
          persistent: Boolean(diag.storage && diag.storage.persistent)
        },
        catalogChapters: chaptersCount,
        totalStoredEvents: diag.totalStoredEvents || 0,
        lastEventAt: diag.lastEventAt || null,
        checkedAt: diag.checkedAt,
        error: diag.error || (chaptersCount === 0 ? "Student catalog content.json could not be loaded." : null)
      });
    } catch (err) {
      return send(res, 500, { ok: false, storageConnected: false, diagnosticCode: "storage_unavailable", error: err.message || "Analytics health check failed." });
    }
  }

  if (req.method === "POST" && TRACK_ACTIONS.has(action)) {
    const ip = getClientIp(req);
    if (!store.checkRateLimit(ip)) {
      res.setHeader("Retry-After", "60");
      return send(res, 429, { error: "Rate limit exceeded. Please slow down.", code: "rate_limited", retryAfterSec: 60 });
    }
    try {
      const payload = await parsePayload(req, action === "batch" ? 32 * 1024 : 16 * 1024);
      const content = loadBundledContentSafe();
      const result = action === "batch"
        ? await store.recordBatch(payload, { content })
        : await store.recordEvent(action, payload, { content });
      return send(res, 200, result);
    } catch (err) {
      if (err && err.retryAfterSec) res.setHeader("Retry-After", String(err.retryAfterSec));
      return send(res, err.status || 400, {
        error: err.message || "Analytics tracking error.",
        ...(err && err.code ? { code: err.code } : {}),
        ...(err && err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {})
      });
    }
  }

  if (req.method === "GET" && REPORT_ACTIONS.has(action)) {
    if (!isAuthorizedReportRequest(req)) {
      return send(res, 401, { error: "Authentication required to access analytics reports." });
    }
    try {
      const range = urlObj.searchParams.get("range") || "30d";
      const cls = urlObj.searchParams.get("cls") || "all";
      const term = urlObj.searchParams.get("term") || "all";
      const chapter = urlObj.searchParams.get("chapter") || "all";
      const level = urlObj.searchParams.get("level") || "all";
      const language = urlObj.searchParams.get("language") || "all";
      const forceRefresh = urlObj.searchParams.get("refresh") === "1";
      const content = loadBundledContentSafe();

      const report = await store.buildAnalyticsReport({ range, cls, term, chapter, level, language, forceRefresh, content });
      if (action === "classes") {
        return send(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, earliestDate: report.earliestDate, latestDate: report.latestDate, updatedAt: report.updatedAt, storage: report.storage, classes: report.classes });
      }
      if (action === "chapters") {
        return send(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, earliestDate: report.earliestDate, latestDate: report.latestDate, updatedAt: report.updatedAt, storage: report.storage, chapters: report.chapters });
      }
      if (action === "videos") {
        return send(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, earliestDate: report.earliestDate, latestDate: report.latestDate, updatedAt: report.updatedAt, storage: report.storage, videos: report.videos, difficulty: report.difficulty, languages: report.languages });
      }
      if (action === "manuals") {
        return send(res, 200, { range: report.range, timezone: report.timezone, startDate: report.startDate, endDate: report.endDate, earliestDate: report.earliestDate, latestDate: report.latestDate, updatedAt: report.updatedAt, storage: report.storage, manuals: report.manuals, difficulty: report.difficulty, languages: report.languages });
      }
      return send(res, 200, report);
    } catch (err) {
      return send(res, err.status || 500, { error: err.message || "Failed to generate analytics report." });
    }
  }

  return send(res, 405, { error: "Method or analytics endpoint not allowed." });
};
