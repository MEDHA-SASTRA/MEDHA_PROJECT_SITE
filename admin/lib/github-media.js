"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB raw binary (< 4.5 MB Vercel limit)
const MAX_CHUNK_BODY_BYTES = 3.5 * 1024 * 1024;
const GITHUB_WARN_LIMIT = 50 * 1024 * 1024; // 50 MiB warning
const GITHUB_SAFE_LIMIT = 95 * 1024 * 1024; // 95 MiB cap (< 100 MiB GitHub limit)
const ALLOWED_VIDEO_EXTS = new Set([".mp4", ".m4v", ".webm", ".mov"]);

function sanitizeSlug(str, fallback = "item") {
  const s = String(str || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function parseRepoSlug(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
}

function getMainRepoConfig() {
  const token = String(process.env.GITHUB_TOKEN || "").trim();
  const ownerRepo = parseRepoSlug(process.env.GITHUB_REPO || "");
  const branch = String(process.env.GITHUB_BRANCH || "main").trim() || "main";
  return {
    enabled: Boolean(token && /^[^/]+\/[^/]+$/.test(ownerRepo)),
    hasToken: Boolean(token),
    token,
    ownerRepo,
    branch,
    repoUrl: ownerRepo ? `https://github.com/${ownerRepo}` : ""
  };
}

function getStagingRepoConfig() {
  const main = getMainRepoConfig();
  const token = String(process.env.GITHUB_STAGING_TOKEN || process.env.GITHUB_TOKEN || "").trim();
  const ownerRepo = parseRepoSlug(process.env.GITHUB_STAGING_REPO || "");
  const branch = String(process.env.GITHUB_STAGING_BRANCH || "main").trim() || "main";
  const sameAsMain = Boolean(ownerRepo && main.ownerRepo && ownerRepo.toLowerCase() === main.ownerRepo.toLowerCase());
  return {
    enabled: Boolean(token && /^[^/]+\/[^/]+$/.test(ownerRepo) && !sameAsMain),
    configured: Boolean(ownerRepo),
    sameAsMain,
    hasToken: Boolean(token),
    token,
    ownerRepo,
    branch,
    repoUrl: ownerRepo ? `https://github.com/${ownerRepo}` : ""
  };
}

const stagingPrivacyCache = new Map();

async function assertPrivateStagingRepo(stgCfg) {
  if (!stgCfg || !stgCfg.enabled) {
    const msg = (stgCfg && stgCfg.sameAsMain)
      ? "GITHUB_STAGING_REPO cannot be the same repository as GITHUB_REPO. Configure a separate private GitHub repository for staging."
      : "Private GitHub Staging Repository (GITHUB_STAGING_REPO) is not configured.";
    const code = (stgCfg && stgCfg.sameAsMain) ? "staging_repo_same_as_main" : "staging_repo_not_configured";
    throw Object.assign(new Error(msg), { status: 503, code });
  }
  const cacheKey = stgCfg.ownerRepo.toLowerCase();
  const cached = stagingPrivacyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (cached.isPrivate === false) {
      throw Object.assign(new Error(`GITHUB_STAGING_REPO (${stgCfg.ownerRepo}) must be a PRIVATE GitHub repository so unpublished content is never public.`), {
        status: 503,
        code: "staging_repo_must_be_private"
      });
    }
    return cached;
  }
  const res = await githubApi(stgCfg, "");
  if (res.ok && res.json && Object.prototype.hasOwnProperty.call(res.json, "private")) {
    const isPrivate = res.json.private === true;
    stagingPrivacyCache.set(cacheKey, { isPrivate, expiresAt: Date.now() + (5 * 60 * 1000) });
    if (!isPrivate) {
      throw Object.assign(new Error(`GITHUB_STAGING_REPO (${stgCfg.ownerRepo}) must be a PRIVATE GitHub repository so unpublished content is never public.`), {
        status: 503,
        code: "staging_repo_must_be_private"
      });
    }
    return { isPrivate: true };
  }
  return { isPrivate: true };
}

async function githubApi(cfg, urlPath, { method = "GET", body = null } = {}) {
  if (!cfg || !cfg.token) throw new Error("GitHub API token is not configured.");
  if (!cfg.ownerRepo) throw new Error("GitHub repository (owner/repo) is not configured.");
  const fullPath = urlPath.startsWith("/repos/") ? urlPath : `/repos/${cfg.ownerRepo}${urlPath}`;
  const res = await fetch(`https://api.github.com${fullPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MEDHA-Admin-GitHub-Storage",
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

function throwGithubAuthOrErr(res, fallbackMsg) {
  const msg = (res && res.json && res.json.message) || fallbackMsg || `GitHub API failed (${res ? res.status : "error"})`;
  if (res && (res.status === 401 || (res.status === 403 && /token|credentials|expired|bad|resource not accessible/i.test(msg)))) {
    const err = new Error("GitHub authorization failed or expired. Verify GITHUB_TOKEN permissions.");
    err.status = 401;
    err.code = "github_auth_failed";
    throw err;
  }
  const err = new Error(msg);
  err.status = (res && res.status) || 502;
  throw err;
}

async function readRepoFile(cfg, relPath) {
  if (!cfg || !cfg.enabled) return null;
  const clean = String(relPath || "").replace(/^\/+/, "");
  const encodedPath = clean.split("/").map(encodeURIComponent).join("/");
  const res = await githubApi(cfg, `/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch)}`);
  if (res.status === 404) return null;
  if (!res.ok || !res.json) throwGithubAuthOrErr(res, `GitHub read failed (${res.status})`);
  // GitHub contents API returns content for <= 1 MB; larger files fall back to git blob API via sha
  if (res.json.content) {
    const buf = Buffer.from(String(res.json.content).replace(/\n/g, ""), "base64");
    return { sha: res.json.sha, buffer: buf, text: buf.toString("utf8") };
  }
  if (res.json.sha) {
    const buf = await readGitBlob(cfg, res.json.sha);
    return { sha: res.json.sha, buffer: buf, text: buf.toString("utf8") };
  }
  return null;
}

async function readRepoJson(cfg, relPath) {
  const f = await readRepoFile(cfg, relPath);
  if (!f || !f.text) return null;
  try { return JSON.parse(f.text); } catch { return null; }
}

async function commitRepoFile(cfg, relPath, bufOrText, message) {
  if (!cfg || !cfg.enabled) {
    throw new Error("GitHub repository credentials missing.");
  }
  const clean = String(relPath || "").replace(/^\/+/, "");
  const encodedPath = clean.split("/").map(encodeURIComponent).join("/");
  const b64 = Buffer.isBuffer(bufOrText)
    ? bufOrText.toString("base64")
    : Buffer.from(String(bufOrText), "utf8").toString("base64");

  for (let attempt = 0; attempt < 2; attempt++) {
    let existingSha = "";
    const existing = await githubApi(cfg, `/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch)}`);
    if (existing.ok && existing.json && existing.json.sha) {
      existingSha = existing.json.sha;
    } else if (existing.status !== 404) {
      throwGithubAuthOrErr(existing, `GitHub inspect failed (${existing.status})`);
    }

    const payload = { message, content: b64, branch: cfg.branch };
    if (existingSha) payload.sha = existingSha;

    const putRes = await githubApi(cfg, `/contents/${encodedPath}`, { method: "PUT", body: payload });
    if (putRes.status === 409 && attempt === 0) continue; // Concurrent update retry
    if (!putRes.ok || !putRes.json || !putRes.json.commit) {
      throwGithubAuthOrErr(putRes, `GitHub commit failed (${putRes.status})`);
    }
    return {
      commitSha: putRes.json.commit.sha,
      contentSha: putRes.json.content && putRes.json.content.sha,
      commitUrl: putRes.json.commit.html_url || `${cfg.repoUrl}/commit/${putRes.json.commit.sha}`
    };
  }
  throw new Error("Concurrent GitHub update conflict.");
}

async function createGitBlob(cfg, bufOrText) {
  if (!cfg || !cfg.enabled) throw new Error("GitHub repository not configured.");
  const b64 = Buffer.isBuffer(bufOrText)
    ? bufOrText.toString("base64")
    : Buffer.from(String(bufOrText), "utf8").toString("base64");
  const res = await githubApi(cfg, `/git/blobs`, {
    method: "POST",
    body: { content: b64, encoding: "base64" }
  });
  if (!res.ok || !res.json || !res.json.sha) {
    throwGithubAuthOrErr(res, `GitHub blob creation failed (${res.status})`);
  }
  return { sha: res.json.sha };
}

async function readGitBlob(cfg, blobSha) {
  if (!cfg || !cfg.enabled) throw new Error("GitHub repository not configured.");
  const res = await githubApi(cfg, `/git/blobs/${encodeURIComponent(blobSha)}`);
  if (!res.ok || !res.json || res.json.content === undefined) {
    throwGithubAuthOrErr(res, `GitHub blob read failed (${res.status})`);
  }
  return Buffer.from(String(res.json.content || "").replace(/\n/g, ""), "base64");
}

/**
 * Atomic multi-file commit via Git Data API (supports adding, updating, and deleting paths in ONE commit).
 * Never force-pushes; retries cleanly once on non-fast-forward concurrent commit.
 */
async function commitTreeChanges(cfg, entries, message) {
  if (!cfg || !cfg.enabled) throw new Error("GitHub repository credentials missing.");

  const resolvedEntries = [];
  for (const ent of entries) {
    const cleanPath = String(ent.path || "").replace(/^\/+/, "");
    if (!cleanPath || cleanPath.includes("..")) throw new Error(`Invalid repository path: ${ent.path}`);
    if (ent.delete === true) {
      resolvedEntries.push({ path: cleanPath, mode: "100644", type: "blob", sha: null });
    } else if (ent.sha) {
      resolvedEntries.push({ path: cleanPath, mode: "100644", type: "blob", sha: ent.sha });
    } else {
      const blob = await createGitBlob(cfg, ent.content !== undefined ? ent.content : Buffer.alloc(0));
      resolvedEntries.push({ path: cleanPath, mode: "100644", type: "blob", sha: blob.sha });
    }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const refRes = await githubApi(cfg, `/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
    let parentSha = null;
    let baseTreeSha = null;

    if (refRes.status === 404 || refRes.status === 409) {
      // Empty staging repository: initialize root commit cleanly via Contents API on first file if needed
      if (resolvedEntries.length && resolvedEntries[0].sha) {
        const seedRes = await githubApi(cfg, `/git/trees`, {
          method: "POST",
          body: { tree: resolvedEntries.filter(e => e.sha !== null) }
        });
        if (!seedRes.ok || !seedRes.json) throwGithubAuthOrErr(seedRes, "Failed to initialize repository tree.");
        const cRes = await githubApi(cfg, `/git/commits`, {
          method: "POST",
          body: { message, tree: seedRes.json.sha, parents: [] }
        });
        if (!cRes.ok || !cRes.json) throwGithubAuthOrErr(cRes, "Failed to create initial commit.");
        const rRes = await githubApi(cfg, `/git/refs`, {
          method: "POST",
          body: { ref: `refs/heads/${cfg.branch}`, sha: cRes.json.sha }
        });
        if (!rRes.ok) throwGithubAuthOrErr(rRes, "Failed to create branch ref.");
        return {
          commitSha: cRes.json.sha,
          commitUrl: `${cfg.repoUrl}/commit/${cRes.json.sha}`
        };
      }
      throwGithubAuthOrErr(refRes, `Branch '${cfg.branch}' not found in ${cfg.ownerRepo}.`);
    } else if (!refRes.ok || !refRes.json || !refRes.json.object) {
      throwGithubAuthOrErr(refRes, `Failed to read branch ref (${refRes.status})`);
    } else {
      parentSha = refRes.json.object.sha;
      const cGet = await githubApi(cfg, `/git/commits/${encodeURIComponent(parentSha)}`);
      if (!cGet.ok || !cGet.json || !cGet.json.tree) {
        throwGithubAuthOrErr(cGet, `Failed to inspect base commit (${cGet.status})`);
      }
      baseTreeSha = cGet.json.tree.sha;
    }

    const treeRes = await githubApi(cfg, `/git/trees`, {
      method: "POST",
      body: { base_tree: baseTreeSha, tree: resolvedEntries }
    });
    if (!treeRes.ok || !treeRes.json || !treeRes.json.sha) {
      throwGithubAuthOrErr(treeRes, `Failed to create Git tree (${treeRes.status})`);
    }

    const commitRes = await githubApi(cfg, `/git/commits`, {
      method: "POST",
      body: { message, tree: treeRes.json.sha, parents: parentSha ? [parentSha] : [] }
    });
    if (!commitRes.ok || !commitRes.json || !commitRes.json.sha) {
      throwGithubAuthOrErr(commitRes, `Failed to create Git commit (${commitRes.status})`);
    }

    const patchRes = await githubApi(cfg, `/git/refs/heads/${encodeURIComponent(cfg.branch)}`, {
      method: "PATCH",
      body: { sha: commitRes.json.sha, force: false }
    });
    if ((patchRes.status === 409 || patchRes.status === 422) && attempt === 0) {
      continue;
    }
    if (!patchRes.ok) {
      throwGithubAuthOrErr(patchRes, `GitHub branch update rejected (${patchRes.status})`);
    }
    return {
      commitSha: commitRes.json.sha,
      commitUrl: `${cfg.repoUrl}/commit/${commitRes.json.sha}`
    };
  }
  throw new Error("Concurrent GitHub push conflict. Please retry.");
}

