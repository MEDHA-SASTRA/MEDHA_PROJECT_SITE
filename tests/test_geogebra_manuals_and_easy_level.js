"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const WORKSPACE = path.resolve(__dirname, "..");
const githubMedia = require(path.join(WORKSPACE, "admin/lib/github-media.js"));
const HANDLER_PATH = path.join(WORKSPACE, "admin/lib/admin-handler.js");
const ANALYTICS_STORE_PATH = path.join(WORKSPACE, "lib/analytics-store.js");
const ANALYTICS_API_PATH = path.join(WORKSPACE, "api/analytics.js");
const MEDIA_API_PATH = path.join(WORKSPACE, "api/media.js");

function makeFakePdf(sizeBytes, seed = 1) {
  const buf = Buffer.alloc(sizeBytes, 0x20);
  Buffer.from(`%PDF-1.7\n% seed=${seed}\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n`).copy(buf, 0);
  return buf;
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function extractSessionCookie(headers) {
  const sc = headers["set-cookie"];
  const raw = Array.isArray(sc) ? sc[0] : String(sc || "");
  return raw.split(";")[0];
}

function invokeHandler(handlerFn, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = urlPath;
    const normHeaders = { "x-requested-with": "MEDHA-Admin", host: "localhost:4100" };
    Object.entries(headers || {}).forEach(([k, v]) => {
      normHeaders[String(k).toLowerCase()] = v;
    });
    req.headers = normHeaders;
    req.socket = { encrypted: true, remoteAddress: "127.0.0.1" };
    req.destroy = () => {};

    const resHeaders = {};
    const chunks = [];
    const res = {
      statusCode: 200,
      writableEnded: false,
      headersSent: false,
      setHeader(k, v) { resHeaders[String(k).toLowerCase()] = v; },
      getHeader(k) { return resHeaders[String(k).toLowerCase()]; },
      writeHead(code, hdrs) {
        this.statusCode = code;
        this.headersSent = true;
        if (hdrs) Object.entries(hdrs).forEach(([k, v]) => this.setHeader(k, v));
      },
      write(chunk) { if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        this.headersSent = true;
        this.writableEnded = true;
        const raw = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(raw.toString("utf8")); } catch {}
        resolve({ status: this.statusCode, headers: resHeaders, body: raw, json });
      }
    };

    const parsedUrl = new URL(urlPath, "http://localhost:4100");
    Promise.resolve(handlerFn(req, res, parsedUrl)).catch(reject);
    setImmediate(() => {
      if (body !== null && body !== undefined) {
        const b = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
        req.emit("data", b);
      }
      req.emit("end");
    });
  });
}

