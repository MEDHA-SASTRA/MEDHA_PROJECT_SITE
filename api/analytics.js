"use strict";

const crypto = require("crypto");
const store = require("../lib/analytics-store");

const TRACK_ACTIONS = new Set(["visit", "class", "term", "chapter", "video-click", "watch-time"]);
const REPORT_ACTIONS = new Set(["summary", "classes", "chapters", "videos"]);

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

async function parsePayload(req) {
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
      if (size > 16 * 1024) {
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

  if (req.method === "POST" && TRACK_ACTIONS.has(action)) {
    const ip = getClientIp(req);
    if (!store.checkRateLimit(ip)) {
      return send(res, 429, { error: "Rate limit exceeded. Please slow down." });
    }
    try {
      const payload = await parsePayload(req);
      const result = await store.recordEvent(action, payload);
      return send(res, 200, result);
    } catch (err) {
      return send(res, err.status || 400, { error: err.message || "Analytics tracking error." });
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

      const report = await store.buildAnalyticsReport({ range, cls, term, chapter, level });
      if (action === "classes") {
        return send(res, 200, { range: report.range, updatedAt: report.updatedAt, storage: report.storage, classes: report.classes });
      }
      if (action === "chapters") {
        return send(res, 200, { range: report.range, updatedAt: report.updatedAt, storage: report.storage, chapters: report.chapters });
      }
      if (action === "videos") {
        return send(res, 200, { range: report.range, updatedAt: report.updatedAt, storage: report.storage, videos: report.videos, difficulty: report.difficulty });
      }
      return send(res, 200, report);
    } catch (err) {
      return send(res, err.status || 500, { error: err.message || "Failed to generate analytics report." });
    }
  }

  return send(res, 405, { error: "Method or analytics endpoint not allowed." });
};
