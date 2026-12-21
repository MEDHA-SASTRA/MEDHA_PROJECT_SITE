"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const MIG_MOD = path.join(PROJECT_ROOT, "scripts", "migrate-blob-videos-to-github.js");
const CONTENT_FILE = path.join(PROJECT_ROOT, "data", "content.json");
const githubMedia = require(path.join(PROJECT_ROOT, "admin", "lib", "github-media.js"));

const {
  buildMigrationPlan,
  checkBlobAccess,
  downloadOneFromBlob,
  matchLocalOriginal,
  scanLocalOriginals
} = require(MIG_MOD);

function makeControlled43Fixture() {
  const chapters = [];
  const levelsArr = ["low", "medium", "high"];
  let count = 0;
  for (let term = 1; term <= 3 && count < 43; term++) {
    for (let chNo = 1; chNo <= 5 && count < 43; chNo++) {
      const levels = { low: [], medium: [], high: [] };
      for (const lv of levelsArr) {
        if (count >= 43) break;
        count += 1;
        levels[lv].push({
          id: `vid-c6-${count}`,
          title: `Fixture Class 6 Video ${count}`,
          language: count % 3 === 0 ? "ta" : "en",
          status: "published",
          sizeBytes: 2048 + count,
          order: count,
          url: `https://fixture.private.blob.vercel-storage.com/videos/Class_6/Term_${term}/ch${chNo}_${lv}_${count}.mp4`
        });
      }
      chapters.push({ id: `c6-t${term}-ch${chNo}`, cls: 6, termKey: term, no: chNo, title: `Chapter ${chNo}`, order: chNo, levels });
    }
  }
  chapters.push({
    id: "c8-ch1",
    cls: 8,
    termKey: "full",
    no: 1,
    title: "Set Language",
    order: 1,
    levels: {
      low: [
        {
          id: "c8-local-1",
          title: "Class 8 Local",
          language: "en",
          status: "published",
          order: 1,
          url: "src/Videos/Class_8/Chapter_1/Low/en/sets.mp4"
        }
      ],
      medium: [],
      high: [
        {
          id: "c8-blob-test",
          title: "Class 8 Blob",
          language: "ta",
          status: "published",
          sizeBytes: 1200,
          order: 1,
          url: "https://fixture.private.blob.vercel-storage.com/videos/Class_8/test_c8.mp4"
        }
      ]
    }
  });
  return { classes: [], terms: [], chapters, manuals: [] };
}

