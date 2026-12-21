"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { EventEmitter } = require("events");

const WORKSPACE = path.resolve(__dirname, "..");
const CONTENT_FILE = path.join(WORKSPACE, "data/content.json");

function sha1Hex(str) {
  return crypto.createHash("sha1").update(String(str)).digest("hex").slice(0, 16);
}

function createAnalyticsGithubMock() {
  const analyticsFiles = new Map(); // path -> { sha, contentStr }
  const commits = [];
  const mainSiteWrites = [];
  const blobCalls = [];
  let seq = 1;

  const state = {
    isPrivate: true,
    authMode: "ok", // "ok" | "401" | "rate_limit" | "503"
    injectConflictNextPut: 0,
    apiCalls: 0,
    writes: 0
  };

  function setFile(relPath, obj) {
    const contentStr = typeof obj === "string" ? obj : (JSON.stringify(obj, null, 2) + "\n");
    const sha = `ana_${seq++}_${sha1Hex(contentStr)}`;
    analyticsFiles.set(relPath, { sha, contentStr });
    return sha;
  }

  async function mockFetch(url, opts = {}) {
    const u = String(url);
    const method = String(opts.method || "GET").toUpperCase();

    // Record & block any Vercel Blob call with HTTP 403!
    if (/blob\.vercel-storage\.com|vercel\.com\/api\/blob/i.test(u)) {
      blobCalls.push(`${method} ${u}`);
      return {
        ok: false,
        status: 403,
        headers: new Map([["content-type", "application/json"]]),
        text: async () => JSON.stringify({ error: { code: "store_suspended", message: "Your store is blocked until January 19, 2027." } }),
        json: async () => ({ error: { code: "store_suspended", message: "Your store is blocked until January 19, 2027." } })
      };
    }

    const mRepo = u.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)(.*)$/);
    if (!mRepo) throw new Error("Unexpected external fetch: " + u);
    const repoName = mRepo[1];
    const rest = mRepo[2].split("?")[0];

    if (repoName === "MEDHA-SASTRA/MEDHA_PROJECT_SITE") {
      if (method !== "GET") {
        mainSiteWrites.push(`${method} ${u}`);
        throw new Error("Analytics MUST NEVER write to main MEDHA_PROJECT_SITE repository!");
      }
      if (rest.startsWith("/contents/data/content.json")) {
        const raw = fs.readFileSync(CONTENT_FILE, "utf8");
        return {
          ok: true, status: 200, headers: new Map(),
          text: async () => JSON.stringify({ sha: "main_content_sha", content: Buffer.from(raw).toString("base64") })
        };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Not Found" }) };
    }

    assert.strictEqual(repoName, "MEDHA-SASTRA/medha-analytics", "Analytics traffic must go ONLY to MEDHA-SASTRA/medha-analytics");
    state.apiCalls += 1;

    if (state.authMode === "401") {
      return { ok: false, status: 401, headers: new Map(), text: async () => JSON.stringify({ message: "Bad credentials" }) };
    }
    if (state.authMode === "rate_limit") {
      return {
        ok: false, status: 429,
        headers: new Map([["retry-after", "45"], ["x-ratelimit-remaining", "0"]]),
        text: async () => JSON.stringify({ message: "API rate limit exceeded" })
      };
    }
    if (state.authMode === "503") {
      return { ok: false, status: 503, headers: new Map(), text: async () => JSON.stringify({ message: "Service Unavailable" }) };
    }

    if ((rest === "" || rest === "/") && method === "GET") {
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ full_name: repoName, private: state.isPrivate }) };
    }

    if (rest.startsWith("/contents/")) {
      const filePath = decodeURIComponent(rest.slice("/contents/".length));
      if (method === "GET") {
        const rec = analyticsFiles.get(filePath);
        if (!rec) return { ok: false, status: 404, headers: new Map(), text: async () => JSON.stringify({ message: "Not Found" }) };
        return {
          ok: true,
          status: 200,
          headers: new Map([["x-ratelimit-remaining", "4990"]]),
          text: async () => JSON.stringify({ sha: rec.sha, encoding: "base64", content: Buffer.from(rec.contentStr).toString("base64") })
        };
      }
      if (method === "PUT") {
        const reqBody = JSON.parse(opts.body || "{}");
        const existing = analyticsFiles.get(filePath);
        if (state.injectConflictNextPut > 0) {
          state.injectConflictNextPut -= 1;
          return { ok: false, status: 409, headers: new Map(), text: async () => JSON.stringify({ message: `${filePath} does not match expected sha` }) };
        }
        if (existing && reqBody.sha !== existing.sha) {
          return { ok: false, status: 409, headers: new Map(), text: async () => JSON.stringify({ message: "SHA conflict" }) };
        }
        const nextStr = Buffer.from(reqBody.content, "base64").toString("utf8");
        const nextSha = `ana_${seq++}_${sha1Hex(nextStr)}`;
        analyticsFiles.set(filePath, { sha: nextSha, contentStr: nextStr });
        const commitSha = `ana_commit_${seq++}`;
        commits.push({ sha: commitSha, path: filePath, message: reqBody.message });
        state.writes += 1;
        return {
          ok: true, status: 200, headers: new Map([["x-ratelimit-remaining", "4989"]]),
          text: async () => JSON.stringify({ commit: { sha: commitSha }, content: { sha: nextSha } })
        };
      }
    }

    if (rest === "/git/ref/heads/main" && method === "GET") {
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: "ana_head_1" } }) };
    }
    if (rest === "/git/commits/ana_head_1" && method === "GET") {
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha: "ana_head_1", tree: { sha: "ana_tree_1" } }) };
    }
    if (rest === "/git/trees/ana_tree_1" && method === "GET") {
      const tree = Array.from(analyticsFiles.entries()).map(([p, v]) => ({ path: p, type: "blob", mode: "100644", sha: v.sha }));
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ sha: "ana_tree_1", tree }) };
    }

    throw new Error(`Unhandled mock GitHub analytics route: ${method} ${u}`);
  }

  return { analyticsFiles, commits, mainSiteWrites, blobCalls, state, setFile, mockFetch };
}

