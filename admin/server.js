"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const adminHandler = require("./lib/admin-handler");

const { ADMIN_DIR, PROJECT_ROOT, safeResolveInside } = adminHandler;
const IS_VERCEL = process.env.VERCEL === "1" || process.env.VERCEL === "true";

// Explicit static paths ensure Vercel's Node File Tracer bundles all admin UI assets into /var/task/admin
const BUNDLED_ADMIN_FILES = {
  html: path.join(__dirname, "index.html"),
  css: path.join(__dirname, "admin.css"),
  js: path.join(__dirname, "admin.js"),
  favicon: path.join(__dirname, "favicon.svg")
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".txt": "text/plain; charset=utf-8"
};

const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="medhaPiBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#14206b"/><stop offset="100%" stop-color="#2d479e"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#medhaPiBg)"/><path fill="#ffffff" d="M15.2 26.2C16.2 21.4 19.6 19 25 19H49.2V24.6H42.6V41.6C42.6 44.3 43.7 45.6 45.7 45.6C46.9 45.6 47.9 45 48.9 44L50.8 47.7C49 49.6 46.5 50.6 43.5 50.6C38.8 50.6 36.8 47.6 36.8 41.8V24.6H29.4L27.7 41.8C27.1 46.7 25.2 49.6 21.8 50.7L18.2 46.8C20.6 45.5 21.8 43.3 22.3 39.8L23.8 24.6H22C19.8 24.6 18.4 25.4 17.6 27.1L15.2 26.2Z"/></svg>';

function sendSmallStaticFile(req, res, absPath) {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const ext = path.extname(absPath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const body = fs.readFileSync(absPath);
  res.writeHead(200, {
    "Content-Length": body.length,
    "Content-Type": mime,
    "Cache-Control": ext === ".json" ? "no-store" : "no-cache, must-revalidate"
  });
  if ((req.method || "GET").toUpperCase() === "HEAD") return res.end();
  return res.end(body);
}

function serveStaticFile(req, res, absPath) {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const stat = fs.statSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";

  const range = req.headers && req.headers.range;
  if (range && (ext === ".mp4" || ext === ".webm" || ext === ".mov" || ext === ".m4v")) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
        return res.end();
      }
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": mime
      });
      return fs.createReadStream(absPath, { start, end }).pipe(res);
    }
  }

  res.writeHead(200, {
    "Content-Length": stat.size,
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": ext === ".json" ? "no-store" : "no-cache"
  });
  if ((req.method || "GET").toUpperCase() === "HEAD") return res.end();
  return fs.createReadStream(absPath).pipe(res);
}

/**
 * Primary Vercel Node.js serverless handler & shared HTTP request handler.
 */