function buildTargetRepoPath({ kind, cls, termKey, chNo, level, language, fileName, uniqueSuffix = "" }) {
  const ext = path.extname(String(fileName || "")).toLowerCase() || (kind === "manual" ? ".pdf" : ".mp4");
  const rawBase = path.basename(String(fileName || ""), ext);
  const safeBase = sanitizeSlug(rawBase, kind === "manual" ? "manual" : "video");
  const finalName = uniqueSuffix ? `${safeBase}_${uniqueSuffix}${ext}` : `${safeBase}${ext}`;

  if (kind === "manual" || kind === "chapter-manual") {
    const parts = ["manuals", `Class_${Number(cls)}`];
    const isFullSyllabusClass = [8, 9].includes(Number(cls));
    if (!isFullSyllabusClass && termKey !== null && termKey !== undefined && String(termKey) !== "" && String(termKey) !== "direct" && String(termKey) !== "full") {
      parts.push(`Term_${sanitizeSlug(String(termKey))}`);
    }
    const hasChapterLevel = chNo !== undefined && chNo !== null && String(chNo) !== "" && level;
    if (kind === "chapter-manual" || hasChapterLevel) {
      const lang = String(language || "").trim().toLowerCase() === "ta" ? "ta" : "en";
      const capLevel = level === "medium" ? "Medium" : (level === "high" ? "High" : "Easy");
      parts.push(`Chapter_${Number(chNo || 1)}`, capLevel, lang);
    }
    parts.push(finalName);
    return parts.join("/");
  }

  const lang = String(language || "").trim().toLowerCase() === "ta" ? "ta" : "en";
  const capLevel = level === "medium" ? "Medium" : (level === "high" ? "High" : "Low");
  const parts = ["src", "Videos", `Class_${Number(cls)}`];
  // Follow existing term hierarchy where applicable; Classes 8 & 9 full-syllabus omit unnecessary Term_ folders
  const isFullSyllabusClass = [8, 9].includes(Number(cls));
  if (!isFullSyllabusClass && termKey !== null && termKey !== undefined && String(termKey) !== "" && String(termKey) !== "direct" && String(termKey) !== "full") {
    parts.push(`Term_${sanitizeSlug(String(termKey))}`);
  }
  parts.push(`Chapter_${Number(chNo || 1)}`, capLevel, lang, finalName);
  return parts.join("/");
}

