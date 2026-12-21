"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const vm = require("vm");

const WORKSPACE = path.resolve(__dirname, "..");
const githubMedia = require(path.join(WORKSPACE, "admin/lib/github-media.js"));
const HANDLER_PATH = path.join(WORKSPACE, "admin/lib/admin-handler.js");
const ADMIN_SERVER_PATH = path.join(WORKSPACE, "admin/server.js");
const STUDENT_MEDIA_API_PATH = path.join(WORKSPACE, "api/media.js");

function loadFreshAdminHandler() {
  delete require.cache[require.resolve(HANDLER_PATH)];
  return require(HANDLER_PATH);
}

function loadFreshAdminServer() {
  delete require.cache[require.resolve(HANDLER_PATH)];
  delete require.cache[require.resolve(ADMIN_SERVER_PATH)];
  return require(ADMIN_SERVER_PATH);
}

function makeFakeMp4(sizeBytes, seed = 1) {
  const buf = Buffer.allocUnsafe(sizeBytes);
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d
  ]);
  ftyp.copy(buf, 0);
  for (let i = ftyp.length; i < sizeBytes; i += 4096) {
    buf[i] = (seed + (i >> 12)) & 0xff;
  }
  return buf;
}

function makeFakePdf(sizeBytes) {
  const buf = Buffer.alloc(sizeBytes, 0x20);
  Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n").copy(buf, 0);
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
  const blobRequestsSeen = [];
  const repos = {
    "MEDHA-SASTRA/MEDHA_PROJECT_SITE": {
      isPrivate: false,
      branch: "main",
      headCommitSha: "commit_main_0001",
      commits: {
        commit_main_0001: { sha: "commit_main_0001", treeSha: "tree_main_0001", parents: [] }
      },
      trees: {
        tree_main_0001: {}
      },
      blobs: {},
      treeCommitCount: 0,
      commitsHistory: ["commit_main_0001"]
    },
    "MEDHA-SASTRA/medha-private-staging": {
      isPrivate: true,
      branch: "main",
      headCommitSha: "commit_stg_0001",
      commits: {
        commit_stg_0001: { sha: "commit_stg_0001", treeSha: "tree_stg_0001", parents: [] }
      },
      trees: {
        tree_stg_0001: {}
      },
      blobs: {},
      treeCommitCount: 0,
      commitsHistory: ["commit_stg_0001"]
    },
    "MEDHA-SASTRA/medha-public-accidental": {
      isPrivate: false,
      branch: "main",
      headCommitSha: "commit_pub_0001",
      commits: {
        commit_pub_0001: { sha: "commit_pub_0001", treeSha: "tree_pub_0001", parents: [] }
      },
      trees: {
        tree_pub_0001: {}
      },
      blobs: {},
      treeCommitCount: 0,
      commitsHistory: ["commit_pub_0001"]
    }
  };
  let seq = 1;

  function resolveFile(repoObj, filePath) {
    const commit = repoObj.commits[repoObj.headCommitSha];
    const tree = repoObj.trees[commit.treeSha] || {};
    const entry = tree[filePath];
    if (!entry) return null;
    const blob = repoObj.blobs[entry.sha];
    return blob ? { sha: entry.sha, buf: blob } : null;
  }

  function writeSingleFile(repoObj, filePath, buf, msg) {
    const bSha = `blob_${seq++}_${sha256Hex(buf).slice(0, 8)}`;
    repoObj.blobs[bSha] = Buffer.from(buf);
    const curCommit = repoObj.commits[repoObj.headCommitSha];
    const nextTree = Object.assign({}, repoObj.trees[curCommit.treeSha] || {}, {
      [filePath]: { sha: bSha, mode: "100644" }
    });
    const tSha = `tree_${seq++}`;
    repoObj.trees[tSha] = nextTree;
    const cSha = `commit_${seq++}`;
    repoObj.commits[cSha] = { sha: cSha, treeSha: tSha, message: msg, parents: [repoObj.headCommitSha] };
    repoObj.headCommitSha = cSha;
    repoObj.commitsHistory.push(cSha);
    return cSha;
  }

  function deleteSingleFile(repoObj, filePath) {
    const curCommit = repoObj.commits[repoObj.headCommitSha];
    const nextTree = Object.assign({}, repoObj.trees[curCommit.treeSha] || {});
    if (!nextTree[filePath]) return false;
    delete nextTree[filePath];
    const tSha = `tree_${seq++}`;
    repoObj.trees[tSha] = nextTree;
    const cSha = `commit_${seq++}`;
    repoObj.commits[cSha] = { sha: cSha, treeSha: tSha, message: "Delete " + filePath, parents: [repoObj.headCommitSha] };
    repoObj.headCommitSha = cSha;
    repoObj.commitsHistory.push(cSha);
    return true;
  }

  function countReachableCommits(repoObj) {
    let cur = repoObj.headCommitSha;
    let count = 0;
    const seen = new Set();
    while (cur && !seen.has(cur) && repoObj.commits[cur]) {
      seen.add(cur);
      count += 1;
      const parents = repoObj.commits[cur].parents || [];
      cur = parents[0] || "";
    }
    return count;
  }

  async function mockFetch(url, opts = {}) {
    const u = String(url);
    const method = String(opts.method || "GET").toUpperCase();

    // Force EVERY Vercel Blob request to record & fail with 403!
    if (/blob\.vercel-storage\.com|vercel\.com\/api\/blob/i.test(u)) {
      blobRequestsSeen.push(`${method} ${u}`);
      return {
        ok: false,
        status: 403,
        headers: new Map([["content-type", "application/json"]]),
        text: async () => JSON.stringify({ error: { code: "store_suspended", message: "Your store is blocked until January 19, 2027." } }),
        json: async () => ({ error: { code: "store_suspended", message: "Your store is blocked until January 19, 2027." } }),
        arrayBuffer: async () => { throw new Error("Blob store blocked (403)"); }
      };
    }

    // Student live site verification mock
    if (/medha-student\.example\.com|medha-student-git-main\.vercel\.app/i.test(u)) {
      const urlNoQuery = u.split("?")[0];
      if (urlNoQuery.endsWith("/data/content.json")) {
        const repoObj = repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"];
        const file = resolveFile(repoObj, "data/content.json");
        const txt = file ? file.buf.toString("utf8") : "{}";
        return { ok: true, status: 200, headers: new Map(), text: async () => txt, json: async () => JSON.parse(txt) };
      }
      if (urlNoQuery.endsWith("/script.js")) {
        return { ok: true, status: 200, headers: new Map(), text: async () => "function loadDynamicContent() {}" };
      }
      if (/\/src\/Videos\/|\/manuals\//.test(urlNoQuery)) {
        const rel = decodeURIComponent(urlNoQuery.replace(/^https?:\/\/[^/]+\//, ""));
        const repoObj = repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"];
        const file = resolveFile(repoObj, rel);
        return {
          ok: Boolean(file),
          status: file ? 200 : 404,
          headers: new Map([["content-length", file ? String(file.buf.length) : "0"], ["accept-ranges", "bytes"]]),
          text: async () => "",
          arrayBuffer: async () => file ? file.buf.buffer.slice(file.buf.byteOffset, file.buf.byteOffset + file.buf.byteLength) : new ArrayBuffer(0)
        };
      }
      return { ok: true, status: 200, headers: new Map(), text: async () => "<!doctype html><title>MEDHA</title>", json: async () => ({}) };
    }

    // Vercel deployments API mock
    if (/api\.vercel\.com\/v6\/deployments/i.test(u)) {
      const repoObj = repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"];
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          deployments: [{
            uid: "dpl_1", state: "READY", readyState: "READY", target: "production",
            url: "medha-student-git-main.vercel.app", meta: { githubCommitSha: repoObj.headCommitSha }
          }]
        }),
        json: async () => ({
          deployments: [{
            uid: "dpl_1", state: "READY", readyState: "READY", target: "production",
            url: "medha-student-git-main.vercel.app", meta: { githubCommitSha: repoObj.headCommitSha }
          }]
        })
      };
    }

    if (/api\.vercel\.com\/v13\/deployments/i.test(u)) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ uid: "dpl_1", readyState: "READY", target: "production", url: "medha-student-git-main.vercel.app", alias: ["medha-student.example.com"] }),
        json: async () => ({ uid: "dpl_1", readyState: "READY", target: "production", url: "medha-student-git-main.vercel.app", alias: ["medha-student.example.com"] })
      };
    }

    // GitHub API Mock
    const mRepo = u.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)(.*)$/);
    if (!mRepo) throw new Error("Unexpected external fetch in offline test: " + u);
    const repoName = mRepo[1];
    const rest = mRepo[2].split("?")[0];
    const repoObj = repos[repoName];
    assert(repoObj, "Unknown mock repo: " + repoName);

    const reqBody = opts.body ? JSON.parse(opts.body) : null;

    // Repository metadata endpoint (private vs public enforcement)
    if ((rest === "" || rest === "/") && method === "GET") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ full_name: repoName, private: repoObj.isPrivate }) };
    }

    if (rest.startsWith("/contents/")) {
      const filePath = decodeURIComponent(rest.slice("/contents/".length));
      if (method === "GET") {
        const f = resolveFile(repoObj, filePath);
        if (!f) return { ok: false, status: 404, text: async () => JSON.stringify({ message: "Not Found" }) };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ sha: f.sha, encoding: "base64", content: f.buf.toString("base64") })
        };
      }
      if (method === "PUT") {
        const buf = Buffer.from(reqBody.content, "base64");
        const cSha = writeSingleFile(repoObj, filePath, buf, reqBody.message || "Update " + filePath);
        const f = resolveFile(repoObj, filePath);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            commit: { sha: cSha, html_url: `https://github.com/${repoName}/commit/${cSha}` },
            content: { sha: f.sha }
          })
        };
      }
      if (method === "DELETE") {
        const ok = deleteSingleFile(repoObj, filePath);
        if (!ok) return { ok: false, status: 404, text: async () => JSON.stringify({ message: "Not Found" }) };
        return { ok: true, status: 200, text: async () => JSON.stringify({ commit: { sha: repoObj.headCommitSha } }) };
      }
    }

    if (rest === "/git/blobs" && method === "POST") {
      const buf = reqBody.encoding === "base64" ? Buffer.from(reqBody.content, "base64") : Buffer.from(reqBody.content, "utf8");
      const prefix = repoName.includes("staging") ? "stgblob" : "prodblob";
      const bSha = `${prefix}_${seq++}_${sha256Hex(buf).slice(0, 8)}`;
      repoObj.blobs[bSha] = buf;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sha: bSha }) };
    }

    if (rest.startsWith("/git/blobs/") && method === "GET") {
      const bSha = decodeURIComponent(rest.slice("/git/blobs/".length));
      const buf = repoObj.blobs[bSha];
      if (!buf) return { ok: false, status: 404, text: async () => JSON.stringify({ message: "Not Found" }) };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ sha: bSha, encoding: "base64", size: buf.length, content: buf.toString("base64") })
      };
    }

    if (rest === `/git/ref/heads/${repoObj.branch}` && method === "GET") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ object: { sha: repoObj.headCommitSha } }) };
    }

    if (rest.startsWith("/git/commits/") && method === "GET") {
      const cSha = decodeURIComponent(rest.slice("/git/commits/".length));
      const c = repoObj.commits[cSha];
      return { ok: true, status: 200, text: async () => JSON.stringify({ sha: cSha, tree: { sha: c.treeSha } }) };
    }

    if (rest.startsWith("/git/trees/") && method === "GET") {
      const tSha = decodeURIComponent(rest.slice("/git/trees/".length));
      const treeMap = repoObj.trees[tSha] || {};
      const entries = Object.entries(treeMap).map(([p, v]) => ({ path: p, mode: v.mode || "100644", type: "blob", sha: v.sha }));
      return { ok: true, status: 200, text: async () => JSON.stringify({ sha: tSha, tree: entries }) };
    }

    if (rest === "/git/trees" && method === "POST") {
      const baseTree = Object.assign({}, (reqBody.base_tree ? repoObj.trees[reqBody.base_tree] : {}) || {});
      for (const ent of (reqBody.tree || [])) {
        if (ent.sha === null) {
          delete baseTree[ent.path];
        } else {
          // Enforce real Git rule: blob SHA MUST already exist inside THIS SAME repository!
          if (!repoObj.blobs[ent.sha]) {
            return {
              ok: false,
              status: 422,
              text: async () => JSON.stringify({ message: `Git blob ${ent.sha} does not exist in ${repoName}` })
            };
          }
          baseTree[ent.path] = { sha: ent.sha, mode: ent.mode || "100644" };
        }
      }
      const tSha = `gtree_${seq++}`;
      repoObj.trees[tSha] = baseTree;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sha: tSha }) };
    }

    if (rest === "/git/commits" && method === "POST") {
      const cSha = `gcommit_${seq++}`;
      repoObj.commits[cSha] = { sha: cSha, treeSha: reqBody.tree, message: reqBody.message, parents: reqBody.parents || [] };
      repoObj.commitsHistory.push(cSha);
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ sha: cSha, html_url: `https://github.com/${repoName}/commit/${cSha}` })
      };
    }

    if (rest === `/git/refs/heads/${repoObj.branch}` && method === "PATCH") {
      // Production repository MUST NEVER force-push!
      if (repoName === "MEDHA-SASTRA/MEDHA_PROJECT_SITE") {
        assert.strictEqual(reqBody.force, false, "Production repository MUST NEVER force-push!");
      }
      repoObj.headCommitSha = reqBody.sha;
      repoObj.treeCommitCount += 1;
      return { ok: true, status: 200, text: async () => JSON.stringify({ object: { sha: reqBody.sha } }) };
    }

    throw new Error(`Unhandled GitHub mock route: ${method} ${u}`);
  }

  return { repos, blobRequestsSeen, resolveFile, writeSingleFile, countReachableCommits, mockFetch };
}

