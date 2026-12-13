"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const adminHandler = require("./lib/admin-handler");

const { ADMIN_DIR, PROJECT_ROOT, safeResolveInside } = adminHandler;
const HOST = process.env.MEDHA_ADMIN_HOST || "127.0.0.1";
const PORT = Number(process.env.MEDHA_ADMIN_PORT || 3030);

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

function serveStaticFile(req, res, absPath) {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const stat = fs.statSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";

  const range = req.headers.range;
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
  fs.createReadStream(absPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (pathname.startsWith("/api/")) {
      return await adminHandler.handleApi(req, res, parsedUrl);
    }

    // Security blocks: never serve secrets, git metadata, or server source over HTTP
    const lower = pathname.toLowerCase();
    if (
      lower.includes("/.git") ||
      lower.includes(".admin-auth.json") ||
      lower.includes("/.env") ||
      lower === "/admin/server.js" ||
      lower === "/admin/lib/admin-handler.js" ||
      lower === "/admin/api/index.js" ||
      lower === "/.gitignore"
    ) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Forbidden");
    }

    // Admin website routes
    if (pathname === "/admin") {
      res.writeHead(302, { Location: "/admin/" });
      return res.end();
    }
    if (pathname === "/admin/") {
      return serveStaticFile(req, res, path.join(ADMIN_DIR, "index.html"));
    }
    if (pathname.startsWith("/admin/")) {
      const safeAdmin = safeResolveInside(ADMIN_DIR, pathname.slice("/admin/".length));
      if (!safeAdmin) {
        res.writeHead(403);
        return res.end("Forbidden");
      }
      return serveStaticFile(req, res, safeAdmin);
    }

    // Student website preview & media assets
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^[/\\]+/, "");
    const safeProject = safeResolveInside(PROJECT_ROOT, rel);
    if (!safeProject) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    return serveStaticFile(req, res, safeProject);
  } catch (err) {
    console.error("[MEDHA Admin Server Error]", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message || "Internal server error" }));
    } else {
      res.end();
    }
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`MEDHA Local CMS & Preview Server running:`);
    console.log(`  Admin Panel:     http://${HOST}:${PORT}/admin/`);
    console.log(`  Student Preview: http://${HOST}:${PORT}/`);
  });
}

module.exports = {
  server,
  readContent: adminHandler.readContent,
  saveContent: adminHandler.saveContent,
  DATA_FILE: adminHandler.DATA_FILE,
  analyticsStore: adminHandler.analyticsStore
};
