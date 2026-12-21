#!/usr/bin/env node
"use strict";

/**
 * MEDHA — One-Time Local Migration Script
 * Migrates Class 6 Private Vercel Blob videos into local project source folders
 * for GitHub repository storage (`src/Videos/Class_6/...`), while preserving
 * video IDs, titles, language classifications, ordering, status, and analytics.
 *
 * Modes:
 *   --dry-run                  Inspect & report migration plan without changing files
 *   --download                 Download from Private Blob (if accessible) and verify
 *   --resume                   Resume interrupted/missing downloads or local copies
 *   --local-source <dir>       Match & import local original video files when Blob is quota-locked
 *   --apply                    Backup content.json and update verified entries to local paths
 *   --check-access             Run only the minimal 1-request authenticated Blob access check
 *   --include-drafts           Check Private Blob cms/draft-content.json if Blob access works
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const CONTENT_FILE = path.join(PROJECT_ROOT, "data", "content.json");
const ARTIFACTS_DIR = path.join(PROJECT_ROOT, ".migration-artifacts");
const STATE_FILE = path.join(ARTIFACTS_DIR, "migration-state.json");
const REPORT_JSON_FILE = path.join(ARTIFACTS_DIR, "migration-report.json");
const REPORT_MD_FILE = path.join(ARTIFACTS_DIR, "migration-report.md");

const GITHUB_HARD_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MiB
const GITHUB_WARN_LIMIT_BYTES = 50 * 1024 * 1024;  // 50 MiB
const VIDEO_EXTS = new Set([".mp4", ".m4v", ".webm", ".mov"]);

function loadEnvSafe() {
  const env = Object.assign({}, process.env);
  for (const rel of [".env", path.join("admin", ".env")]) {
    const fp = path.join(PROJECT_ROOT, rel);
    if (!fs.existsSync(fp)) continue;
    const lines = fs.readFileSync(fp, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
      if (!m) continue;
      if (env[m[1]] === undefined || env[m[1]] === "") {
        env[m[1]] = m[2].replace(/^['"]|['"]$/g, "").trim();
      }
    }
  }
  return env;
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    download: false,
    resume: false,
    apply: false,
    checkAccess: false,
    includeDrafts: false,
    localSource: "",
    targetClass: 6,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--download") opts.download = true;
    else if (a === "--resume") { opts.resume = true; opts.download = true; }
    else if (a === "--apply") opts.apply = true;
    else if (a === "--check-access") opts.checkAccess = true;
    else if (a === "--include-drafts") opts.includeDrafts = true;
    else if (a === "--local-source" && argv[i + 1]) opts.localSource = path.resolve(argv[++i]);
    else if (a.startsWith("--local-source=")) opts.localSource = path.resolve(a.slice("--local-source=".length));
    else if (a === "--class" && argv[i + 1]) opts.targetClass = Number(argv[++i]) || 6;
    else if (a === "--help" || a === "-h") opts.help = true;
  }
  if (!opts.dryRun && !opts.download && !opts.apply && !opts.checkAccess && !opts.localSource) {
    opts.dryRun = true;
  }
  return opts;
}

function decodeSafe(str) {
  let cur = String(str || "");
  for (let i = 0; i < 3; i++) {
    try {
      const dec = decodeURIComponent(cur);
      if (dec === cur) break;
      cur = dec;
    } catch {
      break;
    }
  }
  return cur;
}

function sanitizeFileName(name, fallback = "video.mp4") {
  const clean = path.basename(decodeSafe(String(name || ""))).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return clean || fallback;
}

function stripUploadSuffix(fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  // Admin upload appends _<base36timestamp> (7-9 chars) before extension
  const stripped = base.replace(/_[a-z0-9]{7,10}$/i, "");
  return { base, stripped, ext: ext.toLowerCase() };
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function termFolderName(termKey) {
  if (termKey === "full") return "Full_Syllabus";
  if (termKey === null || termKey === undefined || termKey === "" || termKey === "direct") return "Direct";
  return `Term_${String(termKey).replace(/[^a-z0-9_-]/gi, "_")}`;
}

function levelFolderName(levelKey) {
  const k = String(levelKey || "low").toLowerCase();
  if (k === "medium") return "Medium";
  if (k === "high") return "High";
  return "Low";
}

function normalizeLanguage(lang) {
  return String(lang || "").trim().toLowerCase() === "ta" ? "ta" : "en";
}

function isBlobUrl(url) {
  return /\.blob\.vercel-storage\.com\//i.test(String(url || ""));
}

function hasValidVideoHeader(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size <= 0) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(Math.min(64, st.size));
      fs.readSync(fd, buf, 0, buf.length, 0);
      const ext = path.extname(filePath).toLowerCase();
      if (ext === ".webm") {
        return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
      }
      const head = buf.toString("latin1");
      return /(ftyp|moov|mdat|free|wide|skip|pnot)/.test(head);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const rs = fs.createReadStream(filePath);
    rs.on("data", c => h.update(c));
    rs.on("end", () => resolve(h.digest("hex")));
    rs.on("error", reject);
  });
}

function buildMigrationPlan(contentData, targetClass = 6, draftContentData = null) {
  const sources = [{ label: "content.json", data: contentData }];
  if (draftContentData && Array.isArray(draftContentData.chapters)) {
    sources.push({ label: "cms/draft-content.json", data: draftContentData });
  }

  const seenIds = new Set();
  const targetVideos = [];
  const otherClassBlobs = [];
  const usedDestRelPaths = new Set();

  for (const src of sources) {
    for (const ch of (src.data.chapters || [])) {
      const clsNum = Number(ch.cls);
      for (const lv of ["low", "medium", "high"]) {
        for (const v of ((ch.levels && ch.levels[lv]) || [])) {
          if (!v || !v.url || !isBlobUrl(v.url)) continue;
          const uniqueKey = `${src.label}::${v.id || v.url}`;
          if (seenIds.has(v.id || v.url)) continue;
          seenIds.add(v.id || v.url);

          let urlPathname = "";
          try { urlPathname = new URL(v.url).pathname.replace(/^\/+/, ""); } catch {}
          const origName = sanitizeFileName(urlPathname.split("/").pop() || `${v.id || "video"}.mp4`);
          const lang = normalizeLanguage(v.language);

          const item = {
            source: src.label,
            id: v.id || "",
            cls: clsNum,
            termKey: ch.termKey ?? null,
            chapterId: ch.id,
            chapterNo: Number(ch.no || 0),
            chapterTitle: ch.title || "",
            level: lv,
            language: lang,
            title: v.title || origName,
            blobUrl: v.url,
            blobPathname: urlPathname,
            originalFilename: origName,
            expectedSizeBytes: Number(v.sizeBytes || 0),
            status: v.status || "published"
          };

          if (clsNum !== targetClass) {
            otherClassBlobs.push(item);
            continue;
          }

          // Organize: src/Videos/Class_6/Term_<t>/Chapter_<n>/<Low|Medium|High>/<en|ta>/<filename>
          const dirParts = [
            "src",
            "Videos",
            `Class_${clsNum}`,
            termFolderName(ch.termKey),
            `Chapter_${Number(ch.no || 0)}`,
            levelFolderName(lv),
            lang
          ];
          let candidateName = origName;
          let relPath = [...dirParts, candidateName].join("/");
          let suffix = 2;
          while (usedDestRelPaths.has(relPath.toLowerCase())) {
            const ext = path.extname(origName);
            const base = path.basename(origName, ext);
            candidateName = `${base}_${suffix}${ext}`;
            relPath = [...dirParts, candidateName].join("/");
            suffix += 1;
          }
          usedDestRelPaths.add(relPath.toLowerCase());

          item.destRelPath = relPath;
          item.destAbsPath = path.join(PROJECT_ROOT, ...relPath.split("/"));
          item.githubLimitExceeded = item.expectedSizeBytes > GITHUB_HARD_LIMIT_BYTES;
          item.githubSizeWarning = item.expectedSizeBytes > GITHUB_WARN_LIMIT_BYTES;
          targetVideos.push(item);
        }
      }
    }
  }

  // Detect duplicate Blob URLs across target videos
  const urlCounts = new Map();
  targetVideos.forEach(v => urlCounts.set(v.blobUrl, (urlCounts.get(v.blobUrl) || 0) + 1));
  const duplicateBlobUrls = targetVideos.filter(v => urlCounts.get(v.blobUrl) > 1).map(v => v.blobUrl);

  return { targetVideos, otherClassBlobs, duplicateBlobUrls };
}

async function checkBlobAccess(sampleBlobUrl, token) {
  if (!token) {
    return { accessible: false, reason: "missing_token", message: "BLOB_READ_WRITE_TOKEN is not set in environment or admin/.env." };
  }
  if (!sampleBlobUrl) {
    return { accessible: false, reason: "no_blob_videos", message: "No Blob videos found to probe." };
  }
  try {
    // Minimal 1-byte Range request avoids wasting Advanced list() operations or downloading files
    const res = await fetch(sampleBlobUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Range: "bytes=0-0"
      }
    });
    if (res.status === 200 || res.status === 206) {
      if (res.body && typeof res.body.cancel === "function") {
        try { await res.body.cancel(); } catch {}
      }
      return { accessible: true, status: res.status };
    }
    const text = await res.text().catch(() => "");
    const isBlocked = res.status === 403 && /blocked|suspend|quota|limit/i.test(text);
    return {
      accessible: false,
      status: res.status,
      reason: isBlocked ? "quota_blocked" : "http_error",
      message: text.trim() || `HTTP ${res.status}`
    };
  } catch (err) {
    return {
      accessible: false,
      reason: "network_error",
      message: err.message || "Network connection failed"
    };
  }
}

async function fetchDraftContentIfAccessible(token, opts) {
  if (!opts.includeDrafts || !token) return null;
  try {
    const sdk = require("@vercel/blob");
    const res = await sdk.get("cms/draft-content.json", { token, access: "private", useCache: false });
    if (!res || !res.stream) return null;
    const raw = await new Response(res.stream).text();
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function downloadOneFromBlob(item, index, total, token, customFetch = global.fetch) {
  fs.mkdirSync(path.dirname(item.destAbsPath), { recursive: true });
  const tmpPath = `${item.destAbsPath}.part`;

  // Skip already verified complete destination file without overwriting
  if (fs.existsSync(item.destAbsPath)) {
    const st = fs.statSync(item.destAbsPath);
    const sizeMatch = item.expectedSizeBytes > 0 ? st.size === item.expectedSizeBytes : st.size > 0;
    if (sizeMatch && hasValidVideoHeader(item.destAbsPath)) {
      return { ok: true, skipped: true, sizeBytes: st.size, sha256: await sha256File(item.destAbsPath) };
    }
  }

  let resumeFrom = 0;
  if (fs.existsSync(tmpPath)) {
    const stTmp = fs.statSync(tmpPath);
    if (stTmp.size > 0 && (item.expectedSizeBytes === 0 || stTmp.size < item.expectedSizeBytes)) {
      resumeFrom = stTmp.size;
    } else {
      fs.unlinkSync(tmpPath);
    }
  }

  const headers = { Authorization: `Bearer ${token}` };
  if (resumeFrom > 0) headers.Range = `bytes=${resumeFrom}-`;

  const res = await customFetch(item.blobUrl, { method: "GET", headers });
  if (res.status === 403 || res.status === 402 || res.status === 401) {
    const msg = await res.text().catch(() => "");
    return {
      ok: false,
      quotaBlocked: /blocked|suspend|quota|limit/i.test(msg) || res.status === 403,
      status: res.status,
      error: msg.trim() || `Blob download denied (${res.status})`
    };
  }
  if (res.status === 416 && resumeFrom > 0) {
    // Temp file may already hold complete payload; verify before restarting
    if (item.expectedSizeBytes > 0 && resumeFrom === item.expectedSizeBytes && hasValidVideoHeader(tmpPath)) {
      fs.renameSync(tmpPath, item.destAbsPath);
      return { ok: true, resumed: true, sizeBytes: resumeFrom, sha256: await sha256File(item.destAbsPath) };
    }
    fs.unlinkSync(tmpPath);
    return await downloadOneFromBlob(item, index, total, token, customFetch);
  }
  if (!res.ok && res.status !== 206) {
    return { ok: false, status: res.status, error: `HTTP ${res.status} downloading Blob video` };
  }

  const appending = res.status === 206 && resumeFrom > 0;
  const totalExpected = appending
    ? resumeFrom + Number(res.headers.get("content-length") || 0)
    : Number(res.headers.get("content-length") || item.expectedSizeBytes || 0);

  if (!appending && fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  const ws = fs.createWriteStream(tmpPath, { flags: appending ? "a" : "w" });
  const nodeStream = Readable.fromWeb(res.body);

  let downloaded = resumeFrom;
  let lastLog = 0;

  await new Promise((resolve, reject) => {
    nodeStream.on("data", chunk => {
      downloaded += chunk.length;
      const now = Date.now();
      if (process.stdout.isTTY && now - lastLog > 200) {
        lastLog = now;
        const pct = totalExpected > 0 ? `${Math.min(100, Math.round((downloaded / totalExpected) * 100))}%` : formatBytes(downloaded);
        process.stdout.write(`\rDownloading video ${index} of ${total}: ${item.originalFilename} (${pct})   `);
      }
      if (!ws.write(chunk)) {
        nodeStream.pause();
        ws.once("drain", () => nodeStream.resume());
      }
    });
    nodeStream.on("end", () => ws.end(resolve));
    nodeStream.on("error", err => {
      ws.destroy();
      reject(err);
    });
    ws.on("error", err => {
      nodeStream.destroy();
      reject(err);
    });
  });

  if (process.stdout.isTTY) process.stdout.write("\n");

  const finalStat = fs.statSync(tmpPath);
  if (finalStat.size <= 0) {
    fs.unlinkSync(tmpPath);
    return { ok: false, error: "Downloaded file is 0 bytes" };
  }
  if (item.expectedSizeBytes > 0 && finalStat.size !== item.expectedSizeBytes) {
    return {
      ok: false,
      error: `Downloaded size mismatch (${finalStat.size} vs expected ${item.expectedSizeBytes} bytes). Kept partial .part for --resume.`
    };
  }
  if (!hasValidVideoHeader(tmpPath)) {
    fs.unlinkSync(tmpPath);
    return { ok: false, error: "Downloaded file failed MP4/WebM container signature check." };
  }

  fs.renameSync(tmpPath, item.destAbsPath);
  return { ok: true, sizeBytes: finalStat.size, sha256: await sha256File(item.destAbsPath) };
}

function scanLocalOriginals(dirPath) {
  const results = [];
  if (!dirPath || !fs.existsSync(dirPath)) return results;
  const walk = cur => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "node_modules" || ent.name === ".git" || ent.name === ".migration-artifacts") continue;
        walk(full);
      } else if (ent.isFile() && VIDEO_EXTS.has(path.extname(ent.name).toLowerCase())) {
        const st = fs.statSync(full);
        if (st.size > 0) {
          results.push({
            absPath: full,
            name: ent.name,
            lowerName: ent.name.toLowerCase(),
            sizeBytes: st.size
          });
        }
      }
    }
  };
  walk(dirPath);
  return results;
}

function matchLocalOriginal(item, localFiles) {
  const expectedLower = item.originalFilename.toLowerCase();
  const expectedStripped = (stripUploadSuffix(item.originalFilename).stripped + path.extname(item.originalFilename)).toLowerCase();

  // Priority 1: Exact filename match (or stripping Blob upload timestamp suffix on expected filename) AND exact byte size match
  const exactBoth = localFiles.filter(f =>
    (f.lowerName === expectedLower || f.lowerName === expectedStripped) &&
    (item.expectedSizeBytes === 0 || f.sizeBytes === item.expectedSizeBytes)
  );
  if (exactBoth.length === 1) return { status: "matched", file: exactBoth[0], reason: "exact_name_and_size" };
  if (exactBoth.length > 1) return { status: "ambiguous", candidates: exactBoth.map(c => c.absPath), reason: "multiple_name_size_matches" };

  // Priority 2: Exact filename match alone (ignoring Blob upload suffix)
  const exactName = localFiles.filter(f => f.lowerName === expectedLower || f.lowerName === expectedStripped);
  if (exactName.length === 1) return { status: "matched", file: exactName[0], reason: "exact_filename" };
  if (exactName.length > 1) return { status: "ambiguous", candidates: exactName.map(c => c.absPath), reason: "multiple_filename_matches" };

  // Priority 3: Exact non-zero file size match ONLY if strictly unique across entire scan
  if (item.expectedSizeBytes > 0) {
    const exactSize = localFiles.filter(f => f.sizeBytes === item.expectedSizeBytes);
    if (exactSize.length === 1) return { status: "matched", file: exactSize[0], reason: "unique_byte_size" };
    if (exactSize.length > 1) return { status: "ambiguous", candidates: exactSize.map(c => c.absPath), reason: "duplicate_byte_size" };
  }

  return { status: "missing" };
}

async function copyLocalFileSafe(srcAbs, destAbs) {
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  if (fs.existsSync(destAbs)) {
    const s1 = fs.statSync(srcAbs);
    const s2 = fs.statSync(destAbs);
    if (s1.size === s2.size && hasValidVideoHeader(destAbs)) {
      return { ok: true, skipped: true, sizeBytes: s2.size, sha256: await sha256File(destAbs) };
    }
  }
  const tmpPath = `${destAbs}.part`;
  await new Promise((resolve, reject) => {
    const rs = fs.createReadStream(srcAbs);
    const ws = fs.createWriteStream(tmpPath);
    rs.on("error", reject);
    ws.on("error", reject);
    ws.on("finish", resolve);
    rs.pipe(ws);
  });
  if (!hasValidVideoHeader(tmpPath)) {
    fs.unlinkSync(tmpPath);
    return { ok: false, error: "Local file failed MP4/WebM container signature check." };
  }
  fs.renameSync(tmpPath, destAbs);
  const st = fs.statSync(destAbs);
  return { ok: true, sizeBytes: st.size, sha256: await sha256File(destAbs) };
}

function isVerifiedDestFile(item) {
  if (!item.destAbsPath || !fs.existsSync(item.destAbsPath)) return null;
  const st = fs.statSync(item.destAbsPath);
  if (st.size <= 0) return null;
  if (item.expectedSizeBytes > 0 && st.size !== item.expectedSizeBytes) return null;
  if (!hasValidVideoHeader(item.destAbsPath)) return null;
  return st.size;
}

function writeReports(report) {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.writeFileSync(REPORT_JSON_FILE, JSON.stringify(report, null, 2), "utf8");

  const md = [
    "# MEDHA Class 6 Video Migration Report",
    "",
    `- Generated: ${report.generatedAt}`,
    `- Mode: \`${report.mode}\``,
    `- Total Class 6 Blob Videos Identified: **${report.summary.totalIdentified}** (non-Class-6 Blob videos skipped: **${report.summary.skippedOtherClasses}**)`,
    `- Successfully Migrated / Downloaded & Verified: **${report.summary.downloadedVerified}**`,
    `- Failed Downloads: **${report.summary.failedCount}**`,
    `- Missing / Pending Local Files: **${report.summary.missingCount}**`,
    `- Ambiguous Local Matches: **${report.summary.ambiguousCount}**`,
    `- Duplicate Blob URLs: **${report.summary.duplicateCount}**`,
    `- Oversized (>100 MiB GitHub limit): **${report.summary.oversizedCount}**`,
    `- Total Video Size: **${formatBytes(report.summary.totalExpectedBytes)}** (Downloaded locally: **${formatBytes(report.summary.totalDownloadedBytes)}**)`,
    `- Metadata Applied to \`content.json\`: **${report.summary.appliedCount}**`,
    "",
    report.accessCheck ? `- Blob Access Check: \`${report.accessCheck.accessible ? "ACCESSIBLE" : report.accessCheck.reason}\` (${report.accessCheck.message || `HTTP ${report.accessCheck.status || 200}`})` : "",
    "",
    "## Video Mapping",
    "",
    "| # | Term | Ch | Level | Lang | Title | Size | Status | Old Blob URL | New Local Path | State |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...report.items.map((x, idx) =>
      `| ${idx + 1} | ${x.termKey ?? "direct"} | ${x.chapterNo} | ${x.level} | ${x.language} | ${String(x.title).replace(/\|/g, "/")} | ${formatBytes(x.expectedSizeBytes)} | ${x.status} | ${x.blobUrl} | ${x.destRelPath} | ${x.migrationStatus} |`
    )
  ].filter(Boolean).join("\n");

  fs.writeFileSync(REPORT_MD_FILE, md + "\n", "utf8");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Usage:
  node scripts/migrate-blob-videos-to-github.js --dry-run
  node scripts/migrate-blob-videos-to-github.js --check-access
  node scripts/migrate-blob-videos-to-github.js --download
  node scripts/migrate-blob-videos-to-github.js --resume
  node scripts/migrate-blob-videos-to-github.js --local-source "D:\\path\\to\\original_videos" [--dry-run | --apply]
  node scripts/migrate-blob-videos-to-github.js --apply`);
    return 0;
  }

  if (!fs.existsSync(CONTENT_FILE)) {
    throw new Error(`Could not find ${CONTENT_FILE}`);
  }
  const env = loadEnvSafe();
  const token = String(env.BLOB_READ_WRITE_TOKEN || "").trim();
  const contentRaw = fs.readFileSync(CONTENT_FILE, "utf8");
  const contentData = JSON.parse(contentRaw);
  const draftContentData = await fetchDraftContentIfAccessible(token, opts);

  const { targetVideos, otherClassBlobs, duplicateBlobUrls } = buildMigrationPlan(contentData, opts.targetClass, draftContentData);
  const totalExpectedBytes = targetVideos.reduce((s, v) => s + v.expectedSizeBytes, 0);
  const oversizedFiles = targetVideos.filter(v => v.githubLimitExceeded);

  console.log(`\nMEDHA Video Migration (Target: Class ${opts.targetClass})`);
  console.log(`Identified ${targetVideos.length} Blob videos in Class ${opts.targetClass} (expected: 43, difference: ${targetVideos.length - 43}, total size: ${formatBytes(totalExpectedBytes)}).`);
  if (otherClassBlobs.length > 0) {
    console.log(`Skipped ${otherClassBlobs.length} Blob videos belonging to other classes.`);
  }
  if (oversizedFiles.length > 0) {
    console.warn(`WARNING: ${oversizedFiles.length} file(s) exceed GitHub's 100 MiB limit:`);
    oversizedFiles.forEach(f => {
      console.warn(`  - ${f.originalFilename} (${formatBytes(f.expectedSizeBytes)}). Compress manually before commit, e.g.: ffmpeg -i "${f.originalFilename}" -c:v libx264 -crf 26 -preset medium -c:a aac -b:a 128k out.mp4`);
    });
  }

  let accessCheck = null;
  if (opts.checkAccess || opts.download) {
    console.log("\nRunning minimal authenticated Blob access check (1 probe request)...");
    accessCheck = await checkBlobAccess(targetVideos[0] && targetVideos[0].blobUrl, token);
    if (opts.checkAccess) {
      console.log("Blob Access Check:", JSON.stringify(accessCheck));
    }
    if (!accessCheck.accessible && !opts.localSource) {
      console.warn(`\nBlob Storage Access Restricted [${accessCheck.reason}]: ${accessCheck.message}`);
      console.warn("Stopped requests cleanly without retries to respect quota/restriction. Original Blob URLs & metadata are preserved.");
      console.warn("Options:");
      console.warn("  1) Migrate local original MP4 files immediately:");
      console.warn('     node scripts/migrate-blob-videos-to-github.js --local-source "D:\\Your\\VideosFolder" --dry-run');
      console.warn("  2) Or resume Blob download once quota resets:");
      console.warn("     node scripts/migrate-blob-videos-to-github.js --resume\n");
    }
  }

  const localFiles = opts.localSource ? scanLocalOriginals(opts.localSource) : [];
  if (opts.localSource) {
    console.log(`Scanned local source "${opts.localSource}": found ${localFiles.length} video file(s).`);
  }

  const downloaded = [];
  const failed = [];
  const missing = [];
  const ambiguous = [];

  for (let i = 0; i < targetVideos.length; i++) {
    const item = targetVideos[i];
    const verifiedSize = isVerifiedDestFile(item);

    if (verifiedSize !== null) {
      item.migrationStatus = "verified_local";
      item.downloadedBytes = verifiedSize;
      downloaded.push(item);
      continue;
    }

    if (opts.localSource) {
      const match = matchLocalOriginal(item, localFiles);
      if (match.status === "matched") {
        if (opts.dryRun && !opts.apply && !opts.download) {
          item.migrationStatus = `would_copy_local (${match.reason})`;
          item.matchedSource = match.file.absPath;
          item.downloadedBytes = 0;
        } else {
          const cp = await copyLocalFileSafe(match.file.absPath, item.destAbsPath);
          if (cp.ok) {
            item.migrationStatus = "copied_and_verified";
            item.matchedSource = match.file.absPath;
            item.downloadedBytes = cp.sizeBytes;
            downloaded.push(item);
            console.log(`Copied (${i + 1}/${targetVideos.length}): ${item.originalFilename} -> ${item.destRelPath}`);
          } else {
            item.migrationStatus = `failed: ${cp.error}`;
            failed.push({ id: item.id, title: item.title, error: cp.error });
          }
        }
        continue;
      } else if (match.status === "ambiguous") {
        item.migrationStatus = `ambiguous (${match.reason})`;
        item.candidates = match.candidates;
        ambiguous.push({ id: item.id, title: item.title, reason: match.reason, candidates: match.candidates });
        missing.push({ id: item.id, title: item.title, reason: match.reason });
        continue;
      } else if (!accessCheck || !accessCheck.accessible) {
        item.migrationStatus = "missing_local_source";
        missing.push({ id: item.id, title: item.title, expected: item.originalFilename });
        continue;
      }
    }

    if (opts.download && accessCheck && accessCheck.accessible) {
      console.log(`Downloading video ${i + 1} of ${targetVideos.length}: ${item.originalFilename}...`);
      const dl = await downloadOneFromBlob(item, i + 1, targetVideos.length, token);
      if (dl.ok) {
        item.migrationStatus = dl.skipped ? "verified_local" : "downloaded_and_verified";
        item.downloadedBytes = dl.sizeBytes;
        downloaded.push(item);
      } else {
        item.migrationStatus = `failed: ${dl.error}`;
        failed.push({ id: item.id, title: item.title, blobUrl: item.blobUrl, error: dl.error });
        if (dl.quotaBlocked) {
          console.warn(`\nQuota/Store block encountered during download: ${dl.error}. Stopping remaining requests safely.`);
          for (let j = i + 1; j < targetVideos.length; j++) {
            targetVideos[j].migrationStatus = "pending_quota_resume";
            missing.push({ id: targetVideos[j].id, title: targetVideos[j].title, reason: "quota_restricted" });
          }
          break;
        }
      }
    } else {
      item.migrationStatus = isVerifiedDestFile(item) !== null ? "verified_local" : "pending_download";
      missing.push({ id: item.id, title: item.title, expected: item.originalFilename });
    }
  }

  // Apply verified local files into data/content.json ONLY when --apply is set
  let appliedCount = 0;
  let backupPath = null;
  if (opts.apply) {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    backupPath = path.join(ARTIFACTS_DIR, `content.backup.${Date.now()}.json`);
    fs.writeFileSync(backupPath, contentRaw, "utf8");

    const verifiedByUrl = new Map();
    for (const item of targetVideos) {
      const sz = isVerifiedDestFile(item);
      if (sz !== null && !item.githubLimitExceeded) {
        verifiedByUrl.set(item.blobUrl, { relPath: item.destRelPath, sizeBytes: sz });
      }
    }

    for (const ch of (contentData.chapters || [])) {
      if (Number(ch.cls) !== opts.targetClass) continue;
      for (const lv of ["low", "medium", "high"]) {
        for (const v of ((ch.levels && ch.levels[lv]) || [])) {
          if (!v || !v.url) continue;
          const match = verifiedByUrl.get(v.url);
          if (match) {
            v.url = match.relPath;
            v.storage = "local";
            v.sizeBytes = match.sizeBytes;
            v.language = normalizeLanguage(v.language);
            appliedCount += 1;
          }
        }
      }
    }

    if (appliedCount > 0) {
      contentData.updatedAt = new Date().toISOString();
      const tmpContent = `${CONTENT_FILE}.tmp`;
      fs.writeFileSync(tmpContent, JSON.stringify(contentData, null, 2) + "\n", "utf8");
      fs.renameSync(tmpContent, CONTENT_FILE);
      console.log(`\nUpdated ${appliedCount} verified Class ${opts.targetClass} video entries in data/content.json (backup saved to ${path.relative(PROJECT_ROOT, backupPath)}).`);
    } else {
      console.log("\nNo locally verified Class 6 video files found to apply yet; content.json left unchanged.");
    }
  }

  const totalDownloadedBytes = downloaded.reduce((s, x) => s + Number(x.downloadedBytes || x.expectedSizeBytes || 0), 0);
  const report = {
    generatedAt: new Date().toISOString(),
    mode: [
      opts.dryRun ? "dry-run" : null,
      opts.checkAccess ? "check-access" : null,
      opts.download ? (opts.resume ? "resume" : "download") : null,
      opts.localSource ? "local-source" : null,
      opts.apply ? "apply" : null
    ].filter(Boolean).join("+"),
    accessCheck,
    backupPath: backupPath ? path.relative(PROJECT_ROOT, backupPath) : null,
    summary: {
      totalIdentified: targetVideos.length,
      skippedOtherClasses: otherClassBlobs.length,
      downloadedVerified: downloaded.length,
      failedCount: failed.length,
      missingCount: missing.length,
      ambiguousCount: ambiguous.length,
      duplicateCount: duplicateBlobUrls.length,
      oversizedCount: oversizedFiles.length,
      totalExpectedBytes,
      totalDownloadedBytes,
      appliedCount
    },
    duplicateBlobUrls,
    oversizedFiles: oversizedFiles.map(x => ({ id: x.id, filename: x.originalFilename, sizeBytes: x.expectedSizeBytes })),
    ambiguousMatches: ambiguous,
    failed,
    items: targetVideos.map(x => ({
      id: x.id,
      cls: x.cls,
      termKey: x.termKey,
      chapterId: x.chapterId,
      chapterNo: x.chapterNo,
      chapterTitle: x.chapterTitle,
      level: x.level,
      language: x.language,
      title: x.title,
      status: x.status,
      expectedSizeBytes: x.expectedSizeBytes,
      blobUrl: x.blobUrl,
      destRelPath: x.destRelPath,
      migrationStatus: x.migrationStatus
    }))
  };

  writeReports(report);
  fs.writeFileSync(STATE_FILE, JSON.stringify({ updatedAt: report.generatedAt, summary: report.summary }, null, 2), "utf8");

  console.log(`\nMigration reports written (gitignored):`);
  console.log(`  - ${path.relative(PROJECT_ROOT, REPORT_JSON_FILE)}`);
  console.log(`  - ${path.relative(PROJECT_ROOT, REPORT_MD_FILE)}`);
  return failed.length > 0 ? 1 : 0;
}

if (require.main === module) {
  main()
    .then(code => process.exit(code))
    .catch(err => {
      console.error("Migration script failed:", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  buildMigrationPlan,
  checkBlobAccess,
  downloadOneFromBlob,
  matchLocalOriginal,
  copyLocalFileSafe,
  scanLocalOriginals,
  hasValidVideoHeader
};