async function uploadBufferChunked(handler, cookie, meta, buf) {
  const digest = sha256Hex(buf);
  const initRes = await invokeHandler(handler, "POST", "/api/media/upload/init", {
    headers: { Cookie: cookie },
    body: Object.assign({}, meta, { totalSize: buf.length, sha256: digest })
  });
  assert(initRes.status === 200 || initRes.status === 201, "upload/init failed: " + JSON.stringify(initRes.json));
  const { uploadId, chunkSize, totalChunks, existingChunks } = initRes.json;
  const doneSet = new Set(existingChunks || []);

  for (let i = 0; i < totalChunks; i++) {
    if (doneSet.has(i)) continue;
    const slice = buf.subarray(i * chunkSize, Math.min(buf.length, (i + 1) * chunkSize));
    const chRes = await invokeHandler(handler, "POST", "/api/media/upload/chunk", {
      headers: {
        Cookie: cookie,
        "x-upload-id": uploadId,
        "x-chunk-index": String(i),
        "x-chunk-sha256": sha256Hex(slice)
      },
      body: slice
    });
    assert.strictEqual(chRes.status, 200, `chunk ${i} failed: ` + JSON.stringify(chRes.json));
  }

  const finRes = await invokeHandler(handler, "POST", "/api/media/upload/finalize", {
    headers: { Cookie: cookie },
    body: { uploadId }
  });
  assert(finRes.status === 200 || finRes.status === 201, "upload/finalize failed: " + JSON.stringify(finRes.json));
  return finRes.json;
}