function createGithubMockState() {
  const realContent = JSON.parse(fs.readFileSync(path.join(WORKSPACE, "data/content.json"), "utf8"));
  const initialContentB64 = Buffer.from(JSON.stringify(realContent, null, 2) + "\n", "utf8").toString("base64");
  const repos = {
    "MEDHA-SASTRA/MEDHA_PROJECT_SITE": {
      isPrivate: false,
      branch: "main",
      headCommitSha: "commit_main_1",
      commits: { commit_main_1: { sha: "commit_main_1", treeSha: "tree_main_1", parents: [] } },
      trees: {
        tree_main_1: {
          "data/content.json": { sha: "blob_content_1", mode: "100644" }
        }
      },
      blobs: { blob_content_1: Buffer.from(initialContentB64, "base64") },
      treeCommitCount: 0
    },
    "MEDHA-SASTRA/medha-private-staging": {
      isPrivate: true,
      branch: "main",
      headCommitSha: "commit_stg_1",
      commits: { commit_stg_1: { sha: "commit_stg_1", treeSha: "tree_stg_1", parents: [] } },
      trees: { tree_stg_1: {} },
      blobs: {},
      treeCommitCount: 0
    },
    "MEDHA-SASTRA/medha-analytics": {
      isPrivate: true,
      branch: "main",
      files: new Map()
    }
  };
  let seq = 100;

  async function mockFetch(url, opts = {}) {
    const u = String(url);
    const method = String(opts.method || "GET").toUpperCase();
    assert(!/blob\.vercel-storage\.com|vercel\.com\/api\/blob/i.test(u), `Must never call Vercel Blob: ${u}`);

    const mRepo = u.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)(.*)$/);
    if (!mRepo) throw new Error(`Unexpected external fetch: ${u}`);
    const ownerRepo = mRepo[1];
    const rest = mRepo[2].split("?")[0];

    if (ownerRepo === "MEDHA-SASTRA/medha-analytics") {
      const aRepo = repos[ownerRepo];
      if (rest === "" || rest === "/") {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ full_name: ownerRepo, private: true }) };
      }
      if (rest.startsWith("/contents/")) {
        const fp = decodeURIComponent(rest.slice("/contents/".length));
        if (method === "GET") {
          const hit = aRepo.files.get(fp);
          if (!hit) return { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Not Found" }) };
          return {
            ok: true, status: 200, headers: new Map(),
            text: async () => JSON.stringify({ sha: hit.sha, content: Buffer.from(hit.text).toString("base64") })
          };
        }
        if (method === "PUT") {
          const b = JSON.parse(opts.body || "{}");
          const txt = Buffer.from(b.content, "base64").toString("utf8");
          const nSha = `ana_sha_${++seq}`;
          aRepo.files.set(fp, { sha: nSha, text: txt });
          return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ content: { sha: nSha }, commit: { sha: `ac_${seq}` } }) };
        }
      }
      if (rest === "/git/ref/heads/main") return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: "ah_1" } }) };
      if (rest === "/git/commits/ah_1") return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ tree: { sha: "at_1" } }) };
      if (rest === "/git/trees/at_1") {
        const tree = Array.from(aRepo.files.entries()).map(([p, v]) => ({ path: p, type: "blob", mode: "100644", sha: v.sha }));
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ tree }) };
      }
    }

    const r = repos[ownerRepo];
    assert(r, `Unknown mock repo ${ownerRepo}`);

    if (rest === "" || rest === "/") {
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ full_name: ownerRepo, private: r.isPrivate, default_branch: r.branch }) };
    }
    if (rest.startsWith("/contents/")) {
      const fp = decodeURIComponent(rest.slice("/contents/".length));
      const headTree = r.trees[r.commits[r.headCommitSha].treeSha];
      if (method === "GET") {
        const ent = headTree[fp];
        if (!ent) return { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Not Found" }) };
        const buf = r.blobs[ent.sha];
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha: ent.sha, encoding: "base64", content: buf.toString("base64") }) };
      }
      if (method === "PUT") {
        const b = JSON.parse(opts.body || "{}");
        const buf = Buffer.from(b.content, "base64");
        const bSha = `blob_${++seq}`;
        r.blobs[bSha] = buf;
        const newTreeSha = `tree_${++seq}`;
        r.trees[newTreeSha] = Object.assign({}, headTree, { [fp]: { sha: bSha, mode: "100644" } });
        const newCommitSha = `commit_${++seq}`;
        r.commits[newCommitSha] = { sha: newCommitSha, treeSha: newTreeSha, parents: [r.headCommitSha] };
        r.headCommitSha = newCommitSha;
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ content: { sha: bSha }, commit: { sha: newCommitSha } }) };
      }
    }
    if (rest === "/git/blobs" && method === "POST") {
      const b = JSON.parse(opts.body || "{}");
      const buf = b.encoding === "base64" ? Buffer.from(b.content, "base64") : Buffer.from(b.content || "", "utf8");
      const bSha = `blob_${++seq}`;
      r.blobs[bSha] = buf;
      return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ sha: bSha }) };
    }
    if (rest.startsWith("/git/blobs/") && method === "GET") {
      const sha = decodeURIComponent(rest.slice("/git/blobs/".length));
      const buf = r.blobs[sha];
      if (!buf) return { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Blob not found" }) };
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha, encoding: "base64", content: buf.toString("base64") }) };
    }
    if (rest.startsWith("/git/ref/heads/") && method === "GET") {
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: r.headCommitSha } }) };
    }
    if (rest.startsWith("/git/commits/") && method === "GET") {
      const cSha = decodeURIComponent(rest.slice("/git/commits/".length));
      const c = r.commits[cSha];
      return c
        ? { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha: c.sha, tree: { sha: c.treeSha } }) }
        : { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Commit not found" }) };
    }
    if (rest.startsWith("/git/trees/") && method === "GET") {
      const tSha = decodeURIComponent(rest.slice("/git/trees/".length));
      const t = r.trees[tSha];
      const entries = Object.entries(t || {}).map(([p, v]) => ({ path: p, mode: v.mode || "100644", type: "blob", sha: v.sha }));
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha: tSha, tree: entries }) };
    }
    if (rest === "/git/trees" && method === "POST") {
      const b = JSON.parse(opts.body || "{}");
      const baseTree = b.base_tree ? Object.assign({}, r.trees[b.base_tree]) : {};
      for (const ent of (b.tree || [])) {
        if (ent.sha === null) { delete baseTree[ent.path]; continue; }
        let sha = ent.sha;
        if (!sha && ent.content !== undefined) {
          sha = `blob_${++seq}`;
          r.blobs[sha] = Buffer.from(ent.content, "utf8");
        }
        baseTree[ent.path] = { sha, mode: ent.mode || "100644" };
      }
      const newTreeSha = `tree_${++seq}`;
      r.trees[newTreeSha] = baseTree;
      return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ sha: newTreeSha }) };
    }
    if (rest === "/git/commits" && method === "POST") {
      const b = JSON.parse(opts.body || "{}");
      const cSha = `commit_${++seq}`;
      r.commits[cSha] = { sha: cSha, treeSha: b.tree, parents: b.parents || [] };
      r.treeCommitCount += 1;
      return { ok: true, status: 201, headers: new Map(), text: async () => JSON.stringify({ sha: cSha }) };
    }
    if (rest.startsWith("/git/refs/heads/") && method === "PATCH") {
      const b = JSON.parse(opts.body || "{}");
      r.headCommitSha = b.sha;
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: b.sha } }) };
    }
    throw new Error(`Unhandled mock GitHub route: ${method} ${u}`);
  }

  return { repos, mockFetch };
}

