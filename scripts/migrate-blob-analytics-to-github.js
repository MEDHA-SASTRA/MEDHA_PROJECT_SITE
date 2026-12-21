#!/usr/bin/env node
"use strict";

/**
 * MEDHA — Historical Analytics Recovery & Migration Utility
 * Migrates historical analytics events from Private Vercel Blob Storage (`analytics/events/...`)
 * into the private GitHub analytics repository (`MEDHA-SASTRA/medha-analytics`) using
 * structured daily (`analytics/daily/YYYY/MM/DD.json`), monthly (`analytics/monthly/YYYY-MM.json`),
 * and lifetime (`analytics/summaries/lifetime.json`) summaries.
 *
 * Usage:
 *   node scripts/migrate-blob-analytics-to-github.js --check-access
 *   node scripts/migrate-blob-analytics-to-github.js --dry-run
 *   node scripts/migrate-blob-analytics-to-github.js --apply
 *   node scripts/migrate-blob-analytics-to-github.js --resume --apply
 *   node scripts/migrate-blob-analytics-to-github.js --fixture <dir> --apply
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ARTIFACTS_DIR = path.join(PROJECT_ROOT, ".migration-artifacts");
const STATE_FILE = path.join(ARTIFACTS_DIR, "analytics-migration-state.json");

const analyticsStore = require(path.join(PROJECT_ROOT, "lib/analytics-store.js"));
const githubAnalytics = require(path.join(PROJECT_ROOT, "lib/github-analytics.js"));

function loadEnvSafe() {
  const env = Object.assign({}, process.env);
  for (const rel of [".env", path.join("admin", ".env")]) {
    const fp = path.join(PROJECT_ROOT, rel);
    if (!fs.existsSync(fp)) continue;
    for (const line of fs.readFileSync(fp, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
      if (m && (env[m[1]] === undefined || env[m[1]] === "")) {
        env[m[1]] = m[2].replace(/^['"]|['"]$/g, "").trim();
      }
    }
  }
  return env;
}

function parseArgs(argv) {
  const opts = { dryRun: false, apply: false, resume: false, checkAccess: false, fixtureDir: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--apply") opts.apply = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--check-access") opts.checkAccess = true;
    else if (a === "--fixture" && argv[i + 1]) opts.fixtureDir = path.resolve(argv[++i]);
    else if (a.startsWith("--fixture=")) opts.fixtureDir = path.resolve(a.slice("--fixture=".length));
  }
  if (!opts.dryRun && !opts.apply && !opts.checkAccess) opts.dryRun = true;
  return opts;
}

function stableMigId(raw) {
  const idBase = raw.id || raw.pathname || JSON.stringify(raw);
  return "mig_" + crypto.createHash("sha256").update(String(idBase)).digest("hex").slice(0, 20);
}

function applyHistoricalEventToBucket(bucket, ev) {
  const migId = stableMigId(ev);
  if (!Array.isArray(bucket.migratedEventIds)) bucket.migratedEventIds = [];
  if (bucket.migratedEventIds.includes(migId)) return false;

  const ts = ev.ts || (bucket.day ? `${bucket.day}T12:00:00.000Z` : new Date().toISOString());
  if (!bucket.lastEventAt || ts > bucket.lastEventAt) bucket.lastEventAt = ts;
  bucket.storedEventCount = Number(bucket.storedEventCount || 0) + 1;

  if (ev.action === "visit") {
    if (ev.countVisit !== false) bucket.visits += 1;
    bucket.pageViews += 1;
    if (ev.visitorHash && !bucket.visitors.includes(ev.visitorHash)) bucket.visitors.push(ev.visitorHash);
  } else if (ev.action === "class" && ev.cls !== undefined) {
    const k = String(ev.cls);
    bucket.classOpens[k] = Number(bucket.classOpens[k] || 0) + 1;
  } else if (ev.action === "term" && ev.termKey) {
    bucket.termOpens[ev.termKey] = Number(bucket.termOpens[ev.termKey] || 0) + 1;
  } else if (ev.action === "chapter" && ev.chapterId) {
    bucket.chapterOpens[ev.chapterId] = Number(bucket.chapterOpens[ev.chapterId] || 0) + 1;
  } else if (ev.action === "video-click" && ev.videoId) {
    bucket.videoClicks[ev.videoId] = Number(bucket.videoClicks[ev.videoId] || 0) + 1;
  } else if (ev.action === "watch-time" && ev.videoId) {
    if (ev.sessionCounted || ev.isNewSession) {
      bucket.videoSessions[ev.videoId] = Number(bucket.videoSessions[ev.videoId] || 0) + 1;
    }
    if (ev.completed) {
      bucket.videoCompletes[ev.videoId] = Number(bucket.videoCompletes[ev.videoId] || 0) + 1;
    }
    const sec = Number(ev.watchSeconds || 0);
    if (Number.isFinite(sec) && sec > 0) {
      bucket.videoWatchSec[ev.videoId] = Number((Number(bucket.videoWatchSec[ev.videoId] || 0) + sec).toFixed(1));
    }
  }
  bucket.migratedEventIds.push(migId);
  return true;
}

function mergeBucketsMap(dayEvents) {
  const byDay = new Map();
  for (const ev of dayEvents) {
    if (!ev || typeof ev !== "object" || !ev.action) continue;
    const day = ev.day || (ev.ts ? analyticsStore.istDateKey(new Date(ev.ts)) : null);
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(ev);
  }
  return byDay;
}

function accumulateMap(target, src) {
  for (const [k, v] of Object.entries(src || {})) {
    target[k] = Number(((Number(target[k] || 0)) + Number(v || 0)).toFixed(2));
  }
}

function rebuildMonthlyAndLifetime(allDailyBuckets, historicalMigrated = true) {
  const monthlyMap = new Map();
  const lifetime = {
    totalVisits: 0,
    totalPageViews: 0,
    estimatedUniqueVisitors: 0,
    classOpens: {},
    termOpens: {},
    chapterOpens: {},
    videoClicks: {},
    videoSessions: {},
    videoCompletes: {},
    videoWatchSec: {},
    storedEventCount: 0,
    earliestDate: null,
    latestDate: null,
    lastEventAt: null,
    rolledDays: [],
    historicalMigrated,
    updatedAt: new Date().toISOString()
  };
  const globalVisitors = new Set();

  const sortedDays = Object.keys(allDailyBuckets || {}).sort();
  for (const day of sortedDays) {
    const b = githubAnalytics.normalizeDayBucket(day, allDailyBuckets[day]);
    const ym = day.slice(0, 7);
    if (!monthlyMap.has(ym)) {
      monthlyMap.set(ym, {
        month: ym,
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
        storedEventCount: 0,
        rolledDays: [],
        lastEventAt: null,
        updatedAt: new Date().toISOString()
      });
    }
    const mo = monthlyMap.get(ym);
    mo.visits += Number(b.visits || 0);
    mo.pageViews += Number(b.pageViews || b.visits || 0);
    mo.storedEventCount += Number(b.storedEventCount || 0);
    for (const v of (b.visitors || [])) {
      if (!mo.visitors.includes(v)) mo.visitors.push(v);
      globalVisitors.add(v);
    }
    accumulateMap(mo.classOpens, b.classOpens);
    accumulateMap(mo.termOpens, b.termOpens);
    accumulateMap(mo.chapterOpens, b.chapterOpens);
    accumulateMap(mo.videoClicks, b.videoClicks);
    accumulateMap(mo.videoSessions, b.videoSessions);
    accumulateMap(mo.videoCompletes, b.videoCompletes);
    accumulateMap(mo.videoWatchSec, b.videoWatchSec);
    if (!mo.rolledDays.includes(day)) mo.rolledDays.push(day);
    if (b.lastEventAt && (!mo.lastEventAt || b.lastEventAt > mo.lastEventAt)) mo.lastEventAt = b.lastEventAt;

    lifetime.totalVisits += Number(b.visits || 0);
    lifetime.totalPageViews += Number(b.pageViews || b.visits || 0);
    lifetime.storedEventCount += Number(b.storedEventCount || 0);
    accumulateMap(lifetime.classOpens, b.classOpens);
    accumulateMap(lifetime.termOpens, b.termOpens);
    accumulateMap(lifetime.chapterOpens, b.chapterOpens);
    accumulateMap(lifetime.videoClicks, b.videoClicks);
    accumulateMap(lifetime.videoSessions, b.videoSessions);
    accumulateMap(lifetime.videoCompletes, b.videoCompletes);
    accumulateMap(lifetime.videoWatchSec, b.videoWatchSec);
    lifetime.rolledDays.push(day);
    if (!lifetime.earliestDate || day < lifetime.earliestDate) lifetime.earliestDate = day;
    if (!lifetime.latestDate || day > lifetime.latestDate) lifetime.latestDate = day;
    if (b.lastEventAt && (!lifetime.lastEventAt || b.lastEventAt > lifetime.lastEventAt)) lifetime.lastEventAt = b.lastEventAt;
  }

  lifetime.estimatedUniqueVisitors = globalVisitors.size;
  return { monthlyMap, lifetime };
}

function loadFixtureEvents(dirPath) {
  const events = [];
  const walk = cur => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith(".json")) {
        const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
        if (Array.isArray(parsed)) parsed.forEach(x => events.push(x));
        else events.push(Object.assign({ pathname: path.relative(dirPath, full).replace(/\\/g, "/") }, parsed));
      }
    }
  };
  if (fs.existsSync(dirPath)) walk(dirPath);
  return events;
}

async function runMigration(opts = {}, deps = {}) {
  const env = loadEnvSafe();
  Object.assign(process.env, env);

  if (opts.checkAccess) {
    try {
      const res = await analyticsStore.blobFetch("list", { prefix: "analytics/events/", limit: 1 });
      const count = Array.isArray(res && res.blobs) ? res.blobs.length : 0;
      return { ok: true, accessible: true, sampleCount: count };
    } catch (err) {
      return {
        ok: false,
        accessible: false,
        quotaBlocked: Boolean((err && (err.status === 403 || err.code === "blob_store_blocked")) || /403|blocked|suspend|quota/i.test(err.message || "")),
        error: err.message
      };
    }
  }

  let rawEvents = [];
  if (opts.fixtureDir) {
    rawEvents = loadFixtureEvents(opts.fixtureDir);
  } else {
    let cursor = "";
    const stateCompleted = new Set();
    if (opts.resume && fs.existsSync(STATE_FILE)) {
      try {
        const st = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
        (st.completedBlobUrls || []).forEach(u => stateCompleted.add(u));
      } catch {}
    }
    do {
      let page;
      try {
        page = await analyticsStore.blobFetch("list", { prefix: "analytics/events/", limit: 1000, cursor });
      } catch (err) {
        if ((err && (err.status === 403 || err.code === "blob_store_blocked")) || /403|blocked|suspend|quota/i.test(err.message || "")) {
          throw Object.assign(new Error("Vercel Blob analytics store is currently quota-blocked (HTTP 403). Stopping cleanly without repeated retries."), { status: 403 });
        }
        throw err;
      }
      const list = Array.isArray(page && page.blobs) ? page.blobs : [];
      for (const b of list) {
        if (stateCompleted.has(b.url)) continue;
        const ev = await analyticsStore.blobFetch("get", { url: b.downloadUrl || b.url, useCache: false });
        if (ev && typeof ev === "object") {
          rawEvents.push(Object.assign({ pathname: b.pathname, _blobUrl: b.url }, ev));
        }
      }
      cursor = page && page.hasMore ? page.cursor : "";
    } while (cursor);
  }

  const byDay = mergeBucketsMap(rawEvents);
  const ghCfg = (deps.ghCfg) || githubAnalytics.getAnalyticsRepoConfig();

  if (!opts.apply) {
    return {
      ok: true,
      dryRun: true,
      discoveredEvents: rawEvents.length,
      daysAffected: Array.from(byDay.keys()).sort()
    };
  }

  if (!ghCfg.enabled) {
    throw new Error("GITHUB_ANALYTICS_REPO and GITHUB_ANALYTICS_TOKEN must be configured for --apply.");
  }

  let migratedCount = 0;
  let skippedDuplicates = 0;
  const completedBlobUrls = new Set();
  if (opts.resume && fs.existsSync(STATE_FILE)) {
    try {
      const st = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
      (st.completedBlobUrls || []).forEach(u => completedBlobUrls.add(u));
    } catch {}
  }

  const updatedDaysMap = {};
  for (const [day, list] of byDay.entries()) {
    const relPath = githubAnalytics.dailyPathFor(day);
    await githubAnalytics.commitFileWithRetry(ghCfg, relPath, `Migrate historical Blob analytics (${day})`, currentRaw => {
      const bucket = githubAnalytics.normalizeDayBucket(day, currentRaw);
      let mutated = false;
      for (const ev of list) {
        if (applyHistoricalEventToBucket(bucket, ev)) {
          migratedCount += 1;
          mutated = true;
        } else {
          skippedDuplicates += 1;
        }
        if (ev._blobUrl) completedBlobUrls.add(ev._blobUrl);
      }
      bucket.updatedAt = new Date().toISOString();
      updatedDaysMap[day] = bucket;
      return mutated ? { nextData: bucket } : { skipWrite: true };
    });
  }

  // Merge with any existing daily buckets in GitHub analytics repo before updating monthly & lifetime summaries
  const tree = await githubAnalytics.listRepoAnalyticsTree(ghCfg);
  const existingDayList = [];
  for (const ent of tree) {
    if (!ent || ent.type !== "blob" || !ent.path) continue;
    const m = String(ent.path).match(/^analytics\/daily\/(\d{4})\/(\d{2})\/(\d{2})\.json$/);
    if (m) {
      const d = `${m[1]}-${m[2]}-${m[3]}`;
      if (!updatedDaysMap[d]) existingDayList.push(d);
    }
  }
  const restDays = await githubAnalytics.readDailyBucketsRange(ghCfg, existingDayList);
  const allDays = Object.assign({}, restDays, updatedDaysMap);
  const { monthlyMap, lifetime } = rebuildMonthlyAndLifetime(allDays, true);

  for (const [ym, mo] of monthlyMap.entries()) {
    await githubAnalytics.commitFileWithRetry(ghCfg, githubAnalytics.monthlyPathFor(ym), `Update monthly analytics rollup (${ym})`, () => ({
      nextData: mo
    }));
  }
  await githubAnalytics.commitFileWithRetry(ghCfg, githubAnalytics.LIFETIME_PATH, "Update lifetime analytics summary", () => ({
    nextData: lifetime
  }));

  if (!opts.fixtureDir) {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({
      updatedAt: new Date().toISOString(),
      completedBlobUrls: Array.from(completedBlobUrls)
    }, null, 2));
  }

  return {
    ok: true,
    dryRun: false,
    migratedCount,
    skippedDuplicates,
    daysUpdated: byDay.size,
    monthsUpdated: monthlyMap.size,
    lifetimeVisits: lifetime.totalVisits
  };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runMigration(opts)
    .then(res => {
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
    })
    .catch(err => {
      console.error("[MEDHA Analytics Migration Error]", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  parseArgs,
  applyHistoricalEventToBucket,
  mergeBucketsMap,
  rebuildMonthlyAndLifetime,
  runMigration
};