function makeSampleSeedContent() {
  return {
    version: 1,
    publishedAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    hasUnpublishedChanges: false,
    publishLog: [],
    classes: [
      { cls: 6, name: "Class 6", subtitle: "Term 1, 2 & 3", description: "", enabled: true, order: 1 },
      { cls: 7, name: "Class 7", subtitle: "Term 1, 2 & 3", description: "", enabled: true, order: 2 },
      { cls: 8, name: "Class 8", subtitle: "Full Syllabus", description: "", enabled: true, order: 3 },
      { cls: 9, name: "Class 9", subtitle: "Full Syllabus", description: "", enabled: true, order: 4 }
    ],
    terms: [
      { id: "c6-t1", cls: 6, termKey: 1, label: "Term 1", order: 1 },
      { id: "c7-t2", cls: 7, termKey: 2, label: "Term 2", order: 1 }
    ],
    chapters: [
      {
        id: "c6-t1-ch1",
        cls: 6,
        termKey: 1,
        no: 1,
        title: "Numbers",
        order: 1,
        levels: {
          low: [
            {
              id: "vid-mig-1",
              title: "Migrated Video",
              url: "src/Videos/Class_6/Term_1/Chapter_1/Low/en/migrated-video.mp4",
              language: "en",
              order: 1,
              status: "published"
            },
            {
              id: "vid-blob-1",
              title: "Remaining Blob Video EN",
              url: "https://store123.private.blob.vercel-storage.com/videos/class-6/legacy-en.mp4",
              storage: "blob",
              language: "en",
              sizeBytes: 5242880,
              order: 2,
              status: "published"
            },
            {
              id: "vid-blob-collision",
              title: "Same-Chapter Collision Test",
              url: "https://store123.private.blob.vercel-storage.com/videos/class-6/coll-test.mp4",
              storage: "blob",
              language: "en",
              sizeBytes: 1024,
              order: 3,
              status: "published"
            }
          ],
          medium: [
            {
              id: "vid-blob-2",
              title: "Remaining Blob Video TA",
              url: "https://store123.private.blob.vercel-storage.com/videos/class-6/legacy-ta.mp4",
              storage: "blob",
              language: "ta",
              sizeBytes: 10485760,
              order: 1,
              status: "published"
            }
          ],
          high: []
        }
      },
      {
        id: "c6-t1-ch2",
        cls: 6,
        termKey: 1,
        no: 2,
        title: "Algebra Intro",
        order: 2,
        levels: { low: [], medium: [], high: [] }
      },
      {
        id: "c7-t2-ch4",
        cls: 7,
        termKey: 2,
        no: 4,
        title: "Geometry",
        order: 1,
        levels: { low: [], medium: [], high: [] }
      },
      {
        id: "c8-ch3",
        cls: 8,
        termKey: "full",
        no: 3,
        title: "Algebra",
        order: 1,
        levels: { low: [], medium: [], high: [] }
      },
      {
        id: "c9-ch5",
        cls: 9,
        termKey: "full",
        no: 5,
        title: "Coordinate Geometry",
        order: 1,
        levels: { low: [], medium: [], high: [] }
      }
    ],
    manuals: [],
    workshops: []
  };
}