async function run() {
  console.log("=== 1. Verifying Difficulty Label Renaming (Low Level -> Easy Level) & Terminology ===");
  const checkFiles = [
    "script.js",
    "index.html",
    "admin/admin.js",
    "admin/index.html",
    "admin/lib/admin-handler.js",
    "lib/analytics-store.js",
    "admin/lib/analytics-store.js"
  ];
  for (const rel of checkFiles) {
    const txt = fs.readFileSync(path.join(WORKSPACE, rel), "utf8");
    assert(!/\bLow Level\b/i.test(txt), `Found remaining "Low Level" in ${rel}`);
    assert(!/\bPDF Learning Materials\b/i.test(txt), `Found remaining "PDF Learning Materials" in ${rel}`);
    assert(!/\bPDF Management\b/i.test(txt), `Found remaining "PDF Management" in ${rel}`);
  }
  assert(fs.readFileSync(path.join(WORKSPACE, "script.js"), "utf8").includes('{ key: "low", label: "Easy Level" }'));
  assert(fs.readFileSync(path.join(WORKSPACE, "admin/index.html"), "utf8").includes("GeoGebra Manual Management"));

  console.log("=== 2. Verifying Storage Paths for Videos (preserved Low/) & GeoGebra Manuals (Easy/Medium/High) ===");
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 6, termKey: 1, chNo: 1, level: "low", language: "en", fileName: "lesson.mp4" }),
    "src/Videos/Class_6/Term_1/Chapter_1/Low/en/lesson.mp4"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "chapter-manual", cls: 6, termKey: 1, chNo: 1, level: "low", language: "en", fileName: "Numbers Manual.pdf" }),
    "manuals/Class_6/Term_1/Chapter_1/Easy/en/numbers-manual.pdf"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "chapter-manual", cls: 6, termKey: 1, chNo: 1, level: "low", language: "ta", fileName: "Numbers Tamil.pdf" }),
    "manuals/Class_6/Term_1/Chapter_1/Easy/ta/numbers-tamil.pdf"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "chapter-manual", cls: 8, termKey: "full", chNo: 1, level: "medium", language: "en", fileName: "Rational Numbers.pdf" }),
    "manuals/Class_8/Chapter_1/Medium/en/rational-numbers.pdf"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "chapter-manual", cls: 9, termKey: null, chNo: 2, level: "high", language: "ta", fileName: "Real Numbers.pdf" }),
    "manuals/Class_9/Chapter_2/High/ta/real-numbers.pdf"
  );

  console.log("=== 3. Testing Admin Integrated GeoGebra Manual Upload, Multi-PDF, Edit, Replace, Reorder, Assign & Publish ===");
  const gh = createGithubMockState();
  const origFetch = global.fetch;
  global.fetch = gh.mockFetch;

  process.env.VERCEL = "1";
  process.env.GITHUB_TOKEN = "ghp_test_token_1234567890";
  process.env.GITHUB_REPO = "MEDHA-SASTRA/MEDHA_PROJECT_SITE";
  process.env.GITHUB_BRANCH = "main";
  process.env.GITHUB_STAGING_REPO = "MEDHA-SASTRA/medha-private-staging";
  process.env.GITHUB_STAGING_BRANCH = "main";
  process.env.GITHUB_ANALYTICS_REPO = "MEDHA-SASTRA/medha-analytics";
  process.env.GITHUB_ANALYTICS_TOKEN = "ghp_ana_test_1234567890";
  process.env.MEDHA_ADMIN_USER = "admin";
  process.env.MEDHA_ADMIN_PASS = "TestAdmin@123";
  process.env.MEDHA_SESSION_SECRET = "test-session-secret-0123456789abcdef";

  try {
    delete require.cache[require.resolve(HANDLER_PATH)];
    delete require.cache[require.resolve(ANALYTICS_STORE_PATH)];
    delete require.cache[require.resolve(ANALYTICS_API_PATH)];
    const adminHandler = require(HANDLER_PATH);
    const analyticsApi = require(ANALYTICS_API_PATH);

    const draftMap = new Map();
    adminHandler.setCloudDraftStoreForTest(draftMap);

    const loginRes = await invokeHandler(adminHandler.handleApi, "POST", "/api/auth/login", {
      body: { username: "admin", password: "TestAdmin@123" }
    });
    assert.strictEqual(loginRes.status, 200);
    const cookie = extractSessionCookie(loginRes.headers);

    // Upload an Easy Level English GeoGebra Manual for Class 6 Term 1 Chapter 3 (chapter has NO videos yet!)
    const pdfEn1 = makeFakePdf(32 * 1024, 1);
    const initEn1 = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/init", {
      headers: { Cookie: cookie },
      body: {
        kind: "chapter-manual",
        cls: 6,
        termKey: 1,
        chapterId: "c6-t1-ch3",
        level: "low",
        language: "en",
        title: "Ratio Visual Guide",
        description: "Practice slider activities for ratios",
        fileName: "ratio-guide.pdf",
        totalSize: pdfEn1.length,
        sha256: sha256Hex(pdfEn1)
      }
    });
    assert.strictEqual(initEn1.status, 201);
    assert(initEn1.json.targetRelPath.startsWith("manuals/Class_6/Term_1/Chapter_3/Easy/en/"));
    await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/chunk", {
      headers: {
        Cookie: cookie,
        "Content-Type": "application/octet-stream",
        "X-Upload-Id": initEn1.json.uploadId,
        "X-Chunk-Index": "0",
        "X-Chunk-Sha256": sha256Hex(pdfEn1)
      },
      body: pdfEn1
    });
    const finEn1 = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: cookie },
      body: { uploadId: initEn1.json.uploadId }
    });
    assert.strictEqual(finEn1.status, 201);
    const gmanEn1 = finEn1.json.item;
    assert.strictEqual(gmanEn1.title, "Ratio Visual Guide");
    assert.strictEqual(gmanEn1.description, "Practice slider activities for ratios");
    assert.strictEqual(gmanEn1.language, "en");
    assert.strictEqual(gmanEn1.difficultyLevel, "low");

    // Upload a second Easy Level English manual AND an Easy Level Tamil manual to verify language isolation + ordering
    const pdfEn2 = makeFakePdf(24 * 1024, 2);
    const initEn2 = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/init", {
      headers: { Cookie: cookie },
      body: {
        kind: "chapter-manual", cls: 6, termKey: 1, chapterId: "c6-t1-ch3",
        level: "low", language: "en", title: "Proportion Worksheet",
        fileName: "proportion-worksheet.pdf", totalSize: pdfEn2.length, sha256: sha256Hex(pdfEn2)
      }
    });
    await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/chunk", {
      headers: { Cookie: cookie, "Content-Type": "application/octet-stream", "X-Upload-Id": initEn2.json.uploadId, "X-Chunk-Index": "0" },
      body: pdfEn2
    });
    const finEn2 = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: cookie }, body: { uploadId: initEn2.json.uploadId }
    });
    assert.strictEqual(finEn2.status, 201);

    const pdfTa = makeFakePdf(28 * 1024, 3);
    const initTa = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/init", {
      headers: { Cookie: cookie },
      body: {
        kind: "chapter-manual", cls: 6, termKey: 1, chapterId: "c6-t1-ch3",
        level: "low", language: "ta", title: "விகிதம் மற்றும் விகிதாசாரம் கையேடு",
        fileName: "ratio-tamil.pdf", totalSize: pdfTa.length, sha256: sha256Hex(pdfTa)
      }
    });
    assert(initTa.json.targetRelPath.startsWith("manuals/Class_6/Term_1/Chapter_3/Easy/ta/"));
    await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/chunk", {
      headers: { Cookie: cookie, "Content-Type": "application/octet-stream", "X-Upload-Id": initTa.json.uploadId, "X-Chunk-Index": "0" },
      body: pdfTa
    });
    const finTa = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: cookie }, body: { uploadId: initTa.json.uploadId }
    });
    assert.strictEqual(finTa.status, 201);

    // Preview draft chapter manual from GitHub staging
    const pvRes = await invokeHandler(adminHandler.handleApi, "GET", `/api/github/preview?chapterManualId=${encodeURIComponent(gmanEn1.id)}`, {
      headers: { Cookie: cookie }
    });
    assert.strictEqual(pvRes.status, 200);
    assert.strictEqual(pvRes.headers["content-type"], "application/pdf");

    // Reorder manuals
    const reordRes = await invokeHandler(adminHandler.handleApi, "POST", "/api/chapter-manuals/reorder", {
      headers: { Cookie: cookie },
      body: { chapterId: "c6-t1-ch3", level: "low", orderedIds: [finEn2.json.item.id, gmanEn1.id, finTa.json.item.id] }
    });
    assert.strictEqual(reordRes.status, 200);

    // Edit manual metadata
    const editRes = await invokeHandler(adminHandler.handleApi, "PUT", `/api/chapter-manuals/${encodeURIComponent(gmanEn1.id)}`, {
      headers: { Cookie: cookie },
      body: { title: "Ratio Visual Guide (Updated)", description: "Updated Easy Level activity notes" }
    });
    assert.strictEqual(editRes.status, 200);
    assert.strictEqual(editRes.json.item.title, "Ratio Visual Guide (Updated)");

    // Replace Manual PDF file preserving existing metadata (title, description, id)
    const pdfEn1New = makeFakePdf(40 * 1024, 9);
    const repInit = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/init", {
      headers: { Cookie: cookie },
      body: {
        kind: "chapter-manual", cls: 6, termKey: 1, chapterId: "c6-t1-ch3",
        level: "low", language: "en", fileName: "ratio-guide-v2.pdf",
        totalSize: pdfEn1New.length, sha256: sha256Hex(pdfEn1New),
        replaceManualId: gmanEn1.id
      }
    });
    await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/chunk", {
      headers: { Cookie: cookie, "Content-Type": "application/octet-stream", "X-Upload-Id": repInit.json.uploadId, "X-Chunk-Index": "0" },
      body: pdfEn1New
    });
    const repFin = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: cookie }, body: { uploadId: repInit.json.uploadId }
    });
    assert.strictEqual(repFin.status, 201);
    assert.strictEqual(repFin.json.item.id, gmanEn1.id);
    assert.strictEqual(repFin.json.item.title, "Ratio Visual Guide (Updated)");
    assert.strictEqual(repFin.json.item.description, "Updated Easy Level activity notes");
    assert(repFin.json.item.pendingReplacement && repFin.json.item.pendingReplacement.sizeBytes === pdfEn1New.length);

    // Assign existing standalone manual man-1 into Class 6 Term 1 Chapter 1 Easy Level without re-uploading
    const assignRes = await invokeHandler(adminHandler.handleApi, "POST", "/api/chapter-manuals/assign", {
      headers: { Cookie: cookie },
      body: {
        sourceManualId: "man-1",
        chapterId: "c6-t1-ch1",
        level: "low",
        language: "en",
        title: "Numbers GeoGebra Manual",
        description: "Reassigned from existing standalone Class 6 manual"
      }
    });
    assert.strictEqual(assignRes.status, 201);
    const assignedItem = assignRes.json.item;
    assert.strictEqual(assignedItem.url, "manuals/6th Standard Manual.pdf");
    assert.strictEqual(assignedItem.sourceManualId, "man-1");

    // Upload a Class 8 Full-Syllabus GeoGebra Manual (no Term folder) & verify path
    const pdfC8 = makeFakePdf(18 * 1024, 8);
    const c8Ch = JSON.parse(fs.readFileSync(path.join(WORKSPACE, "data/content.json"), "utf8")).chapters.find(c => Number(c.cls) === 8);
    const initC8 = await invokeHandler(adminHandler.handleApi, "POST", "/api/media/upload/init", {
      headers: { Cookie: cookie },
      body: {
        kind: "chapter-manual", cls: 8, termKey: "full", chapterId: c8Ch.id,
        level: "medium", language: "en", title: "Class 8 Medium GeoGebra Manual",
        fileName: "c8-med.pdf", totalSize: pdfC8.length, sha256: sha256Hex(pdfC8)
      }
    });
    assert.strictEqual(initC8.json.targetRelPath.startsWith("manuals/Class_8/Chapter_"), true);
    assert(!initC8.json.targetRelPath.includes("Term_"), "Class 8 must not include Term_ folder");

    // Publish all staged changes atomically into main repo mock
    const pubStart = await invokeHandler(adminHandler.handleApi, "POST", "/api/publish/start", {
      headers: { Cookie: cookie }, body: { commitAndPush: true, commitMessage: "Publish integrated GeoGebra Manuals" }
    });
    assert.strictEqual(pubStart.status, 202);
    const jobId = pubStart.json.jobId;
    for (let i = 0; i < 6; i++) {
      const pRes = await invokeHandler(adminHandler.handleApi, "GET", `/api/publish/job/${encodeURIComponent(jobId)}`, {
        headers: { Cookie: cookie }
      });
      if (pRes.json.githubCommitted) break;
    }

    const mainRepo = gh.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"];
    const headTree = mainRepo.trees[mainRepo.commits[mainRepo.headCommitSha].treeSha];
    assert(headTree["data/content.json"], "Published data/content.json missing in GitHub tree");
    const publishedContent = JSON.parse(mainRepo.blobs[headTree["data/content.json"].sha].toString("utf8"));
    const pubCh3 = publishedContent.chapters.find(c => c.id === "c6-t1-ch3");
    assert(pubCh3 && pubCh3.levelManuals && pubCh3.levelManuals.low.length === 3);
    assert(pubCh3.levelManuals.low.every(m => m.status === "published"));
    assert.strictEqual(publishedContent.manuals.length, 9, "Standalone manuals metadata must be preserved");
    assert(headTree[pubCh3.levelManuals.low.find(m => m.id === gmanEn1.id).url], "Replaced GeoGebra Manual PDF must exist in main GitHub tree");

    console.log("=== 4. Testing Historical Low Analytics -> Easy Level & Separated GeoGebra Manual Analytics ===");
    const historicalDay = "2026-12-20";
    const c6Video = publishedContent.chapters.find(c => c.id === "c6-t1-ch1").levels.low[0];
    gh.repos["MEDHA-SASTRA/medha-analytics"].files.set(`analytics/daily/2026/12/20.json`, {
      sha: "hist_sha_1",
      text: JSON.stringify({
        day: historicalDay,
        visits: 10,
        visitors: ["v1"],
        classOpens: { "6": 5 },
        termOpens: { "6::1": 4 },
        chapterOpens: { "c6-t1-ch1": 3 },
        videoClicks: { [c6Video.id]: 7 },
        videoSessions: { [c6Video.id]: 4 },
        videoWatchSec: { [c6Video.id]: 125.0 },
        processedBatches: []
      })
    });

    const batchRes = await invokeHandler(analyticsApi, "POST", "/api/analytics/batch", {
      body: {
        batchId: "batch_manual_test_001",
        events: [
          { action: "manual-open", manualId: gmanEn1.id, language: "en", eventId: "mo_1" },
          { action: "manual-open", manualId: finTa.json.item.id, language: "ta", eventId: "mo_2" },
          { action: "manual-download", manualId: gmanEn1.id, language: "en", eventId: "md_1" }
        ]
      }
    });
    // Temporarily write publishedContent into analytics catalog check by calling store.buildAnalyticsReport directly with publishedContent
    //Wait: api/analytics reads local content.json! Instead test buildAnalyticsReport + recordBatch directly via store with publishedContent!
    assert.strictEqual(batchRes.status, 400); // Unknown manualId against local un-edited content.json proves strict validation!

    const analyticsStore = require(ANALYTICS_STORE_PATH);
    const recRes = await analyticsStore.recordBatch({
      batchId: "batch_manual_test_002",
      events: [
        { action: "manual-open", manualId: gmanEn1.id, language: "en", eventId: "mo_1" },
        { action: "manual-open", manualId: finTa.json.item.id, language: "ta", eventId: "mo_2" },
        { action: "manual-download", manualId: gmanEn1.id, language: "en", eventId: "md_1" }
      ]
    }, { content: publishedContent });
    assert.strictEqual(recRes.ok, true);
    assert.strictEqual(recRes.applied, 3);

    const report = await analyticsStore.buildAnalyticsReport({ range: "all", forceRefresh: true, content: publishedContent });
    assert.strictEqual(report.difficulty.low.label, "Easy Level", "Historical low difficulty must appear under Easy Level");
    assert.strictEqual(report.difficulty.low.clicks, 7, "Historical video clicks must remain intact");
    assert.strictEqual(report.difficulty.low.totalWatchSeconds, 125, "Historical watch seconds must NOT be inflated by manuals");
    assert.strictEqual(report.difficulty.low.manualOpens, 2);
    assert.strictEqual(report.difficulty.low.manualDownloads, 1);
    assert.strictEqual(report.summary.totalManualOpens, 2);
    assert.strictEqual(report.summary.totalManualDownloads, 1);
    assert.strictEqual(report.languages.en.manualOpens, 1);
    assert.strictEqual(report.languages.en.manualDownloads, 1);
    assert.strictEqual(report.languages.ta.manualOpens, 1);
    assert.strictEqual(report.languages.ta.manualDownloads, 0);

    // Delete chapter manual assigned from man-1, verifying delete removes reference cleanly
    const delAssignRes = await invokeHandler(adminHandler.handleApi, "DELETE", `/api/chapter-manuals/${encodeURIComponent(assignedItem.id)}`, {
      headers: { Cookie: cookie }
    });
    assert.strictEqual(delAssignRes.status, 200);
    assert.strictEqual(fs.existsSync(path.join(WORKSPACE, "manuals/6th Standard Manual.pdf")), true, "Shared standalone PDF file must NOT be deleted when standalone manual still references it!");

    console.log("ALL INTEGRATED GEOGEBRA MANUALS & EASY LEVEL TESTS PASSED!");
  } finally {
    global.fetch = origFetch;
  }
}

run().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
