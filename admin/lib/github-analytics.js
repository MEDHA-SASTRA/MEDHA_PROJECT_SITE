"use strict";

const crypto = require("crypto");

const LIFETIME_PATH = "analytics/summaries/lifetime.json";

function parseRepoSlug(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const m = s.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git|\/)?$/i);
  return m ? m[1] : s;
}

function getAnalyticsRepoConfig() {
  const mainRepo = parseRepoSlug(process.env.GITHUB_REPO || "MEDHA-SASTRA/MEDHA_PROJECT_SITE");
  const ownerRepo = parseRepoSlug(process.env.GITHUB_ANALYTICS_REPO || "");
  const branch = String(process.env.GITHUB_ANALYTICS_BRANCH || "main").trim() || "main";
  const token = String(process.env.GITHUB_ANALYTICS_TOKEN || "").trim();
  const validSlug = /^[^/\s]+\/[^/\s]+$/.test(ownerRepo);
  const sameAsMain = Boolean(ownerRepo && mainRepo && ownerRepo.toLowerCase() === mainRepo.toLowerCase());
  return {
    enabled: Boolean(validSlug && token && !sameAsMain),
    configured: Boolean(ownerRepo),
    hasToken: Boolean(token),
    sameAsMain,
    ownerRepo,
    branch,
    token,
    repoUrl: validSlug ? `https://github.com/${ownerRepo}` : ""
  };
}