async function run() {
  console.log("=== 1. Testing Partially Migrated Live content.json & Controlled 43-Video Fixture ===");
  const origContentRaw = fs.readFileSync(CONTENT_FILE, "utf8");
  const content = JSON.parse(origContentRaw);

  const stats = githubMedia.computeMigrationStats(content);
  assert.strictEqual(stats.originalBlobCount, 43, "Original Blob baseline must remain 43");
  assert.strictEqual(stats.migratedCount + stats.remainingBlobCount, 43, "Migrated + Remaining Blob must equal 43");

  const plan = buildMigrationPlan(content, 6);
  assert.strictEqual(plan.targetVideos.length, stats.remainingBlobCount, "Live plan must track remaining Class 6 Blob videos dynamically");
  assert.strictEqual(plan.otherClassBlobs.length, 0, "Expected 0 non-Class-6 Blob videos");
  assert.strictEqual(plan.duplicateBlobUrls.length, 0, "Zero duplicate Blob URLs");
  assert(
    plan.targetVideos.every(v => v.destRelPath.startsWith("src/Videos/Class_6/Term_") && v.destRelPath.includes("/Chapter_") && (/\/(Low|Medium|High)\/(en|ta)\//.test(v.destRelPath))),
    "Paths must follow Class 6 -> Term -> Chapter -> Level -> Language structure"
  );
  assert(plan.targetVideos.every(v => !v.githubLimitExceeded), "All remaining Class 6 videos are under 100 MiB GitHub limit");

  // Controlled fixture test for full 43 Class 6 Blob selection + skipping non-Class-6 Blob
  const fixture43 = makeControlled43Fixture();
  const plan43 = buildMigrationPlan(fixture43, 6);
  assert.strictEqual(plan43.targetVideos.length, 43, "Fixture plan must identify all 43 Class 6 Blob videos");
  assert.strictEqual(plan43.otherClassBlobs.length, 1, "Class 8 Blob must be tracked as skipped");
  console.log(`✓ Partially migrated live content.json (${stats.migratedCount} migrated, ${stats.remainingBlobCount} remaining = 43 baseline) & controlled 43-video fixture verified!`);

  console.log("\n=== 2. Testing Minimal Access Check & Quota Block Stop Behavior ===");
  const origFetch = global.fetch;
  try {
    let probeCount = 0;
    global.fetch = async (url, opts) => {
      probeCount += 1;
      assert.strictEqual(opts.headers.Authorization, "Bearer vercel_blob_rw_test_secret");
      assert.strictEqual(opts.headers.Range, "bytes=0-0", "Access probe must request only 1 byte");
      return new Response("Your store is blocked.", { status: 403 });
    };
    const blocked = await checkBlobAccess("https://store.private.blob.vercel-storage.com/videos/Class_6/v1.mp4", "vercel_blob_rw_test_secret");
    assert.strictEqual(probeCount, 1);
    assert.strictEqual(blocked.accessible, false);
    assert.strictEqual(blocked.reason, "quota_blocked");

    global.fetch = async () => new Response("0", { status: 206 });
    const okAccess = await checkBlobAccess("https://store.private.blob.vercel-storage.com/videos/Class_6/v1.mp4", "vercel_blob_rw_test_secret");
    assert.strictEqual(okAccess.accessible, true);
  } finally {
    global.fetch = origFetch;
  }
  console.log("✓ Minimal 1-byte authenticated access probe and quota-block stop behavior verified!");

  console.log("\n=== 3. Testing Streaming Blob Download, Partial .part Resume & Integrity Verification ===");
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), "medha-mig-test-"));
  try {
    const fakeMp4 = Buffer.concat([
      Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", "latin1"),
      Buffer.alloc(2048, 0x41)
    ]);
    const destAbs = path.join(tmpWork, "Class_6", "Term_1", "Chapter_1", "Low", "en", "test_dl.mp4");
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.writeFileSync(destAbs + ".part", fakeMp4.subarray(0, 500));

    const dlItem = {
      id: "vid-dl-1",
      originalFilename: "test_dl.mp4",
      blobUrl: "https://store.private.blob.vercel-storage.com/videos/Class_6/test_dl.mp4",
      expectedSizeBytes: fakeMp4.length,
      destAbsPath: destAbs
    };
    const mockStreamFetch = async (url, opts) => {
      assert.strictEqual(opts.headers.Range, "bytes=500-", "Resume must request remaining bytes from .part size");
      const tail = fakeMp4.subarray(500);
      return new Response(tail, {
        status: 206,
        headers: { "content-length": String(tail.length), "content-range": `bytes 500-${fakeMp4.length - 1}/${fakeMp4.length}` }
      });
    };
    const dlRes = await downloadOneFromBlob(dlItem, 1, 1, "tok", mockStreamFetch);
    assert.strictEqual(dlRes.ok, true);
    assert.strictEqual(dlRes.sizeBytes, fakeMp4.length);
    assert.strictEqual(Buffer.compare(fs.readFileSync(destAbs), fakeMp4), 0, "Resumed download must match original bytes exactly");
    assert(!fs.existsSync(destAbs + ".part"), "Temp .part file must be cleaned up on completion");
    console.log("✓ Streaming download, HTTP 206 .part resume, byte integrity & MP4 container check verified!");

    console.log("\n=== 4. Testing Local Original Matching (--local-source) & Ambiguity Guard ===");
    const srcFolder = path.join(tmpWork, "originals");
    fs.mkdirSync(path.join(srcFolder, "sub"), { recursive: true });
    const orig1 = Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isomLOCAL_ONE");
    const origAmb1 = Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isomAMB");
    fs.writeFileSync(path.join(srcFolder, "class-6-term1-level1.mp4"), orig1);
    fs.mkdirSync(path.join(srcFolder, "dupA"), { recursive: true });
    fs.mkdirSync(path.join(srcFolder, "dupB"), { recursive: true });
    fs.writeFileSync(path.join(srcFolder, "dupA", "video.mp4"), origAmb1);
    fs.writeFileSync(path.join(srcFolder, "dupB", "video.mp4"), origAmb1);

    const scanned = scanLocalOriginals(srcFolder);
    const m1 = matchLocalOriginal({ originalFilename: "class-6-term1-level1_mxvx6sn0.mp4", expectedSizeBytes: orig1.length }, scanned);
    assert.strictEqual(m1.status, "matched");
    assert.strictEqual(m1.reason, "exact_name_and_size");

    const mAmb = matchLocalOriginal({ originalFilename: "video_abc12345.mp4", expectedSizeBytes: origAmb1.length }, scanned);
    assert.strictEqual(mAmb.status, "ambiguous", "Duplicate matching candidates must be flagged ambiguous, never guessed");
    console.log("✓ Local original suffix matching and strict ambiguity rejection verified!");

    console.log("\n=== 5. Testing --local-source + --apply End-to-End Preservation & Clean Backup ===");
    if (plan.targetVideos.length > 0) {
      const targetC6 = plan.targetVideos[0];
      const applyFolder = path.join(tmpWork, "apply_src");
      fs.mkdirSync(applyFolder, { recursive: true });
      const realSizedMp4 = Buffer.concat([
        Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", "latin1"),
        Buffer.alloc(Math.max(0, (targetC6.expectedSizeBytes || 2048) - 24), 0x55)
      ]);
      const e = path.extname(targetC6.originalFilename);
      const b = path.basename(targetC6.originalFilename, e).replace(/_[a-z0-9]{7,10}$/i, "");
      fs.writeFileSync(path.join(applyFolder, b + e), realSizedMp4);

      const createdDest = targetC6.destAbsPath;
      const existedBefore = fs.existsSync(createdDest);
      try {
        const out = execFileSync(process.execPath, [MIG_MOD, "--local-source", applyFolder, "--apply"], {
          cwd: PROJECT_ROOT, encoding: "utf8"
        });
        assert(out.includes("Updated 1 verified Class 6 video entries"), `Expected 1 update, got:\n${out}`);
        assert(fs.existsSync(createdDest), "Migrated video MP4 must exist at structured destination path");
        const updated = JSON.parse(fs.readFileSync(CONTENT_FILE, "utf8"));
        let foundV = null;
        for (const ch of updated.chapters) {
          for (const lv of ["low", "medium", "high"]) {
            const hit = (ch.levels[lv] || []).find(x => x.id === targetC6.id);
            if (hit) foundV = hit;
          }
        }
        assert(foundV, "Migrated video must still exist with same ID");
        assert.strictEqual(foundV.url, targetC6.destRelPath, "URL must be updated to project-relative path");
        assert.strictEqual(foundV.storage, "local");
        assert.strictEqual(foundV.language, targetC6.language);
        assert.strictEqual(foundV.title, targetC6.title);
        assert.strictEqual(foundV.status, targetC6.status);
      } finally {
        fs.writeFileSync(CONTENT_FILE, origContentRaw, "utf8");
        // Only remove the single temporary test MP4 if we created it (NEVER delete existing Class_6/Term_* directories!)
        if (!existedBefore && fs.existsSync(createdDest)) {
          fs.unlinkSync(createdDest);
          let curDir = path.dirname(createdDest);
          const rootVideos = path.join(PROJECT_ROOT, "src", "Videos");
          while (curDir.startsWith(rootVideos) && curDir !== rootVideos) {
            try {
              if (fs.readdirSync(curDir).length === 0) {
                fs.rmdirSync(curDir);
                curDir = path.dirname(curDir);
              } else break;
            } catch { break; }
          }
        }
      }
      console.log("✓ End-to-end --local-source + --apply verified (metadata preserved, real Class 6 files untouched)!");
    }
  } finally {
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
}

run().then(() => console.log("\nALL MIGRATION TESTS PASSED!")).catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