function invokeHandler(handlerFn, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = urlPath;
    const norm = { host: "student.medha.example" };
    Object.entries(headers || {}).forEach(([k, v]) => { norm[String(k).toLowerCase()] = v; });
    req.headers = norm;
    req.socket = { encrypted: true, remoteAddress: "127.0.0.1" };
    req.destroy = () => {};

    const resHeaders = {};
    const chunks = [];
    const res = {
      statusCode: 200,
      setHeader(k, v) { resHeaders[String(k).toLowerCase()] = v; },
      getHeader(k) { return resHeaders[String(k).toLowerCase()]; },
      writeHead(code, hdrs) {
        this.statusCode = code;
        if (hdrs) Object.entries(hdrs).forEach(([k, v]) => this.setHeader(k, v));
      },
      write(chunk) { if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: this.statusCode, headers: resHeaders, text, json });
      }
    };

    const parsedUrl = new URL(urlPath, "http://student.medha.example");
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

function reloadAnalyticsModules() {
  for (const rel of [
    "lib/github-analytics.js",
    "lib/analytics-store.js",
    "api/analytics.js",
    "admin/lib/github-analytics.js",
    "admin/lib/analytics-store.js",
    "admin/lib/admin-handler.js"
  ]) {
    delete require.cache[require.resolve(path.join(WORKSPACE, rel))];
  }
}

