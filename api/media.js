"use strict";

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

function decodePathSafe(p) {
  let cur = String(p || "");
  for (let i = 0; i < 3; i++) {
    try {
      const dec = decodeURIComponent(cur);
      if (dec === cur) break;
      cur = dec;
    } catch {
      break;
    }
  }
  return cur.replace(/^\/+/, "");
}

function inferMimeFromPath(filePath, fallback = "application/octet-stream") {
  const ext = path.extname(String(filePath || "").split("?")[0]).toLowerCase();
  const map = {
    ".mp4": "video/mp4",
    ".m4v": "video/x-m4v",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".pdf": "application/pdf"
  };
  return map[ext] || fallback;
}

function resolveMimeType(upstreamType, filePath) {
  const raw = String(upstreamType || "").split(";")[0].trim().toLowerCase();
  if (!raw || raw === "application/octet-stream" || raw === "binary/octet-stream") {
    return inferMimeFromPath(filePath, "video/mp4");
  }
  return upstreamType;
}

function collectPublishedBlobUrls() {
  const fp = path.resolve(__dirname, "..", "data", "content.json");
  if (!fs.existsSync(fp)) return new Map();
  const data = JSON.parse(fs.readFileSync(fp, "utf8"));
  const allowed = new Map();

  const registerUrl = rawUrl => {
    if (!rawUrl || !/\.blob\.vercel-storage\.com\//i.test(rawUrl)) return;
    try {
      const u = new URL(rawUrl);
      const rawP = u.pathname.replace(/^\/+/, "");
      const decP = decodePathSafe(rawP);
      if (rawP) allowed.set(rawP, rawUrl);
      if (decP) allowed.set(decP, rawUrl);
    } catch {}
  };

  (data.chapters || []).forEach(ch => {
    ["low", "medium", "high"].forEach(lv => {
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        if (v && v.url && v.status === "published") {
          registerUrl(v.url);
        }
      });
      ((ch.levelManuals && ch.levelManuals[lv]) || []).forEach(m => {
        if (m && m.url && m.status === "published") {
          registerUrl(m.url);
        }
      });
    });
  });

  (data.manuals || []).forEach(m => {
    if (m && m.url && m.status === "published") {
      registerUrl(m.url);
    }
  });

  return allowed;
}

function buildBlobHeadFallback(targetUrl, token) {
  try {
    if (process.env.VERCEL_BLOB_API_URL || process.env.MEDHA_FORCE_FETCH_BLOB === "1") return null;
    const sdk = require("@vercel/blob");
    if (sdk && typeof sdk.head === "function") {
      return sdk.head(targetUrl, { token });
    }
  } catch {}
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    return res.end("Method not allowed");
  }

  const urlObj = new URL(req.url || "/api/media", `https://${(req.headers && req.headers.host) || "localhost"}`);
  const rawQueryPath = String(urlObj.searchParams.get("path") || "").replace(/^\/+/, "");
  const decodedQueryPath = decodePathSafe(rawQueryPath);

  const isAllowedPrefix = p => p.startsWith("videos/") || p.startsWith("manuals/");
  if (!decodedQueryPath || !isAllowedPrefix(decodedQueryPath) || decodedQueryPath.includes("..")) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }

  const allowed = collectPublishedBlobUrls();
  const targetUrl = allowed.get(rawQueryPath) || allowed.get(decodedQueryPath);
  if (!targetUrl) {
    res.statusCode = 404;
    return res.end("Media not found");
  }

  const token = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (/\.private\.blob\.vercel-storage\.com\//i.test(targetUrl) && !token) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Medha-Media-Error", "missing_blob_token");
    return res.end(JSON.stringify({ error: "Private media storage is not configured on the server." }));
  }

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (req.headers && req.headers.range) headers.Range = String(req.headers.range);

  const abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
  const onAbort = () => {
    try { if (abortCtrl) abortCtrl.abort(); } catch {}
  };
  if (typeof req.on === "function") req.on("close", onAbort);
  if (typeof res.on === "function") res.on("close", onAbort);

  try {
    let upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      signal: abortCtrl ? abortCtrl.signal : undefined
    });

    // Some storage gateways reject HEAD directly; fall back to Vercel Blob head() metadata
    if (req.method === "HEAD" && (upstream.status === 405 || upstream.status === 400 || upstream.status === 501)) {
      const headPromise = buildBlobHeadFallback(targetUrl, token);
      if (headPromise) {
        const meta = await headPromise;
        if (meta && meta.size >= 0) {
          res.statusCode = 200;
          res.setHeader("Content-Type", resolveMimeType(meta.contentType, decodedQueryPath));
          res.setHeader("Content-Length", String(meta.size));
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Cache-Control", "private, max-age=300");
          return res.end();
        }
      }
    }

    // Detect store block / quota suspension / upstream auth errors cleanly without exposing storage details
    if (upstream.status === 401 || upstream.status === 402 || upstream.status === 403) {
      let bodyText = "";
      try { bodyText = await upstream.text(); } catch {}
      const isBlocked = /blocked|suspend|quota|limit/i.test(bodyText);
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Medha-Media-Error", isBlocked ? "blob_store_blocked" : "blob_auth_failed");
      return res.end(JSON.stringify({
        error: isBlocked
          ? "Private media storage is temporarily unavailable (store blocked or quota exceeded)."
          : "Private media storage authentication failed.",
        code: isBlocked ? "blob_store_blocked" : "blob_auth_failed"
      }));
    }

    if (upstream.status === 416) {
      res.statusCode = 416;
      const cr = upstream.headers.get("content-range");
      if (cr) res.setHeader("Content-Range", cr);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "no-store");
      return res.end();
    }

    if (!upstream.ok && upstream.status !== 206) {
      res.statusCode = upstream.status === 404 ? 404 : 502;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Medha-Media-Error", upstream.status === 404 ? "blob_not_found" : "upstream_error");
      return res.end(JSON.stringify({
        error: upstream.status === 404 ? "Requested media file could not be found." : "Unable to stream media asset."
      }));
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", resolveMimeType(upstream.headers.get("content-type"), decodedQueryPath));
    if (urlObj.searchParams.get("download") === "1") {
      const dlName = path.basename(decodedQueryPath).replace(/["\r\n]/g, "") || "geogebra-manual.pdf";
      res.setHeader("Content-Disposition", `attachment; filename="${dlName}"`);
    }
    res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    for (const h of ["content-length", "content-range", "etag", "last-modified"]) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    res.setHeader("Cache-Control", upstream.headers.get("cache-control") || "private, max-age=300");

    if (req.method === "HEAD" || !upstream.body) {
      return res.end();
    }

    await new Promise((resolve, reject) => {
      const stream = Readable.fromWeb(upstream.body);
      const cleanUp = () => {
        try { stream.destroy(); } catch {}
      };
      stream.on("error", err => {
        if (abortCtrl && abortCtrl.signal.aborted) return resolve();
        reject(err);
      });
      res.once("close", () => {
        cleanUp();
        resolve();
      });
      res.once("finish", resolve);
      stream.pipe(res);
    });
  } catch (err) {
    if (abortCtrl && abortCtrl.signal.aborted) return;
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Medha-Media-Error", "proxy_fetch_failed");
      res.end(JSON.stringify({ error: "Failed to stream media asset." }));
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    if (typeof req.removeListener === "function") req.removeListener("close", onAbort);
    if (typeof res.removeListener === "function") res.removeListener("close", onAbort);
  }
};