function dailyPathFor(dayStr) {
  const m = String(dayStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw Object.assign(new Error(`Invalid analytics day format: ${dayStr}`), { status: 400 });
  return `analytics/daily/${m[1]}/${m[2]}/${m[3]}.json`;
}

function monthlyPathFor(monthStr) {
  const m = String(monthStr || "").match(/^(\d{4}-\d{2})/);
  if (!m) throw Object.assign(new Error(`Invalid analytics month format: ${monthStr}`), { status: 400 });
  return `analytics/monthly/${m[1]}.json`;
}

function parseGithubError(res, text, json) {
  const status = Number((res && res.status) || 500);
  const msg = (json && json.message) || text || `GitHub API failed (HTTP ${status})`;
  const headers = res && res.headers;
  const getHdr = name => {
    if (!headers) return "";
    if (typeof headers.get === "function") return String(headers.get(name) || "");
    return String(headers[name.toLowerCase()] || headers[name] || "");
  };

  const retryAfterHdr = Number(getHdr("retry-after"));
  const remainingHdr = getHdr("x-ratelimit-remaining");
  const resetHdr = Number(getHdr("x-ratelimit-reset"));

  const isRateLimit = status === 429 ||
    (status === 403 && (remainingHdr === "0" || /rate limit|secondary rate|abuse detection|too many/i.test(msg)));

  if (isRateLimit) {
    let retryAfterSec = Number.isFinite(retryAfterHdr) && retryAfterHdr > 0 ? Math.ceil(retryAfterHdr) : 60;
    if (Number.isFinite(resetHdr) && resetHdr > 0) {
      const untilReset = Math.ceil(resetHdr - (Date.now() / 1000));
      if (untilReset > 0 && untilReset < 3600) retryAfterSec = Math.max(retryAfterSec, untilReset);
    }
    return Object.assign(
      new Error(`GitHub analytics API rate limit exceeded. Retry in ${retryAfterSec}s.`),
      { status: 429, code: "rate_limited", retryAfterSec }
    );
  }

  if (status === 401 || (status === 403 && /bad credentials|token|expired|resource not accessible|requires authentication/i.test(msg))) {
    return Object.assign(
      new Error("GitHub analytics authentication failed. Verify GITHUB_ANALYTICS_TOKEN permissions."),
      { status: 401, code: "auth_failed" }
    );
  }

  if (status === 403) {
    return Object.assign(
      new Error(`GitHub analytics access denied (${msg}). Check repository token scope.`),
      { status: 403, code: "auth_failed" }
    );
  }

  return Object.assign(new Error(msg), {
    status: status >= 400 ? status : 502,
    code: "storage_unavailable"
  });
}

async function githubFetch(cfg, urlPath, { method = "GET", body = null } = {}) {
  if (!cfg || !cfg.token) {
    throw Object.assign(new Error("GITHUB_ANALYTICS_TOKEN is not configured."), { status: 503, code: "config_missing" });
  }
  if (!cfg.ownerRepo || cfg.sameAsMain) {
    throw Object.assign(
      new Error(cfg && cfg.sameAsMain ? "GITHUB_ANALYTICS_REPO cannot match GITHUB_REPO." : "GITHUB_ANALYTICS_REPO is not configured."),
      { status: 503, code: "config_missing" }
    );
  }
  const fullPath = urlPath.startsWith("/repos/") ? urlPath : `/repos/${cfg.ownerRepo}${urlPath}`;
  let res;
  try {
    res = await fetch(`https://api.github.com${fullPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "MEDHA-Internal-Analytics",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store"
    });
  } catch (netErr) {
    throw Object.assign(new Error(`Network error reaching GitHub analytics storage: ${(netErr && netErr.message) || "connection failed"}`), {
      status: 503,
      code: "storage_unavailable"
    });
  }

  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, headers: res.headers, text, json };
}

async function readAnalyticsFileWithSha(cfg, relPath) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  const encoded = clean.split("/").map(encodeURIComponent).join("/");
  const res = await githubFetch(cfg, `/contents/${encoded}?ref=${encodeURIComponent(cfg.branch)}`);
  if (res.status === 404) {
    return { exists: false, sha: null, data: null };
  }
  if (!res.ok || !res.json) {
    throw parseGithubError(res, res.text, res.json);
  }

  let buf;
  if (res.json.content) {
    buf = Buffer.from(String(res.json.content).replace(/\n/g, ""), "base64");
  } else if (res.json.sha) {
    const blobRes = await githubFetch(cfg, `/git/blobs/${encodeURIComponent(res.json.sha)}`);
    if (!blobRes.ok || !blobRes.json || !blobRes.json.content) {
      throw parseGithubError(blobRes, blobRes.text, blobRes.json);
    }
    buf = Buffer.from(String(blobRes.json.content).replace(/\n/g, ""), "base64");
  } else {
    return { exists: false, sha: res.json.sha || null, data: null };
  }

  let data = null;
  try { data = JSON.parse(buf.toString("utf8")); } catch {}
  return { exists: true, sha: res.json.sha, data };
}

async function putAnalyticsFile(cfg, relPath, obj, message, sha = null) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  const encoded = clean.split("/").map(encodeURIComponent).join("/");
  const body = {
    message,
    content: Buffer.from(JSON.stringify(obj, null, 2) + "\n", "utf8").toString("base64"),
    branch: cfg.branch
  };
  if (sha) body.sha = sha;
  return await githubFetch(cfg, `/contents/${encoded}`, { method: "PUT", body });
}

function createEmptyDayBucket(day) {
  return {
    day,
    updatedAt: null,
    lastEventAt: null,
    storedEventCount: 0,
    visits: 0,
    pageViews: 0,
    visitors: [],
    classOpens: {},
    termOpens: {},
    chapterOpens: {},
    videoClicks: {},
    videoSessions: {},
    videoCompletes: {},
    videoWatchSec: {},
    manualOpens: {},
    manualDownloads: {},
    processedBatches: [],
    migratedEventIds: []
  };
}

function normalizeDayBucket(day, raw) {
  const base = createEmptyDayBucket(day);
  if (!raw || typeof raw !== "object") return base;
  return {
    day,
    updatedAt: raw.updatedAt || null,
    lastEventAt: raw.lastEventAt || null,
    storedEventCount: Number(raw.storedEventCount || 0),
    visits: Number(raw.visits || 0),
    pageViews: Number(raw.pageViews || raw.visits || 0),
    visitors: Array.isArray(raw.visitors) ? raw.visitors.slice() : [],
    classOpens: Object.assign({}, raw.classOpens || {}),
    termOpens: Object.assign({}, raw.termOpens || {}),
    chapterOpens: Object.assign({}, raw.chapterOpens || {}),
    videoClicks: Object.assign({}, raw.videoClicks || {}),
    videoSessions: Object.assign({}, raw.videoSessions || {}),
    videoCompletes: Object.assign({}, raw.videoCompletes || {}),
    videoWatchSec: Object.assign({}, raw.videoWatchSec || {}),
    manualOpens: Object.assign({}, raw.manualOpens || {}),
    manualDownloads: Object.assign({}, raw.manualDownloads || {}),
    processedBatches: Array.isArray(raw.processedBatches) ? raw.processedBatches.slice(-500) : [],
    migratedEventIds: Array.isArray(raw.migratedEventIds) ? raw.migratedEventIds.slice(-1000) : []
  };
}

async function commitFileWithRetry(cfg, relPath, messageFn, updaterFn, { maxRetries = 5 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const jitter = Math.floor(Math.random() * 60);
      const delayMs = Math.min(2000, 90 * (2 ** (attempt - 1)) + jitter);
      await new Promise(r => setTimeout(r, delayMs));
    }

    const current = await readAnalyticsFileWithSha(cfg, relPath);
    const step = await updaterFn(current.data, current.exists);
    if (step && step.skipWrite) {
      return { written: false, result: step.result, sha: current.sha };
    }

    const payload = (step && step.nextData) || current.data;
    const commitMsg = typeof messageFn === "function" ? messageFn(payload) : String(messageFn || `Update ${relPath}`);
    const putRes = await putAnalyticsFile(cfg, relPath, payload, commitMsg, current.sha);
    if (putRes.ok) {
      return {
        written: true,
        result: step && step.result,
        sha: (putRes.json && putRes.json.content && putRes.json.content.sha) || null,
        commitSha: (putRes.json && putRes.json.commit && putRes.json.commit.sha) || null
      };
    }

    // Optimistic concurrency conflict (409 or stale SHA 422): re-read & retry safely
    if ((putRes.status === 409 || putRes.status === 422) && attempt < maxRetries) {
      lastErr = new Error((putRes.json && putRes.json.message) || `Concurrent update conflict (${putRes.status})`);
      continue;
    }

    throw parseGithubError(putRes, putRes.text, putRes.json);
  }

  throw Object.assign(new Error((lastErr && lastErr.message) || "Analytics write conflict after bounded retries."), {
    status: 409,
    code: "storage_unavailable"
  });
}

// Per-day write coalescing queue within this Node/serverless container
const activeDayQueues = new Map();

function coalesceDayMutation(cfg, day, handlerFn) {
  const key = `${cfg.ownerRepo}::${day}`;
  if (!activeDayQueues.has(key)) {
    activeDayQueues.set(key, { pending: [], running: false });
  }
  const q = activeDayQueues.get(key);

  return new Promise((resolve, reject) => {
    q.pending.push({ handlerFn, resolve, reject });
    if (q.running) return;

    const drain = async () => {
      q.running = true;
      while (q.pending.length > 0) {
        const batch = q.pending.splice(0, 50);
        const relPath = dailyPathFor(day);
        try {
          let batchResults = [];
          const commitOut = await commitFileWithRetry(
            cfg,
            relPath,
            `Analytics daily update (${day})`,
            currentRaw => {
              let bucket = normalizeDayBucket(day, currentRaw);
              let mutated = false;
              const results = [];
              for (const item of batch) {
                const resItem = item.handlerFn(bucket);
                if (resItem && resItem.mutated) mutated = true;
                results.push(resItem ? resItem.response : { ok: true });
              }
              batchResults = results;
              if (!mutated) return { skipWrite: true, result: results };
              bucket.updatedAt = new Date().toISOString();
              return { nextData: bucket, result: results };
            }
          );
          const finalResults = commitOut.result || batchResults;
          batch.forEach((item, idx) => item.resolve(finalResults[idx] || { ok: true }));
        } catch (err) {
          batch.forEach(item => item.reject(err));
        }
      }
      q.running = false;
      if (q.pending.length === 0) activeDayQueues.delete(key);
      else drain();
    };

    drain();
  });
}

async function listRepoAnalyticsTree(cfg) {
  const refRes = await githubFetch(cfg, `/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
  if (refRes.status === 404) return [];
  if (!refRes.ok || !refRes.json || !refRes.json.object) {
    throw parseGithubError(refRes, refRes.text, refRes.json);
  }
  const commitRes = await githubFetch(cfg, `/git/commits/${encodeURIComponent(refRes.json.object.sha)}`);
  if (!commitRes.ok || !commitRes.json || !commitRes.json.tree) {
    throw parseGithubError(commitRes, commitRes.text, commitRes.json);
  }
  const treeRes = await githubFetch(cfg, `/git/trees/${encodeURIComponent(commitRes.json.tree.sha)}?recursive=1`);
  if (!treeRes.ok || !treeRes.json) {
    throw parseGithubError(treeRes, treeRes.text, treeRes.json);
  }
  return Array.isArray(treeRes.json.tree) ? treeRes.json.tree : [];
}

async function verifyRepoAccess(cfg) {
  if (!cfg || !cfg.configured || !cfg.hasToken || cfg.sameAsMain) {
    return {
      ok: false,
      code: "config_missing",
      error: (cfg && cfg.sameAsMain)
        ? "GITHUB_ANALYTICS_REPO cannot match GITHUB_REPO."
        : "Configure GITHUB_ANALYTICS_REPO, GITHUB_ANALYTICS_BRANCH, and GITHUB_ANALYTICS_TOKEN."
    };
  }
  try {
    const repoRes = await githubFetch(cfg, "");
    if (!repoRes.ok || !repoRes.json) {
      throw parseGithubError(repoRes, repoRes.text, repoRes.json);
    }
    if (repoRes.json.private === false) {
      return {
        ok: false,
        code: "config_missing",
        error: `Analytics repository ${cfg.ownerRepo} must be PRIVATE.`
      };
    }
    return { ok: true, private: Boolean(repoRes.json.private) };
  } catch (err) {
    return {
      ok: false,
      code: err.code || "storage_unavailable",
      retryAfterSec: err.retryAfterSec,
      error: err.message
    };
  }
}

async function readDailyBucketsRange(cfg, daysList) {
  const out = {};
  const uniqueDays = Array.from(new Set(daysList || [])).sort();
  if (!uniqueDays.length) return out;
  let cursor = 0;
  const concurrency = Math.min(4, uniqueDays.length);
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= uniqueDays.length) return;
      const d = uniqueDays[idx];
      const file = await readAnalyticsFileWithSha(cfg, dailyPathFor(d));
      if (file.exists && file.data) {
        out[d] = normalizeDayBucket(d, file.data);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return out;
}

module.exports = {
  LIFETIME_PATH,
  parseRepoSlug,
  getAnalyticsRepoConfig,
  dailyPathFor,
  monthlyPathFor,
  parseGithubError,
  githubFetch,
  readAnalyticsFileWithSha,
  putAnalyticsFile,
  createEmptyDayBucket,
  normalizeDayBucket,
  commitFileWithRetry,
  coalesceDayMutation,
  listRepoAnalyticsTree,
  verifyRepoAccess,
  readDailyBucketsRange
};