async function appHandler(req, res) {
  try {
    const rawUrl = req.url || "/";
    const host = (req.headers && req.headers.host) || "localhost";
    const parsedUrl = new URL(rawUrl, `http://${host}`);
    const pathname = decodeURIComponent(parsedUrl.pathname || "/");

    if (pathname.startsWith("/api/")) {
      return await adminHandler.handleApi(req, res, parsedUrl);
    }

    // Lightweight favicon handling (prevents unnecessary 404/500 logs)
    if (pathname === "/favicon.ico") {
      res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
      return res.end();
    }
    if (pathname === "/favicon.svg" || pathname === "/admin/favicon.svg") {
      if (fs.existsSync(BUNDLED_ADMIN_FILES.favicon)) {
        return sendSmallStaticFile(req, res, BUNDLED_ADMIN_FILES.favicon);
      }
      const buf = Buffer.from(FAVICON_SVG, "utf8");
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Content-Length": buf.length,
        "Cache-Control": "public, max-age=86400"
      });
      return res.end((req.method || "GET").toUpperCase() === "HEAD" ? undefined : buf);
    }

    // Security blocks: never serve secrets, git metadata, config, or backend code over HTTP
    const lower = pathname.toLowerCase();
    if (
      lower.includes("/.git") ||
      lower.includes("/.migration-artifacts") ||
      lower.includes(".admin-auth.json") ||
      lower.includes("/.env") ||
      lower === "/data/analytics.json" ||
      lower.startsWith("/scripts/") ||
      lower.startsWith("/tests/") ||
      lower.startsWith("/lib/") ||
      lower.startsWith("/api") ||
      lower === "/server.js" ||
      lower === "/server.cjs" ||
      lower === "/local-server.js" ||
      lower === "/package.json" ||
      lower === "/package-lock.json" ||
      lower === "/vercel.json" ||
      lower === "/deployment.md" ||
      lower === "/admin/server.js" ||
      lower === "/admin/server.cjs" ||
      lower === "/admin/local-server.js" ||
      lower === "/admin/lib/admin-handler.js" ||
      lower === "/admin/api/index.js" ||
      lower === "/.gitignore"
    ) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Forbidden");
    }

    // Admin static assets (supports both Vercel root `/` and local `/admin/`)
    if (IS_VERCEL) {
      if (pathname === "/" || pathname === "/index.html" || pathname === "/admin" || pathname === "/admin/" || pathname === "/admin/index.html") {
        return sendSmallStaticFile(req, res, BUNDLED_ADMIN_FILES.html);
      }
      if (pathname === "/admin.css" || pathname === "/admin/admin.css") {
        return sendSmallStaticFile(req, res, BUNDLED_ADMIN_FILES.css);
      }
      if (pathname === "/admin.js" || pathname === "/admin/admin.js") {
        return sendSmallStaticFile(req, res, BUNDLED_ADMIN_FILES.js);
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }

    // Local development routes
    if (pathname === "/admin") {
      res.writeHead(302, { Location: "/admin/" });
      return res.end();
    }
    if (pathname === "/admin/") {
      return serveStaticFile(req, res, BUNDLED_ADMIN_FILES.html);
    }
    if (pathname.startsWith("/admin/")) {
      const safeAdmin = safeResolveInside(ADMIN_DIR, pathname.slice("/admin/".length));
      if (!safeAdmin) {
        res.writeHead(403);
        return res.end("Forbidden");
      }
      return serveStaticFile(req, res, safeAdmin);
    }

    // Local student website preview & media assets
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^[/\\]+/, "");
    const safeProject = safeResolveInside(PROJECT_ROOT, rel);
    if (!safeProject) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    const relPosix = rel.replace(/\\/g, "/");
    if ((relPosix.startsWith("src/Videos/") || relPosix.startsWith("manuals/")) && !relPosix.startsWith("manuals/workshop_manuals/")) {
      try {
        const content = adminHandler.readContent();
        let hasPublished = false;
        let hasUnpublishedOnly = false;
        for (const ch of (content.chapters || [])) {
          for (const lv of ["low", "medium", "high"]) {
            for (const v of ((ch.levels && ch.levels[lv]) || [])) {
              if (!v) continue;
              const matchUrl = String(v.url || "").replace(/^\/+/, "") === relPosix;
              const matchPend = v.pendingReplacement && String(v.pendingReplacement.targetRelPath || "").replace(/^\/+/, "") === relPosix;
              if (matchUrl && (!v.status || v.status === "published")) hasPublished = true;
              else if (matchUrl || matchPend) hasUnpublishedOnly = true;
            }
          }
        }
        for (const m of (content.manuals || [])) {
          if (!m) continue;
          const matchUrl = String(m.url || "").replace(/^\/+/, "") === relPosix;
          const matchPend = m.pendingReplacement && String(m.pendingReplacement.targetRelPath || "").replace(/^\/+/, "") === relPosix;
          if (matchUrl && (!m.status || m.status === "published")) hasPublished = true;
          else if (matchUrl || matchPend) hasUnpublishedOnly = true;
        }
        if (hasUnpublishedOnly && !hasPublished) {
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
          return res.end("Forbidden: Unpublished draft media cannot be accessed publicly before publishing.");
        }
      } catch {}
    }
    return serveStaticFile(req, res, safeProject);
  } catch (err) {
    console.error("[MEDHA Admin Server Error]", err);
    if (!res.headersSent) {
      const status = Number(err && (err.status || err.statusCode)) || 500;
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: (err && err.message) || "Internal server error", ...(err && err.code ? { code: err.code } : {}) }));
    } else {
      res.end();
    }
  }
}

// Expose both CommonJS function export and .default for Vercel /var/task/admin/server.cjs interop
appHandler.default = appHandler;
appHandler.readContent = adminHandler.readContent;
appHandler.saveContent = adminHandler.saveContent;
appHandler.DATA_FILE = adminHandler.DATA_FILE;
appHandler.analyticsStore = adminHandler.analyticsStore;
appHandler.createServer = () => http.createServer(appHandler);

let cachedLocalServer = null;
Object.defineProperty(appHandler, "server", {
  enumerable: true,
  configurable: true,
  get() {
    if (!cachedLocalServer) cachedLocalServer = http.createServer(appHandler);
    return cachedLocalServer;
  }
});

// Only start a local listener if invoked directly outside Vercel
if (require.main === module && !IS_VERCEL) {
  const HOST = process.env.MEDHA_ADMIN_HOST || "127.0.0.1";
  const PORT = Number(process.env.MEDHA_ADMIN_PORT || 3030);
  appHandler.server.listen(PORT, HOST, () => {
    console.log(`MEDHA Local CMS & Preview Server running:`);
    console.log(`  Admin Panel:     http://${HOST}:${PORT}/admin/`);
    console.log(`  Student Preview: http://${HOST}:${PORT}/`);
  });
}

module.exports = appHandler;