async function run() {
  const prevEnv = { ...process.env };
  const origFetch = global.fetch;
  const ghMock = createAnalyticsGithubMock();

  try {
    global.fetch = ghMock.mockFetch;

    process.env.VERCEL = "1";
    process.env.MEDHA_FORCE_FETCH_BLOB = "1";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_mock403_blocked"; // Active in env, must NEVER be touched by analytics!
    delete process.env.MEDHA_ALLOW_LEGACY_BLOB_ANALYTICS;
    delete process.env.UPSTASH_REDIS_REST_URL;
    process.env.MEDHA_ADMIN_USER = "admin";
    process.env.MEDHA_ADMIN_PASS = "TestPass1234";
    process.env.MEDHA_SESSION_SECRET = "test_secret_analytics_123456";
    process.env.GITHUB_TOKEN = "ghp_main_tok";
    process.env.GITHUB_REPO = "MEDHA-SASTRA/MEDHA_PROJECT_SITE";
    process.env.GITHUB_STAGING_REPO = "";
    process.env.MEDHA_LIVE_URL = "";

    console.log("=== 1. Missing Config Guard (Must Return Storage Configuration Missing & Never Touch Blocked Blob) ===");
    process.env.GITHUB_ANALYTICS_REPO = "";
    process.env.GITHUB_ANALYTICS_TOKEN = "";
    reloadAnalyticsModules();
    const noCfgStudent = require(path.join(WORKSPACE, "api/analytics.js"));
    const noCfgAdminMod = require(path.join(WORKSPACE, "admin/lib/admin-handler.js"));
    const noCfgStore = require(path.join(WORKSPACE, "admin/lib/analytics-store.js"));
    noCfgStore.resetInMemoryGuardsForTest();
    noCfgAdminMod.setCloudDraftStoreForTest(new Map());

    const noCfgPost = await invokeHandler(noCfgStudent, "POST", "/api/analytics/batch", {
      body: { batchId: "b_missing_cfg_1", events: [{ action: "visit", visitorId: "student_abc_12345" }] }
    });
    assert.strictEqual(noCfgPost.status, 503);
    assert.strictEqual(noCfgPost.json.code, "config_missing");

    const loginNoCfg = await invokeHandler(noCfgAdminMod.handleApi, "POST", "/api/auth/login", {
      headers: { "x-requested-with": "MEDHA-Admin" },
      body: { username: "admin", password: "TestPass1234" }
    });
    const noCfgCookie = String(loginNoCfg.headers["set-cookie"]).split(";")[0];
    const noCfgDiag = await invokeHandler(noCfgAdminMod.handleApi, "GET", "/api/analytics/diagnostics?verifyStudent=0", {
      headers: { cookie: noCfgCookie }
    });
    assert.strictEqual(noCfgDiag.json.diagnosticState, "invalid_config");
    assert.strictEqual(ghMock.blobCalls.length, 0, "Missing analytics config MUST NOT touch Vercel Blob!");
    console.log("✓ Missing config returns config_missing/invalid_config with zero Blob requests!");

    console.log("\n=== 2. Testing Client 5-Min Batching, Aggregation, Offline Retention, Retry Backoff & Watch Exclusion ===");
    const scriptSrc = fs.readFileSync(path.join(WORKSPACE, "script.js"), "utf8");
    const trackerCode = scriptSrc.slice(scriptSrc.indexOf("/* ---- Self-Hosted Internal Analytics"));

    const lsMap = new Map();
    const ssMap = new Map();
    let failNetwork = true;
    const sentPayloads = [];
    const clientSandbox = {
      window: { location: { protocol: "https:", pathname: "/" }, MEDHA_ANALYTICS_BATCH_MS: 300000, addEventListener() {} },
      document: { hidden: false, addEventListener() {} },
      localStorage: { getItem: k => (lsMap.has(k) ? lsMap.get(k) : null), setItem: (k, v) => lsMap.set(k, String(v)) },
      sessionStorage: { getItem: k => (ssMap.has(k) ? ssMap.get(k) : null), setItem: (k, v) => ssMap.set(k, String(v)) },
      navigator: {},
      fetch: (url, opts) => {
        if (failNetwork) return Promise.reject(new Error("Offline network"));
        sentPayloads.push({ url, body: JSON.parse(opts.body) });
        return Promise.resolve({ ok: true, status: 200, headers: new Map() });
      },
      Date, Math, Number, Object, JSON, Promise, setTimeout: () => 1, setInterval: () => 1, console
    };
    clientSandbox.window.window = clientSandbox.window;
    vm.runInNewContext(trackerCode, clientSandbox);
    const T = clientSandbox.window.MEDHA_TRACKER;
    assert.strictEqual(T.BATCH_INTERVAL_MS, 300000, "Default client batch interval must be 5 minutes (300,000 ms)");

    const realContent = JSON.parse(fs.readFileSync(CONTENT_FILE, "utf8"));
    const c6Ch = realContent.chapters.find(c => c.cls === 6 && c.levels && c.levels.low && c.levels.low.length);
    const c6Vid = c6Ch.levels.low[0];

    T.recordVisit();
    T.trackClassOpen(6);
    T.trackTermOpen(6, c6Ch.termKey);
    T.trackChapterOpen({ id: c6Ch.id, cls: 6, term: c6Ch.termKey, no: c6Ch.no });
    T.trackVideoClick({ id: c6Ch.id, cls: 6, term: c6Ch.termKey, no: c6Ch.no }, "low", c6Vid);

    // Watch session aggregating active ticks, excluding pause & buffer, completing cleanly
    let clock = 10000;
    const vidEl = { duration: 60, currentTime: 0, paused: true, ended: false, playbackRate: 1, _l: {}, addEventListener(e, f) { (this._l[e] = this._l[e] || []).push(f); }, removeEventListener() {} };
    const sess = T.createVideoSession(vidEl, {
      videoId: c6Vid.id, chapterId: c6Ch.id, cls: 6, termKey: String(c6Ch.termKey), difficultyLevel: "low", language: c6Vid.language || "en"
    }, () => clock);
    vidEl.paused = false; (vidEl._l.play || []).forEach(f => f());
    for (let i = 0; i < 6; i++) { clock += 2000; vidEl.currentTime += 2; (vidEl._l.timeupdate || []).forEach(f => f()); }
    vidEl.paused = true; (vidEl._l.pause || []).forEach(f => f()); clock += 30000; // ignored!
    vidEl.paused = false; (vidEl._l.play || []).forEach(f => f());
    (vidEl._l.waiting || []).forEach(f => f()); clock += 15000; // buffering ignored!
    (vidEl._l.playing || []).forEach(f => f());
    clock += 2000; vidEl.currentTime += 2; (vidEl._l.timeupdate || []).forEach(f => f());
    clock += 2000; vidEl.ended = true; (vidEl._l.ended || []).forEach(f => f());

    // Queue should hold aggregated watch-time into ONE watch-time item (6 events total, not dozens of watch heartbeats!)
    assert.strictEqual(T.getPendingCount(), 6, "Repeated watch-time ticks must merge into 1 queued watch-time item before sending");

    // Failed flush keeps queue intact & sets backoff without dropping events or marking sessionStorage
    const resFail = await T.flush(false);
    assert.strictEqual(resFail.ok, false);
    assert.strictEqual(T.getPendingCount(), 6, "Pending queue MUST remain intact when network fails");
    assert.strictEqual(ssMap.has("medha_visit_day"), false);
    assert(T.getState().nextRetryAt > Date.now(), "Backoff delay must be scheduled after failure");

    // Network recovers after backoff -> single POST /api/analytics/batch clears queue durably
    failNetwork = false;
    T.getState().nextRetryAt = 0;
    const resOk = await T.flush(false);
    assert.strictEqual(resOk.ok, true);
    assert.strictEqual(sentPayloads.length, 1);
    assert.strictEqual(sentPayloads[0].url, "/api/analytics/batch");
    assert.strictEqual(T.getPendingCount(), 0);
    assert.strictEqual(ssMap.has("medha_visit_day"), true);
    console.log("✓ 5-minute batching, watch-time local aggregation, offline queue retention & backoff verified!");

    console.log("\n=== 3. Testing Private GitHub Analytics Ingestion, 409 Conflict Retry, Idempotency & Cross-Day Dedupe ===");
    process.env.GITHUB_ANALYTICS_REPO = "MEDHA-SASTRA/medha-analytics";
    process.env.GITHUB_ANALYTICS_BRANCH = "main";
    process.env.GITHUB_ANALYTICS_TOKEN = "ghp_analytics_mock_token";
    reloadAnalyticsModules();

    const studentAnalyticsFn = require(path.join(WORKSPACE, "api/analytics.js"));
    const adminHandlerMod = require(path.join(WORKSPACE, "admin/lib/admin-handler.js"));
    const adminStore = require(path.join(WORKSPACE, "admin/lib/analytics-store.js"));
    adminStore.resetInMemoryGuardsForTest();
    adminHandlerMod.setCloudDraftStoreForTest(new Map());

    const dayToday = adminStore.istDateKey(new Date());
    const dayYesterday = adminStore.addIstDays(dayToday, -1);

    // Force 409 Conflict on first PUT + submit concurrent batches + duplicate retry!
    ghMock.state.injectConflictNextPut = 1;
    const batchA = {
      batchId: "batch_conc_A_1",
      events: [
        { action: "visit", visitorId: "student_cross_day_1", ts: `${dayToday}T09:00:00.000Z` },
        { action: "class", cls: 6, ts: `${dayToday}T09:01:00.000Z` },
        { action: "video-click", videoId: c6Vid.id, ts: `${dayToday}T09:02:00.000Z` },
        { action: "watch-time", videoId: c6Vid.id, sessionId: "sess_real_1", batchSeq: 0, isNewSession: true, completed: true, watchSeconds: 16, ts: `${dayToday}T09:03:00.000Z` }
      ]
    };
    const batchB = {
      batchId: "batch_conc_B_1",
      events: [
        { action: "visit", visitorId: "student_cross_day_2", ts: `${dayToday}T10:00:00.000Z` },
        { action: "class", cls: 6, ts: `${dayToday}T10:01:00.000Z` }
      ]
    };
    // Yesterday visit by the SAME student_cross_day_1 -> across 2 days: 3 visits total, 2 estimated unique visitors (deduplicated!)
    const batchYesterday = {
      batchId: "batch_yest_1",
      events: [
        { action: "visit", visitorId: "student_cross_day_1", ts: `${dayYesterday}T08:00:00.000Z` },
        { action: "visit", visitorId: "student_cross_day_1", countVisit: true, eventId: "vis_rep_2", ts: `${dayToday}T11:00:00.000Z` }
      ]
    };

    const [pA, pB, pY] = await Promise.all([
      invokeHandler(studentAnalyticsFn, "POST", "/api/analytics/batch", { body: batchA }),
      invokeHandler(studentAnalyticsFn, "POST", "/api/analytics/batch", { body: batchB }),
      invokeHandler(studentAnalyticsFn, "POST", "/api/analytics/batch", { body: batchYesterday })
    ]);
    assert.strictEqual(pA.status, 200);
    assert.strictEqual(pB.status, 200);
    assert.strictEqual(pY.status, 200);

    // Duplicate batch retry MUST be ignored even after cold start (clear in-memory seenEvents!)
    adminStore.resetInMemoryGuardsForTest();
    require(path.join(WORKSPACE, "lib/analytics-store.js")).resetInMemoryGuardsForTest();
    const dupRes = await invokeHandler(studentAnalyticsFn, "POST", "/api/analytics/batch", { body: batchA });
    assert.strictEqual(dupRes.status, 200);
    assert.strictEqual(dupRes.json.deduplicated, true);
    assert.strictEqual(dupRes.json.applied, 0);

    const [yyyy, mm, dd] = dayToday.split("-");
    const storedTodayPath = `analytics/daily/${yyyy}/${mm}/${dd}.json`;
    assert(ghMock.analyticsFiles.has(storedTodayPath), `Expected daily file ${storedTodayPath} in medha-analytics`);
    const storedToday = JSON.parse(ghMock.analyticsFiles.get(storedTodayPath).contentStr);
    assert.strictEqual(storedToday.visits, 3);
    assert.strictEqual(storedToday.classOpens["6"], 2);
    assert.strictEqual(storedToday.videoSessions[c6Vid.id], 1);
    assert.strictEqual(storedToday.videoCompletes[c6Vid.id], 1);
    assert.strictEqual(storedToday.videoWatchSec[c6Vid.id], 16);
    assert.strictEqual(ghMock.mainSiteWrites.length, 0, "Analytics writes MUST NEVER commit to main MEDHA_PROJECT_SITE!");

    // Check Admin Reporting, IST Range, Cross-Day Visitor Deduplication, 5-Min Cache vs Live Refresh, and Simulated Redeploy Persistence!
    const loginA = await invokeHandler(adminHandlerMod.handleApi, "POST", "/api/auth/login", {
      headers: { "x-requested-with": "MEDHA-Admin" },
      body: { username: "admin", password: "TestPass1234" }
    });
    const aCookie = String(loginA.headers["set-cookie"]).split(";")[0];

    const repToday = await invokeHandler(adminHandlerMod.handleApi, "GET", "/api/analytics/summary?range=today", { headers: { cookie: aCookie } });
    assert.strictEqual(repToday.status, 200);
    assert.strictEqual(repToday.json.cacheMeta.source, "live");
    assert.strictEqual(repToday.json.summary.totalVisits, 3);
    assert.strictEqual(repToday.json.summary.uniqueVisitors, 2);

    // Second read within 5 mins MUST return cached snapshot without new GitHub API calls!
    const apiCountBeforeCache = ghMock.state.apiCalls;
    const repTodayCached = await invokeHandler(adminHandlerMod.handleApi, "GET", "/api/analytics/summary?range=today", { headers: { cookie: aCookie } });
    assert.strictEqual(repTodayCached.json.cacheMeta.cached, true);
    assert.strictEqual(ghMock.state.apiCalls, apiCountBeforeCache, "5-minute dashboard cache must avoid repeated GitHub reads");

    // Manual Refresh (?refresh=1) forces live sync
    const repTodayLive = await invokeHandler(adminHandlerMod.handleApi, "GET", "/api/analytics/summary?range=today&refresh=1", { headers: { cookie: aCookie } });
    assert.strictEqual(repTodayLive.json.cacheMeta.cached, false);

    // 7d deduplicates cross-day visitor student_cross_day_1 (4 visits total across 2 days, ONLY 2 estimated unique visitors!)
    const rep7 = await invokeHandler(adminHandlerMod.handleApi, "GET", "/api/analytics/summary?range=7d", { headers: { cookie: aCookie } });
    assert.strictEqual(rep7.json.summary.totalVisits, 4);
    assert.strictEqual(rep7.json.summary.uniqueVisitors, 2, "Cross-day unique visitors must be deduplicated, never summed (2 != 3)");

    // Simulate Vercel Admin cold-start redeploy persistence
    reloadAnalyticsModules();
    const redeployedAdmin = require(path.join(WORKSPACE, "admin/lib/admin-handler.js"));
    redeployedAdmin.setCloudDraftStoreForTest(new Map());
    const redeployLogin = await invokeHandler(redeployedAdmin.handleApi, "POST", "/api/auth/login", {
      headers: { "x-requested-with": "MEDHA-Admin" },
      body: { username: "admin", password: "TestPass1234" }
    });
    const redeployCookie = String(redeployLogin.headers["set-cookie"]).split(";")[0];
    const afterRedeploy = await invokeHandler(redeployedAdmin.handleApi, "GET", "/api/analytics/summary?range=all", { headers: { cookie: redeployCookie } });
    assert.strictEqual(afterRedeploy.json.summary.totalVisits, 4);
    assert.strictEqual(afterRedeploy.json.summary.totalWatchSeconds, 16);
    console.log("✓ Batch persistence, 409 retry, duplicate idempotency, cross-day dedupe, 5-min cache & redeploy persistence passed!");

    console.log("\n=== 4. Testing Auth Failure (401), Rate Limit (429 + Retry-After) & Blocked Blob Independence ===");
    ghMock.state.authMode = "rate_limit";
    const ratePost = await invokeHandler(require(path.join(WORKSPACE, "api/analytics.js")), "POST", "/api/analytics/batch", {
      body: { batchId: "batch_rate_1", events: [{ action: "class", cls: 6 }] }
    });
    assert.strictEqual(ratePost.status, 429);
    assert.strictEqual(ratePost.headers["retry-after"], "45");

    const diagRate = await invokeHandler(redeployedAdmin.handleApi, "GET", "/api/analytics/diagnostics?verifyStudent=0", { headers: { cookie: redeployCookie } });
    assert.strictEqual(diagRate.json.diagnosticState, "rate_limited");
    assert.strictEqual(diagRate.json.storageConnected, false);

    ghMock.state.authMode = "401";
    const diagAuth = await invokeHandler(redeployedAdmin.handleApi, "GET", "/api/analytics/diagnostics?verifyStudent=0", { headers: { cookie: redeployCookie } });
    assert.strictEqual(diagAuth.json.diagnosticState, "auth_failed");
    assert.strictEqual(diagAuth.json.storageConnected, false);
    const sumAuthErr = await invokeHandler(redeployedAdmin.handleApi, "GET", "/api/analytics/summary?range=30d&refresh=1", { headers: { cookie: redeployCookie } });
    assert.strictEqual(sumAuthErr.json.unavailable, true);

    ghMock.state.authMode = "ok";
    const diagOk = await invokeHandler(redeployedAdmin.handleApi, "GET", "/api/analytics/diagnostics?verifyStudent=0", { headers: { cookie: redeployCookie } });
    assert.strictEqual(diagOk.json.diagnosticState, "connected_receiving");
    assert(ghMock.blobCalls.length === 0, "Normal GitHub analytics flow must make 0 calls to blocked Vercel Blob!");
    console.log("✓ GitHub 401/429 handling, diagnostics honesty, and HTTP 403 Blob independence verified!");

    console.log("\n=== 5. Testing Historical Blob Migration Script (403 Safe Stop & Controlled Fixture Merge + Resume) ===");
    const migScript = require(path.join(WORKSPACE, "scripts/migrate-blob-analytics-to-github.js"));
    // Check access against 403 blocked Blob
    const chk = await migScript.runMigration({ checkAccess: true });
    assert.strictEqual(chk.ok, false);
    assert.strictEqual(chk.quotaBlocked, true);

    // Fixture migration preserving timestamps, videoIds, and preventing duplicates on re-run
    const tmpFix = fs.mkdtempSync(path.join(os.tmpdir(), "medha-ana-fix-"));
    try {
      fs.writeFileSync(path.join(tmpFix, "ev1.json"), JSON.stringify({ id: "hist_1", action: "visit", day: "2026-11-10", ts: "2026-11-10T06:00:00.000Z", visitorHash: "v_hist_1", countVisit: true }));
      fs.writeFileSync(path.join(tmpFix, "ev2.json"), JSON.stringify({ id: "hist_2", action: "watch-time", day: "2026-11-10", ts: "2026-11-10T06:05:00.000Z", videoId: c6Vid.id, sessionCounted: true, watchSeconds: 42 }));

      const ghCfg = require(path.join(WORKSPACE, "lib/github-analytics.js")).getAnalyticsRepoConfig();
      const dry = await migScript.runMigration({ dryRun: true, fixtureDir: tmpFix }, { ghCfg });
      assert.strictEqual(dry.discoveredEvents, 2);

      const app1 = await migScript.runMigration({ apply: true, fixtureDir: tmpFix }, { ghCfg });
      assert.strictEqual(app1.migratedCount, 2);
      assert(ghMock.analyticsFiles.has("analytics/daily/2026/11/10.json"));
      assert(ghMock.analyticsFiles.has("analytics/monthly/2026-11.json"));
      assert(ghMock.analyticsFiles.has("analytics/summaries/lifetime.json"));

      const lifeObj = JSON.parse(ghMock.analyticsFiles.get("analytics/summaries/lifetime.json").contentStr);
      assert.strictEqual(lifeObj.historicalMigrated, true);
      assert.strictEqual(lifeObj.totalVisits, 5); // 4 new + 1 historical

      // Re-run migration -> 0 new migrations, all skipped as duplicates!
      const app2 = await migScript.runMigration({ apply: true, fixtureDir: tmpFix }, { ghCfg });
      assert.strictEqual(app2.migratedCount, 0);
      assert.strictEqual(app2.skippedDuplicates, 2);
    } finally {
      fs.rmSync(tmpFix, { recursive: true, force: true });
    }
    console.log("✓ Historical Blob migration 403 probe, fixture merge, monthly/lifetime rollups & dedupe verified!");

    console.log("\n=== 6. Verifying Admin Dashboard Status States & Live/Cached UI Rendering ===");
    const adminHtml = fs.readFileSync(path.join(WORKSPACE, "admin/index.html"), "utf8");
    const adminJs = fs.readFileSync(path.join(WORKSPACE, "admin/admin.js"), "utf8");
    assert(adminHtml.includes('id="diagLastSync"'));
    assert(adminJs.includes("Connected and Receiving") && adminJs.includes("Connected — No Recent Events") &&
      adminJs.includes("Synchronization Pending") && adminJs.includes("Storage Configuration Missing") &&
      adminJs.includes("Authentication Failed") && adminJs.includes("API Rate Limited") &&
      adminJs.includes("Storage Unavailable"), "All 7 connection status labels must exist in admin/admin.js");
    console.log("✓ All 7 Admin diagnostics labels and dashboard integration verified!");

    console.log("\nALL GITHUB ANALYTICS MIGRATION TESTS PASSED!");
  } finally {
    global.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
    reloadAnalyticsModules();
  }
}

run().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
