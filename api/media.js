"use strict";

function collectPublishedBlobUrls() {
  const fs = require("fs");
  const path = require("path");
  const fp = path.resolve(__dirname, "..", "data", "content.json");
  if (!fs.existsSync(fp)) return new Map();
  const data = JSON.parse(fs.readFileSync(fp, "utf8"));
  const allowed = new Map();

  (data.chapters || []).forEach(ch => {
    ["low", "medium", "high"].forEach(lv => {
      ((ch.levels && ch.levels[lv]) || []).forEach(v => {
        if (v && v.url && v.status === "published" && /\.blob\.vercel-storage\.com\//i.test(v.url)) {
          try {
            const p = new URL(v.url).pathname.replace(/^\/+/, "");
            allowed.set(p, v.url);
          } catch {}
        }
      });
    });
  });

  (data.manuals || []).forEach(m => {
    if (m && m.url && m.status === "published" && /\.blob\.vercel-storage\.com\//i.test(m.url)) {
      try {
        const p = new URL(m.url).pathname.replace(/^\/+/, "");
        allowed.set(p, m.url);
      } catch {}
    }
  });

  return allowed;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    return res.end("Method not allowed");
  }
  const urlObj = new URL(req.url || "/api/media", `https://${(req.headers && req.headers.host) || "localhost"}`);
  const rawPath = String(urlObj.searchParams.get("path") || "").replace(/^\/+/, "");
  if (!rawPath || (!rawPath.startsWith("videos/") && !rawPath.startsWith("manuals/"))) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }

  const allowed = collectPublishedBlobUrls();
  const targetUrl = allowed.get(rawPath);
  if (!targetUrl) {
    res.statusCode = 404;
    return res.end("Media not found");
  }

  const token = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (/\.private\.blob\.vercel-storage\.com\//i.test(targetUrl) && !token) {
    res.statusCode = 503;
    return res.end("BLOB_READ_WRITE_TOKEN is required to serve private media blobs.");
  }
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (req.headers && req.headers.range) headers.Range = req.headers.range;

  try {
    const upstream = await fetch(targetUrl, { method: req.method, headers });
    res.statusCode = upstream.status;
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    res.setHeader("cache-control", upstream.headers.get("cache-control") || "private, max-age=300");
    if (req.method === "HEAD" || !upstream.body) return res.end();
    const { Readable } = require("stream");
    await new Promise((resolve, reject) => {
      const stream = Readable.fromWeb(upstream.body);
      stream.on("error", reject);
      res.once("finish", resolve);
      stream.pipe(res);
    });
  } catch {
    res.statusCode = 502;
    res.end("Failed to fetch media asset");
  }
};