async function run() {
  console.log("=== 1. Verifying Real content.json Migration Stats, Folder Rules (Classes 6-9) & Local Server Startup ===");
  const realContent = JSON.parse(fs.readFileSync(path.join(WORKSPACE, "data/content.json"), "utf8"));
  const realMig = githubMedia.computeMigrationStats(realContent);
  assert.strictEqual(realMig.originalBlobCount, 43, "Original Blob total must equal 43");
  assert.strictEqual(realMig.migratedCount, 21, "Migrated count must equal 21");
  assert.strictEqual(realMig.remainingBlobCount, 22, "Remaining Blob count must equal 22");
  assert.strictEqual(realMig.completionPct, 48.84, "Completion percentage must equal 48.84%");

  // Brand-new Class 8 video must NOT inflate original 43 baseline
  const cloned = JSON.parse(JSON.stringify(realContent));
  const c8Ch = cloned.chapters.find(c => Number(c.cls) === 8);
  assert(c8Ch);
  c8Ch.levels.low.push({ id: "vid_new_c8", title: "Brand New C8", url: "src/Videos/Class_8/Chapter_1/Low/en/new.mp4", language: "en", order: 99, status: "published" });
  assert.strictEqual(githubMedia.computeMigrationStats(cloned).originalBlobCount, 43);

  // Strict folder rules including Class 6 & 7 Chapter_<no> and Class 8 & 9 Full Syllabus (no Term_)
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 6, termKey: 1, chNo: 1, level: "low", language: "en", fileName: "lesson1.mp4" }),
    "src/Videos/Class_6/Term_1/Chapter_1/Low/en/lesson1.mp4"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 6, termKey: 1, chNo: 2, level: "low", language: "en", fileName: "lesson1.mp4" }),
    "src/Videos/Class_6/Term_1/Chapter_2/Low/en/lesson1.mp4"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 7, termKey: 2, chNo: 4, level: "medium", language: "ta", fileName: "lines.mp4" }),
    "src/Videos/Class_7/Term_2/Chapter_4/Medium/ta/lines.mp4"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 8, termKey: "full", chNo: 3, level: "high", language: "ta", fileName: "algebra.mp4" }),
    "src/Videos/Class_8/Chapter_3/High/ta/algebra.mp4"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "video", cls: 9, termKey: 1, chNo: 5, level: "low", language: "en", fileName: "coord.mp4" }),
    "src/Videos/Class_9/Chapter_5/Low/en/coord.mp4",
    "Class 9 full-syllabus must omit Term_ folders"
  );
  assert.strictEqual(
    githubMedia.buildTargetRepoPath({ kind: "manual", cls: 8, termKey: "full", fileName: "Class 8 Workbook.pdf" }),
    "manuals/Class_8/class-8-workbook.pdf"
  );

  // Verify admin/package.json scripts & real local-server.js boot + Vercel server.js export contract
  const adminPkg = JSON.parse(fs.readFileSync(path.join(WORKSPACE, "admin/package.json"), "utf8"));
  assert.strictEqual(adminPkg.main, "server.js");
  assert.strictEqual(adminPkg.scripts.start, "node local-server.js");
  assert.strictEqual(adminPkg.scripts.dev, "node local-server.js");

  const portTest = 4319;
  const child = spawn(process.execPath, [path.join(WORKSPACE, "admin/local-server.js")], {
    cwd: path.join(WORKSPACE, "admin"),
    env: Object.assign({}, process.env, { MEDHA_ADMIN_HOST: "127.0.0.1", MEDHA_ADMIN_PORT: String(portTest) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("local-server.js startup timeout")), 5000);
      let out = "";
      child.stdout.on("data", d => {
        out += d.toString();
        if (out.includes(`http://127.0.0.1:${portTest}/admin/`)) {
          clearTimeout(deadline);
          resolve();
        }
      });
      child.stderr.on("data", d => { out += d.toString(); });
      child.on("exit", code => { clearTimeout(deadline); reject(new Error(`local-server exited prematurely (${code}): ${out}`)); });
    });

    const pageOk = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${portTest}/admin/`, r => {
        let s = "";
        r.on("data", c => s += c);
        r.on("end", () => resolve({ status: r.statusCode, html: s }));
      }).on("error", reject);
    });
    assert.strictEqual(pageOk.status, 200);
    assert(pageOk.html.includes("MEDHA Admin"), "local-server.js must serve Admin UI at /admin/");
  } finally {
    try { child.kill(); } catch {}
  }
  console.log("✓ Real content.json migration stats (43 / 21 / 22 / 48.84%), Class 6-9 folder rules, and local-server.js startup verified!");

  console.log("\n=== 2. Testing Local Mode Chunked Uploads (5/10/25/31/50 MB), Collisions, Resume, Cancel & Draft Isolation ===");
  const dataFilePath = path.join(WORKSPACE, "data/content.json");
  const originalContentRaw = fs.readFileSync(dataFilePath, "utf8");
  const seed = makeSampleSeedContent();
  const createdLocalRelPaths = [];
  const prevEnvLocal = { ...process.env };
  const origFetch = global.fetch;

  try {
    fs.writeFileSync(dataFilePath, JSON.stringify(seed, null, 2), "utf8");
    delete process.env.VERCEL;
    process.env.MEDHA_ADMIN_USER = "admin";
    process.env.MEDHA_ADMIN_PASS = "testpass1234";
    process.env.MEDHA_SESSION_SECRET = "testsecret_1234567890123456";
    process.env.GITHUB_TOKEN = "";
    process.env.GITHUB_STAGING_REPO = "";

    const localMod = loadFreshAdminHandler();
    const localHandler = localMod.handleApi;
    const localServerEntry = loadFreshAdminServer();
    const loginLocal = await invokeHandler(localHandler, "POST", "/api/auth/login", { body: { username: "admin", password: "testpass1234" } });
    assert.strictEqual(loginLocal.status, 200);
    const localCookie = extractSessionCookie(loginLocal.headers);

    for (const mb of [5, 10, 25, 31, 50]) {
      const rawBuf = makeFakeMp4(mb * 1024 * 1024, mb);
      const fin = await uploadBufferChunked(localHandler, localCookie, {
        kind: "video",
        chapterId: "c8-ch3",
        level: "high",
        language: "en",
        title: `Local Test ${mb}MB Video`,
        fileName: `test-${mb}mb.mp4`
      }, rawBuf);
      const relPath = fin.assembled.targetRelPath;
      createdLocalRelPaths.push(relPath);
      const savedPath = path.join(WORKSPACE, relPath);
      assert(fs.existsSync(savedPath));
      const savedBuf = fs.readFileSync(savedPath);
      assert.strictEqual(savedBuf.length, rawBuf.length);
      assert.strictEqual(sha256Hex(savedBuf), sha256Hex(rawBuf));
      assert(relPath.startsWith("src/Videos/Class_8/Chapter_3/High/en/"));
    }

    // Verify local draft media isolation BEFORE publishing:
    // Unauthenticated static GET /src/Videos/.../<draft>.mp4 MUST return 403 Forbidden,
    // and /.migration-artifacts/ MUST return 403 Forbidden, while published video returns 200/206!
    const draftUrlPath = "/" + createdLocalRelPaths[0];
    const unauthDraftStatic = await invokeHandler(localServerEntry, "GET", draftUrlPath);
    assert.strictEqual(unauthDraftStatic.status, 403, "Unauthenticated access to local draft media must be blocked (403)");
    const unauthArtifacts = await invokeHandler(localServerEntry, "GET", "/.migration-artifacts/migration-report.md");
    assert.strictEqual(unauthArtifacts.status, 403, "Unauthenticated access to .migration-artifacts must be blocked (403)");

    // Authenticated Admin Preview works on the exact same draft!
    const localDraftList = JSON.parse(fs.readFileSync(dataFilePath, "utf8")).chapters.find(c => c.id === "c8-ch3").levels.high;
    const pvLocalDraft = await invokeHandler(localHandler, "HEAD", `/api/github/preview?videoId=${encodeURIComponent(localDraftList[0].id)}`, { headers: { Cookie: localCookie } });
    assert.strictEqual(pvLocalDraft.status, 200);

    // Same-chapter collision guard: replacing vid-blob-collision with filename 'migrated-video.mp4' already used by vid-mig-1
    // MUST append hash suffix rather than overwriting migrated-video.mp4!
    const colInit = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: {
        kind: "video",
        chapterId: "c6-t1-ch1",
        level: "low",
        language: "en",
        fileName: "migrated-video.mp4",
        replaceVideoId: "vid-blob-collision",
        totalSize: 1024,
        sha256: sha256Hex(makeFakeMp4(1024, 7))
      }
    });
    assert.strictEqual(colInit.status, 201);
    assert.notStrictEqual(colInit.json.targetRelPath, "src/Videos/Class_6/Term_1/Chapter_1/Low/en/migrated-video.mp4", "Collision within same folder must add unique suffix!");
    await invokeHandler(localHandler, "DELETE", `/api/media/upload/${encodeURIComponent(colInit.json.uploadId)}`, { headers: { Cookie: localCookie } });

    // >95 MiB cap & corrupt MP4 container rejections
    const overRes = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: { kind: "video", chapterId: "c8-ch3", level: "low", language: "en", title: "Too Big", fileName: "big.mp4", totalSize: 96 * 1024 * 1024, sha256: "a".repeat(64) }
    });
    assert.strictEqual(overRes.status, 413);

    const badBuf = Buffer.alloc(1024, 0x41);
    const badInit = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: { kind: "video", chapterId: "c8-ch3", level: "low", language: "en", title: "Bad", fileName: "bad.mp4", totalSize: badBuf.length, sha256: sha256Hex(badBuf) }
    });
    await invokeHandler(localHandler, "POST", "/api/media/upload/chunk", {
      headers: { Cookie: localCookie, "x-upload-id": badInit.json.uploadId, "x-chunk-index": "0", "x-chunk-sha256": sha256Hex(badBuf) },
      body: badBuf
    });
    const badFin = await invokeHandler(localHandler, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: localCookie },
      body: { uploadId: badInit.json.uploadId }
    });
    assert.strictEqual(badFin.status, 400);
    await invokeHandler(localHandler, "DELETE", `/api/media/upload/${encodeURIComponent(badInit.json.uploadId)}`, { headers: { Cookie: localCookie } });

    // Resume + cancel
    const resumeBuf = makeFakeMp4(5 * 1024 * 1024, 99);
    const resSha = sha256Hex(resumeBuf);
    const init1 = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: { kind: "video", chapterId: "c8-ch3", level: "medium", language: "en", title: "Resumable 5MB", fileName: "resume-5mb.mp4", totalSize: resumeBuf.length, sha256: resSha }
    });
    const cs = init1.json.chunkSize;
    for (const idx of [0, 1]) {
      const slice = resumeBuf.subarray(idx * cs, Math.min(resumeBuf.length, (idx + 1) * cs));
      await invokeHandler(localHandler, "POST", "/api/media/upload/chunk", {
        headers: { Cookie: localCookie, "x-upload-id": init1.json.uploadId, "x-chunk-index": String(idx), "x-chunk-sha256": sha256Hex(slice) },
        body: slice
      });
    }
    const init2 = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: { kind: "video", chapterId: "c8-ch3", level: "medium", language: "en", title: "Resumable 5MB", fileName: "resume-5mb.mp4", totalSize: resumeBuf.length, sha256: resSha }
    });
    assert.strictEqual(init2.json.resumed, true);
    assert.deepStrictEqual(init2.json.existingChunks.sort((a, b) => a - b), [0, 1]);
    await invokeHandler(localHandler, "POST", "/api/media/upload/chunk", {
      headers: { Cookie: localCookie, "x-upload-id": init2.json.uploadId, "x-chunk-index": "2", "x-chunk-sha256": sha256Hex(resumeBuf.subarray(2 * cs)) },
      body: resumeBuf.subarray(2 * cs)
    });
    const resFin = await invokeHandler(localHandler, "POST", "/api/media/upload/finalize", {
      headers: { Cookie: localCookie },
      body: { uploadId: init2.json.uploadId }
    });
    assert(resFin.status === 200 || resFin.status === 201);
    createdLocalRelPaths.push(resFin.json.assembled.targetRelPath);

    const cancelInit = await invokeHandler(localHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: localCookie },
      body: { kind: "video", chapterId: "c8-ch3", level: "low", language: "en", title: "Cancel", fileName: "cancel.mp4", totalSize: 1024, sha256: sha256Hex(makeFakeMp4(1024, 3)) }
    });
    await invokeHandler(localHandler, "DELETE", `/api/media/upload/${encodeURIComponent(cancelInit.json.uploadId)}`, { headers: { Cookie: localCookie } });
    assert.strictEqual((await invokeHandler(localHandler, "GET", `/api/media/upload/${encodeURIComponent(cancelInit.json.uploadId)}`, { headers: { Cookie: localCookie } })).status, 404);
    console.log("✓ Local chunked uploads (5/10/25/31/50 MB), collision guard, draft isolation, limits, resume & cancel passed!");

    console.log("\n=== 3. Verifying Missing/Public Staging Guards, Cross-Repo Blob Transfer, Staging Compaction & Atomic Publish ===");
    const ghMock = createGithubMockState();
    ghMock.writeSingleFile(ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"], "data/content.json", Buffer.from(JSON.stringify(seed, null, 2)), "Initial main");
    global.fetch = ghMock.mockFetch;

    // 3a. Verify Vercel server export contract (no listen, valid function + .default)
    process.env.VERCEL = "1";
    process.env.MEDHA_FORCE_FETCH_BLOB = "1";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_storemock123_403_blocked";
    process.env.GITHUB_TOKEN = "ghp_mock_token";
    process.env.GITHUB_REPO = "MEDHA-SASTRA/MEDHA_PROJECT_SITE";
    process.env.GITHUB_BRANCH = "main";
    process.env.MEDHA_VERCEL_TOKEN = "v_mock_tok";
    process.env.MEDHA_STUDENT_PROJECT_ID = "prj_student_1";
    process.env.MEDHA_LIVE_URL = "https://medha-student.example.com";
    delete process.env.MEDHA_ALLOW_LEGACY_BLOB_STAGING;

    const vercelExport = loadFreshAdminServer();
    assert.strictEqual(typeof vercelExport, "function", "admin/server.js must export handler function");
    assert.strictEqual(typeof vercelExport.default, "function", "admin/server.js .default must export handler function");

    // 3b. Missing GITHUB_STAGING_REPO MUST NOT fall back to blocked Vercel Blob (0 Blob requests, 503 staging_repo_not_configured!)
    process.env.GITHUB_STAGING_REPO = "";
    const noStgMod = loadFreshAdminHandler();
    const noStgHandler = noStgMod.handleApi;
    const noStgLogin = await invokeHandler(noStgHandler, "POST", "/api/auth/login", { body: { username: "admin", password: "testpass1234" } });
    const noStgCookie = extractSessionCookie(noStgLogin.headers);
    const noStgContent = await invokeHandler(vercelExport, "GET", "/api/content", { headers: { Cookie: noStgCookie } });
    assert.strictEqual(noStgContent.status, 503, "Missing staging config must fail clearly with 503");
    assert.strictEqual(noStgContent.json.code, "staging_repo_not_configured");
    const noStgInit = await invokeHandler(noStgHandler, "POST", "/api/media/upload/init", {
      headers: { Cookie: noStgCookie },
      body: { kind: "video", chapterId: "c6-t1-ch1", level: "low", language: "en", fileName: "x.mp4", totalSize: 1024 }
    });
    assert.strictEqual(noStgInit.status, 503);
    assert.strictEqual(noStgInit.json.code, "staging_repo_not_configured");
    const noStgTok = await invokeHandler(noStgHandler, "POST", "/api/blob/upload-token", {
      headers: { Cookie: noStgCookie },
      body: { kind: "video", fileName: "x.mp4", cls: 6 }
    });
    assert.strictEqual(noStgTok.status, 503);
    assert.strictEqual(ghMock.blobRequestsSeen.length, 0, "Missing GITHUB_STAGING_REPO must issue ZERO requests to blocked Vercel Blob!");

    // 3c. Public GitHub Staging Repo MUST be rejected (unpublished media must never be staged publicly!)
    process.env.GITHUB_STAGING_REPO = "MEDHA-SASTRA/medha-public-accidental";
    const pubStgRes = await invokeHandler(vercelExport, "POST", "/api/classes", {
      headers: { Cookie: noStgCookie },
      body: { cls: 10, name: "Class 10" }
    });
    assert.strictEqual(pubStgRes.status, 503);
    assert.strictEqual(pubStgRes.json.code, "staging_repo_must_be_private");

    // 3d. Cross-repo Git blob isolation proof: attempting to commit staging blob SHA directly into main repo WITHOUT createGitBlob(main) fails 422!
    process.env.GITHUB_STAGING_REPO = "MEDHA-SASTRA/medha-private-staging";
    const stgOnlyBlob = await githubMedia.createGitBlob(githubMedia.getStagingRepoConfig(), Buffer.from("stg-only"));
    await assert.rejects(
      () => githubMedia.commitTreeChanges(githubMedia.getMainRepoConfig(), [{ path: "illegal.txt", sha: stgOnlyBlob.sha }], "Cross repo test"),
      /422|does not exist/i,
      "GitHub must reject cross-repo blob SHAs referenced without creating blob in destination repo"
    );

    // 3e. Full Private Staging Flow under blocked Blob 403 -> Replace 2 Blob videos + PDF + Preview + Atomic Publish + History Compaction
    const vercelMod = loadFreshAdminHandler();
    const vercelHandler = vercelMod.handleApi;
    const loginV = await invokeHandler(vercelHandler, "POST", "/api/auth/login", { body: { username: "admin", password: "testpass1234" } });
    const vCookie = extractSessionCookie(loginV.headers);

    const repBufEn = makeFakeMp4(5 * 1024 * 1024, 11);
    const repBufTa = makeFakeMp4(10 * 1024 * 1024, 22);
    const repFinEn = await uploadBufferChunked(vercelHandler, vCookie, {
      kind: "video", chapterId: "c6-t1-ch1", level: "low", language: "en",
      title: "Remaining Blob Video EN", fileName: "legacy-en.mp4", replaceVideoId: "vid-blob-1"
    }, repBufEn);
    const repFinTa = await uploadBufferChunked(vercelHandler, vCookie, {
      kind: "video", chapterId: "c6-t1-ch1", level: "medium", language: "ta",
      title: "Remaining Blob Video TA", fileName: "legacy-ta.mp4", replaceVideoId: "vid-blob-2"
    }, repBufTa);
    const pdfBuf = makeFakePdf(3 * 1024 * 1024);
    const pdfFin = await uploadBufferChunked(vercelHandler, vCookie, {
      kind: "manual", cls: 8, termKey: "full", title: "Class 8 Algebra Manual", fileName: "Class 8 Algebra Manual.pdf"
    }, pdfBuf);

    // Confirm unpublished staged media does NOT exist yet on main repo or student media proxy!
    assert.strictEqual(ghMock.resolveFile(ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"], repFinEn.item.pendingReplacement.targetRelPath), null);
    delete require.cache[require.resolve(STUDENT_MEDIA_API_PATH)];
    const studentMediaFn = require(STUDENT_MEDIA_API_PATH);
    const unpubStudentReq = await invokeHandler(studentMediaFn, "GET", "/api/media?path=videos/class-6/unpublished-draft.mp4");
    assert.strictEqual(unpubStudentReq.status, 404, "Student /api/media must reject unpublished draft Blob URLs");

    // Pre-publish HTTP 206 Range Preview via Admin /api/github/preview
    const pvRange = await invokeHandler(vercelHandler, "GET", "/api/github/preview?videoId=vid-blob-1", {
      headers: { Cookie: vCookie, Range: "bytes=0-1023" }
    });
    assert.strictEqual(pvRange.status, 206);
    assert.deepStrictEqual(pvRange.body, repBufEn.subarray(0, 1024));

    const pvPdf = await invokeHandler(vercelHandler, "GET", `/api/github/preview?manualId=${encodeURIComponent(pdfFin.item.id)}`, {
      headers: { Cookie: vCookie }
    });
    assert.strictEqual(pvPdf.status, 200);
    assert.strictEqual(sha256Hex(pvPdf.body), sha256Hex(pdfBuf));

    // Analytics blocked 403 returns 200 unavailable: true cleanly
    const anaSum = await invokeHandler(vercelHandler, "GET", "/api/analytics/summary?range=30d", { headers: { Cookie: vCookie } });
    assert.strictEqual(anaSum.status, 200);
    assert.strictEqual(anaSum.json.unavailable, true);

    // Atomic Publish!
    const stagingCommitsBeforeCompact = ghMock.countReachableCommits(ghMock.repos["MEDHA-SASTRA/medha-private-staging"]);
    assert(stagingCommitsBeforeCompact > 5, "Expected multiple intermediate staging commits before publish compaction");

    const beforeTreeCommits = ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"].treeCommitCount;
    const pubStart = await invokeHandler(vercelHandler, "POST", "/api/publish/start", {
      headers: { Cookie: vCookie },
      body: { commitAndPush: true, commitMessage: "Replace 2 Blob videos & add manual" }
    });
    assert.strictEqual(pubStart.status, 202);
    let job = pubStart.json.job;
    for (let i = 0; i < 6 && !job.finished; i++) {
      const poll = await invokeHandler(vercelHandler, "GET", `/api/publish/job/${encodeURIComponent(job.id)}`, { headers: { Cookie: vCookie } });
      job = poll.json.job;
    }
    assert.strictEqual(job.overallStatus, "success", "Publish failed: " + JSON.stringify(job));
    assert.strictEqual(ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"].treeCommitCount, beforeTreeCommits + 1);

    // Verify every transferred blob created a distinct production Git blob SHA inside MEDHA_PROJECT_SITE
    for (const tr of job.pendingTransfers) {
      assert(tr.targetBlobSha && tr.targetBlobSha !== tr.stagedBlobSha, "Must create new blob in destination production repo");
      assert(ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"].blobs[tr.targetBlobSha], "Destination production blob must exist");
    }

    // Verify staging repo was compacted cleanly (1 compacted root + 1 finished publish job record; zero staged-media history!)
    const stagingRepo = ghMock.repos["MEDHA-SASTRA/medha-private-staging"];
    const stagingCommitsAfterCompact = ghMock.countReachableCommits(stagingRepo);
    assert(stagingCommitsAfterCompact <= 2 && stagingCommitsAfterCompact < stagingCommitsBeforeCompact, `Expected compacted staging history (got ${stagingCommitsAfterCompact} from ${stagingCommitsBeforeCompact})`);
    const stgTreeKeys = Object.keys(stagingRepo.trees[stagingRepo.commits[stagingRepo.headCommitSha].treeSha] || {});
    assert(!stgTreeKeys.some(k => k.startsWith("staged-media/")), "Staged media files must be deleted from compacted staging tree");
    assert(stgTreeKeys.includes("cms/draft-content.json"), "Compacted staging tree must preserve active draft metadata");

    // Also verify manual /api/staging/compact reduces history to 1 clean root commit
    const manualCompactRes = await invokeHandler(vercelHandler, "POST", "/api/staging/compact", { headers: { Cookie: vCookie } });
    assert.strictEqual(manualCompactRes.status, 200);
    assert.strictEqual(manualCompactRes.json.compacted, true);
    assert.strictEqual(ghMock.countReachableCommits(stagingRepo), 1);

    const mainRepo = ghMock.repos["MEDHA-SASTRA/MEDHA_PROJECT_SITE"];
    const pubJson = JSON.parse(ghMock.resolveFile(mainRepo, "data/content.json").buf.toString("utf8"));
    const vEn = pubJson.chapters.find(c => c.id === "c6-t1-ch1").levels.low.find(v => v.id === "vid-blob-1");
    assert.strictEqual(vEn.storage, "local");
    assert.strictEqual(vEn.migratedFromBlob, true);
    assert.strictEqual(vEn.url, "src/Videos/Class_6/Term_1/Chapter_1/Low/en/legacy-en.mp4");
    assert.strictEqual(sha256Hex(ghMock.resolveFile(mainRepo, vEn.url).buf), sha256Hex(repBufEn));
    console.log("✓ Missing/public staging guards, cross-repo Git blob transfer, atomic Publish & staging history compaction verified!");
  } finally {
    try { fs.writeFileSync(dataFilePath, originalContentRaw, "utf8"); } catch {}
    for (const rel of createdLocalRelPaths) {
      try { fs.unlinkSync(path.join(WORKSPACE, rel)); } catch {}
    }
    try { fs.rmSync(path.join(WORKSPACE, "src/Videos/Class_8/Chapter_3"), { recursive: true, force: true }); } catch {}
    try { fs.rmSync(path.join(WORKSPACE, ".migration-artifacts/staging"), { recursive: true, force: true }); } catch {}
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnvLocal)) delete process.env[k];
    }
    Object.assign(process.env, prevEnvLocal);
    global.fetch = origFetch;
  }

  console.log("\n=== 4. Testing Real admin/admin.js UI DOM Execution & Project File Git Tracking ===");
  const adminHtml = fs.readFileSync(path.join(WORKSPACE, "admin/index.html"), "utf8");
  const adminJs = fs.readFileSync(path.join(WORKSPACE, "admin/admin.js"), "utf8");
  assert(adminJs.includes("npm start --prefix admin"), "Startup error message must reference npm start --prefix admin / local-server.js");
  assert(!fs.readFileSync(path.join(WORKSPACE, ".gitignore"), "utf8").includes("tests/"), ".gitignore must not ignore project tests/");

  const idSet = new Set();
  for (const m of adminHtml.matchAll(/id="([^"]+)"/g)) idSet.add(m[1]);
  function makeElem(tag = "div", id = "") {
    const el = {
      tagName: tag.toUpperCase(), id, _html: "", textContent: "", value: "", checked: false,
      hidden: false, disabled: false, files: [], options: [], dataset: {}, style: {}, attributes: {},
      classList: {
        _s: new Set(),
        add(c) { this._s.add(c); },
        remove(c) { this._s.delete(c); },
        toggle(c, f) { if (f === undefined ? !this._s.has(c) : f) this._s.add(c); else this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      _listeners: {},
      addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
      removeEventListener() {},
      dispatchEvent(ev) {
        (this._listeners[ev.type] || []).forEach(fn => fn(ev));
        if (typeof this["on" + ev.type] === "function") this["on" + ev.type](ev);
      },
      querySelectorAll() { return []; }, querySelector() { return null; }, closest() { return null; },
      scrollIntoView() {}, reset() {},
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] || null; },
      appendChild() {}, remove() {}
    };
    Object.defineProperty(el, "innerHTML", { get() { return el._html; }, set(v) { el._html = String(v || ""); } });
    return el;
  }
  const elemMap = new Map();
  for (const id of idSet) elemMap.set(id, makeElem(id.includes("Select") || id.includes("Filter") ? "select" : id.includes("Input") ? "input" : "div", id));
  const radioMap = new Map([['input[name="videoSourceMode"]:checked', Object.assign(makeElem("input"), { value: "file", checked: true })]]);
  const docObj = {
    querySelector: sel => sel.startsWith("#") ? (elemMap.get(sel.slice(1)) || null) : (radioMap.get(sel) || null),
    querySelectorAll: () => [],
    createElement: tag => makeElem(tag),
    addEventListener(ev, fn) { (docObj._listeners[ev] = docObj._listeners[ev] || []).push(fn); },
    _listeners: {}
  };
  let chunkCalls = 0;
  class MockChunkXHR {
    constructor() { this.upload = {}; this.headers = {}; }
    open(m, u) { this.method = m; this.url = u; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send() {
      chunkCalls += 1;
      setTimeout(() => {
        if (this.upload.onprogress) this.upload.onprogress({ lengthComputable: true, loaded: 100, total: 100 });
        this.status = 200;
        this.responseText = JSON.stringify({ ok: true });
        if (this.onload) this.onload();
      }, 0);
    }
  }
  const uiContent = JSON.parse(JSON.stringify(seed));
  const apiCalls = [];
  const winCtx = {
    window: null, document: docObj, XMLHttpRequest: MockChunkXHR,
    crypto: { subtle: { digest: async (_alg, ab) => crypto.createHash("sha256").update(Buffer.from(ab)).digest() } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    Blob, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {}, console,
    fetch: async (u, opts = {}) => {
      const urlStr = String(u);
      apiCalls.push({ method: opts.method || "GET", url: urlStr, body: opts.body });
      const respond = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj) });
      if (urlStr === "/api/auth/session") {
        return respond({
          authenticated: true, username: "admin",
          capabilities: { isVercel: true, directBlobUpload: false, chunkedGithubUpload: true, stagingRepoConfigured: true, chunkSizeBytes: 2 * 1024 * 1024, githubWarnLimitBytes: 50 * 1024 * 1024, githubHardLimitBytes: 95 * 1024 * 1024 }
        });
      }
      if (urlStr === "/api/content") {
        return respond({
          content: uiContent,
          stats: { totalClasses: 4, totalTerms: 2, totalChapters: 2, totalVideos: 4, totalManuals: 0, recentUploads: [], migration: { originalBlobCount: 43, migratedCount: 21, remainingBlobCount: 22, pendingReplacementCount: 0, completionPct: 48.84 } },
          draftItems: [], mediaCheck: { warnings: [], blockers: [] },
          capabilities: { isVercel: true, directBlobUpload: false, chunkedGithubUpload: true, stagingRepoConfigured: true, chunkSizeBytes: 2 * 1024 * 1024, githubWarnLimitBytes: 50 * 1024 * 1024, githubHardLimitBytes: 95 * 1024 * 1024 }
        });
      }
      if (urlStr === "/api/media/upload/init") return respond({ resumed: false, uploadId: "up_ui_1", chunkSize: 2 * 1024 * 1024, totalChunks: 3, existingChunks: [] }, 201);
      if (urlStr === "/api/media/upload/finalize") return respond({ ok: true, targetRelPath: "src/Videos/Class_6/Term_1/Chapter_1/Low/en/legacy-en.mp4" });
      if (urlStr.startsWith("/api/analytics/summary")) return respond({ unavailable: true, unavailableReason: "Blob store quota exceeded (403).", range: "30d", timezone: "Asia/Kolkata" });
      return respond({ ok: true });
    }
  };
  winCtx.window = winCtx;
  vm.createContext(winCtx);
  vm.runInContext(adminJs, winCtx);
  await new Promise(r => setTimeout(r, 60));

  elemMap.get("videoClassSelect").value = "6";
  elemMap.get("videoChapterSelect").value = "c6-t1-ch1";
  const videoNav = makeElem("button");
  videoNav.dataset.view = "videos";
  elemMap.get("sidebarNav").dispatchEvent({ type: "click", target: { closest: () => videoNav } });
  elemMap.get("videoClassSelect").dispatchEvent({ type: "change", target: elemMap.get("videoClassSelect") });

  const migHtml = elemMap.get("migrationSummaryPanel").innerHTML;
  assert(migHtml.includes("43") && migHtml.includes("21") && migHtml.includes("22") && migHtml.includes("48.84%"));
  const listHtml = elemMap.get("videoItemsList").innerHTML;
  assert(listHtml.includes("tag-storage-github") && listHtml.includes("tag-storage-blob") && listHtml.includes("Replace Video File"));

  elemMap.get("replaceVideoId").value = "vid-blob-1";
  elemMap.get("videoTitleInput").value = "Remaining Blob Video EN";
  const fakeFileBuf = makeFakeMp4(5 * 1024 * 1024, 5);
  elemMap.get("videoFileInput").files = [{
    name: "legacy-en.mp4", size: fakeFileBuf.length,
    arrayBuffer: async () => fakeFileBuf.buffer.slice(fakeFileBuf.byteOffset, fakeFileBuf.byteOffset + fakeFileBuf.byteLength),
    slice: (s, e) => { const sub = fakeFileBuf.subarray(s, e); return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) }; }
  }];
  await elemMap.get("videoUploadForm").onsubmit({ preventDefault() {} });
  assert.strictEqual(chunkCalls, 3);
  assert(!apiCalls.some(c => c.url === "/api/blob/upload-token"));

  console.log("✓ Real admin/admin.js DOM execution & Git tracking check verified!");
  console.log("\nALL GITHUB CHUNKED UPLOAD & MIGRATION TESTS PASSED!");
}

run().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