function hasValidContainerSignature(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (ext === ".pdf") {
    return buf.subarray(0, 5).toString("latin1") === "%PDF-";
  }
  if (ext === ".webm") {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  const head = buf.subarray(0, Math.min(buf.length, 32)).toString("latin1");
  return /(ftyp|moov|mdat|free|wide|skip|pnot)/.test(head);
}

function isBlobUrl(url) {
  return /\.blob\.vercel-storage\.com\//i.test(String(url || ""));
}

function isMigratedFromBlobVideo(ch, v) {
  if (!v || !v.url || isBlobUrl(v.url)) return false;
  if (v.migratedFromBlob === true) return true;
  // Historical migrated Class 6 Blob videos from commit ed15036 keep their vid-* ID and structured Term_ path
  return Number(ch && ch.cls) === 6 && /^vid-/.test(String(v.id || "")) && /^src\/Videos\/Class_6\/Term_/i.test(String(v.url || ""));
}

function computeMigrationStats(data) {
  let migratedCount = 0;
  let remainingBlobCount = 0;
  let pendingReplacementCount = 0;
  let githubVideoCount = 0;

  for (const ch of ((data && data.chapters) || [])) {
    for (const lv of ["low", "medium", "high"]) {
      for (const v of ((ch.levels && ch.levels[lv]) || [])) {
        if (!v) continue;
        if (isBlobUrl(v.url)) {
          remainingBlobCount += 1;
          if (v.pendingReplacement) pendingReplacementCount += 1;
        } else {
          if (!/^https?:\/\//i.test(String(v.url || ""))) githubVideoCount += 1;
          if (isMigratedFromBlobVideo(ch, v)) migratedCount += 1;
        }
      }
    }
  }

  const originalBlobCount = migratedCount + remainingBlobCount;
  const completionPct = originalBlobCount > 0
    ? Number(((migratedCount / originalBlobCount) * 100).toFixed(2))
    : 100;

  return {
    originalBlobCount,
    migratedCount,
    remainingBlobCount,
    pendingReplacementCount,
    githubVideoCount,
    completionPct
  };
}

function getLocalStagingDir(projectRoot, uploadId) {
  return path.join(projectRoot, ".migration-artifacts", "staging", sanitizeSlug(uploadId, "up"));
}

async function readUploadSession(isVercel, projectRoot, uploadId) {
  const safeId = sanitizeSlug(uploadId, "");
  if (!safeId) return null;
  if (!isVercel) {
    const metaPath = path.join(getLocalStagingDir(projectRoot, safeId), "meta.json");
    if (!fs.existsSync(metaPath)) return null;
    try { return JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch { return null; }
  }
  const stg = getStagingRepoConfig();
  if (!stg.enabled) return null;
  return await readRepoJson(stg, `uploads/${safeId}/meta.json`);
}

async function saveUploadSession(isVercel, projectRoot, meta) {
  const safeId = sanitizeSlug(meta.uploadId, "");
  if (!isVercel) {
    const dir = getLocalStagingDir(projectRoot, safeId);
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, "meta.json");
    const tmp = `${fp}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), "utf8");
    fs.renameSync(tmp, fp);
    return;
  }
  const stg = getStagingRepoConfig();
  await assertPrivateStagingRepo(stg);
  await commitRepoFile(stg, `uploads/${safeId}/meta.json`, JSON.stringify(meta, null, 2) + "\n", `Stage upload session ${safeId}`);
}

async function storeChunkData(isVercel, projectRoot, meta, chunkIndex, buf, chunkSha256 = "") {
  const safeId = sanitizeSlug(meta.uploadId, "");
  const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
  if (chunkSha256 && chunkSha256.toLowerCase() !== actualSha) {
    const err = new Error(`Chunk ${chunkIndex} checksum mismatch (transfer corrupted).`);
    err.status = 400;
    throw err;
  }

  if (!isVercel) {
    const dir = getLocalStagingDir(projectRoot, safeId);
    fs.mkdirSync(dir, { recursive: true });
    const partPath = path.join(dir, `part_${String(chunkIndex).padStart(5, "0")}.bin`);
    fs.writeFileSync(partPath, buf);
    meta.parts[String(chunkIndex)] = { size: buf.length, sha256: actualSha };
    await saveUploadSession(false, projectRoot, meta);
    return { chunkIndex, size: buf.length, sha256: actualSha };
  }

  const stg = getStagingRepoConfig();
  await assertPrivateStagingRepo(stg);
  const blob = await createGitBlob(stg, buf);
  meta.parts[String(chunkIndex)] = { sha: blob.sha, size: buf.length, sha256: actualSha };
  await saveUploadSession(true, projectRoot, meta);
  return { chunkIndex, size: buf.length, sha256: actualSha, blobSha: blob.sha };
}

async function assembleAndVerifyUpload(isVercel, projectRoot, meta) {
  const safeId = sanitizeSlug(meta.uploadId, "");
  const totalChunks = Number(meta.totalChunks || 0);
  if (totalChunks < 1) throw Object.assign(new Error("Invalid upload chunk metadata."), { status: 400 });

  for (let i = 0; i < totalChunks; i++) {
    if (!meta.parts || !meta.parts[String(i)]) {
      throw Object.assign(new Error(`Missing upload chunk ${i + 1} of ${totalChunks}. Resume upload to finish.`), { status: 400, code: "missing_chunk" });
    }
  }

  const ext = path.extname(meta.fileName || meta.targetRelPath || "").toLowerCase();
  if (!isVercel) {
    const dir = getLocalStagingDir(projectRoot, safeId);
    const outAbs = path.resolve(projectRoot, ...meta.targetRelPath.split("/"));
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    const tmpOut = `${outAbs}.part-${Date.now()}`;
    const hash = crypto.createHash("sha256");
    let totalWritten = 0;
    let headerChecked = false;

    const fd = fs.openSync(tmpOut, "w");
    try {
      for (let i = 0; i < totalChunks; i++) {
        const partPath = path.join(dir, `part_${String(i).padStart(5, "0")}.bin`);
        const chunkBuf = fs.readFileSync(partPath);
        if (!headerChecked) {
          headerChecked = true;
          if (!hasValidContainerSignature(chunkBuf, ext)) {
            throw Object.assign(new Error(ext === ".pdf" ? "Invalid PDF file signature." : "Invalid MP4/WebM/MOV video container format."), { status: 400 });
          }
        }
        hash.update(chunkBuf);
        totalWritten += chunkBuf.length;
        fs.writeSync(fd, chunkBuf);
      }
      fs.closeSync(fd);
    } catch (err) {
      try { fs.closeSync(fd); } catch {}
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
      throw err;
    }

    const digest = hash.digest("hex");
    if (totalWritten !== Number(meta.totalSize)) {
      try { fs.unlinkSync(tmpOut); } catch {}
      throw Object.assign(new Error(`Size verification failed (${totalWritten} vs ${meta.totalSize} bytes).`), { status: 400 });
    }
    if (meta.sha256 && digest !== meta.sha256.toLowerCase()) {
      try { fs.unlinkSync(tmpOut); } catch {}
      throw Object.assign(new Error("SHA-256 checksum verification failed after upload assembly."), { status: 400 });
    }
    fs.renameSync(tmpOut, outAbs);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    return { sizeBytes: totalWritten, sha256: digest, targetRelPath: meta.targetRelPath, localAbsPath: outAbs };
  }

  // Vercel Serverless: fetch chunk blobs concurrently from private staging repo, verify size & SHA-256, and pin assembled staged-media blob
  const stg = getStagingRepoConfig();
  await assertPrivateStagingRepo(stg);
  const chunkBuffers = new Array(totalChunks);
  let cursor = 0;
  const workerCount = Math.min(6, totalChunks);
  async function fetchWorker() {
    while (true) {
      const idx = cursor++;
      if (idx >= totalChunks) return;
      chunkBuffers[idx] = await readGitBlob(stg, meta.parts[String(idx)].sha);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => fetchWorker()));

  const fullBuffer = Buffer.concat(chunkBuffers);
  if (fullBuffer.length !== Number(meta.totalSize)) {
    throw Object.assign(new Error(`Reconstructed file size mismatch (${fullBuffer.length} vs ${meta.totalSize} bytes).`), { status: 400 });
  }
  if (!hasValidContainerSignature(fullBuffer, ext)) {
    throw Object.assign(new Error(ext === ".pdf" ? "Invalid PDF file signature." : "Invalid MP4/WebM/MOV video container format."), { status: 400 });
  }
  const digest = crypto.createHash("sha256").update(fullBuffer).digest("hex");
  if (meta.sha256 && digest !== meta.sha256.toLowerCase()) {
    throw Object.assign(new Error("SHA-256 checksum verification failed after chunk reconstruction."), { status: 400 });
  }

  const stagedBlob = await createGitBlob(stg, fullBuffer);
  const safeBaseName = path.basename(meta.targetRelPath);
  const stagedPath = `staged-media/${safeId}/${safeBaseName}`;
  await commitTreeChanges(stg, [
    { path: stagedPath, sha: stagedBlob.sha },
    { path: `uploads/${safeId}/meta.json`, delete: true }
  ], `Finalize staged ${meta.kind} ${safeBaseName}`);

  return {
    sizeBytes: fullBuffer.length,
    sha256: digest,
    targetRelPath: meta.targetRelPath,
    stagedRepo: stg.ownerRepo,
    stagedPath,
    stagedBlobSha: stagedBlob.sha
  };
}

async function cancelUploadSession(isVercel, projectRoot, uploadId) {
  const safeId = sanitizeSlug(uploadId, "");
  if (!safeId) return;
  if (!isVercel) {
    try { fs.rmSync(getLocalStagingDir(projectRoot, safeId), { recursive: true, force: true }); } catch {}
    return;
  }
  const stg = getStagingRepoConfig();
  if (!stg.enabled) return;
  try {
    await commitTreeChanges(stg, [{ path: `uploads/${safeId}/meta.json`, delete: true }], `Cancel upload ${safeId}`);
  } catch {}
}

/**
 * Compact ephemeral private staging repository history so deleted staged-media video blobs
 * and chunk metadata commits do not accumulate unbounded Git history across publishes.
 * NEVER touches production MEDHA_PROJECT_SITE.
 */
async function compactStagingHistory(stgCfg, mainCfg, { deletePaths = [], maxUploadAgeMs = 48 * 3600 * 1000, maxJobAgeMs = 7 * 24 * 3600 * 1000 } = {}) {
  if (!stgCfg || !stgCfg.enabled || stgCfg.sameAsMain) {
    return { compacted: false, reason: "staging_not_configured" };
  }
  const mainOwner = (mainCfg && mainCfg.ownerRepo) ? mainCfg.ownerRepo.toLowerCase() : getMainRepoConfig().ownerRepo.toLowerCase();
  if (mainOwner && stgCfg.ownerRepo.toLowerCase() === mainOwner) {
    throw new Error("Refusing to compact main production repository history.");
  }

  const refRes = await githubApi(stgCfg, `/git/ref/heads/${encodeURIComponent(stgCfg.branch)}`);
  if (!refRes.ok || !refRes.json || !refRes.json.object) {
    return { compacted: false, deletedCount: 0 };
  }
  const headSha = refRes.json.object.sha;
  const commitRes = await githubApi(stgCfg, `/git/commits/${encodeURIComponent(headSha)}`);
  if (!commitRes.ok || !commitRes.json || !commitRes.json.tree) {
    return { compacted: false, deletedCount: 0 };
  }
  const treeRes = await githubApi(stgCfg, `/git/trees/${encodeURIComponent(commitRes.json.tree.sha)}?recursive=1`);
  if (!treeRes.ok || !treeRes.json || !Array.isArray(treeRes.json.tree)) {
    return { compacted: false, deletedCount: 0 };
  }

  const deleteSet = new Set((deletePaths || []).map(p => String(p || "").replace(/^\/+/, "")).filter(Boolean));
  const nowMs = Date.now();
  const keptEntries = [];
  let removedEntries = 0;

  for (const ent of treeRes.json.tree) {
    if (!ent || ent.type !== "blob" || !ent.path) continue;
    const p = String(ent.path).replace(/^\/+/, "");
    if (deleteSet.has(p)) {
      removedEntries += 1;
      continue;
    }
    if ((p.startsWith("uploads/") && p.endsWith("/meta.json")) || (p.startsWith("cms/jobs/") && p.endsWith(".json"))) {
      try {
        const meta = await readRepoJson(stgCfg, p);
        const tsStr = meta && (meta.updatedAt || meta.finishedAt || meta.createdAt || meta.startedAt);
        const ageMs = tsStr ? (nowMs - Date.parse(tsStr)) : 0;
        const cap = p.startsWith("uploads/") ? maxUploadAgeMs : maxJobAgeMs;
        if (Number.isFinite(ageMs) && ageMs > cap) {
          removedEntries += 1;
          continue;
        }
      } catch {}
    }
    keptEntries.push({ path: p, mode: ent.mode || "100644", type: "blob", sha: ent.sha });
  }

  const newTreeRes = await githubApi(stgCfg, "/git/trees", {
    method: "POST",
    body: { tree: keptEntries }
  });
  if (!newTreeRes.ok || !newTreeRes.json || !newTreeRes.json.sha) {
    return { compacted: false, deletedCount: removedEntries };
  }

  const rootCommitRes = await githubApi(stgCfg, "/git/commits", {
    method: "POST",
    body: {
      message: `Compact staging snapshot (${keptEntries.length} active file(s), purged ${removedEntries} expired/transferred entry(ies))`,
      tree: newTreeRes.json.sha,
      parents: []
    }
  });
  if (!rootCommitRes.ok || !rootCommitRes.json || !rootCommitRes.json.sha) {
    return { compacted: false, deletedCount: removedEntries };
  }

  const patchRes = await githubApi(stgCfg, `/git/refs/heads/${encodeURIComponent(stgCfg.branch)}`, {
    method: "PATCH",
    body: { sha: rootCommitRes.json.sha, force: true }
  });
  return {
    compacted: Boolean(patchRes.ok),
    commitSha: rootCommitRes.json.sha,
    keptFiles: keptEntries.length,
    removedEntries
  };
}

module.exports = {
  CHUNK_SIZE_BYTES,
  MAX_CHUNK_BODY_BYTES,
  GITHUB_WARN_LIMIT,
  GITHUB_SAFE_LIMIT,
  ALLOWED_VIDEO_EXTS,
  sanitizeSlug,
  getMainRepoConfig,
  getStagingRepoConfig,
  assertPrivateStagingRepo,
  compactStagingHistory,
  githubApi,
  readRepoFile,
  readRepoJson,
  commitRepoFile,
  createGitBlob,
  readGitBlob,
  commitTreeChanges,
  buildTargetRepoPath,
  hasValidContainerSignature,
  isBlobUrl,
  isMigratedFromBlobVideo,
  computeMigrationStats,
  readUploadSession,
  saveUploadSession,
  storeChunkData,
  assembleAndVerifyUpload,
  cancelUploadSession
};
