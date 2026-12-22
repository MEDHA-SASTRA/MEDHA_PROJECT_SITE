"use strict";

(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const ACTIVE_PUBLISH_STORAGE_KEY = "medha_active_publish_job";
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const GITHUB_SAFE_LIMIT = 95 * 1024 * 1024;
  const GITHUB_WARN_LIMIT = 50 * 1024 * 1024;

  const VIEW_META = {
    dashboard: { title: "Dashboard", sub: "MEDHA educational content overview & quick actions" },
    classes: { title: "Class Management", sub: "Manage Classes 6–12 and standardized chapter blueprints" },
    terms: { title: "Term Management", sub: "Create, edit, reorder terms and assign chapters" },
    chapters: { title: "Chapter Management", sub: "Create, rename, reorder and organize chapters" },
    videos: { title: "Videos & GeoGebra Manuals", sub: "Upload, preview, replace & reorder Easy / Medium / High videos and GeoGebra Manuals" },
    manuals: { title: "GeoGebra Manual Management", sub: "Upload, assign & preview standalone GeoGebra Manuals" },
    publish: { title: "Publish Management", sub: "Review draft changes & publish to student website / GitHub" },
    analytics: { title: "Website Analytics", sub: "Self-hosted visitor counters, class/chapter opens & active video watch time" }
  };

  const CARD_THEMES = [
    { label: "Default", topic: "Mathematics", image: "src/cards/default.svg" },
    { label: "Number System", topic: "Number System", image: "src/cards/number-system.svg" },
    { label: "Algebra", topic: "Algebra", image: "src/cards/algebra.svg" },
    { label: "Geometry", topic: "Geometry", image: "src/cards/geometry.svg" },
    { label: "Mensuration", topic: "Mensuration", image: "src/cards/mensuration.svg" },
    { label: "Statistics", topic: "Statistics", image: "src/cards/statistics.svg" },
    { label: "Trigonometry", topic: "Trigonometry", image: "src/cards/default.svg" },
    { label: "Probability", topic: "Probability", image: "src/cards/default.svg" },
    { label: "Set Language", topic: "Set Language", image: "src/cards/default.svg" }
  ];

  const appState = {
    authenticated: false,
    setupRequired: false,
    username: "",
    activeView: "dashboard",
    content: null,
    stats: null,
    draftItems: [],
    mediaCheck: { warnings: [], blockers: [] },
    publishStatus: null,
    capabilities: {
      isVercel: false,
      directBlobUpload: false,
      chunkedGithubUpload: false,
      stagingRepoConfigured: false,
      githubApiPublishing: false,
      chunkSizeBytes: 2 * 1024 * 1024,
      githubWarnLimitBytes: GITHUB_WARN_LIMIT,
      githubHardLimitBytes: GITHUB_SAFE_LIMIT
    },
    uploadStates: {},
    batchReplace: { open: false, files: {}, rowStatus: {}, running: false, cancelled: false },
    filters: {
      termClass: null,
      chapterClass: null,
      chapterTerm: "",
      videoClass: null,
      videoTerm: "",
      videoChapterId: "",
      videoLevel: "low",
      videoLanguage: "all",
      videoStorage: "all",
      chManualLanguage: "all",
      manualFilterClass: "all"
    },
    analytics: {
      range: "30d",
      classFilter: "all",
      termFilter: "all",
      levelFilter: "all",
      languageFilter: "all",
      chapterSearch: "",
      videoSearch: "",
      manualSearch: "",
      chapterSort: { key: "opens", dir: "desc" },
      videoSort: { key: "totalWatchSeconds", dir: "desc" },
      manualSort: { key: "opens", dir: "desc" },
      loading: false,
      reqSeq: 0,
      error: "",
      report: null
    }
  };

  function toast(msg, kind = "info") {
    const stack = $("#toastStack");
    const el = document.createElement("div");
    el.className = `toast${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => { el.remove(); }, 3800);
  }

  async function api(url, options = {}) {
    const headers = Object.assign({ "X-Requested-With": "MEDHA-Admin" }, options.headers || {});
    if (options.body && !(typeof Blob !== "undefined" && options.body instanceof Blob) && typeof options.body === "object") {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }
    const res = await fetch(url, { ...options, headers, credentials: "same-origin", cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== "/api/auth/login" && url !== "/api/auth/session") {
      const msg = (data && data.code === "session_expired") || /session/i.test(data.error || "")
        ? "Your session has expired. Please log in again."
        : (data.error || "Your session has expired. Please log in again.");
      showAuthGate(false, true, msg);
      const err = new Error(msg);
      err.status = 401;
      err.code = "session_expired";
      throw err;
    }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data && data.code ? data.code : "";
      err.data = data;
      throw err;
    }
    return data;
  }

  function classifyMediaError(errOrStatus, rawMsg = "", kind = "video") {
    const rawSt = (errOrStatus && typeof errOrStatus === "object") ? errOrStatus.status : errOrStatus;
    const status = typeof rawSt === "number" ? rawSt : -1;
    const isNet = Boolean(errOrStatus && errOrStatus.isNetworkError) || status === 0;
    const code = (errOrStatus && (errOrStatus.code || (errOrStatus.data && errOrStatus.data.code))) || "";
    const msg = String(rawMsg || (errOrStatus && errOrStatus.message) || "");
    if (code === "session_expired" || status === 401) {
      return "Your session has expired. Please log in again.";
    }
    if (code === "upload_cancelled") {
      return kind === "manual" ? "PDF upload cancelled." : "Video upload cancelled.";
    }
    if (code === "client_token_expired" || /client_token_expired|token.*expired|delegation has expired/i.test(msg)) {
      return "Upload authorization expired and could not be renewed. Please retry the upload.";
    }
    if (code === "storage_auth_failed" || /storage authentication|invalid.*token|store_not_found|store_suspended|forbidden/i.test(msg)) {
      return "Storage authentication failed. Contact the administrator.";
    }
    if (status === 402 || status === 413 || /quota|file_too_large|too large|exceeds/i.test(msg)) {
      return "Storage quota exceeded or file exceeds the supported size limit.";
    }
    if (isNet || /network error|interrupted|timeout|failed to fetch|unavailable/i.test(msg)) {
      return kind === "manual"
        ? "PDF upload interrupted due to a network issue. Click Retry Upload to try again."
        : "Video upload interrupted due to a network issue. Click Retry Upload to try again.";
    }
    return msg || `Upload failed${status > 0 ? ` (${status})` : ""}`;
  }

  function isTokenExpiredResponse(status, text = "", code = "") {
    if (code === "client_token_expired") return true;
    if ((status === 401 || status === 403 || status === 400) && /client_token_expired|token.*expired|delegation has expired/i.test(text)) {
      return true;
    }
    return false;
  }

  function isTransientUploadFailure(status, isNetworkErr = false) {
    return isNetworkErr || status === 0 || status === 408 || status === 429 || (status >= 500 && status <= 599);
  }

  function parseXhrJsonSafe(text) {
    try { return JSON.parse(text || "{}"); } catch { return {}; }
  }

  function uploadXhr({ method = "PUT", url, headers = {}, body = null, controller = null, onProgress = null }) {
    return new Promise((resolve, reject) => {
      if (controller && controller.cancelled) {
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        return reject(err);
      }
      const xhr = new XMLHttpRequest();
      const abortFn = () => {
        try { xhr.abort(); } catch {}
      };
      if (controller) controller.addAbort(abortFn);

      xhr.open(method, url);
      Object.entries(headers).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") xhr.setRequestHeader(k, String(v));
      });
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
      };
      xhr.onload = () => {
        if (controller) controller.removeAbort(abortFn);
        const parsed = parseXhrJsonSafe(xhr.responseText);
        const errCode = parsed && parsed.error && parsed.error.code ? parsed.error.code : "";
        const errMsg = (parsed && parsed.error && parsed.error.message) || parsed.error || xhr.responseText || "";
        resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, json: parsed, code: errCode, message: String(errMsg || "") });
      };
      xhr.onerror = () => {
        if (controller) controller.removeAbort(abortFn);
        resolve({ ok: false, status: 0, isNetworkError: true, json: {}, code: "network_error", message: "Network error during cloud upload." });
      };
      xhr.onabort = () => {
        if (controller) controller.removeAbort(abortFn);
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        reject(err);
      };
      xhr.send(body);
    });
  }

  function createUploadController() {
    const aborters = new Set();
    return {
      cancelled: false,
      addAbort(fn) { aborters.add(fn); },
      removeAbort(fn) { aborters.delete(fn); },
      cancel() {
        this.cancelled = true;
        for (const fn of Array.from(aborters)) {
          try { fn(); } catch {}
        }
        aborters.clear();
      }
    };
  }

  const sleepMs = ms => new Promise(r => setTimeout(r, ms));

  async function requestFreshUploadToken(kind, file, cls, existingPathname = "") {
    const payload = { kind, fileName: file.name, cls };
    if (existingPathname) payload.pathname = existingPathname;
    return await api("/api/blob/upload-token", { method: "POST", body: payload });
  }

  async function uploadDirectToVercelBlob(kind, file, cls, hooksOrProgress = null) {
    const hooks = typeof hooksOrProgress === "function"
      ? { onProgress: pct => hooksOrProgress(pct) }
      : (hooksOrProgress || {});
    const controller = hooks.controller || createUploadController();
    const totalBytes = Number(file.size || 0);
    const report = (loadedBytes, statusText) => {
      const clampedLoaded = Math.min(totalBytes || loadedBytes, Math.max(0, loadedBytes));
      const pct = totalBytes > 0 ? Math.min(100, Math.round((clampedLoaded / totalBytes) * 100)) : 0;
      if (typeof hooks.onProgress === "function") {
        hooks.onProgress(pct, { pct, loadedBytes: clampedLoaded, totalBytes, status: statusText });
      }
    };

    report(0, "Requesting upload authorization…");
    let tokenRes = await requestFreshUploadToken(kind, file, cls);
    const contentType = tokenRes.contentType || file.type || (kind === "manual" ? "application/pdf" : "video/mp4");
    const mpuThreshold = Number(tokenRes.multipartThresholdBytes || (12 * 1024 * 1024));
    const partSize = Number(tokenRes.multipartPartBytes || (8 * 1024 * 1024));
    const maxTokenRenewals = 2;
    const maxNetworkRetries = 2;
    let lockedPathname = tokenRes.pathname;

    const buildAuthHeaders = tok => {
      const h = {
        Authorization: `Bearer ${tok.clientToken}`,
        "x-api-version": tok.apiVersion || "13",
        "x-vercel-blob-access": tok.access || "private",
        "x-content-type": contentType
      };
      if (tok.storeId) h["x-vercel-blob-store-id"] = tok.storeId;
      return h;
    };

    const ensureValidToken = async (forceRefresh = false, statusReason = "Upload authorization expired. Renewing automatically...") => {
      if (controller.cancelled) {
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        throw err;
      }
      const validUntil = Number(tokenRes.validUntil || 0);
      if (forceRefresh || (validUntil > 0 && Date.now() > validUntil - 60000)) {
        if (forceRefresh) report(lastReportedBytes, statusReason);
        tokenRes = await requestFreshUploadToken(kind, file, cls, lockedPathname);
      }
      return tokenRes;
    };

    let lastReportedBytes = 0;

    async function runWithRetry(stepFn, stepLabel = "Uploading...") {
      let tokenRenewals = 0;
      let netRetries = 0;
      while (true) {
        if (controller.cancelled) {
          const err = new Error("Upload cancelled.");
          err.code = "upload_cancelled";
          throw err;
        }
        await ensureValidToken(false);
        const res = await stepFn(tokenRes);
        if (res.ok) return res;

        if (isTokenExpiredResponse(res.status, res.message, res.code)) {
          if (tokenRenewals >= maxTokenRenewals) {
            const err = new Error("Upload authorization expired. Please retry the upload.");
            err.code = "client_token_expired";
            err.status = res.status;
            throw err;
          }
          tokenRenewals += 1;
          await ensureValidToken(true, "Upload authorization expired. Renewing automatically...");
          continue;
        }

        if (isTransientUploadFailure(res.status, res.isNetworkError) && netRetries < maxNetworkRetries) {
          netRetries += 1;
          const retryMsg = kind === "manual"
            ? `PDF upload interrupted. Retrying (${netRetries}/${maxNetworkRetries})...`
            : `Video upload interrupted. Retrying (${netRetries}/${maxNetworkRetries})...`;
          report(lastReportedBytes, retryMsg);
          await sleepMs(1200 * netRetries);
          continue;
        }

        const err = new Error(classifyMediaError({ status: res.status, code: res.code }, res.message, kind));
        err.status = res.status;
        err.code = res.code;
        throw err;
      }
    }

    // Small / medium files: direct single PUT with automatic token renewal & retry
    if (totalBytes <= mpuThreshold || typeof file.slice !== "function") {
      const putRes = await runWithRetry(async tok => {
        const putUrl = tok.uploadUrl || `https://vercel.com/api/blob/?pathname=${encodeURIComponent(tok.pathname)}`;
        report(lastReportedBytes, kind === "manual" ? "Uploading PDF directly to private storage…" : "Uploading video directly to private storage…");
        return await uploadXhr({
          method: "PUT",
          url: putUrl,
          headers: { ...buildAuthHeaders(tok), "Content-Type": contentType },
          body: file,
          controller,
          onProgress: (loaded, total) => {
            lastReportedBytes = Math.min(totalBytes || total, loaded);
            report(lastReportedBytes, kind === "manual" ? "Uploading PDF directly to private storage…" : "Uploading video directly to private storage…");
          }
        });
      });
      if (!putRes.json || !putRes.json.url) {
        throw new Error("Upload completed without a storage URL response.");
      }
      report(totalBytes, "Upload complete. Saving entry…");
      return { url: putRes.json.url, pathname: putRes.json.pathname || lockedPathname, sizeBytes: totalBytes };
    }

    // Large videos (> 12 MB): @vercel/blob Multipart Upload (/mpu?pathname=...)
    const mpuUrl = tokenRes.multipartUrl || `https://vercel.com/api/blob/mpu?pathname=${encodeURIComponent(lockedPathname)}`;
    report(0, "Initializing multipart upload for large file…");
    const createRes = await runWithRetry(async tok => {
      return await uploadXhr({
        method: "POST",
        url: tok.multipartUrl || mpuUrl,
        headers: { ...buildAuthHeaders(tok), "x-mpu-action": "create" },
        controller
      });
    }, "create_mpu");

    const uploadId = createRes.json && createRes.json.uploadId;
    const key = (createRes.json && createRes.json.key) || lockedPathname;
    if (!uploadId) {
      throw new Error("Failed to initialize multipart cloud upload.");
    }

    const totalParts = Math.max(1, Math.ceil(totalBytes / partSize));
    const partLoadedMap = new Array(totalParts).fill(0);
    const completedParts = [];
    const updateMpuBytes = partIdx => {
      const sum = partLoadedMap.reduce((a, b) => a + b, 0);
      lastReportedBytes = Math.min(totalBytes, sum);
      const doneParts = completedParts.length;
      const label = `Uploading part ${Math.min(totalParts, doneParts + 1)} of ${totalParts}…`;
      report(lastReportedBytes, label);
    };

    let nextPartIdx = 0;
    const concurrency = Math.min(2, totalParts);
    async function partWorker() {
      while (true) {
        if (controller.cancelled) return;
        const idx = nextPartIdx;
        nextPartIdx += 1;
        if (idx >= totalParts) return;

        const partNumber = idx + 1;
        const start = idx * partSize;
        const end = Math.min(totalBytes, start + partSize);
        const chunk = file.slice(start, end);

        const partRes = await runWithRetry(async tok => {
          partLoadedMap[idx] = 0;
          updateMpuBytes(idx);
          return await uploadXhr({
            method: "POST",
            url: tok.multipartUrl || mpuUrl,
            headers: {
              ...buildAuthHeaders(tok),
              "x-mpu-action": "upload",
              "x-mpu-key": encodeURIComponent(key),
              "x-mpu-upload-id": uploadId,
              "x-mpu-part-number": String(partNumber)
            },
            body: chunk,
            controller,
            onProgress: loaded => {
              partLoadedMap[idx] = Math.min(chunk.size || loaded, loaded);
              updateMpuBytes(idx);
            }
          });
        }, `part_${partNumber}`);

        partLoadedMap[idx] = chunk.size || (end - start);
        if (!partRes.json || !partRes.json.etag) {
          throw new Error(`Multipart part ${partNumber} did not return an ETag.`);
        }
        completedParts.push({ etag: partRes.json.etag, partNumber });
        updateMpuBytes(idx);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => partWorker()));
    if (controller.cancelled) {
      const err = new Error("Upload cancelled.");
      err.code = "upload_cancelled";
      throw err;
    }

    completedParts.sort((a, b) => a.partNumber - b.partNumber);
    report(totalBytes, "Finalizing multipart upload…");
    const completeRes = await runWithRetry(async tok => {
      return await uploadXhr({
        method: "POST",
        url: tok.multipartUrl || mpuUrl,
        headers: {
          ...buildAuthHeaders(tok),
          "Content-Type": "application/json",
          "x-mpu-action": "complete",
          "x-mpu-upload-id": uploadId,
          "x-mpu-key": encodeURIComponent(key)
        },
        body: JSON.stringify(completedParts),
        controller
      });
    }, "complete_mpu");

    if (!completeRes.json || !completeRes.json.url) {
      throw new Error("Multipart upload finished without returning a Blob URL.");
    }
    report(totalBytes, "Upload complete. Saving entry…");
    return { url: completeRes.json.url, pathname: completeRes.json.pathname || lockedPathname, sizeBytes: totalBytes };
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 KB";
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  function statusTag(status) {
    return status === "draft"
      ? `<span class="tag tag-draft">Draft</span>`
      : `<span class="tag tag-pub">Published</span>`;
  }

  /* ---- Modal Helpers ---- */
  const modal = $("#adminModal");
  $("#closeModalBtn").onclick = () => closeModal();
  modal.addEventListener("click", e => { if (e.target === modal) closeModal(); });
  modal.addEventListener("close", () => { $("#modalBody").innerHTML = ""; });

  function openModal(title, html) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = html;
    modal.showModal();
  }

  function closeModal() {
    const v = $("#modalBody").querySelector("video");
    if (v) { v.pause(); v.removeAttribute("src"); }
    if (modal.open) modal.close();
  }

  function confirmAction(title, message, confirmLabel = "Delete") {
    return new Promise(resolve => {
      openModal(title, `
        <p style="margin:0 0 16px;line-height:1.55">${esc(message)}</p>
        <div class="form-actions">
          <button type="button" class="btn btn-danger" id="confirmYesBtn">${esc(confirmLabel)}</button>
          <button type="button" class="btn btn-ghost" id="confirmNoBtn">Cancel</button>
        </div>
      `);
      $("#confirmYesBtn").onclick = () => { closeModal(); resolve(true); };
      $("#confirmNoBtn").onclick = () => { closeModal(); resolve(false); };
    });
  }

  /* ---- Authentication ---- */
  function showAuthGate(setupRequired, fromSessionExpiry = false, customMsg = "") {
    appState.setupRequired = setupRequired;
    appState.authenticated = false;
    $("#adminShell").hidden = true;
    $("#authScreen").hidden = false;
    const errEl = $("#authError");
    if (fromSessionExpiry) {
      errEl.textContent = customMsg || "Your session has expired. Please log in again.";
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
    $("#authPass").value = "";
    $("#authPassConfirm").value = "";

    if (setupRequired) {
      $("#authSubtitle").textContent = "First-time setup: create your local admin credentials";
      $("#authConfirmWrap").hidden = false;
      $("#authPass").setAttribute("autocomplete", "new-password");
      $("#authSubmitBtn").textContent = "Create Admin Account";
    } else if (appState.envMissing) {
      $("#authSubtitle").textContent = "Server configuration needed: set MEDHA_ADMIN_USER, MEDHA_ADMIN_PASS, and MEDHA_SESSION_SECRET in Vercel Environment Variables.";
      $("#authConfirmWrap").hidden = true;
      $("#authPass").setAttribute("autocomplete", "current-password");
      $("#authSubmitBtn").textContent = "Sign In";
    } else {
      $("#authSubtitle").textContent = fromSessionExpiry
        ? "Sign in again to resume your work (unsaved form details have been preserved)"
        : "Sign in to manage syllabus, videos, manuals & publishing";
      $("#authConfirmWrap").hidden = true;
      $("#authPass").setAttribute("autocomplete", "current-password");
      $("#authSubmitBtn").textContent = "Sign In";
    }
  }

  $("#togglePassBtn").onclick = () => {
    const inp = $("#authPass");
    inp.type = inp.type === "password" ? "text" : "password";
  };

  $("#authForm").onsubmit = async e => {
    e.preventDefault();
    const username = $("#authUser").value.trim();
    const password = $("#authPass").value;
    const errEl = $("#authError");
    errEl.hidden = true;

    if (appState.setupRequired) {
      if (password !== $("#authPassConfirm").value) {
        errEl.textContent = "Passwords do not match.";
        errEl.hidden = false;
        return;
      }
    }

    try {
      const endpoint = appState.setupRequired ? "/api/auth/setup" : "/api/auth/login";
      const res = await api(endpoint, { method: "POST", body: { username, password } });
      appState.authenticated = true;
      appState.username = res.username;
      if (res.capabilities) appState.capabilities = res.capabilities;
      $("#authScreen").hidden = true;
      $("#adminShell").hidden = false;
      $("#userLabel").textContent = res.username;
      await refreshAll();
      if (typeof appState.pendingResumeAction === "function") {
        const resumeFn = appState.pendingResumeAction;
        appState.pendingResumeAction = null;
        toast("Session restored. Resuming interrupted operation…", "ok");
        await resumeFn();
      } else {
        toast(appState.setupRequired ? "Admin account created." : "Signed in successfully.", "ok");
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  };

  $("#logoutBtn").onclick = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    showAuthGate(false);
    toast("Logged out.");
  };

  $("#changePassOpenBtn").onclick = () => {
    openModal("Change Admin Password", `
      <form id="changePassForm" class="stack-form">
        <div class="field">
          <label for="cpCurr">Current Password</label>
          <input id="cpCurr" type="password" required>
        </div>
        <div class="field">
          <label for="cpNew">New Password (min 6 chars)</label>
          <input id="cpNew" type="password" required minlength="6">
        </div>
        <div class="field">
          <label for="cpConf">Confirm New Password</label>
          <input id="cpConf" type="password" required minlength="6">
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Update Password</button>
        </div>
      </form>
    `);
    $("#changePassForm").onsubmit = async e => {
      e.preventDefault();
      if ($("#cpNew").value !== $("#cpConf").value) {
        return toast("New passwords do not match.", "err");
      }
      try {
        await api("/api/auth/change-password", {
          method: "POST",
          body: { currentPassword: $("#cpCurr").value, newPassword: $("#cpNew").value }
        });
        closeModal();
        toast("Password updated.", "ok");
      } catch (err) {
        toast(err.message, "err");
      }
    };
  };

  /* ---- Data Refresh & Navigation ---- */
  function byOrder(a, b) {
    return ((a.order ?? 9999) - (b.order ?? 9999)) || ((a.no ?? 9999) - (b.no ?? 9999));
  }

  async function refreshAll() {
    const res = await api("/api/content");
    appState.content = res.content;
    appState.stats = res.stats;
    appState.draftItems = res.draftItems || [];
    appState.mediaCheck = res.mediaCheck || { warnings: [], blockers: [] };
    if (res.capabilities) appState.capabilities = res.capabilities;
    if (appState.capabilities.isVercel) {
      const cpBtn = $("#changePassOpenBtn");
      if (cpBtn) cpBtn.hidden = true;
      api("/api/publish/config").then(cfg => {
        if (cfg && cfg.liveUrl) {
          appState.liveStudentUrl = cfg.liveUrl;
          const prev = $("#previewStudentSiteLink");
          if (prev) prev.href = cfg.liveUrl;
        }
      }).catch(() => {});
    }

    const classes = (appState.content.classes || []).slice().sort(byOrder);
    if (classes.length) {
      if (!classes.some(c => Number(c.cls) === Number(appState.filters.termClass))) {
        appState.filters.termClass = classes[0].cls;
      }
      if (!classes.some(c => Number(c.cls) === Number(appState.filters.chapterClass))) {
        appState.filters.chapterClass = classes[0].cls;
      }
      if (!classes.some(c => Number(c.cls) === Number(appState.filters.videoClass))) {
        appState.filters.videoClass = classes[0].cls;
      }
    }

    syncTopbarStatus();
    renderCurrentView();
  }

  function syncTopbarStatus() {
    const pending = appState.draftItems.length;
    const chip = $("#publishStatusChip");
    const badge = $("#navPendingBadge");
    if (pending > 0 || appState.content?.hasUnpublishedChanges) {
      chip.className = "status-chip is-draft";
      chip.textContent = pending ? `${pending} Draft Update${pending === 1 ? "" : "s"}` : "Unpublished Changes";
      badge.textContent = String(pending || "•");
      badge.hidden = false;
    } else {
      chip.className = "status-chip is-clean";
      chip.textContent = "All Published";
      badge.hidden = true;
    }
  }

  function switchView(view) {
    appState.activeView = view;
    document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-pane").forEach(p => p.classList.toggle("active", p.id === `view-${view}`));
    const meta = VIEW_META[view] || VIEW_META.dashboard;
    $("#viewTitle").textContent = meta.title;
    $("#viewSubtitle").textContent = meta.sub;
    closeMobileSidebar();
    renderCurrentView();
  }

  function openMobileSidebar() {
    $("#sidebar").classList.add("is-open");
    $("#sidebarBackdrop").hidden = false;
  }
  function closeMobileSidebar() {
    $("#sidebar").classList.remove("is-open");
    $("#sidebarBackdrop").hidden = true;
  }
  $("#openSidebarBtn").onclick = openMobileSidebar;
  $("#closeSidebarBtn").onclick = closeMobileSidebar;
  $("#sidebarBackdrop").onclick = closeMobileSidebar;

  $("#sidebarNav").addEventListener("click", e => {
    const btn = e.target.closest(".nav-item");
    if (btn) switchView(btn.dataset.view);
  });

  document.addEventListener("click", e => {
    const qa = e.target.closest("[data-qa]");
    if (qa) switchView(qa.dataset.qa);
  });

  $("#quickPublishBtn").onclick = () => switchView("publish");

  function renderCurrentView() {
    if (!appState.content) return;
    switch (appState.activeView) {
      case "dashboard": renderDashboard(); break;
      case "classes": renderClassesView(); break;
      case "terms": renderTermsView(); break;
      case "chapters": renderChaptersView(); break;
      case "videos": renderVideosView(); break;
      case "manuals": renderManualsView(); break;
      case "publish": renderPublishView(); break;
      case "analytics": renderAnalyticsView(); break;
    }
  }

  /* ---- 1. Dashboard Overview ---- */
  function renderDashboard() {
    const st = appState.stats;
    $("#statsGrid").innerHTML = [
      { lbl: "Total Classes", val: st.totalClasses, sub: "Manage Classes 6–12" },
      { lbl: "Total Terms", val: st.totalTerms, sub: "Per-class term divisions" },
      { lbl: "Total Chapters", val: st.totalChapters, sub: "Classes 8 & 9 standardized" },
      { lbl: "Total Videos", val: st.totalVideos, sub: "Easy / Medium / High levels" },
      { lbl: "Total GeoGebra Manuals", val: st.totalManuals, sub: "Chapter & library GeoGebra Manuals" }
    ].map(c => `
      <div class="stat-card">
        <span class="stat-lbl">${esc(c.lbl)}</span>
        <strong class="stat-val">${esc(c.val)}</strong>
        <div class="stat-sub">${esc(c.sub)}</div>
      </div>
    `).join("");

    $("#lastPubText").textContent = `Last published: ${formatDate(appState.content.publishedAt)}`;

    const list = st.recentUploads || [];
    if (!list.length) {
      $("#recentUploadsList").innerHTML = `<div class="empty-state">No uploads recorded yet.</div>`;
      return;
    }

    $("#recentUploadsList").innerHTML = `
      <table>
        <thead><tr><th>Type</th><th>Title</th><th>Location</th><th>Status</th><th>Uploaded</th><th>Preview</th></tr></thead>
        <tbody>
          ${list.map(item => `
            <tr>
              <td><span class="tag tag-info">${item.kind === "video" ? "Video" : "GeoGebra Manual"}</span></td>
              <td><strong>${esc(item.title)}</strong></td>
              <td class="muted-text">${esc(item.meta)}</td>
              <td>${statusTag(item.status)}</td>
              <td class="muted-text">${esc(formatDate(item.uploadedAt))}</td>
              <td><button type="button" class="btn btn-ghost btn-xs" data-preview-kind="${esc(item.kind)}" data-preview-id="${esc(item.id)}" data-preview-status="${esc(item.status || "published")}" data-preview-url="${esc(item.url)}" data-preview-title="${esc(item.title)}">Preview</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
  }

  function renderLanguageComparison(langs) {
    const el = $("#chartLanguage");
    if (!el) return;
    const keys = [
      { key: "en", label: "English", cls: "bar-fill" },
      { key: "ta", label: "Tamil (தமிழ்)", cls: "bar-fill-gold" }
    ];
    if (langs && langs.unspecified && (langs.unspecified.clicks > 0 || langs.unspecified.playbackSessions > 0 || langs.unspecified.totalWatchSeconds > 0)) {
      keys.push({ key: "unspecified", label: "Unspecified", cls: "bar-fill-green" });
    }
    const maxSec = Math.max(1, ...keys.map(k => (langs && langs[k.key] && langs[k.key].totalWatchSeconds) || 0));
    el.innerHTML = `
      <div class="lang-cards">
        ${keys.map(k => {
          const d = (langs && langs[k.key]) || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${esc(k.label)}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${k.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Total Watch: <strong>${fmtHours(d.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(d.totalWatchSeconds)})</span><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  /* ---- 2. Class Management ---- */
  function renderClassesView() {
    const data = appState.content;
    const classes = data.classes.slice().sort(byOrder);
    if (!classes.length) {
      $("#classesTable").innerHTML = `<div class="empty-state">No classes created yet. Click "+ Add Class" to begin.</div>`;
      return;
    }

    $("#classesTable").innerHTML = `
      <table>
        <thead><tr><th>Class</th><th>Name</th><th>Terms</th><th>Chapters</th><th>GeoGebra Manuals</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${classes.map(c => {
            const termCount = data.terms.filter(t => Number(t.cls) === Number(c.cls)).length;
            const chList = data.chapters.filter(ch => Number(ch.cls) === Number(c.cls));
            const chCount = chList.length;
            const chManCount = chList.reduce((acc, ch) => acc + ["low", "medium", "high"].reduce((s, lv) => s + ((ch.levelManuals && ch.levelManuals[lv]) || []).length, 0), 0);
            const manCount = chManCount + data.manuals.filter(m => Number(m.cls) === Number(c.cls)).length;
            return `
              <tr>
                <td><strong>${esc(c.cls)}</strong></td>
                <td>${esc(c.name || `Class ${c.cls}`)}</td>
                <td>${termCount}</td>
                <td>${chCount}</td>
                <td>${manCount}</td>
                <td>${statusTag(c.status)}</td>
                <td>
                  <div class="row-actions">
                    <button type="button" class="btn btn-ghost btn-xs" data-edit-class="${esc(c.id)}">Edit Name</button>
                    <button type="button" class="btn btn-danger btn-xs" data-del-class="${esc(c.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;
  }

  function renderLanguageComparison(langs) {
    const el = $("#chartLanguage");
    if (!el) return;
    const keys = [
      { key: "en", label: "English", cls: "bar-fill" },
      { key: "ta", label: "Tamil (தமிழ்)", cls: "bar-fill-gold" }
    ];
    if (langs && langs.unspecified && (langs.unspecified.clicks > 0 || langs.unspecified.playbackSessions > 0 || langs.unspecified.totalWatchSeconds > 0)) {
      keys.push({ key: "unspecified", label: "Unspecified", cls: "bar-fill-green" });
    }
    const maxSec = Math.max(1, ...keys.map(k => (langs && langs[k.key] && langs[k.key].totalWatchSeconds) || 0));
    el.innerHTML = `
      <div class="lang-cards">
        ${keys.map(k => {
          const d = (langs && langs[k.key]) || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${esc(k.label)}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${k.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Total Watch: <strong>${fmtHours(d.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(d.totalWatchSeconds)})</span><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  $("#addClassBtn").onclick = () => {
    const existingNums = new Set((appState.content?.classes || []).map(c => Number(c.cls)));
    const suggested = [6, 7, 8, 9, 10, 11, 12].find(n => !existingNums.has(n)) || 10;
    openModal("Create New Class", `
      <form id="createClassForm" class="stack-form">
        <div class="field-row">
          <div class="field">
            <label for="newClsNum">Class Number (6–12)</label>
            <input id="newClsNum" type="number" min="1" max="12" value="${suggested}" required>
          </div>
          <div class="field">
            <label for="newClsName">Display Name</label>
            <input id="newClsName" type="text" value="Class ${suggested}" required>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Create Class (Draft)</button>
        </div>
      </form>
    `);
    $("#newClsNum").oninput = e => {
      $("#newClsName").value = `Class ${e.target.value || ""}`.trim();
    };
    $("#createClassForm").onsubmit = async e => {
      e.preventDefault();
      try {
        await api("/api/classes", {
          method: "POST",
          body: {
            cls: Number($("#newClsNum").value),
            name: $("#newClsName").value.trim()
          }
        });
        closeModal();
        await refreshAll();
        toast("Class created in draft.", "ok");
      } catch (err) {
        toast(err.message, "err");
      }
    };
  };

  $("#classesTable").addEventListener("click", async e => {
    const editBtn = e.target.closest("[data-edit-class]");
    if (editBtn) {
      const clsObj = appState.content.classes.find(c => c.id === editBtn.dataset.editClass);
      if (!clsObj) return;
      openModal(`Edit ${clsObj.name}`, `
        <form id="editClassForm" class="stack-form">
          <div class="field">
            <label for="editClsName">Class Name</label>
            <input id="editClsName" type="text" value="${esc(clsObj.name)}" required>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save Changes</button>
          </div>
        </form>
      `);
      $("#editClassForm").onsubmit = async ev => {
        ev.preventDefault();
        try {
          await api(`/api/classes/${encodeURIComponent(clsObj.id)}`, {
            method: "PUT",
            body: { name: $("#editClsName").value.trim() }
          });
          closeModal();
          await refreshAll();
          toast("Class name updated.", "ok");
        } catch (err) { toast(err.message, "err"); }
      };
      return;
    }

    const delBtn = e.target.closest("[data-del-class]");
    if (delBtn) {
      const clsObj = appState.content.classes.find(c => c.id === delBtn.dataset.delClass);
      if (!clsObj) return;
      const ok = await confirmAction(
        `Delete ${clsObj.name}?`,
        `This will remove ${clsObj.name} and all its terms, chapters, and manual entries from content.json. Continue?`
      );
      if (!ok) return;
      try {
        await api(`/api/classes/${encodeURIComponent(clsObj.id)}`, { method: "DELETE" });
        await refreshAll();
        toast("Class deleted.", "ok");
      } catch (err) { toast(err.message, "err"); }
    }
  });

  /* ---- 3. Term Management ---- */
  function populateClassOptions(selectEl, selectedCls, includeAll = false) {
    const classes = (appState.content?.classes || []).slice().sort(byOrder);
    let html = includeAll ? `<option value="all">All Classes</option>` : "";
    html += classes.map(c => `<option value="${c.cls}" ${String(c.cls) === String(selectedCls) ? "selected" : ""}>${esc(c.name || `Class ${c.cls}`)}</option>`).join("");
    selectEl.innerHTML = html;
  }

  function renderTermsView() {
    populateClassOptions($("#termClassSelect"), appState.filters.termClass);
    const cls = Number($("#termClassSelect").value);
    appState.filters.termClass = cls;

    const terms = appState.content.terms.filter(t => Number(t.cls) === cls).sort(byOrder);
    const chapters = appState.content.chapters.filter(ch => Number(ch.cls) === cls).sort(byOrder);
    const unassigned = chapters.filter(ch => !terms.some(t => String(t.termKey) === String(ch.termKey)));

    if (!terms.length) {
      $("#termsList").innerHTML = `
        <div class="empty-state">
          No terms configured for Class ${cls} (chapters appear directly on the student website).<br><br>
          Use <strong>+ Add Term</strong> if you want to create terms and assign chapters to them.
        </div>
      `;
      return;
    }

    $("#termsList").innerHTML = terms.map((t, idx) => {
      const termCh = chapters.filter(ch => String(ch.termKey) === String(t.termKey));
      return `
        <div class="item-card">
          <div class="item-card-main">
            <strong>${esc(t.label)} ${statusTag(t.status)}</strong>
            <div class="item-card-meta">Term Key: <code>${esc(t.termKey)}</code> · ${termCh.length} assigned chapter${termCh.length === 1 ? "" : "s"}</div>
            ${termCh.length
              ? `<div class="muted-text" style="margin-top:6px">Chapters: ${termCh.map(c => `Ch ${c.no}: ${esc(c.title)}`).join(" • ")}</div>`
              : `<div class="muted-text" style="margin-top:6px">No chapters assigned to this term yet.</div>`
            }
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-assign-term="${esc(t.id)}">Assign Chapters</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-term="${esc(t.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-term="${esc(t.id)}" data-dir="1" ${idx === terms.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn btn-ghost btn-xs" data-edit-term="${esc(t.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-term="${esc(t.id)}">Delete</button>
          </div>
        </div>
      `;
    }).join("") + (unassigned.length ? `
      <div class="alert-box alert-warn" style="margin-top:8px">
        <strong>Unassigned chapters in Class ${cls}:</strong> ${unassigned.map(c => `Ch ${c.no}: ${esc(c.title)}`).join(", ")}. Use <em>Assign Chapters</em> on any term above to assign them.
      </div>
    ` : "");
  }

  $("#termClassSelect").onchange = e => {
    appState.filters.termClass = Number(e.target.value);
    renderTermsView();
  };

  $("#addTermBtn").onclick = () => {
    const cls = Number(appState.filters.termClass);
    openModal(`Add Term to Class ${cls}`, `
      <form id="addTermForm" class="stack-form">
        <div class="field">
          <label for="termLabelInput">Term Label</label>
          <input id="termLabelInput" type="text" required placeholder="e.g. Term 1, Term 2, Full Syllabus">
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Create Term (Draft)</button>
        </div>
      </form>
    `);
    $("#addTermForm").onsubmit = async e => {
      e.preventDefault();
      try {
        await api("/api/terms", { method: "POST", body: { cls, label: $("#termLabelInput").value.trim() } });
        closeModal();
        await refreshAll();
        toast("Term added.", "ok");
      } catch (err) { toast(err.message, "err"); }
    };
  };

  $("#termsList").addEventListener("click", async e => {
    const editBtn = e.target.closest("[data-edit-term]");
    if (editBtn) {
      const term = appState.content.terms.find(t => t.id === editBtn.dataset.editTerm);
      if (!term) return;
      openModal(`Edit Term (${term.label})`, `
        <form id="editTermForm" class="stack-form">
          <div class="field">
            <label for="editTermLbl">Term Label</label>
            <input id="editTermLbl" type="text" value="${esc(term.label)}" required>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save</button>
          </div>
        </form>
      `);
      $("#editTermForm").onsubmit = async ev => {
        ev.preventDefault();
        try {
          await api(`/api/terms/${encodeURIComponent(term.id)}`, { method: "PUT", body: { label: $("#editTermLbl").value.trim() } });
          closeModal();
          await refreshAll();
          toast("Term updated.", "ok");
        } catch (err) { toast(err.message, "err"); }
      };
      return;
    }

    const moveBtn = e.target.closest("[data-move-term]");
    if (moveBtn) {
      const cls = Number(appState.filters.termClass);
      const terms = appState.content.terms.filter(t => Number(t.cls) === cls).sort(byOrder);
      const idx = terms.findIndex(t => t.id === moveBtn.dataset.moveTerm);
      const nextIdx = idx + Number(moveBtn.dataset.dir);
      if (idx < 0 || nextIdx < 0 || nextIdx >= terms.length) return;
      [terms[idx], terms[nextIdx]] = [terms[nextIdx], terms[idx]];
      await api("/api/terms/reorder", { method: "POST", body: { cls, orderedIds: terms.map(t => t.id) } });
      await refreshAll();
      toast("Terms reordered.", "ok");
      return;
    }

    const assignBtn = e.target.closest("[data-assign-term]");
    if (assignBtn) {
      const term = appState.content.terms.find(t => t.id === assignBtn.dataset.assignTerm);
      if (!term) return;
      const chapters = appState.content.chapters.filter(ch => Number(ch.cls) === Number(term.cls)).sort(byOrder);
      openModal(`Assign Chapters to ${term.label}`, `
        <form id="assignChForm" class="stack-form">
          <p class="muted-text" style="margin:0">Check the Class ${term.cls} chapters that belong to <strong>${esc(term.label)}</strong>:</p>
          <div class="stack-list">
            ${chapters.map(ch => `
              <label class="radio-opt">
                <input type="checkbox" value="${esc(ch.id)}" ${String(ch.termKey) === String(term.termKey) ? "checked" : ""}>
                <span>Ch ${ch.no}: ${esc(ch.title)} ${ch.termKey && String(ch.termKey) !== String(term.termKey) ? `(currently Term ${esc(ch.termKey)})` : ""}</span>
              </label>
            `).join("")}
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save Term Assignments</button>
          </div>
        </form>
      `);
      $("#assignChForm").onsubmit = async ev => {
        ev.preventDefault();
        const checked = new Set(Array.from($("#assignChForm").querySelectorAll("input[type=checkbox]:checked")).map(i => i.value));
        try {
          for (const ch of chapters) {
            const belongsHere = checked.has(ch.id);
            const wasHere = String(ch.termKey) === String(term.termKey);
            if (belongsHere && !wasHere) {
              await api(`/api/chapters/${encodeURIComponent(ch.id)}`, { method: "PUT", body: { termKey: term.termKey } });
            } else if (!belongsHere && wasHere) {
              await api(`/api/chapters/${encodeURIComponent(ch.id)}`, { method: "PUT", body: { termKey: null } });
            }
          }
          closeModal();
          await refreshAll();
          toast("Term assignments updated.", "ok");
        } catch (err) { toast(err.message, "err"); }
      };
      return;
    }

    const delBtn = e.target.closest("[data-del-term]");
    if (delBtn) {
      const term = appState.content.terms.find(t => t.id === delBtn.dataset.delTerm);
      if (!term) return;
      const ok = await confirmAction(`Delete ${term.label}?`, `Chapters in this term will become unassigned rather than deleted. Proceed?`);
      if (!ok) return;
      try {
        await api(`/api/terms/${encodeURIComponent(term.id)}`, { method: "DELETE" });
        await refreshAll();
        toast("Term removed.", "ok");
      } catch (err) { toast(err.message, "err"); }
    }
  });

  /* ---- 4. Chapter Management ---- */
  function populateTermFilter(selectEl, cls, selectedVal, allowAll = true) {
    const terms = appState.content.terms.filter(t => Number(t.cls) === Number(cls)).sort(byOrder);
    let html = allowAll ? `<option value="">All / Direct Chapters</option>` : `<option value="">Direct (No Term)</option>`;
    html += terms.map(t => `<option value="${esc(t.termKey)}" ${String(t.termKey) === String(selectedVal) ? "selected" : ""}>${esc(t.label)}</option>`).join("");
    selectEl.innerHTML = html;
  }

  function renderChaptersView() {
    populateClassOptions($("#chapterClassSelect"), appState.filters.chapterClass);
    const cls = Number($("#chapterClassSelect").value);
    appState.filters.chapterClass = cls;

    populateTermFilter($("#chapterTermSelect"), cls, appState.filters.chapterTerm, true);
    const termFilter = $("#chapterTermSelect").value;
    appState.filters.chapterTerm = termFilter;

    let chapters = appState.content.chapters.filter(ch => Number(ch.cls) === cls).sort(byOrder);
    if (termFilter !== "") {
      chapters = chapters.filter(ch => String(ch.termKey ?? "") === String(termFilter));
    }

    if (!chapters.length) {
      $("#chaptersTable").innerHTML = `<div class="empty-state">No chapters found for this selection.</div>`;
      return;
    }

    const termsMap = new Map(appState.content.terms.filter(t => Number(t.cls) === cls).map(t => [String(t.termKey), t.label]));

    $("#chaptersTable").innerHTML = `
      <table>
        <thead><tr><th>No</th><th>Chapter Title</th><th>Term</th><th>Videos (L/M/H)</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${chapters.map((ch, idx) => {
            const lc = (ch.levels?.low || []).length;
            const mc = (ch.levels?.medium || []).length;
            const hc = (ch.levels?.high || []).length;
            const tLabel = ch.termKey ? (termsMap.get(String(ch.termKey)) || String(ch.termKey)) : "Direct";
            return `
              <tr>
                <td><strong>${ch.no}</strong></td>
                <td>
                  <strong>${esc(ch.title)}</strong>
                  ${ch.desc ? `<div class="muted-text">${esc(ch.desc)}</div>` : ""}
                </td>
                <td>${esc(tLabel)}</td>
                <td><code>${lc} / ${mc} / ${hc}</code></td>
                <td>${statusTag(ch.status)}</td>
                <td>
                  <div class="row-actions">
                    <button type="button" class="btn btn-ghost btn-xs" data-move-ch="${esc(ch.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>↑</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-move-ch="${esc(ch.id)}" data-dir="1" ${idx === chapters.length - 1 ? "disabled" : ""}>↓</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-edit-ch="${esc(ch.id)}">Edit</button>
                    <button type="button" class="btn btn-danger btn-xs" data-del-ch="${esc(ch.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;
  }

  function renderLanguageComparison(langs) {
    const el = $("#chartLanguage");
    if (!el) return;
    const keys = [
      { key: "en", label: "English", cls: "bar-fill" },
      { key: "ta", label: "Tamil (தமிழ்)", cls: "bar-fill-gold" }
    ];
    if (langs && langs.unspecified && (langs.unspecified.clicks > 0 || langs.unspecified.playbackSessions > 0 || langs.unspecified.totalWatchSeconds > 0)) {
      keys.push({ key: "unspecified", label: "Unspecified", cls: "bar-fill-green" });
    }
    const maxSec = Math.max(1, ...keys.map(k => (langs && langs[k.key] && langs[k.key].totalWatchSeconds) || 0));
    el.innerHTML = `
      <div class="lang-cards">
        ${keys.map(k => {
          const d = (langs && langs[k.key]) || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${esc(k.label)}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${k.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Total Watch: <strong>${fmtHours(d.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(d.totalWatchSeconds)})</span><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  $("#chapterClassSelect").onchange = e => {
    appState.filters.chapterClass = Number(e.target.value);
    appState.filters.chapterTerm = "";
    renderChaptersView();
  };
  $("#chapterTermSelect").onchange = e => {
    appState.filters.chapterTerm = e.target.value;
    renderChaptersView();
  };

  function openChapterModal(existingCh) {
    const isEdit = Boolean(existingCh);
    const cls = isEdit ? existingCh.cls : Number(appState.filters.chapterClass);
    const terms = appState.content.terms.filter(t => Number(t.cls) === Number(cls)).sort(byOrder);
    const termOpts = `<option value="">Direct (No Term)</option>` + terms.map(t => `<option value="${esc(t.termKey)}" ${String(t.termKey) === String(isEdit ? existingCh.termKey : appState.filters.chapterTerm) ? "selected" : ""}>${esc(t.label)}</option>`).join("");
    const themeOpts = CARD_THEMES.map((th, i) => `<option value="${i}" ${(isEdit && existingCh.image === th.image && (!existingCh.topic || existingCh.topic === th.topic)) ? "selected" : ""}>${esc(th.label)}</option>`).join("");

    openModal(isEdit ? `Edit Chapter ${existingCh.no}` : `Add Chapter to Class ${cls}`, `
      <form id="chapterForm" class="stack-form">
        <div class="field">
          <label for="chTitleIn">Chapter Title</label>
          <input id="chTitleIn" type="text" required value="${esc(isEdit ? existingCh.title : "")}" placeholder="e.g. Set Language">
        </div>
        <div class="field-row">
          <div class="field">
            <label for="chTermIn">Assign Term</label>
            <select id="chTermIn" class="select-input">${termOpts}</select>
          </div>
          <div class="field">
            <label for="chThemeIn">Card Icon Theme</label>
            <select id="chThemeIn" class="select-input">${themeOpts}</select>
          </div>
        </div>
        <div class="field">
          <label for="chDescIn">Description (optional)</label>
          <textarea id="chDescIn" rows="2" placeholder="Brief chapter overview">${esc(isEdit ? existingCh.desc : "")}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Chapter" : "Create Chapter (Draft)"}</button>
        </div>
      </form>
    `);
    $("#chapterForm").onsubmit = async e => {
      e.preventDefault();
      const theme = CARD_THEMES[Number($("#chThemeIn").value)] || CARD_THEMES[0];
      const payload = {
        cls,
        title: $("#chTitleIn").value.trim(),
        termKey: $("#chTermIn").value || null,
        topic: theme.topic,
        image: theme.image,
        desc: $("#chDescIn").value.trim()
      };
      try {
        if (isEdit) {
          await api(`/api/chapters/${encodeURIComponent(existingCh.id)}`, { method: "PUT", body: payload });
          toast("Chapter updated.", "ok");
        } else {
          await api("/api/chapters", { method: "POST", body: payload });
          toast("Chapter created.", "ok");
        }
        closeModal();
        await refreshAll();
      } catch (err) { toast(err.message, "err"); }
    };
  }

  $("#addChapterBtn").onclick = () => openChapterModal(null);

  $("#chaptersTable").addEventListener("click", async e => {
    const editBtn = e.target.closest("[data-edit-ch]");
    if (editBtn) {
      const ch = appState.content.chapters.find(x => x.id === editBtn.dataset.editCh);
      if (ch) openChapterModal(ch);
      return;
    }

    const moveBtn = e.target.closest("[data-move-ch]");
    if (moveBtn) {
      const cls = Number(appState.filters.chapterClass);
      const tf = appState.filters.chapterTerm;
      let list = appState.content.chapters.filter(c => Number(c.cls) === cls).sort(byOrder);
      if (tf !== "") list = list.filter(c => String(c.termKey ?? "") === String(tf));
      const idx = list.findIndex(c => c.id === moveBtn.dataset.moveCh);
      const nextIdx = idx + Number(moveBtn.dataset.dir);
      if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;
      [list[idx], list[nextIdx]] = [list[nextIdx], list[idx]];
      await api("/api/chapters/reorder", { method: "POST", body: { orderedIds: list.map(x => x.id) } });
      await refreshAll();
      toast("Chapters reordered.", "ok");
      return;
    }

    const delBtn = e.target.closest("[data-del-ch]");
    if (delBtn) {
      const ch = appState.content.chapters.find(x => x.id === delBtn.dataset.delCh);
      if (!ch) return;
      const ok = await confirmAction(`Delete Chapter "${ch.title}"?`, `Any videos inside this chapter will also be removed from content.json. Continue?`);
      if (!ok) return;
      try {
        await api(`/api/chapters/${encodeURIComponent(ch.id)}`, { method: "DELETE" });
        await refreshAll();
        toast("Chapter deleted.", "ok");
      } catch (err) { toast(err.message, "err"); }
    }
  });

  /* ---- 5. Video Management ---- */
  function isLegacyBlobUrl(url) {
    return /\.blob\.vercel-storage\.com\//i.test(String(url || ""));
  }

  function classifyVideoStorage(v) {
    const up = appState.uploadStates && appState.uploadStates[v.id];
    if (up && up.state === "uploading") {
      return { key: "uploading", label: `Uploading${Number.isFinite(up.pct) ? ` ${up.pct}%` : "…"}`, cls: "tag-storage-uploading" };
    }
    if (up && up.state === "failed") {
      return { key: "failed", label: "Upload Failed", cls: "tag-storage-failed" };
    }
    if (v.pendingReplacement && v.pendingReplacement.targetRelPath) {
      return { key: "pending", label: "Replacement Pending", cls: "tag-storage-pending" };
    }
    if (isLegacyBlobUrl(v.url) || v.storage === "blob") {
      return { key: "blob", label: "Legacy Blob", cls: "tag-storage-blob" };
    }
    if (v.storage === "external" || /^https?:\/\//i.test(String(v.url || ""))) {
      return { key: "external", label: "External URL", cls: "tag-info" };
    }
    return { key: "github", label: "GitHub", cls: "tag-storage-github" };
  }

  function getLegacyBlobVideosList() {
    const data = appState.content || { chapters: [] };
    const out = [];
    for (const ch of (data.chapters || [])) {
      for (const lv of ["low", "medium", "high"]) {
        const list = (ch.levels && ch.levels[lv]) || [];
        for (const v of list) {
          if (v && (isLegacyBlobUrl(v.url) || v.storage === "blob")) {
            out.push({ chapter: ch, level: lv, video: v });
          }
        }
      }
    }
    return out;
  }

  function getMigrationSummaryData() {
    if (appState.stats && appState.stats.migration) {
      return appState.stats.migration;
    }
    let migratedCount = 0;
    let remainingBlobCount = 0;
    let pendingReplacementCount = 0;
    let githubVideoCount = 0;
    for (const ch of ((appState.content && appState.content.chapters) || [])) {
      for (const lv of ["low", "medium", "high"]) {
        for (const v of ((ch.levels && ch.levels[lv]) || [])) {
          if (!v) continue;
          if (isLegacyBlobUrl(v.url)) {
            remainingBlobCount += 1;
            if (v.pendingReplacement) pendingReplacementCount += 1;
          } else {
            if (!/^https?:\/\//i.test(String(v.url || ""))) githubVideoCount += 1;
            const historicalC6 = Number(ch.cls) === 6 && /^vid-/.test(String(v.id || "")) && /^src\/Videos\/Class_6\/Term_/i.test(String(v.url || ""));
            if (v.migratedFromBlob === true || historicalC6) migratedCount += 1;
          }
        }
      }
    }
    const originalBlobCount = migratedCount + remainingBlobCount;
    const completionPct = originalBlobCount > 0 ? Number(((migratedCount / originalBlobCount) * 100).toFixed(2)) : 100;
    return { originalBlobCount, migratedCount, remainingBlobCount, pendingReplacementCount, githubVideoCount, completionPct };
  }

  function renderMigrationSummary() {
    const panel = $("#migrationSummaryPanel");
    if (!panel || !appState.content) return;
    const m = getMigrationSummaryData();
    const caps = appState.capabilities || {};
    const pct = Math.max(0, Math.min(100, Number(m.completionPct || 0)));
    const stagingNote = (caps.isVercel && !caps.stagingRepoConfigured)
      ? `<div class="alert-box alert-danger" style="margin-top:10px"><strong>Action Required on Vercel:</strong> Set <code>GITHUB_STAGING_REPO</code> (a separate private GitHub repository) in Vercel Admin environment variables to enable browser chunked uploads.</div>`
      : "";
    panel.innerHTML = `
      <div class="migration-banner-head">
        <div>
          <strong>GitHub Video Migration Progress</strong>
          <div class="muted-text" style="margin-top:2px">
            Original Blob videos: <strong>${esc(m.originalBlobCount)}</strong> ·
            Migrated to GitHub: <strong>${esc(m.migratedCount)}</strong> ·
            Remaining legacy Blob: <strong>${esc(m.remainingBlobCount)}</strong>
            ${m.pendingReplacementCount > 0 ? ` · <span class="tag tag-storage-pending">${esc(m.pendingReplacementCount)} Staged for Publish</span>` : ""} ·
            Completion: <strong>${esc(pct.toFixed(2))}%</strong>
          </div>
        </div>
        <div class="row-actions">
          ${m.remainingBlobCount > 0 ? `<button type="button" class="btn btn-primary btn-sm" id="toggleBatchReplaceBtn">${appState.batchReplace.open ? "Hide Batch Replacement Queue" : `Batch Replace ${m.remainingBlobCount} Legacy Videos`}</button>` : `<span class="tag tag-storage-github">All Videos on GitHub ✓</span>`}
        </div>
      </div>
      <div class="migration-bar-track" aria-label="Migration completion">
        <div class="migration-bar-fill" style="width:${pct}%"></div>
      </div>
      ${stagingNote}
    `;
    const btn = $("#toggleBatchReplaceBtn");
    if (btn) {
      btn.onclick = () => {
        appState.batchReplace.open = !appState.batchReplace.open;
        renderBatchReplacePanel();
        renderMigrationSummary();
        if (appState.batchReplace.open) {
          const bp = $("#batchReplacePanel");
          if (bp) bp.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      };
    }
  }

  function syncReplaceContextBanner(videoId) {
    const box = $("#replaceContextInfo");
    if (!box) return;
    if (!videoId || !appState.content) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    let found = null;
    for (const ch of (appState.content.chapters || [])) {
      for (const lv of ["low", "medium", "high"]) {
        const v = ((ch.levels && ch.levels[lv]) || []).find(x => x.id === videoId);
        if (v) { found = { ch, lv, v }; break; }
      }
      if (found) break;
    }
    if (!found) {
      box.hidden = true;
      return;
    }
    const lvLbl = found.lv === "low" ? "Easy Level" : found.lv === "medium" ? "Medium Level" : "High Level";
    const langLbl = found.v.language === "ta" ? "தமிழ் (Tamil)" : "English";
    const termLbl = found.ch.termKey && found.ch.termKey !== "full" && ![8, 9].includes(Number(found.ch.cls))
      ? `Term ${found.ch.termKey}`
      : "Full Syllabus";
    box.hidden = false;
    box.innerHTML = `
      <strong>Replacing Video File (Preserving Metadata &amp; Analytics ID)</strong>
      <div style="margin-top:4px;font-size:.86rem">
        <strong>Title:</strong> ${esc(found.v.title)} ·
        <strong>Class ${esc(found.ch.cls)}</strong> · ${esc(termLbl)} ·
        Ch ${esc(found.ch.no)}: ${esc(found.ch.title)} ·
        ${esc(lvLbl)} · <strong>${esc(langLbl)}</strong>
      </div>
      <div class="muted-text" style="margin-top:2px;font-size:.8rem">ID: <code>${esc(found.v.id)}</code> · Existing order, title, language &amp; analytics history remain intact.</div>
    `;
  }

  function renderVideosView() {
    renderMigrationSummary();
    populateClassOptions($("#videoClassSelect"), appState.filters.videoClass);
    const cls = Number($("#videoClassSelect").value);
    appState.filters.videoClass = cls;

    populateTermFilter($("#videoTermSelect"), cls, appState.filters.videoTerm, true);
    const termFilter = $("#videoTermSelect").value;
    appState.filters.videoTerm = termFilter;

    let chapters = appState.content.chapters.filter(ch => Number(ch.cls) === cls).sort(byOrder);
    if (termFilter !== "") {
      chapters = chapters.filter(ch => String(ch.termKey ?? "") === String(termFilter));
    }

    const chSelect = $("#videoChapterSelect");
    chSelect.innerHTML = chapters.length
      ? chapters.map(ch => `<option value="${esc(ch.id)}" ${ch.id === appState.filters.videoChapterId ? "selected" : ""}>Ch ${ch.no}: ${esc(ch.title)}</option>`).join("")
      : `<option value="">No chapters available</option>`;

    const selectedCh = chapters.find(ch => ch.id === chSelect.value) || chapters[0] || null;
    appState.filters.videoChapterId = selectedCh ? selectedCh.id : "";

    document.querySelectorAll("#videoLevelTabs .level-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.level === appState.filters.videoLevel);
    });

    const lv = appState.filters.videoLevel;
    const lvLabel = lv === "low" ? "Easy Level" : lv === "medium" ? "Medium Level" : "High Level";
    const lvFolder = lv === "low" ? "Low" : lv === "medium" ? "Medium" : "High";
    $("#videoListHeading").textContent = selectedCh ? `${lvLabel} Videos · Ch ${selectedCh.no}: ${selectedCh.title}` : "Select a chapter";

    if (selectedCh) {
      const hasTerm = selectedCh.termKey && selectedCh.termKey !== "full" && ![8, 9].includes(Number(selectedCh.cls));
      const termSeg = hasTerm ? `Term_${selectedCh.termKey}/` : "";
      const langSel = ($("#videoLangInput") && $("#videoLangInput").value === "ta") ? "ta" : "en";
      $("#videoFolderHint").textContent = `src/Videos/Class_${selectedCh.cls}/${termSeg}Chapter_${selectedCh.no}/${lvFolder}/${langSel}/`;
    } else {
      $("#videoFolderHint").textContent = "";
    }

    const fileLabel = $("#videoFileLabel");
    if (fileLabel) {
      fileLabel.textContent = shouldUseChunkedGithubUpload()
        ? "Select Video File (.mp4, .webm, .mov, .m4v — direct chunked GitHub storage, max 95 MB, warn > 50 MB)"
        : `Select Video File (.mp4, .webm, .mov, .m4v — up to ${formatBytes(getVideoUploadMaxBytes())} via Private Cloud Storage)`;
    }

    const storageFilterSel = $("#videoStorageFilter");
    if (storageFilterSel) storageFilterSel.value = appState.filters.videoStorage || "all";

    const allLevelVideos = selectedCh ? ((selectedCh.levels && selectedCh.levels[lv]) || []).slice().sort(byOrder) : [];
    const enCount = allLevelVideos.filter(v => (v.language || "en") !== "ta").length;
    const taCount = allLevelVideos.filter(v => v.language === "ta").length;
    const langFilter = appState.filters.videoLanguage || "all";

    const langTabWrap = $("#videoLangFilterTabs");
    if (langTabWrap) {
      langTabWrap.querySelectorAll(".lang-filter-tab").forEach(btn => {
        const key = btn.dataset.vidLang;
        btn.classList.toggle("active", key === langFilter);
        if (key === "all") btn.textContent = `All (${allLevelVideos.length})`;
        else if (key === "en") btn.textContent = `English (${enCount})`;
        else if (key === "ta") btn.textContent = `தமிழ் (${taCount})`;
      });
    }

    let videos = langFilter === "all"
      ? allLevelVideos
      : allLevelVideos.filter(v => ((v.language === "ta") ? "ta" : "en") === langFilter);

    const stFilter = appState.filters.videoStorage || "all";
    if (stFilter === "blob") {
      videos = videos.filter(v => isLegacyBlobUrl(v.url) || v.storage === "blob");
    } else if (stFilter === "github") {
      videos = videos.filter(v => !isLegacyBlobUrl(v.url) && v.storage !== "blob" && v.storage !== "external");
    }

    if (!videos.length) {
      const emptyLangNote = langFilter === "en" ? "English " : langFilter === "ta" ? "Tamil (தமிழ்) " : "";
      const emptyStNote = stFilter === "blob" ? "Legacy Blob " : stFilter === "github" ? "GitHub " : "";
      $("#videoItemsList").innerHTML = `<div class="empty-state">No ${emptyStNote}${emptyLangNote}${esc(lvLabel)} videos found for this filter.</div>`;
    } else {
      $("#videoItemsList").innerHTML = videos.map((v, idx) => {
        const isTa = v.language === "ta";
        const langBadge = `<span class="tag ${isTa ? "tag-lang-ta" : "tag-lang-en"}">${isTa ? "தமிழ்" : "English"}</span>`;
        const stInfo = classifyVideoStorage(v);
        const pendingNote = v.pendingReplacement && v.pendingReplacement.targetRelPath
          ? ` <span class="muted-text">→ Staged GitHub: <code>${esc(v.pendingReplacement.targetRelPath)}</code> (${formatBytes(v.pendingReplacement.sizeBytes || 0)})</span>`
          : "";
        const pvUrl = (v.pendingReplacement && v.pendingReplacement.targetRelPath) ? v.pendingReplacement.targetRelPath : v.url;
        const pvSize = (v.pendingReplacement && v.pendingReplacement.sizeBytes) ? v.pendingReplacement.sizeBytes : (v.sizeBytes || 0);
        const isStaged = Boolean(v.pendingReplacement || v.stagedMedia);
        return `
        <div class="item-card">
          <div class="item-card-main">
            <strong>${idx + 1}. ${esc(v.title)} ${langBadge} ${statusTag(v.status)} <span class="tag ${esc(stInfo.cls)}">${esc(stInfo.label)}</span></strong>
            <div class="item-card-meta">${esc(v.url)}${v.sizeBytes ? ` (${formatBytes(v.sizeBytes)})` : ""}${pendingNote}</div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-preview-kind="video" data-preview-id="${esc(v.id)}" data-preview-size="${esc(pvSize)}" data-preview-status="${esc(v.status || "published")}" data-preview-staged="${isStaged ? "1" : ""}" data-preview-url="${esc(pvUrl)}" data-preview-title="${esc(v.title)}">Preview</button>
            <button type="button" class="btn btn-ghost btn-xs" data-edit-video="${esc(v.id)}">Edit</button>
            <button type="button" class="btn btn-ghost btn-xs" data-replace-video="${esc(v.id)}">Replace Video File</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-video="${esc(v.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-video="${esc(v.id)}" data-dir="1" ${idx === videos.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-video="${esc(v.id)}">Delete</button>
          </div>
        </div>
      `;
      }).join("");
    }

    syncReplaceContextBanner($("#replaceVideoId") ? $("#replaceVideoId").value : "");
    renderChapterManualsSection(selectedCh, lv, lvLabel);
    renderBatchReplacePanel();
  }

  $("#videoClassSelect").onchange = e => {
    appState.filters.videoClass = Number(e.target.value);
    appState.filters.videoTerm = "";
    appState.filters.videoChapterId = "";
    resetChManualFormMode();
    renderVideosView();
  };
  $("#videoTermSelect").onchange = e => {
    appState.filters.videoTerm = e.target.value;
    appState.filters.videoChapterId = "";
    resetChManualFormMode();
    renderVideosView();
  };
  $("#videoChapterSelect").onchange = e => {
    appState.filters.videoChapterId = e.target.value;
    resetChManualFormMode();
    renderVideosView();
  };
  $("#videoLevelTabs").addEventListener("click", e => {
    const tab = e.target.closest(".level-tab");
    if (!tab) return;
    appState.filters.videoLevel = tab.dataset.level;
    resetVideoReplaceMode();
    resetChManualFormMode();
    renderVideosView();
  });
  const vidLangTabs = $("#videoLangFilterTabs");
  if (vidLangTabs) {
    vidLangTabs.addEventListener("click", e => {
      const btn = e.target.closest("[data-vid-lang]");
      if (!btn) return;
      appState.filters.videoLanguage = btn.dataset.vidLang || "all";
      renderVideosView();
    });
  }

  function syncVideoSourceMode() {
    const mode = document.querySelector('input[name="videoSourceMode"]:checked')?.value || "file";
    $("#videoFileWrap").hidden = mode !== "file";
    $("#videoExternalWrap").hidden = mode !== "external";
  }
  document.querySelectorAll('input[name="videoSourceMode"]').forEach(r => r.onchange = syncVideoSourceMode);

  const vidStorageFilter = $("#videoStorageFilter");
  if (vidStorageFilter) {
    vidStorageFilter.onchange = e => {
      appState.filters.videoStorage = e.target.value || "all";
      renderVideosView();
    };
  }
  const vidLangInput = $("#videoLangInput");
  if (vidLangInput) {
    vidLangInput.onchange = () => renderVideosView();
  }

  function renderBatchReplacePanel() {
    const panel = $("#batchReplacePanel");
    if (!panel) return;
    if (!appState.batchReplace.open) {
      panel.hidden = true;
      return;
    }
    const items = getLegacyBlobVideosList();
    if (!items.length) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const filesMap = appState.batchReplace.files || {};
    const statusMap = appState.batchReplace.rowStatus || {};
    const selectedEntries = items.filter(({ video }) => Boolean(filesMap[video.id]));
    const pendingCount = items.filter(({ video }) => Boolean(video.pendingReplacement)).length;
    const doneCount = Object.values(statusMap).filter(s => s && s.state === "done").length;
    const failedCount = Object.values(statusMap).filter(s => s && s.state === "failed").length;

    panel.innerHTML = `
      <div class="panel-head" style="margin-bottom:10px">
        <div>
          <h4>Batch Replace Legacy Blob Videos (${esc(items.length)} remaining)</h4>
          <p class="muted-text">Attach original MP4 files beside multiple Blob videos, upload them reliably in 2 MiB verified chunks, preview any staged file, then click Publish once.</p>
        </div>
        <div class="row-actions">
          ${pendingCount > 0 ? `<button type="button" class="btn btn-primary btn-sm" id="batchGoPublishBtn">Publish ${esc(pendingCount)} Staged Replacement${pendingCount === 1 ? "" : "s"} →</button>` : ""}
        </div>
      </div>
      <div class="stack-list">
        ${items.map(({ chapter, level, video }) => {
          const stInfo = classifyVideoStorage(video);
          const f = filesMap[video.id];
          const rs = statusMap[video.id] || {};
          const warnBytes = Number((appState.capabilities && appState.capabilities.githubWarnLimitBytes) || GITHUB_WARN_LIMIT);
          const hardBytes = Number((appState.capabilities && appState.capabilities.githubHardLimitBytes) || GITHUB_SAFE_LIMIT);
          const sizeFlag = f
            ? (f.size > hardBytes
              ? `<span class="tag tag-storage-failed">Exceeds 95 MB limit (${formatBytes(f.size)})</span>`
              : f.size > warnBytes
                ? `<span class="tag tag-storage-pending">Large file warning (${formatBytes(f.size)})</span>`
                : `<span class="tag tag-info">${formatBytes(f.size)}</span>`)
            : "";
          const progHtml = rs.state === "uploading"
            ? `<div class="progress-wrap" style="margin-top:6px"><div class="progress-track"><div class="progress-fill" style="width:${Number(rs.pct || 0)}%"></div></div><span class="muted-text">${Number(rs.pct || 0)}%</span></div>`
            : rs.state === "failed"
              ? `<div class="muted-text" style="color:var(--danger);margin-top:4px">${esc(rs.error || "Upload failed")}</div>`
              : "";
          return `
            <div class="batch-row">
              <div class="batch-row-info">
                <strong>${esc(video.title)} <span class="tag ${video.language === "ta" ? "tag-lang-ta" : "tag-lang-en"}">${video.language === "ta" ? "தமிழ்" : "English"}</span> <span class="tag ${esc(stInfo.cls)}">${esc(stInfo.label)}</span></strong>
                <div class="item-card-meta">Class ${esc(chapter.cls)}${chapter.termKey && chapter.termKey !== "full" && ![8, 9].includes(Number(chapter.cls)) ? ` · Term ${esc(chapter.termKey)}` : ""} · Ch ${esc(chapter.no)}: ${esc(chapter.title)} · ${esc(level.toUpperCase())} ${sizeFlag}</div>
                ${video.pendingReplacement ? `<div class="item-card-meta">Staged path: <code>${esc(video.pendingReplacement.targetRelPath)}</code> (${formatBytes(video.pendingReplacement.sizeBytes || 0)})</div>` : ""}
                ${progHtml}
              </div>
              <div class="batch-row-controls">
                <input type="file" accept=".mp4,.webm,.mov,.m4v,video/*" class="batch-file-input" data-batch-file="${esc(video.id)}" ${appState.batchReplace.running ? "disabled" : ""}>
                ${video.pendingReplacement ? `<button type="button" class="btn btn-ghost btn-xs" data-preview-kind="video" data-preview-id="${esc(video.id)}" data-preview-staged="1" data-preview-size="${esc(video.pendingReplacement.sizeBytes || 0)}" data-preview-url="${esc(video.pendingReplacement.targetRelPath)}" data-preview-title="${esc(video.title)}">Preview</button>` : ""}
                ${rs.state === "failed" ? `<button type="button" class="btn btn-ghost btn-xs" data-batch-retry="${esc(video.id)}">Retry</button>` : ""}
              </div>
            </div>
          `;
        }).join("")}
      </div>
      <div class="form-actions" style="margin-top:12px;justify-content:space-between;align-items:center;flex-wrap:wrap">
        <div class="muted-text" id="batchOverallStatus">
          Selected: <strong>${esc(selectedEntries.length)}</strong> · Completed: <strong>${esc(doneCount)}</strong> · Failed: <strong>${esc(failedCount)}</strong> · Pending Publish: <strong>${esc(pendingCount)}</strong>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="batchCancelBtn" ${appState.batchReplace.running ? "" : "hidden"}>Cancel Queue</button>
          <button type="button" class="btn btn-primary" id="batchRunBtn" ${appState.batchReplace.running || !selectedEntries.length ? "disabled" : ""}>${appState.batchReplace.running ? "Uploading Batch…" : `Upload ${selectedEntries.length} Selected File${selectedEntries.length === 1 ? "" : "s"}`}</button>
        </div>
      </div>
    `;

    panel.querySelectorAll("[data-batch-file]").forEach(inp => {
      inp.onchange = ev => {
        const vid = inp.dataset.batchFile;
        const file = ev.target.files && ev.target.files[0];
        if (!file) {
          delete appState.batchReplace.files[vid];
        } else {
          appState.batchReplace.files[vid] = file;
          delete appState.batchReplace.rowStatus[vid];
        }
        renderBatchReplacePanel();
      };
    });

    panel.querySelectorAll("[data-batch-retry]").forEach(btn => {
      btn.onclick = () => runBatchReplaceQueue([btn.dataset.batchRetry]);
    });

    const runBtn = $("#batchRunBtn");
    if (runBtn) runBtn.onclick = () => runBatchReplaceQueue();
    const cancelBtn = $("#batchCancelBtn");
    if (cancelBtn) cancelBtn.onclick = () => {
      appState.batchReplace.cancelled = true;
      if (appState.batchReplace.activeController) appState.batchReplace.activeController.cancel();
    };
    const goPub = $("#batchGoPublishBtn");
    if (goPub) goPub.onclick = () => switchView("publish");
  }

  async function runBatchReplaceQueue(onlyIds = null) {
    if (appState.batchReplace.running) return;
    const allBlob = getLegacyBlobVideosList();
    const queue = allBlob.filter(({ video }) => {
      if (!appState.batchReplace.files[video.id]) return false;
      if (onlyIds && !onlyIds.includes(video.id)) return false;
      return true;
    });
    if (!queue.length) return toast("Select at least one MP4 replacement file first.", "err");

    appState.batchReplace.running = true;
    appState.batchReplace.cancelled = false;
    const hardBytes = Number((appState.capabilities && appState.capabilities.githubHardLimitBytes) || GITHUB_SAFE_LIMIT);

    for (let idx = 0; idx < queue.length; idx++) {
      if (appState.batchReplace.cancelled) break;
      const { chapter, level, video } = queue[idx];
      const file = appState.batchReplace.files[video.id];
      if (!file || file.size > hardBytes) {
        appState.batchReplace.rowStatus[video.id] = { state: "failed", error: "File exceeds GitHub 95 MB limit or missing." };
        renderBatchReplacePanel();
        continue;
      }

      const controller = createUploadCancelController();
      appState.batchReplace.activeController = controller;
      appState.batchReplace.rowStatus[video.id] = { state: "uploading", pct: 0 };
      appState.uploadStates[video.id] = { state: "uploading", pct: 0 };
      renderBatchReplacePanel();

      try {
        await uploadChunkedToGithub("video", file, {
          cls: chapter.cls,
          termKey: chapter.termKey,
          chapterId: chapter.id,
          level,
          language: video.language === "ta" ? "ta" : "en",
          title: video.title,
          replaceVideoId: video.id
        }, {
          controller,
          onProgress: pct => {
            appState.batchReplace.rowStatus[video.id] = { state: "uploading", pct };
            appState.uploadStates[video.id] = { state: "uploading", pct };
            renderBatchReplacePanel();
          }
        });
        delete appState.batchReplace.files[video.id];
        delete appState.uploadStates[video.id];
        appState.batchReplace.rowStatus[video.id] = { state: "done", pct: 100 };
      } catch (err) {
        const msg = classifyMediaError(err, err.message, "video");
        appState.batchReplace.rowStatus[video.id] = { state: "failed", error: msg };
        appState.uploadStates[video.id] = { state: "failed", error: msg };
        if (err.code === "session_expired" || err.status === 401) break;
      }
      renderBatchReplacePanel();
    }

    appState.batchReplace.running = false;
    appState.batchReplace.activeController = null;
    await refreshAll();
    const failed = Object.values(appState.batchReplace.rowStatus).filter(s => s && s.state === "failed").length;
    toast(failed ? `Batch upload finished with ${failed} error(s). You can retry failed rows.` : "Batch replacement files staged for publish!", failed ? "err" : "ok");
  }

  function shouldUseChunkedGithubUpload() {
    const caps = appState.capabilities || {};
    if (caps.chunkedGithubUpload) return true;
    if (caps.isVercel && caps.directBlobUpload) return false;
    return true;
  }

  async function computeFileSha256Hex(file) {
    try {
      if (!globalThis.crypto || !globalThis.crypto.subtle || !file || typeof file.arrayBuffer !== "function") return "";
      const buf = await file.arrayBuffer();
      const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
    } catch {
      return "";
    }
  }

  function sendBinaryChunkXhr(url, chunkBlob, headers, onChunkProgress, controller) {
    return new Promise((resolve, reject) => {
      if (controller && controller.cancelled) {
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        return reject(err);
      }
      const xhr = new XMLHttpRequest();
      const abortFn = () => { try { xhr.abort(); } catch {} };
      if (controller) controller.addAbort(abortFn);
      xhr.open("POST", url);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-Requested-With", "MEDHA-Admin");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      Object.entries(headers || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null) xhr.setRequestHeader(k, String(v));
      });
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onChunkProgress) onChunkProgress(e.loaded);
      };
      xhr.onload = () => {
        if (controller) controller.removeAbort(abortFn);
        const parsed = parseXhrJsonSafe(xhr.responseText);
        if (xhr.status === 401) {
          showAuthGate(false, true, "Your session has expired. Please log in again.");
          const err = new Error("Your session has expired. Please log in again.");
          err.status = 401;
          err.code = "session_expired";
          return reject(err);
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
        else {
          const err = new Error(parsed.error || `Chunk upload failed (${xhr.status})`);
          err.status = xhr.status;
          reject(err);
        }
      };
      xhr.onerror = () => {
        if (controller) controller.removeAbort(abortFn);
        const err = new Error("Network error during chunk upload.");
        err.retryable = true;
        reject(err);
      };
      xhr.onabort = () => {
        if (controller) controller.removeAbort(abortFn);
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        reject(err);
      };
      xhr.send(chunkBlob);
    });
  }

  async function uploadChunkedToGithub(kind, file, meta = {}, { controller = null, onProgress = null } = {}) {
    if (onProgress) onProgress(0, { loadedBytes: 0, totalBytes: file.size, status: "Computing SHA-256 verification checksum…" });
    const sha256 = await computeFileSha256Hex(file);
    if (controller && controller.cancelled) {
      const err = new Error("Upload cancelled.");
      err.code = "upload_cancelled";
      throw err;
    }

    const defaultChunkSize = Number((appState.capabilities && appState.capabilities.chunkSizeBytes) || (2 * 1024 * 1024));
    const initRes = await api("/api/media/upload/init", {
      method: "POST",
      body: {
        kind,
        cls: meta.cls,
        termKey: meta.termKey ?? null,
        chapterId: meta.chapterId || "",
        level: meta.level || "low",
        language: meta.language || "en",
        title: meta.title || "",
        description: meta.description || "",
        fileName: file.name,
        totalSize: file.size,
        chunkSize: defaultChunkSize,
        sha256,
        replaceVideoId: meta.replaceVideoId || "",
        replaceManualId: meta.replaceManualId || ""
      }
    });

    const uploadId = initRes.uploadId;
    const chunkSize = Number(initRes.chunkSize || defaultChunkSize);
    const totalChunks = Number(initRes.totalChunks || Math.max(1, Math.ceil(file.size / chunkSize)));
    const doneSet = new Set(Array.isArray(initRes.existingChunks) ? initRes.existingChunks.map(Number) : []);

    let baseLoaded = 0;
    for (const idx of doneSet) {
      const s = idx * chunkSize;
      const e = Math.min(file.size, s + chunkSize);
      baseLoaded += Math.max(0, e - s);
    }

    if (onProgress) {
      const pct0 = file.size > 0 ? Math.min(97, Math.round((baseLoaded / file.size) * 97)) : 0;
      onProgress(pct0, {
        loadedBytes: baseLoaded,
        totalBytes: file.size,
        status: initRes.resumed && doneSet.size > 0
          ? `Resuming upload (${doneSet.size}/${totalChunks} chunks verified)…`
          : `Uploading chunk 1 of ${totalChunks} to GitHub staging…`
      });
    }

    for (let idx = 0; idx < totalChunks; idx++) {
      if (controller && controller.cancelled) {
        api(`/api/media/upload/${encodeURIComponent(uploadId)}`, { method: "DELETE" }).catch(() => {});
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        throw err;
      }
      if (doneSet.has(idx)) continue;

      const start = idx * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const slice = file.slice(start, end);
      const chunkSha256 = await computeFileSha256Hex(slice);

      let attempt = 0;
      while (true) {
        try {
          await sendBinaryChunkXhr("/api/media/upload/chunk", slice, {
            "X-Upload-Id": uploadId,
            "X-Chunk-Index": String(idx),
            "X-Chunk-Sha256": chunkSha256
          }, loadedInChunk => {
            if (onProgress) {
              const cum = Math.min(file.size, baseLoaded + loadedInChunk);
              const pct = file.size > 0 ? Math.min(97, Math.round((cum / file.size) * 97)) : 50;
              onProgress(pct, {
                loadedBytes: cum,
                totalBytes: file.size,
                status: `Uploading chunk ${idx + 1} of ${totalChunks}…`
              });
            }
          }, controller);
          break;
        } catch (err) {
          if (err.code === "upload_cancelled") {
            api(`/api/media/upload/${encodeURIComponent(uploadId)}`, { method: "DELETE" }).catch(() => {});
            throw err;
          }
          if (err.code === "session_expired" || err.status === 401) throw err;
          attempt += 1;
          if (attempt > 2 || (err.status && err.status >= 400 && err.status < 500)) throw err;
          await new Promise(r => setTimeout(r, 450 * attempt));
        }
      }

      doneSet.add(idx);
      baseLoaded = Math.min(file.size, baseLoaded + (end - start));
    }

    if (onProgress) {
      onProgress(98, {
        loadedBytes: file.size,
        totalBytes: file.size,
        status: "Verifying SHA-256 & assembling file in GitHub staging…"
      });
    }
    const finRes = await api("/api/media/upload/finalize", {
      method: "POST",
      body: { uploadId }
    });
    if (onProgress) {
      onProgress(100, { loadedBytes: file.size, totalBytes: file.size, status: "Verified & staged for Publish." });
    }
    return finRes;
  }

  function getVideoUploadMaxBytes() {
    if (!shouldUseChunkedGithubUpload() && appState.capabilities && appState.capabilities.isVercel) {
      return Number(appState.capabilities.blobMaxBytes || (250 * 1024 * 1024));
    }
    return Number((appState.capabilities && appState.capabilities.githubHardLimitBytes) || GITHUB_SAFE_LIMIT);
  }

  function uploadWithProgress(url, file, headers, onProgress, controller = null) {
    return new Promise((resolve, reject) => {
      if (controller && controller.cancelled) {
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        return reject(err);
      }
      const xhr = new XMLHttpRequest();
      const abortFn = () => { try { xhr.abort(); } catch {} };
      if (controller) controller.addAbort(abortFn);
      xhr.open("POST", url);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-Requested-With", "MEDHA-Admin");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      if (file && file.size !== undefined) xhr.setRequestHeader("X-Declared-Size", String(file.size));
      Object.entries(headers || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null) xhr.setRequestHeader(k, String(v));
      });
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100), {
            loadedBytes: e.loaded,
            totalBytes: e.total,
            status: "Uploading file…"
          });
        }
      };
      xhr.onload = () => {
        if (controller) controller.removeAbort(abortFn);
        const parsed = parseXhrJsonSafe(xhr.responseText);
        if (xhr.status === 401) {
          showAuthGate(false, true, "Your session has expired. Please log in again.");
          const err = new Error("Your session has expired. Please log in again.");
          err.status = 401;
          err.code = "session_expired";
          return reject(err);
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
        else reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => {
        if (controller) controller.removeAbort(abortFn);
        reject(new Error("Network error during upload."));
      };
      xhr.onabort = () => {
        if (controller) controller.removeAbort(abortFn);
        const err = new Error("Upload cancelled.");
        err.code = "upload_cancelled";
        reject(err);
      };
      xhr.send(file);
    });
  }

  let activeVideoUploadController = null;
  let videoUploadInFlight = false;
  let activeManualUploadController = null;
  let manualUploadInFlight = false;

  function hasBrowserPlayableContainerHeader(buf, name) {
    if (!buf || buf.length < 4) return false;
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".webm")) {
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    }
    let ascii = "";
    for (let i = 0; i < Math.min(buf.length, 32); i++) ascii += String.fromCharCode(buf[i]);
    return /(ftyp|moov|mdat|free|wide|skip|pnot)/.test(ascii);
  }

  async function inspectVideoFileReadability(file) {
    if (!file || !file.size) {
      return { validContainer: false, codecWarning: "Selected video file is empty (0 bytes)." };
    }
    let validContainer = true;
    if (typeof file.slice === "function" && typeof file.slice(0, 32).arrayBuffer === "function") {
      try {
        const ab = await file.slice(0, 32).arrayBuffer();
        validContainer = hasBrowserPlayableContainerHeader(new Uint8Array(ab), file.name);
      } catch {}
    }
    if (!validContainer) {
      return {
        validContainer: false,
        codecWarning: "This file does not appear to be a valid MP4 (H.264/AAC) or WebM video container."
      };
    }
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function" || typeof document.createElement !== "function" || (typeof Blob !== "undefined" && !(file instanceof Blob))) {
      return { validContainer: true, codecWarning: "" };
    }
    return await new Promise(resolve => {
      const probe = document.createElement("video");
      if (!probe || typeof probe.addEventListener !== "function") {
        return resolve({ validContainer: true, codecWarning: "" });
      }
      let objUrl = "";
      try {
        objUrl = URL.createObjectURL(file);
      } catch {
        return resolve({ validContainer: true, codecWarning: "" });
      }
      let settled = false;
      const done = res => {
        if (settled) return;
        settled = true;
        try { URL.revokeObjectURL(objUrl); } catch {}
        try { probe.removeAttribute("src"); if (typeof probe.load === "function") probe.load(); } catch {}
        resolve(res);
      };
      const timer = setTimeout(() => done({ validContainer: true, codecWarning: "" }), 2500);
      probe.preload = "metadata";
      probe.muted = true;
      probe.addEventListener("loadedmetadata", () => {
        clearTimeout(timer);
        if (probe.videoWidth === 0) {
          done({ validContainer: true, codecWarning: "Warning: Browser could not decode a video track (audio-only or unsupported codec such as HEVC/H.265). Re-encoding as H.264 MP4 is recommended." });
        } else {
          done({ validContainer: true, durationSec: probe.duration, codecWarning: "" });
        }
      });
      probe.addEventListener("error", () => {
        clearTimeout(timer);
        done({ validContainer: true, codecWarning: "Warning: Your browser could not decode this video format/codec. Re-encode as standard H.264/AAC MP4 for reliable student playback." });
      });
      probe.src = objUrl;
    });
  }

  $("#videoFileInput").onchange = async e => {
    const f = e.target.files && e.target.files[0];
    const hint = $("#videoSizeHint");
    hint.className = "field-hint";
    if (!f) { hint.textContent = ""; return; }
    if (f.size === 0) {
      hint.className = "field-hint is-danger";
      hint.textContent = "Selected file is 0 bytes. Please choose a valid video file.";
      return;
    }
    const isLegacyBlobMode = Boolean(appState.capabilities && appState.capabilities.isVercel && !shouldUseChunkedGithubUpload());
    const maxBytes = getVideoUploadMaxBytes();
    if (f.size > maxBytes) {
      hint.className = "field-hint is-danger";
      hint.textContent = isLegacyBlobMode
        ? `${formatBytes(f.size)} exceeds the ${formatBytes(maxBytes)} direct cloud limit. Use "External Storage URL" above instead.`
        : `${formatBytes(f.size)} exceeds GitHub's 100 MB limit (95 MB cap). Switch to "External Storage URL" above or manually compress before uploading.`;
    } else if (!isLegacyBlobMode && f.size > GITHUB_WARN_LIMIT) {
      hint.className = "field-hint is-warn";
      hint.textContent = `${formatBytes(f.size)} — large file (GitHub warns above 50 MB). Consider repository size or External Storage URL if needed.`;
    } else if (isLegacyBlobMode && f.size > Number(appState.capabilities.multipartThresholdBytes || 12 * 1024 * 1024)) {
      hint.textContent = `Ready: ${f.name} (${formatBytes(f.size)}) — multipart upload enabled for reliable transfer.`;
    } else {
      hint.textContent = `Ready: ${f.name} (${formatBytes(f.size)})`;
    }
    if (!$("#videoTitleInput").value.trim()) {
      $("#videoTitleInput").value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    }
    const probeRes = await inspectVideoFileReadability(f);
    if (!probeRes.validContainer) {
      hint.className = "field-hint is-danger";
      hint.textContent = probeRes.codecWarning;
    } else if (probeRes.codecWarning) {
      hint.className = "field-hint is-warn";
      hint.textContent = `${hint.textContent} · ${probeRes.codecWarning}`;
    } else if (Number.isFinite(probeRes.durationSec) && probeRes.durationSec > 0) {
      hint.textContent = `${hint.textContent} · Duration: ${fmtDuration(Math.round(probeRes.durationSec))}`;
    }
  };

  function resetVideoReplaceMode() {
    $("#replaceVideoId").value = "";
    $("#videoFormHeading").textContent = "Add Video";
    $("#videoSubmitBtn").textContent = "Upload & Save Draft";
    $("#videoCancelReplaceBtn").hidden = true;
    $("#videoUploadForm").reset();
    if ($("#videoLangInput")) $("#videoLangInput").value = "en";
    $("#videoSizeHint").textContent = "";
    $("#videoProgressWrap").hidden = true;
    $("#videoRetryUploadBtn").hidden = true;
    $("#videoCancelUploadBtn").hidden = true;
    syncReplaceContextBanner("");
    syncVideoSourceMode();
  }
  $("#videoCancelReplaceBtn").onclick = resetVideoReplaceMode;
  $("#videoCancelUploadBtn").onclick = () => {
    if (activeVideoUploadController) activeVideoUploadController.cancel();
  };
  $("#videoRetryUploadBtn").onclick = () => {
    if (!videoUploadInFlight) $("#videoUploadForm").requestSubmit ? $("#videoUploadForm").requestSubmit() : $("#videoUploadForm").onsubmit({ preventDefault() {} });
  };

  async function executeVideoUploadSubmit() {
    if (videoUploadInFlight) return;
    const chapterId = appState.filters.videoChapterId;
    if (!chapterId) return toast("Please select a valid chapter first.", "err");

    const title = $("#videoTitleInput").value.trim();
    const level = appState.filters.videoLevel;
    const language = ($("#videoLangInput") && $("#videoLangInput").value === "ta") ? "ta" : "en";
    const replaceVideoId = $("#replaceVideoId").value;
    const mode = document.querySelector('input[name="videoSourceMode"]:checked')?.value || "file";

    const submitBtn = $("#videoSubmitBtn");
    const cancelBtn = $("#videoCancelUploadBtn");
    const retryBtn = $("#videoRetryUploadBtn");

    videoUploadInFlight = true;
    submitBtn.disabled = true;
    retryBtn.hidden = true;

    try {
      if (mode === "external") {
        const url = $("#videoExternalUrlInput").value.trim();
        if (!url) return toast("Enter an external video URL.", "err");
        await api("/api/videos/external", {
          method: "POST",
          body: { chapterId, level, language, title, url, replaceVideoId }
        });
      } else {
        const file = $("#videoFileInput").files && $("#videoFileInput").files[0];
        if (!file) return toast("Select a video file to upload.", "err");
        if (file.size <= 0) return toast("Selected video file is empty (0 bytes).", "err");
        const preCheck = await inspectVideoFileReadability(file);
        if (!preCheck.validContainer) return toast(preCheck.codecWarning || "Invalid video container format.", "err");
        if (preCheck.codecWarning) toast(preCheck.codecWarning, "info");
        const maxBytes = getVideoUploadMaxBytes();
        if (file.size > maxBytes) {
          return toast(`Video exceeds the ${formatBytes(maxBytes)} upload limit. Use External Storage URL.`, "err");
        }

        const controller = createUploadController();
        activeVideoUploadController = controller;
        $("#videoProgressWrap").hidden = false;
        $("#videoProgressBar").style.width = "0%";
        $("#videoProgressText").textContent = "0%";
        $("#videoUploadStatusText").textContent = "Starting upload…";
        $("#videoUploadBytesText").textContent = `0 KB / ${formatBytes(file.size)}`;
        cancelBtn.hidden = false;

        const onProgress = (pct, meta) => {
          $("#videoProgressBar").style.width = `${pct}%`;
          $("#videoProgressText").textContent = `${pct}%`;
          $("#videoUploadStatusText").textContent = (meta && meta.status) || "Uploading video…";
          if (meta) $("#videoUploadBytesText").textContent = `${formatBytes(meta.loadedBytes)} / ${formatBytes(meta.totalBytes || file.size)}`;
        };

        if (shouldUseChunkedGithubUpload()) {
          const chObj = (appState.content.chapters || []).find(x => x.id === chapterId);
          if (replaceVideoId) {
            appState.uploadStates[replaceVideoId] = { state: "uploading", pct: 0 };
            renderVideosView();
          }
          try {
            await uploadChunkedToGithub("video", file, {
              cls: chObj ? chObj.cls : 0,
              termKey: chObj ? chObj.termKey : null,
              chapterId,
              level,
              language,
              title,
              replaceVideoId
            }, {
              controller,
              onProgress: (pct, meta) => {
                onProgress(pct, meta);
                if (replaceVideoId) {
                  appState.uploadStates[replaceVideoId] = { state: "uploading", pct };
                }
              }
            });
            if (replaceVideoId) delete appState.uploadStates[replaceVideoId];
          } catch (upErr) {
            if (replaceVideoId) {
              appState.uploadStates[replaceVideoId] = { state: upErr.code === "upload_cancelled" ? "" : "failed", error: upErr.message };
              if (!appState.uploadStates[replaceVideoId].state) delete appState.uploadStates[replaceVideoId];
            }
            throw upErr;
          }
        } else if (appState.capabilities && appState.capabilities.isVercel) {
          if (!appState.capabilities.directBlobUpload) {
            throw new Error("Storage authentication failed. Contact the administrator.");
          }
          const chObj = (appState.content.chapters || []).find(x => x.id === chapterId);
          const blobRes = await uploadDirectToVercelBlob("video", file, chObj ? chObj.cls : 0, { controller, onProgress });
          $("#videoUploadStatusText").textContent = "Confirming storage & saving video draft…";
          cancelBtn.hidden = true;
          await api("/api/videos/register", {
            method: "POST",
            body: { chapterId, level, language, title, url: blobRes.url, sizeBytes: blobRes.sizeBytes, replaceVideoId }
          });
        } else {
          await uploadWithProgress("/api/videos/upload", file, {
            "X-Chapter-Id": encodeURIComponent(chapterId),
            "X-Level": level,
            "X-Video-Language": language,
            "X-Title": encodeURIComponent(title),
            "X-File-Name": encodeURIComponent(file.name),
            "X-Replace-Video-Id": encodeURIComponent(replaceVideoId)
          }, onProgress, controller);
        }
      }
      $("#videoProgressWrap").hidden = true;
      cancelBtn.hidden = true;
      retryBtn.hidden = true;
      resetVideoReplaceMode();
      await refreshAll();
      toast(replaceVideoId ? "Video replaced cleanly." : "Video saved as draft.", "ok");
    } catch (err) {
      cancelBtn.hidden = true;
      const friendly = classifyMediaError(err, err.message, "video");
      if (err.code === "session_expired" || err.status === 401) {
        appState.pendingResumeAction = () => executeVideoUploadSubmit();
        $("#videoUploadStatusText").textContent = "Paused: session expired.";
        retryBtn.hidden = false;
      } else if (err.code === "upload_cancelled") {
        $("#videoProgressWrap").hidden = true;
        toast(friendly, "info");
      } else {
        $("#videoUploadStatusText").textContent = friendly;
        retryBtn.hidden = false;
        toast(friendly, "err");
      }
    } finally {
      activeVideoUploadController = null;
      videoUploadInFlight = false;
      submitBtn.disabled = false;
    }
  }

  $("#videoUploadForm").onsubmit = async e => {
    e.preventDefault();
    await executeVideoUploadSubmit();
  };

  $("#videoItemsList").addEventListener("click", async e => {
    const ch = appState.content.chapters.find(x => x.id === appState.filters.videoChapterId);
    const lv = appState.filters.videoLevel;
    const list = ch ? ((ch.levels && ch.levels[lv]) || []).slice().sort(byOrder) : [];

    const editBtn = e.target.closest("[data-edit-video]");
    if (editBtn) {
      const vid = list.find(v => v.id === editBtn.dataset.editVideo);
      if (!vid) return;
      const vidLang = vid.language === "ta" ? "ta" : "en";
      openModal(`Edit Video`, `
        <form id="editVidForm" class="stack-form">
          <div class="field">
            <label for="evTitle">Video Title</label>
            <input id="evTitle" type="text" value="${esc(vid.title)}" required>
          </div>
          <div class="field">
            <label for="evLanguage">Video Language</label>
            <select id="evLanguage" class="select-input">
              <option value="en" ${vidLang === "en" ? "selected" : ""}>English</option>
              <option value="ta" ${vidLang === "ta" ? "selected" : ""}>தமிழ் (Tamil)</option>
            </select>
          </div>
          <div class="field">
            <label for="evLevel">Difficulty Level</label>
            <select id="evLevel" class="select-input">
              <option value="low" ${lv === "low" ? "selected" : ""}>Easy Level</option>
              <option value="medium" ${lv === "medium" ? "selected" : ""}>Medium Level</option>
              <option value="high" ${lv === "high" ? "selected" : ""}>High Level</option>
            </select>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save Video</button>
          </div>
        </form>
      `);
      $("#editVidForm").onsubmit = async ev => {
        ev.preventDefault();
        try {
          await api(`/api/videos/${encodeURIComponent(vid.id)}`, {
            method: "PUT",
            body: { title: $("#evTitle").value.trim(), language: $("#evLanguage").value, level: $("#evLevel").value }
          });
          closeModal();
          await refreshAll();
          toast("Video updated.", "ok");
        } catch (err) { toast(err.message, "err"); }
      };
      return;
    }

    const repBtn = e.target.closest("[data-replace-video]");
    if (repBtn) {
      const vid = list.find(v => v.id === repBtn.dataset.replaceVideo);
      if (!vid) return;
      $("#replaceVideoId").value = vid.id;
      $("#videoTitleInput").value = vid.title;
      if ($("#videoLangInput")) $("#videoLangInput").value = vid.language === "ta" ? "ta" : "en";
      $("#videoFormHeading").textContent = `Replace Video: ${vid.title}`;
      $("#videoSubmitBtn").textContent = "Save Replacement (Draft)";
      $("#videoCancelReplaceBtn").hidden = false;
      $("#videoUploadForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    const moveBtn = e.target.closest("[data-move-video]");
    if (moveBtn && ch) {
      const langFilter = appState.filters.videoLanguage || "all";
      const visibleList = langFilter === "all"
        ? list
        : list.filter(v => ((v.language === "ta") ? "ta" : "en") === langFilter);
      const vIdx = visibleList.findIndex(v => v.id === moveBtn.dataset.moveVideo);
      const vNext = vIdx + Number(moveBtn.dataset.dir);
      if (vIdx < 0 || vNext < 0 || vNext >= visibleList.length) return;
      const fullA = list.findIndex(v => v.id === visibleList[vIdx].id);
      const fullB = list.findIndex(v => v.id === visibleList[vNext].id);
      if (fullA < 0 || fullB < 0) return;
      [list[fullA], list[fullB]] = [list[fullB], list[fullA]];
      await api("/api/videos/reorder", {
        method: "POST",
        body: { chapterId: ch.id, level: lv, orderedIds: list.map(v => v.id) }
      });
      await refreshAll();
      toast("Videos reordered.", "ok");
      return;
    }

    const delBtn = e.target.closest("[data-del-video]");
    if (delBtn) {
      const vid = list.find(v => v.id === delBtn.dataset.delVideo);
      if (!vid) return;
      const ok = await confirmAction(`Delete Video "${vid.title}"?`, `This removes the video from this chapter.`);
      if (!ok) return;
      try {
        await api(`/api/videos/${encodeURIComponent(vid.id)}`, { method: "DELETE" });
        await refreshAll();
        toast("Video deleted.", "ok");
      } catch (err) { toast(err.message, "err"); }
    }
  });

  /* ---- 5b. Integrated Chapter GeoGebra Manuals ---- */
  let activeChManualUploadController = null;
  let chManualUploadInFlight = false;

  function levelLabelDisplay(lv) {
    return lv === "medium" ? "Medium Level" : (lv === "high" ? "High Level" : "Easy Level");
  }

  function resetChManualFormMode() {
    if ($("#replaceChManualId")) $("#replaceChManualId").value = "";
    if ($("#chManualFormHeading")) $("#chManualFormHeading").textContent = "Add GeoGebra Manual";
    if ($("#chManualSubmitBtn")) $("#chManualSubmitBtn").textContent = "Upload GeoGebra Manual & Save Draft";
    if ($("#chManualCancelReplaceBtn")) $("#chManualCancelReplaceBtn").hidden = true;
    if ($("#chManualReplaceContext")) {
      $("#chManualReplaceContext").hidden = true;
      $("#chManualReplaceContext").innerHTML = "";
    }
    if ($("#chManualTitleInput")) $("#chManualTitleInput").value = "";
    if ($("#chManualDescInput")) $("#chManualDescInput").value = "";
    if ($("#chManualFileInput")) {
      $("#chManualFileInput").value = "";
      $("#chManualFileInput").multiple = true;
    }
    if ($("#chManualSizeHint")) $("#chManualSizeHint").textContent = "";
    if ($("#chManualProgressWrap")) $("#chManualProgressWrap").hidden = true;
    if ($("#chManualCancelUploadBtn")) $("#chManualCancelUploadBtn").hidden = true;
    if ($("#chManualRetryUploadBtn")) $("#chManualRetryUploadBtn").hidden = true;
  }

  function syncChManualFolderHint(selectedCh, lv) {
    const hint = $("#chManualFolderHint");
    if (!hint) return;
    if (!selectedCh) { hint.textContent = ""; return; }
    const hasTerm = selectedCh.termKey && selectedCh.termKey !== "full" && ![8, 9].includes(Number(selectedCh.cls));
    const termSeg = hasTerm ? `Term_${selectedCh.termKey}/` : "";
    const lvFolder = lv === "medium" ? "Medium" : (lv === "high" ? "High" : "Easy");
    const langSel = ($("#chManualLangInput") && $("#chManualLangInput").value === "ta") ? "ta" : "en";
    hint.textContent = `manuals/Class_${selectedCh.cls}/${termSeg}Chapter_${selectedCh.no}/${lvFolder}/${langSel}/`;
  }

  function renderChapterManualsSection(selectedCh, lv, lvLabel) {
    syncChManualFolderHint(selectedCh, lv);
    const listHeading = $("#chManualListHeading");
    if (listHeading) {
      listHeading.textContent = selectedCh ? `${lvLabel} GeoGebra Manuals · Ch ${selectedCh.no}: ${selectedCh.title}` : "Select a chapter";
    }
    const listBox = $("#chManualItemsList");
    if (!listBox) return;

    const allLevelManuals = selectedCh ? ((selectedCh.levelManuals && selectedCh.levelManuals[lv]) || []).slice().sort(byOrder) : [];
    const enCount = allLevelManuals.filter(m => (m.language || "en") !== "ta").length;
    const taCount = allLevelManuals.filter(m => m.language === "ta").length;
    const langFilter = appState.filters.chManualLanguage || "all";

    const tabWrap = $("#chManualLangFilterTabs");
    if (tabWrap) {
      tabWrap.querySelectorAll(".lang-filter-tab").forEach(btn => {
        const key = btn.dataset.chmanLang;
        btn.classList.toggle("active", key === langFilter);
        if (key === "all") btn.textContent = `All (${allLevelManuals.length})`;
        else if (key === "en") btn.textContent = `English (${enCount})`;
        else if (key === "ta") btn.textContent = `தமிழ் (${taCount})`;
      });
    }

    const manuals = langFilter === "all"
      ? allLevelManuals
      : allLevelManuals.filter(m => ((m.language === "ta") ? "ta" : "en") === langFilter);

    if (!manuals.length) {
      const langNote = langFilter === "en" ? "English " : langFilter === "ta" ? "Tamil (தமிழ்) " : "";
      listBox.innerHTML = `<div class="empty-state">No ${langNote}${esc(lvLabel)} GeoGebra Manuals found for this chapter yet.</div>`;
      return;
    }

    listBox.innerHTML = manuals.map((m, idx) => {
      const isTa = m.language === "ta";
      const langBadge = `<span class="tag ${isTa ? "tag-lang-ta" : "tag-lang-en"}">${isTa ? "தமிழ்" : "English"}</span>`;
      const pendingNote = m.pendingReplacement && m.pendingReplacement.targetRelPath
        ? ` <span class="muted-text">→ Staged GitHub: <code>${esc(m.pendingReplacement.targetRelPath)}</code> (${formatBytes(m.pendingReplacement.sizeBytes || 0)})</span>`
        : "";
      const pvUrl = (m.pendingReplacement && m.pendingReplacement.targetRelPath) ? m.pendingReplacement.targetRelPath : m.url;
      const isStaged = Boolean(m.pendingReplacement || m.stagedMedia);
      const descLine = m.description ? `<div class="muted-text" style="margin-top:2px;font-size:.82rem">${esc(m.description)}</div>` : "";
      return `
        <div class="item-card">
          <div class="item-card-main">
            <strong>📄 ${idx + 1}. ${esc(m.title)} ${langBadge} ${statusTag(m.status)}</strong>
            ${descLine}
            <div class="item-card-meta">${esc(m.url)}${m.sizeBytes ? ` (${formatBytes(m.sizeBytes)})` : ""}${pendingNote}</div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-preview-kind="chapter-manual" data-preview-id="${esc(m.id)}" data-preview-status="${esc(m.status || "published")}" data-preview-staged="${isStaged ? "1" : ""}" data-preview-url="${esc(pvUrl)}" data-preview-title="${esc(m.title)}">View Manual</button>
            <button type="button" class="btn btn-ghost btn-xs" data-edit-chmanual="${esc(m.id)}">Edit Manual</button>
            <button type="button" class="btn btn-ghost btn-xs" data-replace-chmanual="${esc(m.id)}">Replace Manual</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-chmanual="${esc(m.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn btn-ghost btn-xs" data-move-chmanual="${esc(m.id)}" data-dir="1" ${idx === manuals.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-chmanual="${esc(m.id)}">Delete Manual</button>
          </div>
        </div>
      `;
    }).join("");
  }

  function openAssignExistingManualModal({ sourceManualId = "", chapterId = "", level = "" } = {}) {
    const data = appState.content || { classes: [], chapters: [], manuals: [] };
    const standalone = (data.manuals || []).slice();
    if (!standalone.length) {
      toast("No existing standalone GeoGebra Manuals found to assign.", "info");
      return;
    }
    const chapters = (data.chapters || []).slice().sort((a, b) => (Number(a.cls) - Number(b.cls)) || byOrder(a, b));
    const defaultChId = chapterId || appState.filters.videoChapterId || (chapters[0] && chapters[0].id) || "";
    const defaultLv = level || appState.filters.videoLevel || "low";
    const defaultSrcId = sourceManualId || (standalone[0] && standalone[0].id) || "";
    const selectedSrc = standalone.find(m => m.id === defaultSrcId) || standalone[0];

    openModal("Assign Existing GeoGebra Manual", `
      <form id="assignManualForm" class="stack-form">
        <div class="field">
          <label for="amSource">Existing GeoGebra Manual (PDF preserved — no re-upload)</label>
          <select id="amSource" class="select-input" required>
            ${standalone.map(m => `<option value="${esc(m.id)}" ${m.id === defaultSrcId ? "selected" : ""}>Class ${esc(m.cls)} — ${esc(m.title)} (${esc(m.url)})</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="amChapter">Target Chapter</label>
          <select id="amChapter" class="select-input" required>
            ${chapters.map(ch => {
              const tLbl = ch.termKey && ch.termKey !== "full" && ![8, 9].includes(Number(ch.cls)) ? ` · Term ${ch.termKey}` : (ch.termKey === "full" ? " · Full Syllabus" : "");
              return `<option value="${esc(ch.id)}" ${ch.id === defaultChId ? "selected" : ""}>Class ${esc(ch.cls)}${esc(tLbl)} — Ch ${esc(ch.no)}: ${esc(ch.title)}</option>`;
            }).join("")}
          </select>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="amLevel">Difficulty Level</label>
            <select id="amLevel" class="select-input">
              <option value="low" ${defaultLv === "low" ? "selected" : ""}>Easy Level</option>
              <option value="medium" ${defaultLv === "medium" ? "selected" : ""}>Medium Level</option>
              <option value="high" ${defaultLv === "high" ? "selected" : ""}>High Level</option>
            </select>
          </div>
          <div class="field">
            <label for="amLang">Language</label>
            <select id="amLang" class="select-input">
              <option value="en" selected>English</option>
              <option value="ta">தமிழ் (Tamil)</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="amTitle">Display Title in Chapter</label>
          <input id="amTitle" type="text" required value="${esc(selectedSrc ? selectedSrc.title : "")}">
        </div>
        <div class="field">
          <label for="amDesc">Description (optional)</label>
          <textarea id="amDesc" rows="2" placeholder="Optional student notes..."></textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Assign GeoGebra Manual (Draft)</button>
        </div>
      </form>
    `);

    $("#amSource").onchange = e => {
      const m = standalone.find(x => x.id === e.target.value);
      if (m) $("#amTitle").value = m.title;
    };

    $("#assignManualForm").onsubmit = async ev => {
      ev.preventDefault();
      try {
        await api("/api/chapter-manuals/assign", {
          method: "POST",
          body: {
            sourceManualId: $("#amSource").value,
            chapterId: $("#amChapter").value,
            level: $("#amLevel").value,
            language: $("#amLang").value,
            title: $("#amTitle").value.trim(),
            description: $("#amDesc").value.trim()
          }
        });
        closeModal();
        await refreshAll();
        toast("GeoGebra Manual assigned to chapter difficulty level (saved as draft).", "ok");
      } catch (err) { toast(err.message, "err"); }
    };
  }

  if ($("#chManualLangInput")) {
    $("#chManualLangInput").onchange = () => {
      const ch = appState.content && appState.content.chapters.find(x => x.id === appState.filters.videoChapterId);
      syncChManualFolderHint(ch, appState.filters.videoLevel);
    };
  }
  if ($("#chManualLangFilterTabs")) {
    $("#chManualLangFilterTabs").addEventListener("click", e => {
      const btn = e.target.closest("[data-chman-lang]");
      if (!btn) return;
      appState.filters.chManualLanguage = btn.dataset.chmanLang || "all";
      renderVideosView();
    });
  }
  if ($("#chManualAssignExistingBtn")) {
    $("#chManualAssignExistingBtn").onclick = () => openAssignExistingManualModal({
      chapterId: appState.filters.videoChapterId,
      level: appState.filters.videoLevel
    });
  }
  if ($("#chManualCancelReplaceBtn")) {
    $("#chManualCancelReplaceBtn").onclick = resetChManualFormMode;
  }
  if ($("#chManualCancelUploadBtn")) {
    $("#chManualCancelUploadBtn").onclick = () => {
      if (activeChManualUploadController) activeChManualUploadController.cancel();
    };
  }
  if ($("#chManualRetryUploadBtn")) {
    $("#chManualRetryUploadBtn").onclick = () => {
      if (!chManualUploadInFlight && $("#chManualUploadForm")) {
        $("#chManualUploadForm").requestSubmit ? $("#chManualUploadForm").requestSubmit() : $("#chManualUploadForm").onsubmit({ preventDefault() {} });
      }
    };
  }
  if ($("#chManualFileInput")) {
    $("#chManualFileInput").onchange = e => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      const invalid = files.find(f => !/\.pdf$/i.test(f.name));
      if (invalid) {
        toast(`Only .pdf documents are supported for GeoGebra Manuals (${invalid.name}).`, "err");
        e.target.value = "";
        return;
      }
      const hardLimit = Number((appState.capabilities && appState.capabilities.githubHardLimitBytes) || GITHUB_SAFE_LIMIT);
      const tooBig = files.find(f => f.size > hardLimit);
      if (tooBig) {
        toast(`${tooBig.name} (${formatBytes(tooBig.size)}) exceeds GitHub's 95 MB file limit.`, "err");
        e.target.value = "";
        return;
      }
      const totalSz = files.reduce((s, f) => s + f.size, 0);
      if ($("#chManualSizeHint")) {
        $("#chManualSizeHint").textContent = files.length > 1
          ? `${files.length} PDF files selected (${formatBytes(totalSz)} total).`
          : `Selected: ${files[0].name} (${formatBytes(totalSz)})`;
      }
      if (files.length === 1 && $("#chManualTitleInput") && !$("#chManualTitleInput").value.trim()) {
        $("#chManualTitleInput").value = files[0].name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");
      }
    };
  }

  async function executeChManualUploadSubmit() {
    if (chManualUploadInFlight) return;
    const chapterId = $("#videoChapterSelect") && $("#videoChapterSelect").value;
    const level = appState.filters.videoLevel || "low";
    const language = ($("#chManualLangInput") && $("#chManualLangInput").value) === "ta" ? "ta" : "en";
    const titleInput = ($("#chManualTitleInput") && $("#chManualTitleInput").value.trim()) || "";
    const description = ($("#chManualDescInput") && $("#chManualDescInput").value.trim()) || "";
    const replaceId = ($("#replaceChManualId") && $("#replaceChManualId").value) || "";
    const files = Array.from(($("#chManualFileInput") && $("#chManualFileInput").files) || []);

    if (!chapterId) return toast("Select a chapter first.", "err");
    if (!replaceId && !files.length) return toast("Select at least one GeoGebra Manual PDF file to upload.", "err");
    if (replaceId && files.length > 1) return toast("Select a single PDF file when replacing an existing GeoGebra Manual.", "err");

    const submitBtn = $("#chManualSubmitBtn");
    const cancelBtn = $("#chManualCancelUploadBtn");
    const retryBtn = $("#chManualRetryUploadBtn");
    chManualUploadInFlight = true;
    submitBtn.disabled = true;
    retryBtn.hidden = true;

    try {
      if (replaceId && !files.length) {
        if (!titleInput) throw new Error("GeoGebra Manual title cannot be empty.");
        await api(`/api/chapter-manuals/${encodeURIComponent(replaceId)}`, {
          method: "PUT",
          body: { title: titleInput, description, language, level }
        });
        toast("GeoGebra Manual updated.", "ok");
      } else {
        const ch = appState.content.chapters.find(x => x.id === chapterId);
        const controller = createUploadController();
        activeChManualUploadController = controller;
        $("#chManualProgressWrap").hidden = false;
        cancelBtn.hidden = false;

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const itemTitle = (files.length === 1 && titleInput)
            ? titleInput
            : f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");

          const onProgress = (pct, meta) => {
            $("#chManualProgressBar").style.width = `${pct}%`;
            $("#chManualProgressText").textContent = `${pct}%`;
            const filePrefix = files.length > 1 ? `[File ${i + 1}/${files.length}] ` : "";
            $("#chManualUploadStatusText").textContent = filePrefix + ((meta && meta.status) || "Uploading GeoGebra Manual…");
            if (meta) $("#chManualUploadBytesText").textContent = `${formatBytes(meta.loadedBytes)} / ${formatBytes(meta.totalBytes || f.size)}`;
          };

          onProgress(0, { loadedBytes: 0, totalBytes: f.size, status: `Starting upload (${f.name})…` });
          await uploadChunkedToGithub("chapter-manual", f, {
            cls: ch ? ch.cls : Number($("#videoClassSelect").value),
            termKey: ch ? ch.termKey : ($("#videoTermSelect").value || null),
            chapterId,
            level,
            language,
            title: itemTitle,
            description,
            replaceManualId: replaceId
          }, { controller, onProgress });
        }

        $("#chManualProgressWrap").hidden = true;
        cancelBtn.hidden = true;
        toast(replaceId ? "GeoGebra Manual replaced cleanly (staged for Publish)." : `${files.length} GeoGebra Manual${files.length === 1 ? "" : "s"} saved as draft.`, "ok");
      }
      resetChManualFormMode();
      await refreshAll();
    } catch (err) {
      cancelBtn.hidden = true;
      const friendly = classifyMediaError(err, err.message, "manual");
      if (err.code === "session_expired" || err.status === 401) {
        appState.pendingResumeAction = () => executeChManualUploadSubmit();
        $("#chManualUploadStatusText").textContent = "Paused: session expired.";
        retryBtn.hidden = false;
      } else if (err.code === "upload_cancelled") {
        $("#chManualProgressWrap").hidden = true;
        toast(friendly, "info");
      } else {
        $("#chManualUploadStatusText").textContent = friendly;
        retryBtn.hidden = false;
        toast(friendly, "err");
      }
    } finally {
      activeChManualUploadController = null;
      chManualUploadInFlight = false;
      submitBtn.disabled = false;
    }
  }

  if ($("#chManualUploadForm")) {
    $("#chManualUploadForm").onsubmit = async e => {
      e.preventDefault();
      await executeChManualUploadSubmit();
    };
  }

  if ($("#chManualItemsList")) {
    $("#chManualItemsList").addEventListener("click", async e => {
      const ch = appState.content.chapters.find(x => x.id === appState.filters.videoChapterId);
      const lv = appState.filters.videoLevel;
      const list = ch ? ((ch.levelManuals && ch.levelManuals[lv]) || []).slice().sort(byOrder) : [];

      const editBtn = e.target.closest("[data-edit-chmanual]");
      if (editBtn) {
        const man = list.find(m => m.id === editBtn.dataset.editChmanual);
        if (!man) return;
        const mLang = man.language === "ta" ? "ta" : "en";
        openModal("Edit GeoGebra Manual", `
          <form id="editChManualForm" class="stack-form">
            <div class="field">
              <label for="ecmTitle">GeoGebra Manual Title</label>
              <input id="ecmTitle" type="text" value="${esc(man.title)}" required>
            </div>
            <div class="field">
              <label for="ecmDesc">Description (optional)</label>
              <textarea id="ecmDesc" rows="2">${esc(man.description || "")}</textarea>
            </div>
            <div class="field">
              <label for="ecmLang">Language</label>
              <select id="ecmLang" class="select-input">
                <option value="en" ${mLang === "en" ? "selected" : ""}>English</option>
                <option value="ta" ${mLang === "ta" ? "selected" : ""}>தமிழ் (Tamil)</option>
              </select>
            </div>
            <div class="field">
              <label for="ecmLevel">Difficulty Level</label>
              <select id="ecmLevel" class="select-input">
                <option value="low" ${lv === "low" ? "selected" : ""}>Easy Level</option>
                <option value="medium" ${lv === "medium" ? "selected" : ""}>Medium Level</option>
                <option value="high" ${lv === "high" ? "selected" : ""}>High Level</option>
              </select>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary">Save Manual</button>
            </div>
          </form>
        `);
        $("#editChManualForm").onsubmit = async ev => {
          ev.preventDefault();
          try {
            await api(`/api/chapter-manuals/${encodeURIComponent(man.id)}`, {
              method: "PUT",
              body: {
                title: $("#ecmTitle").value.trim(),
                description: $("#ecmDesc").value.trim(),
                language: $("#ecmLang").value,
                level: $("#ecmLevel").value
              }
            });
            closeModal();
            await refreshAll();
            toast("GeoGebra Manual updated.", "ok");
          } catch (err) { toast(err.message, "err"); }
        };
        return;
      }

      const repBtn = e.target.closest("[data-replace-chmanual]");
      if (repBtn) {
        const man = list.find(m => m.id === repBtn.dataset.replaceChmanual);
        if (!man) return;
        $("#replaceChManualId").value = man.id;
        $("#chManualTitleInput").value = man.title;
        $("#chManualDescInput").value = man.description || "";
        if ($("#chManualLangInput")) $("#chManualLangInput").value = man.language === "ta" ? "ta" : "en";
        if ($("#chManualFileInput")) $("#chManualFileInput").multiple = false;
        $("#chManualFormHeading").textContent = `Replace Manual: ${man.title}`;
        $("#chManualSubmitBtn").textContent = "Save Manual Replacement (Draft)";
        $("#chManualCancelReplaceBtn").hidden = false;
        if ($("#chManualReplaceContext")) {
          $("#chManualReplaceContext").hidden = false;
          $("#chManualReplaceContext").innerHTML = `<strong>Replacing GeoGebra Manual File (Preserving Metadata &amp; Analytics ID):</strong> ${esc(man.title)} · <code>${esc(man.id)}</code>`;
        }
        $("#chManualUploadForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      const moveBtn = e.target.closest("[data-move-chmanual]");
      if (moveBtn && ch) {
        const langFilter = appState.filters.chManualLanguage || "all";
        const visibleList = langFilter === "all"
          ? list
          : list.filter(m => ((m.language === "ta") ? "ta" : "en") === langFilter);
        const mIdx = visibleList.findIndex(m => m.id === moveBtn.dataset.moveChmanual);
        const mNext = mIdx + Number(moveBtn.dataset.dir);
        if (mIdx < 0 || mNext < 0 || mNext >= visibleList.length) return;
        const fullA = list.findIndex(m => m.id === visibleList[mIdx].id);
        const fullB = list.findIndex(m => m.id === visibleList[mNext].id);
        if (fullA < 0 || fullB < 0) return;
        [list[fullA], list[fullB]] = [list[fullB], list[fullA]];
        await api("/api/chapter-manuals/reorder", {
          method: "POST",
          body: { chapterId: ch.id, level: lv, orderedIds: list.map(m => m.id) }
        });
        await refreshAll();
        toast("GeoGebra Manuals reordered.", "ok");
        return;
      }

      const delBtn = e.target.closest("[data-del-chmanual]");
      if (delBtn) {
        const man = list.find(m => m.id === delBtn.dataset.delChmanual);
        if (!man) return;
        const ok = await confirmAction(`Delete GeoGebra Manual "${man.title}"?`, `Remove this GeoGebra Manual from this chapter?`);
        if (!ok) return;
        try {
          await api(`/api/chapter-manuals/${encodeURIComponent(man.id)}`, { method: "DELETE" });
          await refreshAll();
          toast("GeoGebra Manual deleted.", "ok");
        } catch (err) { toast(err.message, "err"); }
      }
    });
  }

  /* ---- 6. Standalone GeoGebra Manual Library Management ---- */
  function syncManualFormSelectors(clsOverride, termOverride, chapterOverride) {
    const cls = clsOverride !== undefined ? Number(clsOverride) : Number($("#manualClassInput").value || appState.content.classes[0]?.cls || 6);
    populateClassOptions($("#manualClassInput"), cls);

    const terms = appState.content.terms.filter(t => Number(t.cls) === cls).sort(byOrder);
    $("#manualTermInput").innerHTML = `<option value="">Class-wide (No Term)</option>` + terms.map(t => `<option value="${esc(t.termKey)}" ${String(t.termKey) === String(termOverride ?? "") ? "selected" : ""}>${esc(t.label)}</option>`).join("");

    const selectedTerm = $("#manualTermInput").value;
    let chapters = appState.content.chapters.filter(ch => Number(ch.cls) === cls).sort(byOrder);
    if (selectedTerm !== "") {
      chapters = chapters.filter(ch => String(ch.termKey ?? "") === String(selectedTerm));
    }
    $("#manualChapterInput").innerHTML = `<option value="">All chapters in Class / Term</option>` + chapters.map(ch => `<option value="${esc(ch.id)}" ${ch.id === (chapterOverride || "") ? "selected" : ""}>Ch ${ch.no}: ${esc(ch.title)}</option>`).join("");
  }

  function renderManualsView() {
    populateClassOptions($("#manualFilterClass"), appState.filters.manualFilterClass, true);
    if (!$("#manualClassInput").options.length) syncManualFormSelectors();
    else syncManualFormSelectors($("#manualClassInput").value, $("#manualTermInput").value, $("#manualChapterInput").value);

    const filterCls = $("#manualFilterClass").value;
    appState.filters.manualFilterClass = filterCls;

    let manuals = appState.content.manuals.slice().sort((a, b) => (a.cls - b.cls) || byOrder(a, b));
    if (filterCls !== "all") {
      manuals = manuals.filter(m => String(m.cls) === String(filterCls));
    }

    if (!manuals.length) {
      $("#manualsList").innerHTML = `<div class="empty-state">No GeoGebra Manuals found for this filter.</div>`;
      return;
    }

    const chMap = new Map(appState.content.chapters.map(c => [c.id, c]));
    $("#manualsList").innerHTML = manuals.map(m => {
      const ch = m.chapterId ? chMap.get(m.chapterId) : null;
      const scope = ch
        ? `Class ${m.cls} · Ch ${ch.no}: ${ch.title}`
        : `Class ${m.cls}${m.termKey ? ` · ${m.termKey === "full" ? "Full Syllabus" : "Term " + m.termKey}` : " (Standalone Library)"}`;
      return `
        <div class="item-card">
          <div class="item-card-main">
            <strong>📄 ${esc(m.title)} ${statusTag(m.status)}</strong>
            <div class="item-card-meta">${esc(scope)} · <code>${esc(m.url)}</code></div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-primary btn-xs" data-assign-manual="${esc(m.id)}">Assign to Chapter</button>
            <button type="button" class="btn btn-ghost btn-xs" data-preview-kind="manual" data-preview-id="${esc(m.id)}" data-preview-status="${esc(m.status || "published")}" data-preview-staged="${m.pendingReplacement || m.stagedMedia ? "1" : ""}" data-preview-url="${esc((m.pendingReplacement && m.pendingReplacement.targetRelPath) || m.url)}" data-preview-title="${esc(m.title)}">View Manual</button>
            <button type="button" class="btn btn-ghost btn-xs" data-replace-manual="${esc(m.id)}">Replace Manual</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-manual="${esc(m.id)}">Delete Manual</button>
          </div>
        </div>
      `;
    }).join("");
  }

  $("#manualFilterClass").onchange = e => {
    appState.filters.manualFilterClass = e.target.value;
    renderManualsView();
  };
  $("#manualClassInput").onchange = e => syncManualFormSelectors(Number(e.target.value), "", "");
  $("#manualTermInput").onchange = () => syncManualFormSelectors(Number($("#manualClassInput").value), $("#manualTermInput").value, "");

  $("#manualFileInput").onchange = e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!/\.pdf$/i.test(f.name)) {
      toast("Only .pdf documents are supported for manuals.", "err");
      e.target.value = "";
      return;
    }
    const hardLimit = Number((appState.capabilities && appState.capabilities.githubHardLimitBytes) || GITHUB_SAFE_LIMIT);
    const warnLimit = Number((appState.capabilities && appState.capabilities.githubWarnLimitBytes) || GITHUB_WARN_LIMIT);
    if (shouldUseChunkedGithubUpload() && f.size > hardLimit) {
      toast(`PDF exceeds GitHub's 100 MB limit (${formatBytes(f.size)} > ${formatBytes(hardLimit)} safe limit).`, "err");
      e.target.value = "";
      return;
    }
    if (shouldUseChunkedGithubUpload() && f.size > warnLimit) {
      toast(`Large PDF notice (${formatBytes(f.size)} > 50 MB). Upload will proceed in 2 MiB chunks.`, "info");
    }
    if (!$("#manualTitleInput").value.trim()) {
      $("#manualTitleInput").value = f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");
    }
  };

  function resetManualReplaceMode() {
    $("#replaceManualId").value = "";
    $("#manualFormHeading").textContent = "Upload GeoGebra Manual";
    $("#manualSubmitBtn").textContent = "Upload GeoGebra Manual & Save Draft";
    $("#manualCancelReplaceBtn").hidden = true;
    $("#manualUploadForm").reset();
    $("#manualProgressWrap").hidden = true;
    $("#manualRetryUploadBtn").hidden = true;
    $("#manualCancelUploadBtn").hidden = true;
    syncManualFormSelectors();
  }
  $("#manualCancelReplaceBtn").onclick = resetManualReplaceMode;
  $("#manualCancelUploadBtn").onclick = () => {
    if (activeManualUploadController) activeManualUploadController.cancel();
  };
  $("#manualRetryUploadBtn").onclick = () => {
    if (!manualUploadInFlight) $("#manualUploadForm").requestSubmit ? $("#manualUploadForm").requestSubmit() : $("#manualUploadForm").onsubmit({ preventDefault() {} });
  };

  async function executeManualUploadSubmit() {
    if (manualUploadInFlight) return;
    const title = $("#manualTitleInput").value.trim();
    const cls = $("#manualClassInput").value;
    const termKey = $("#manualTermInput").value;
    const chapterId = $("#manualChapterInput").value;
    const replaceId = $("#replaceManualId").value;
    const file = $("#manualFileInput").files && $("#manualFileInput").files[0];

    const submitBtn = $("#manualSubmitBtn");
    const cancelBtn = $("#manualCancelUploadBtn");
    const retryBtn = $("#manualRetryUploadBtn");

    manualUploadInFlight = true;
    submitBtn.disabled = true;
    retryBtn.hidden = true;

    try {
      if (replaceId && !file) {
        await api(`/api/manuals/${encodeURIComponent(replaceId)}`, {
          method: "PUT",
          body: { title, cls: Number(cls), termKey: termKey || null, chapterId: chapterId || null }
        });
      } else {
        if (!file) return toast("Select a PDF file to upload.", "err");
        const controller = createUploadController();
        activeManualUploadController = controller;
        $("#manualProgressWrap").hidden = false;
        $("#manualProgressBar").style.width = "0%";
        $("#manualProgressText").textContent = "0%";
        $("#manualUploadStatusText").textContent = "Starting PDF upload…";
        $("#manualUploadBytesText").textContent = `0 KB / ${formatBytes(file.size)}`;
        cancelBtn.hidden = false;

        const onProgress = (pct, meta) => {
          $("#manualProgressBar").style.width = `${pct}%`;
          $("#manualProgressText").textContent = `${pct}%`;
          $("#manualUploadStatusText").textContent = (meta && meta.status) || "Uploading PDF…";
          if (meta) $("#manualUploadBytesText").textContent = `${formatBytes(meta.loadedBytes)} / ${formatBytes(meta.totalBytes || file.size)}`;
        };

        if (shouldUseChunkedGithubUpload()) {
          await uploadChunkedToGithub("manual", file, {
            cls: Number(cls),
            termKey: termKey || null,
            chapterId: chapterId || null,
            title,
            replaceManualId: replaceId
          }, { controller, onProgress });
        } else if (appState.capabilities && appState.capabilities.isVercel) {
          if (!appState.capabilities.directBlobUpload) {
            throw new Error("Storage authentication failed. Contact the administrator.");
          }
          const blobRes = await uploadDirectToVercelBlob("manual", file, cls, { controller, onProgress });
          $("#manualUploadStatusText").textContent = "Confirming storage & saving manual draft…";
          cancelBtn.hidden = true;
          await api("/api/manuals/register", {
            method: "POST",
            body: {
              title,
              cls: Number(cls),
              termKey: termKey || null,
              chapterId: chapterId || null,
              url: blobRes.url,
              sizeBytes: blobRes.sizeBytes,
              replaceManualId: replaceId
            }
          });
        } else {
          await uploadWithProgress("/api/manuals/upload", file, {
            "X-Title": encodeURIComponent(title),
            "X-Class": cls,
            "X-Term-Key": encodeURIComponent(termKey),
            "X-Chapter-Id": encodeURIComponent(chapterId),
            "X-File-Name": encodeURIComponent(file.name),
            "X-Replace-Manual-Id": encodeURIComponent(replaceId)
          }, onProgress, controller);
        }
      }
      $("#manualProgressWrap").hidden = true;
      cancelBtn.hidden = true;
      retryBtn.hidden = true;
      resetManualReplaceMode();
      await refreshAll();
      toast(replaceId ? "Manual updated." : "Manual PDF saved as draft.", "ok");
    } catch (err) {
      cancelBtn.hidden = true;
      const friendly = classifyMediaError(err, err.message, "manual");
      if (err.code === "session_expired" || err.status === 401) {
        appState.pendingResumeAction = () => executeManualUploadSubmit();
        $("#manualUploadStatusText").textContent = "Paused: session expired.";
        retryBtn.hidden = false;
      } else if (err.code === "upload_cancelled") {
        $("#manualProgressWrap").hidden = true;
        toast(friendly, "info");
      } else {
        $("#manualUploadStatusText").textContent = friendly;
        retryBtn.hidden = false;
        toast(friendly, "err");
      }
    } finally {
      activeManualUploadController = null;
      manualUploadInFlight = false;
      submitBtn.disabled = false;
    }
  }

  $("#manualUploadForm").onsubmit = async e => {
    e.preventDefault();
    await executeManualUploadSubmit();
  };

  $("#manualsList").addEventListener("click", async e => {
    const assignBtn = e.target.closest("[data-assign-manual]");
    if (assignBtn) {
      openAssignExistingManualModal({ sourceManualId: assignBtn.dataset.assignManual });
      return;
    }

    const repBtn = e.target.closest("[data-replace-manual]");
    if (repBtn) {
      const m = appState.content.manuals.find(x => x.id === repBtn.dataset.replaceManual);
      if (!m) return;
      $("#replaceManualId").value = m.id;
      $("#manualTitleInput").value = m.title;
      syncManualFormSelectors(m.cls, m.termKey, m.chapterId);
      $("#manualFormHeading").textContent = `Edit / Replace Manual: ${m.title}`;
      $("#manualSubmitBtn").textContent = "Save Changes (Draft)";
      $("#manualCancelReplaceBtn").hidden = false;
      $("#manualUploadForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    const delBtn = e.target.closest("[data-del-manual]");
    if (delBtn) {
      const m = appState.content.manuals.find(x => x.id === delBtn.dataset.delManual);
      if (!m) return;
      const ok = await confirmAction(`Delete Manual "${m.title}"?`, `Remove this manual assignment from content.json?`);
      if (!ok) return;
      try {
        await api(`/api/manuals/${encodeURIComponent(m.id)}`, { method: "DELETE" });
        await refreshAll();
        toast("Manual deleted.", "ok");
      } catch (err) { toast(err.message, "err"); }
    }
  });

  /* ---- 7. Publish Management ---- */
  let activePublishJobId = null;
  let activePublishPollTimer = null;
  let activeDeployElapsedTimer = null;
  let currentDeployJob = null;
  let deployModalMinimized = false;
  let publishPollErrors = 0;

  function formatElapsedSec(startedIso) {
    const startMs = startedIso ? new Date(startedIso).getTime() : Date.now();
    const diffSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
    const secs = String(diffSec % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function saveActivePublishState(jobId, minimized) {
    try {
      if (!jobId) localStorage.removeItem(ACTIVE_PUBLISH_STORAGE_KEY);
      else localStorage.setItem(ACTIVE_PUBLISH_STORAGE_KEY, JSON.stringify({ jobId, minimized: Boolean(minimized) }));
    } catch {}
  }

  function loadSavedPublishState() {
    try {
      const raw = localStorage.getItem(ACTIVE_PUBLISH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function mapJobToSixStages(job) {
    const byKey = new Map((job.stages || []).map(s => [s.key, s]));
    const stOf = k => byKey.get(k) || { status: "pending", detail: "" };

    const sSave = stOf("save");
    const sCommit = stOf("commit");
    const sPush = stOf("push");
    const sTrig = stOf("triggered");
    const sBuild = stOf("building");
    const sReady = stOf("ready");
    const sVer = stOf("verified");

    let ghStatus = "pending";
    let ghDetail = sCommit.detail || sPush.detail || "Pending commit & push";
    if (sCommit.status === "error" || sPush.status === "error") {
      ghStatus = "error";
      ghDetail = sPush.status === "error" ? sPush.detail : sCommit.detail;
    } else if (sCommit.status === "skipped") {
      ghStatus = "done";
      ghDetail = sCommit.detail;
    } else if (sCommit.status === "done" && sPush.status === "done") {
      ghStatus = "done";
      ghDetail = sPush.detail || sCommit.detail;
    } else if (sCommit.status === "running" || sPush.status === "done" || sPush.status === "running") {
      ghStatus = "running";
      ghDetail = sPush.status === "running" ? sPush.detail : (sCommit.detail || "Publishing to GitHub...");
    }

    let waitStatus = sTrig.status;
    let waitDetail = sTrig.detail || "Waiting for Vercel student project deployment";
    let buildStatus = sBuild.status;
    let buildDetail = sBuild.detail || "Pending Vercel student build";

    // Strictly respect real Vercel state: QUEUED / INITIALIZING remain in waiting stage until BUILDING starts
    if (job.deploymentState === "QUEUED" || job.deploymentState === "INITIALIZING") {
      waitStatus = "running";
      waitDetail = `Deployment ${job.deploymentState}${job.deploymentId ? ` (${job.deploymentId})` : ""} — waiting for build slot…`;
      if (buildStatus === "running") buildStatus = "pending";
    }

    let verifyStatus = "pending";
    let verifyDetail = sVer.detail || sReady.detail || "Waiting to verify live content.json";
    if (sReady.status === "error" || sVer.status === "error") {
      verifyStatus = "error";
      verifyDetail = sVer.status === "error" ? sVer.detail : sReady.detail;
    } else if (sReady.status === "warning" || sVer.status === "warning") {
      verifyStatus = "warning";
      verifyDetail = sVer.detail || sReady.detail;
    } else if (sVer.status === "done") {
      verifyStatus = "done";
      verifyDetail = sVer.detail;
    } else if (sReady.status === "running" || sReady.status === "done" || sVer.status === "running") {
      verifyStatus = "running";
      verifyDetail = sVer.detail || sReady.detail || "Verifying live website content…";
    }

    let finalStatus = "pending";
    let finalDetail = "Awaiting live website confirmation";
    if (job.finished && job.overallStatus === "success") {
      finalStatus = "done";
      finalDetail = "Your changes are now live on the MEDHA student website.";
    } else if (job.finished && job.overallStatus === "error") {
      finalStatus = "error";
      finalDetail = job.error || "Deployment did not complete.";
    } else if (job.finished && job.overallStatus === "warning") {
      finalStatus = "warning";
      finalDetail = "Completed with verification notice.";
    }

    return [
      { key: "s1", label: "Saving content", status: sSave.status, detail: sSave.detail },
      { key: "s2", label: "Publishing to GitHub", status: ghStatus, detail: ghDetail },
      { key: "s3", label: "Waiting for Vercel deployment", status: waitStatus, detail: waitDetail },
      { key: "s4", label: "Vercel building", status: buildStatus, detail: buildDetail },
      { key: "s5", label: "Verifying live website", status: verifyStatus, detail: verifyDetail },
      { key: "s6", label: "Deployment successful", status: finalStatus, detail: finalDetail }
    ];
  }

  function setPublishBtnBusy(isBusy) {
    const btn = $("#publishGitBtn");
    if (!btn) return;
    if (isBusy) {
      btn.disabled = true;
      btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span> Publishing...`;
    } else {
      const hasBlockers = Boolean(appState.publishStatus?.mediaCheck?.blockers?.length);
      btn.disabled = hasBlockers;
      btn.textContent = "Publish, Commit & Push to GitHub";
    }
  }

  function renderDeployProgressUI(job) {
    if (!job) return;
    currentDeployJob = job;

    const sixStages = mapJobToSixStages(job);
    const activeStage = sixStages.find(s => s.status === "running") || sixStages.find(s => s.status === "error" || s.status === "warning") || sixStages[sixStages.length - 1];
    const elapsedMs = job.startedAt ? (Date.now() - new Date(job.startedAt).getTime()) : 0;
    const isSlow = Boolean(job.slowWarning || (!job.finished && elapsedMs > 120 * 1000));
    const elapsedText = formatElapsedSec(job.startedAt);

    const spinner = $("#deployPiSpinner");
    const heading = $("#deployModalHeading");
    const statusTxt = $("#deployModalStatus");
    const stateTag = $("#deployModalStateTag");
    const commitChip = $("#deployModalCommitChip");
    const closeBtn = $("#deployCloseBtn");
    const retryBtn = $("#deployRetryPollBtn");
    const minBtn = $("#deployMinimizeBtn");
    const liveLink = $("#deployLiveSiteLink");

    if (job.shortSha) {
      commitChip.textContent = `Commit ${job.shortSha}${job.deploymentState ? ` · ${job.deploymentState}` : ""}`;
      commitChip.hidden = false;
    } else {
      commitChip.hidden = true;
    }

    $("#deployModalElapsed").textContent = elapsedText;
    $("#activeDeployElapsed").textContent = elapsedText;

    if (job.finished && job.overallStatus === "success") {
      spinner.className = "pi-spinner-wrap is-done";
      heading.textContent = "Deployment Successful";
      statusTxt.textContent = "Your changes are now live on the MEDHA student website.";
      stateTag.className = "tag tag-pub";
      stateTag.textContent = "Live";
      minBtn.hidden = true;
      closeBtn.hidden = false;
      retryBtn.hidden = true;
      const targetUrl = job.productionUrl || job.deploymentUrl || appState.publishStatus?.deployConfig?.liveUrl || "";
      if (targetUrl) {
        liveLink.href = targetUrl;
        liveLink.hidden = false;
      } else {
        liveLink.hidden = true;
      }
    } else if (job.finished && (job.overallStatus === "error" || job.overallStatus === "warning")) {
      spinner.className = job.overallStatus === "error" ? "pi-spinner-wrap is-error" : "pi-spinner-wrap is-done";
      heading.textContent = job.overallStatus === "error" ? "Deployment Failed" : "Deployment Needs Attention";
      statusTxt.textContent = job.error || activeStage.detail || "Check stage details below.";
      stateTag.className = "tag tag-draft";
      stateTag.textContent = job.overallStatus === "error" ? "Failed" : "Notice";
      minBtn.hidden = true;
      closeBtn.hidden = false;
      retryBtn.hidden = false;
      liveLink.hidden = !job.productionUrl;
      if (job.productionUrl) liveLink.href = job.productionUrl;
    } else {
      spinner.className = "pi-spinner-wrap is-spinning";
      heading.textContent = "Publishing MEDHA Website";
      statusTxt.textContent = isSlow
        ? `Deployment is taking longer than expected. (${activeStage.detail || activeStage.label})`
        : (activeStage.detail || `${activeStage.label}…`);
      stateTag.className = "tag tag-info";
      stateTag.textContent = job.deploymentState || "In Progress";
      minBtn.hidden = false;
      closeBtn.hidden = true;
      retryBtn.hidden = !isSlow && publishPollErrors === 0;
      liveLink.hidden = true;
    }

    $("#deployModalStages").innerHTML = sixStages.map(st => `
      <div class="deploy-stage-row is-${esc(st.status)}">
        <span class="deploy-stage-dot" aria-hidden="true">${st.status === "done" ? "✓" : st.status === "error" ? "✕" : st.status === "warning" ? "!" : ""}</span>
        <div class="deploy-stage-text">
          <strong>${esc(st.label)}</strong>
          ${st.detail ? `<span>${esc(st.detail)}</span>` : ""}
        </div>
      </div>
    `).join("");

    const links = [];
    if (job.commitUrl) links.push(`<a href="${esc(job.commitUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">GitHub Commit ${esc(job.shortSha)} ↗</a>`);
    if (job.inspectorUrl) links.push(`<a href="${esc(job.inspectorUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Vercel Build Logs ↗</a>`);
    const linksBox = $("#deployModalLinks");
    if (links.length) {
      linksBox.innerHTML = links.join("");
      linksBox.hidden = false;
    } else {
      linksBox.hidden = true;
    }

    // Update minimized banner
    const banner = $("#activeDeployBanner");
    if (!job.finished && deployModalMinimized) {
      $("#activeDeployTitle").textContent = isSlow ? "Deployment is taking longer than expected…" : `Publishing MEDHA Website (${activeStage.label})`;
      $("#activeDeploySub").textContent = activeStage.detail || "Tracking Vercel student deployment…";
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  function openDeployProgressModal() {
    deployModalMinimized = false;
    if (activePublishJobId) saveActivePublishState(activePublishJobId, false);
    const dlg = $("#deployProgressModal");
    if (dlg && !dlg.open) {
      try { dlg.showModal(); } catch {}
    }
    if (currentDeployJob) renderDeployProgressUI(currentDeployJob);
  }

  function minimizeDeployModal() {
    deployModalMinimized = true;
    if (activePublishJobId) saveActivePublishState(activePublishJobId, true);
    const dlg = $("#deployProgressModal");
    if (dlg && dlg.open) dlg.close();
    if (currentDeployJob) renderDeployProgressUI(currentDeployJob);
  }

  $("#deployMinimizeBtn").onclick = minimizeDeployModal;
  $("#restoreDeployModalBtn").onclick = openDeployProgressModal;
  $("#deployCloseBtn").onclick = () => {
    const dlg = $("#deployProgressModal");
    if (dlg && dlg.open) dlg.close();
    if (currentDeployJob && currentDeployJob.finished) {
      saveActivePublishState(null, false);
    }
  };
  $("#deployRetryPollBtn").onclick = () => {
    if (activePublishJobId) pollPublishJob(activePublishJobId);
  };
  $("#deployProgressModal").addEventListener("cancel", e => {
    if (currentDeployJob && !currentDeployJob.finished) {
      e.preventDefault();
      minimizeDeployModal();
    }
  });

  function startDeployTimers() {
    if (activeDeployElapsedTimer) clearInterval(activeDeployElapsedTimer);
    activeDeployElapsedTimer = setInterval(() => {
      if (currentDeployJob && !currentDeployJob.finished) {
        const el = formatElapsedSec(currentDeployJob.startedAt);
        $("#deployModalElapsed").textContent = el;
        $("#activeDeployElapsed").textContent = el;
      }
    }, 1000);
  }

  function stopDeployTimers() {
    if (activePublishPollTimer) { clearInterval(activePublishPollTimer); activePublishPollTimer = null; }
    if (activeDeployElapsedTimer) { clearInterval(activeDeployElapsedTimer); activeDeployElapsedTimer = null; }
  }

  async function pollPublishJob(jobId) {
    try {
      const res = await api(`/api/publish/job/${encodeURIComponent(jobId)}`);
      publishPollErrors = 0;
      const job = res.job;
      renderJobPipeline(job);
      renderDeployProgressUI(job);
      if (job.finished) {
        stopDeployTimers();
        setPublishBtnBusy(false);
        if (deployModalMinimized) openDeployProgressModal();
        await refreshAll();
        if (job.overallStatus === "success") {
          toast("Live website updated and verified!", "ok");
        } else if (job.overallStatus === "warning") {
          toast("Pushed to GitHub — check Deployment Pipeline Status for verification note.", "info");
        } else {
          toast(job.error || "Deployment pipeline reported an error.", "err");
        }
      }
    } catch (err) {
      publishPollErrors += 1;
      // Do NOT abort or declare deployment failed solely due to a transient polling timeout
      if (publishPollErrors < 8) {
        $("#deployModalStatus").textContent = `Polling interrupted (${err.message}). Retrying…`;
        $("#deployRetryPollBtn").hidden = false;
        return;
      }
      stopDeployTimers();
      setPublishBtnBusy(false);
      $("#deployModalStatus").textContent = `Unable to reach status endpoint (${err.message}). Your GitHub commit was not duplicated — click Check Status Again to resume tracking.`;
      $("#deployRetryPollBtn").hidden = false;
      $("#deployCloseBtn").hidden = false;
      toast(err.message, "err");
    }
  }

  async function restoreActivePublishJobIfAny() {
    const saved = loadSavedPublishState();
    if (!saved || !saved.jobId) return;
    try {
      const res = await api(`/api/publish/job/${encodeURIComponent(saved.jobId)}`);
      const job = res.job;
      if (!job) {
        saveActivePublishState(null, false);
        return;
      }
      activePublishJobId = saved.jobId;
      deployModalMinimized = Boolean(saved.minimized);
      currentDeployJob = job;
      renderJobPipeline(job);
      if (job.finished) {
        saveActivePublishState(null, false);
        $("#activeDeployBanner").hidden = true;
        return;
      }
      setPublishBtnBusy(true);
      startDeployTimers();
      if (deployModalMinimized) {
        renderDeployProgressUI(job);
      } else {
        openDeployProgressModal();
      }
      activePublishPollTimer = setInterval(() => pollPublishJob(activePublishJobId), 2500);
    } catch {
      saveActivePublishState(null, false);
    }
  }

  $("#publishGitBtn").onclick = async () => {
    if (activePublishPollTimer) return;
    const commitMessage = $("#publishCommitMsg").value.trim();
    $("#gitOutputBox").hidden = true;
    setPublishBtnBusy(true);
    publishPollErrors = 0;
    try {
      const res = await api("/api/publish/start", {
        method: "POST",
        body: { commitAndPush: true, commitMessage }
      });
      $("#publishCommitMsg").value = "";
      activePublishJobId = res.jobId;
      currentDeployJob = res.job;
      deployModalMinimized = false;
      saveActivePublishState(activePublishJobId, false);
      renderJobPipeline(res.job);
      openDeployProgressModal();
      startDeployTimers();
      activePublishPollTimer = setInterval(() => pollPublishJob(activePublishJobId), 2500);
      pollPublishJob(activePublishJobId);
    } catch (err) {
      setPublishBtnBusy(false);
      toast(err.message, "err");
    }
  };

  function renderJobPipeline(job) {
    const wrap = $("#publishPipelineWrap");
    if (!job || !wrap) return;
    wrap.hidden = false;

    const badge = $("#pipelineOverallBadge");
    if (job.overallStatus === "success") {
      badge.className = "tag tag-pub";
      badge.textContent = "Live Website Verified";
    } else if (job.overallStatus === "error") {
      badge.className = "tag tag-draft";
      badge.style.background = "var(--danger-bg)";
      badge.style.color = "var(--danger)";
      badge.textContent = "Failed";
    } else if (job.overallStatus === "warning") {
      badge.className = "tag tag-draft";
      badge.textContent = "Action Required";
    } else {
      badge.className = "tag tag-info";
      badge.textContent = "Publishing...";
    }

    const iconMap = { pending: "○", running: "⏳", done: "✅", warning: "⚠️", error: "❌", skipped: "–" };
    $("#publishStageList").innerHTML = (job.stages || []).map(st => `
      <div class="stage-item is-${esc(st.status)}">
        <span class="stage-ic" aria-hidden="true">${iconMap[st.status] || "○"}</span>
        <div class="stage-body">
          <strong>${esc(st.label)}</strong>
          ${st.detail ? `<div class="stage-detail">${esc(st.detail)}</div>` : ""}
        </div>
      </div>
    `).join("");

    const links = [];
    if (job.shortSha) {
      links.push(job.commitUrl
        ? `<a href="${esc(job.commitUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Commit: ${esc(job.shortSha)} ↗</a>`
        : `<span class="code-chip">Commit: ${esc(job.shortSha)}</span>`);
    }
    if (job.inspectorUrl) {
      links.push(`<a href="${esc(job.inspectorUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Vercel Deployment ↗</a>`);
    } else if (job.deploymentUrl) {
      links.push(`<a href="${esc(job.deploymentUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Deployment Preview ↗</a>`);
    }
    if (job.productionUrl) {
      links.push(`<a href="${esc(job.productionUrl)}" target="_blank" rel="noopener" class="btn btn-primary btn-xs">Live Student Website ↗</a>`);
    }

    const linksRow = $("#publishLinksRow");
    if (links.length) {
      linksRow.innerHTML = links.join("");
      linksRow.hidden = false;
    } else {
      linksRow.hidden = true;
    }

    if (job.gitOutput) {
      $("#gitOutputBox").textContent = job.gitOutput;
      $("#gitOutputBox").hidden = false;
    }
  }

  async function renderPublishView() {
    let pub;
    try {
      pub = await api("/api/publish/status");
      appState.publishStatus = pub;
    } catch (err) {
      return toast(err.message, "err");
    }

    $("#publishSummaryGrid").innerHTML = [
      { lbl: "Publish State", val: pub.hasUnpublishedChanges || pub.draftItems.length ? "Drafts Pending" : "Synced", sub: `Last published: ${formatDate(pub.publishedAt)}` },
      { lbl: "Pending Items", val: pub.draftItems.length, sub: "Awaiting publish & push" },
      { lbl: "Git Branch", val: pub.git.available ? pub.git.branch : "N/A", sub: pub.git.status ? "Uncommitted local changes detected" : "Clean working tree" }
    ].map(c => `
      <div class="stat-card">
        <span class="stat-lbl">${esc(c.lbl)}</span>
        <strong class="stat-val" style="font-size:1.35rem">${esc(c.val)}</strong>
        <div class="stat-sub">${esc(c.sub)}</div>
      </div>
    `).join("");

    const gitLines = (pub.git.status || "").trim();
    $("#pendingItemsList").innerHTML = pub.draftItems.length
      ? pub.draftItems.map(d => `
          <div class="item-card">
            <div class="item-card-main">
              <strong>${esc(d.label)}</strong>
              <div class="item-card-meta">${esc(d.type)}</div>
            </div>
            <span class="tag tag-draft">Pending</span>
          </div>
        `).join("")
      : (gitLines
          ? `<div class="alert-box alert-warn"><strong>Pending Git File Changes:</strong><br><code>${esc(gitLines)}</code></div>`
          : `<div class="empty-state">No pending draft items or uncommitted file changes.</div>`);

    const cfg = pub.deployConfig || {};
    const targetBits = [];
    targetBits.push(cfg.liveUrl
      ? `Production URL: <a href="${esc(cfg.liveUrl)}" target="_blank" rel="noopener"><strong>${esc(cfg.liveUrl)}</strong> ↗</a>`
      : `Production URL: <em>Not configured</em> (click <strong>Deployment Settings</strong> to set)`);
    targetBits.push(`Vercel API: <strong>${cfg.hasVercelToken && cfg.vercelProjectId ? "Configured" : "Not configured (checks live URL directly)"}</strong>`);
    $("#deployTargetInfo").innerHTML = targetBits.join(" · ");

    const alerts = [];
    if (pub.mediaCheck.blockers.length) {
      alerts.push(`<div class="alert-box alert-danger"><strong>GitHub Size Blocker (&gt;95 MB):</strong> ${pub.mediaCheck.blockers.map(b => `${esc(b.path)} (${formatBytes(b.sizeBytes)})`).join(", ")}. Replace with external links before pushing to GitHub.</div>`);
    }
    if (pub.mediaCheck.warnings.length) {
      alerts.push(`<div class="alert-box alert-warn"><strong>Large File Notice (&gt;50 MB):</strong> ${pub.mediaCheck.warnings.map(w => `${esc(w.path)} (${formatBytes(w.sizeBytes)})`).join(", ")}.</div>`);
    }
    $("#mediaAlertsBox").innerHTML = alerts.join("");
    if (activePublishPollTimer) setPublishBtnBusy(true);
    else $("#publishGitBtn").disabled = pub.mediaCheck.blockers.length > 0;

    const logs = pub.publishLog || [];
    $("#publishHistoryList").innerHTML = logs.length
      ? `<table><thead><tr><th>Date</th><th>Summary</th><th>GitHub / Vercel</th></tr></thead><tbody>${logs.map(l => `
          <tr>
            <td class="muted-text">${esc(formatDate(l.publishedAt))}</td>
            <td>${esc(l.summary)}</td>
            <td>${l.gitPushed ? `<span class="tag tag-pub">Pushed to GitHub</span>` : `<span class="tag tag-info">Local JSON Only</span>`}</td>
          </tr>
        `).join("")}</tbody></table>`
      : `<div class="empty-state">No publish records yet.</div>`;
  }

  $("#deployConfigBtn").onclick = async () => {
    try {
      const cfg = await api("/api/publish/config");
      openModal("Deployment Settings (Stored Securely in Server admin/.env)", `
        <form id="deployCfgForm" class="stack-form">
          <div class="field">
            <label for="cfgLiveUrl">Live MEDHA Student Website URL (Production Domain)</label>
            <input id="cfgLiveUrl" type="url" value="${esc(cfg.liveUrl || "")}" placeholder="https://your-site.vercel.app">
          </div>
          <div class="field-row">
            <div class="field">
              <label for="cfgProjectId">Vercel Project ID (optional)</label>
              <input id="cfgProjectId" type="text" value="${esc(cfg.vercelProjectId || "")}" placeholder="prj_...">
            </div>
            <div class="field">
              <label for="cfgTeamId">Vercel Team ID (optional)</label>
              <input id="cfgTeamId" type="text" value="${esc(cfg.vercelTeamId || "")}" placeholder="team_...">
            </div>
          </div>
          <div class="field">
            <label for="cfgToken">Vercel API Token (${cfg.hasVercelToken ? "currently saved — leave blank to keep" : "optional, stored only on server"})</label>
            <input id="cfgToken" type="password" placeholder="Paste new Vercel token (never sent back to browser)">
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save Settings</button>
          </div>
        </form>
      `);
      $("#deployCfgForm").onsubmit = async e => {
        e.preventDefault();
        try {
          await api("/api/publish/config", {
            method: "POST",
            body: {
              liveUrl: $("#cfgLiveUrl").value.trim(),
              vercelProjectId: $("#cfgProjectId").value.trim(),
              vercelTeamId: $("#cfgTeamId").value.trim(),
              vercelToken: $("#cfgToken").value.trim()
            }
          });
          closeModal();
          await renderPublishView();
          toast("Deployment settings saved securely on server.", "ok");
        } catch (err) { toast(err.message, "err"); }
      };
    } catch (err) { toast(err.message, "err"); }
  };

  /* ---- 8. Self-Hosted Internal Analytics & Connection Diagnostics ---- */
  let analyticsWired = false;
  let analyticsLastRefreshAt = null;
  let analyticsLastDiag = null;

  function rangeDisplayLabel(range, report) {
    if (report && report.startDate && report.endDate) {
      return `${report.startDate} to ${report.endDate} IST`;
    }
    if (range === "all") {
      if (report && report.earliestDate) {
        return `All time (${report.earliestDate} to ${report.latestDate || "today"} IST)`;
      }
      return "All time";
    }
    return { today: "Today (IST)", "7d": "Last 7 days (IST)", "30d": "Last 30 days (IST)" }[range] || "Last 30 days (IST)";
  }

  function syncAnalyticsDatePills(activeRange = appState.analytics.range) {
    $$("#analyticsDatePills [data-range]").forEach(el => {
      el.classList.toggle("active", el.dataset.range === activeRange);
    });
  }

  function renderAnalyticsDiagnosticsPanel(diag, report) {
    const badge = $("#anaDiagBadge");
    const msg = $("#anaDiagMessage");
    if (diag) analyticsLastDiag = diag;
    const d = analyticsLastDiag;
    const r = report || appState.analytics.report;

    $("#diagSelectedRange").textContent = rangeDisplayLabel(appState.analytics.range, r);
    $("#diagLastRefresh").textContent = analyticsLastRefreshAt ? formatDate(analyticsLastRefreshAt) : "Not refreshed yet";

    const syncEl = $("#diagLastSync");
    if (syncEl) {
      if (d && !d.storageConnected && d.storage) {
        syncEl.textContent = "Failed (Storage Error)";
      } else if (r && r.unavailable) {
        syncEl.textContent = "Unavailable (Storage Error)";
      } else if (r && r.cacheMeta) {
        syncEl.textContent = r.cacheMeta.cached
          ? `Cached (${fmtDuration(r.cacheMeta.cacheAgeSec || 0)} ago)`
          : "Live Sync OK";
      } else {
        syncEl.textContent = d && d.storageConnected ? "Connected (Sync Ready)" : "Pending";
      }
    }

    if (!d) return;
    $("#diagStorageType").textContent = (d.storage && d.storage.label) || "Unknown";
    $("#diagLastEvent").textContent = d.lastEventAt ? formatDate(d.lastEventAt) : "None recorded yet";
    $("#diagTotalEvents").textContent = Number.isFinite(d.totalStoredEvents) ? fmtNum(d.totalStoredEvents) : "Unavailable";

    const st = d.diagnosticState || "storage_unavailable";
    if (st === "connected_receiving") {
      badge.className = "tag tag-pub";
      badge.textContent = "Connected and Receiving";
      $("#diagConnStatus").textContent = "Connected and Receiving (Storage + Events OK)";
    } else if (st === "connected_empty" || st === "connected_no_recent") {
      badge.className = "tag tag-info";
      badge.textContent = "Connected — No Recent Events";
      $("#diagConnStatus").textContent = d.studentCheck && d.studentCheck.ok ? "Storage + Student API OK (0 Events)" : "Connected — No Recent Events";
    } else if (st === "sync_pending") {
      badge.className = "tag tag-storage-pending";
      badge.textContent = "Synchronization Pending";
      $("#diagConnStatus").textContent = "Synchronization Pending";
    } else if (st === "invalid_config" || st === "config_missing") {
      badge.className = "tag tag-draft";
      badge.textContent = "Storage Configuration Missing";
      $("#diagConnStatus").textContent = "Storage Configuration Missing";
    } else if (st === "auth_failed") {
      badge.className = "tag tag-draft";
      badge.textContent = "Authentication Failed";
      $("#diagConnStatus").textContent = "Authentication Failed";
    } else if (st === "rate_limited") {
      badge.className = "tag tag-storage-pending";
      badge.textContent = "API Rate Limited";
      $("#diagConnStatus").textContent = d.retryAfterSec ? `Rate Limited (Retry ${d.retryAfterSec}s)` : "API Rate Limited";
    } else {
      badge.className = "tag tag-draft";
      badge.textContent = "Storage Unavailable";
      $("#diagConnStatus").textContent = st === "student_api_failure" ? "Student API Unavailable" : "Storage Unavailable";
    }
    msg.textContent = d.diagnosticLabel || "Analytics connection status updated.";
  }

  async function runAnalyticsDiagnostics(verifyStudent = true, showToast = false) {
    const btn = $("#checkAnalyticsConnBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Checking…";
    }
    try {
      const diag = await api(`/api/analytics/diagnostics?verifyStudent=${verifyStudent ? "1" : "0"}`);
      renderAnalyticsDiagnosticsPanel(diag, appState.analytics.report);
      if (["student_api_failure", "storage_failure", "invalid_config", "auth_failed", "rate_limited"].includes(diag.diagnosticState)) {
        toast(diag.diagnosticLabel, "err");
      } else if (showToast) {
        toast(diag.diagnosticLabel, "ok");
      }
    } catch (err) {
      $("#anaDiagBadge").className = "tag tag-draft";
      $("#anaDiagBadge").textContent = "Check Failed";
      $("#anaDiagMessage").textContent = err.message || "Unable to verify connection.";
      if (showToast) toast(err.message || "Diagnostics check failed.", "err");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Check Analytics Connection";
      }
    }
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}h ${m}m ${rem}s`;
    if (m > 0) return `${m}m ${rem}s`;
    return `${rem}s`;
  }

  function fmtHours(sec) {
    const hrs = (Math.max(0, Number(sec) || 0) / 3600);
    return `${hrs.toFixed(2)} hrs`;
  }

  function fmtNum(val) {
    return Number(val || 0).toLocaleString();
  }

  function sortItems(list, sortSpec, numericKeys) {
    const { key, dir } = sortSpec;
    const mult = dir === "asc" ? 1 : -1;
    const isNum = numericKeys.includes(key);
    return list.slice().sort((a, b) => {
      if (isNum) return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * mult;
      return String(a[key] || "").localeCompare(String(b[key] || ""), undefined, { numeric: true }) * mult;
    });
  }

  function bindAnalyticsControls() {
    if (analyticsWired) return;
    analyticsWired = true;

    $("#analyticsDatePills").addEventListener("click", e => {
      const btn = e.target.closest("[data-range]");
      if (!btn) return;
      appState.analytics.range = btn.dataset.range;
      syncAnalyticsDatePills(appState.analytics.range);
      renderAnalyticsDiagnosticsPanel(analyticsLastDiag, appState.analytics.report);
      loadAnalyticsReport();
    });

    $("#anaFilterClass").onchange = e => {
      appState.analytics.classFilter = e.target.value;
      appState.analytics.termFilter = "all";
      populateAnalyticsDropdowns();
      loadAnalyticsReport();
    };

    $("#anaFilterTerm").onchange = e => {
      appState.analytics.termFilter = e.target.value;
      loadAnalyticsReport();
    };

    $("#anaFilterLevel").onchange = e => {
      appState.analytics.levelFilter = e.target.value;
      loadAnalyticsReport();
    };

    if ($("#anaFilterLanguage")) {
      $("#anaFilterLanguage").onchange = e => {
        appState.analytics.languageFilter = e.target.value;
        loadAnalyticsReport();
      };
    }

    $("#anaChapterSearch").oninput = e => {
      appState.analytics.chapterSearch = e.target.value.trim().toLowerCase();
      renderAnalyticsReportContent();
    };

    $("#anaVideoSearch").oninput = e => {
      appState.analytics.videoSearch = e.target.value.trim().toLowerCase();
      renderAnalyticsReportContent();
    };

    if ($("#anaManualSearch")) {
      $("#anaManualSearch").oninput = e => {
        appState.analytics.manualSearch = e.target.value.trim().toLowerCase();
        renderAnalyticsReportContent();
      };
    }

    let lastManualRefreshMs = 0;
    $("#analyticsRefreshBtn").onclick = () => {
      const nowMs = Date.now();
      const force = (nowMs - lastManualRefreshMs) > 5000;
      if (force) lastManualRefreshMs = nowMs;
      loadAnalyticsReport(force);
      runAnalyticsDiagnostics(false, false);
    };

    $("#checkAnalyticsConnBtn").onclick = () => runAnalyticsDiagnostics(true, true);
  }

  function renderAnalyticsView() {
    bindAnalyticsControls();
    syncAnalyticsDatePills(appState.analytics.range);
    populateAnalyticsDropdowns();
    loadAnalyticsReport(false);
    runAnalyticsDiagnostics(true, false);
  }

  async function loadAnalyticsReport(forceRefresh = false) {
    const ana = appState.analytics;
    const seq = ++ana.reqSeq;
    ana.loading = true;
    ana.error = "";
    const loadingBadge = $("#analyticsLoadingBadge");
    if (loadingBadge) loadingBadge.hidden = false;
    $("#analyticsUpdatedText").textContent = "Loading internal analytics…";
    try {
      const qs = new URLSearchParams({
        range: ana.range,
        cls: ana.classFilter,
        term: ana.termFilter,
        level: ana.levelFilter,
        language: ana.languageFilter || "all"
      });
      if (forceRefresh) qs.set("refresh", "1");
      const report = await api(`/api/analytics/summary?${qs.toString()}`);
      if (seq !== ana.reqSeq) return;
      ana.report = report;
      analyticsLastRefreshAt = report.updatedAt || new Date().toISOString();
    } catch (err) {
      if (seq !== ana.reqSeq) return;
      ana.error = err.message || "Failed to load analytics report.";
    } finally {
      if (seq !== ana.reqSeq) return;
      ana.loading = false;
      if (loadingBadge) loadingBadge.hidden = true;
      populateAnalyticsDropdowns();
      renderAnalyticsReportContent();
    }
  }

  function populateAnalyticsDropdowns() {
    const data = appState.content || { classes: [], terms: [] };
    const ana = appState.analytics;
    const classes = (data.classes || []).slice().sort(byOrder);

    $("#anaFilterClass").innerHTML = `<option value="all">All Classes</option>` +
      classes.map(c => `<option value="${esc(c.cls)}"${String(ana.classFilter) === String(c.cls) ? " selected" : ""}>${esc(c.name || `Class ${c.cls}`)}</option>`).join("");

    const terms = (data.terms || []).filter(t => ana.classFilter === "all" || String(t.cls) === String(ana.classFilter)).sort(byOrder);
    $("#anaFilterTerm").innerHTML = `<option value="all">All Terms</option>` +
      terms.map(t => `<option value="${esc(t.termKey)}"${String(ana.termFilter) === String(t.termKey) ? " selected" : ""}>${ana.classFilter === "all" ? `Class ${t.cls} — ` : ""}${esc(t.label)}</option>`).join("");

    $("#anaFilterLevel").value = ana.levelFilter || "all";
    if ($("#anaFilterLanguage")) $("#anaFilterLanguage").value = ana.languageFilter || "all";
  }

  function renderAnalyticsReportContent() {
    const ana = appState.analytics;
    const banner = $("#analyticsBanner");
    const body = $("#analyticsBody");

    if (ana.loading) return;

    if (ana.error) {
      body.hidden = true;
      $("#analyticsUpdatedText").textContent = "Unable to retrieve analytics report.";
      banner.innerHTML = `<div class="alert-box alert-danger"><strong>Analytics Error:</strong> ${esc(ana.error)}</div>`;
      return;
    }

    const report = ana.report;
    if (!report) {
      body.hidden = true;
      return;
    }

    const storageLabel = (report.storage && report.storage.label) ? ` · Storage: ${report.storage.label}` : "";
    const tz = report.timezone || "Asia/Kolkata";
    const rangeText = ` (${rangeDisplayLabel(report.range, report)})`;
    syncAnalyticsDatePills(report.range || ana.range);
    renderAnalyticsDiagnosticsPanel(analyticsLastDiag, report);
    if (report.unavailable) {
      body.hidden = true;
      $("#analyticsUpdatedText").textContent = `Analytics storage unavailable${rangeText}${storageLabel} · ${tz}`;
      banner.innerHTML = `<div class="alert-box alert-danger"><strong>Analytics Unavailable:</strong> ${esc(report.unavailableReason || report.error || "Analytics storage cannot be read right now.")}</div>`;
      return;
    }
    const cacheTag = report.cacheMeta
      ? (report.cacheMeta.cached ? ` · Cached (${fmtDuration(report.cacheMeta.cacheAgeSec || 0)} ago)` : " · Live")
      : "";
    $("#analyticsUpdatedText").textContent = `Last synced: ${formatDate((report.cacheMeta && report.cacheMeta.syncedAt) || report.updatedAt)}${cacheTag}${rangeText}${storageLabel} · ${tz}`;

    const s = report.summary || {};
    const totalActivity = (s.totalVisits || 0) + (s.totalClassOpens || 0) + (s.totalChapterOpens || 0) + (s.totalVideoClicks || 0) + (s.totalVideosPlayed || 0);
    const alerts = [];
    if (report.storage && report.storage.mode === "github-analytics" && !report.historicalMigrated) {
      alerts.push(`<div class="alert-box alert-info" style="margin-bottom:10px"><strong>Historical Analytics Notice:</strong> Earlier Vercel Blob analytics are temporarily unavailable until Blob migration finishes. Live GitHub-backed analytics remain active below.</div>`);
    }
    if (totalActivity === 0) {
      alerts.push(`<div class="alert-box alert-warn">No analytics events recorded yet for this date range and filter selection.</div>`);
    }
    banner.innerHTML = alerts.join("");
    body.hidden = false;

    renderAnalyticsKpis(report.summary || {}, Boolean(report.filtered));
    renderVisitorTrendChart(report.dailyTrend || []);
    renderDifficultyComparison(report.difficulty || {});
    renderLanguageComparison(report.languages || {});
    renderAnalyticsClassesTable(report.classes || []);
    renderAnalyticsChaptersTable(report.chapters || []);
    renderAnalyticsVideosTable(report.videos || []);
    renderAnalyticsManualsSection(report.manuals || [], report.difficulty || {}, report.languages || {}, report.summary || {});
  }

  function renderAnalyticsKpis(s, isFiltered = false) {
    const siteWideNote = isFiltered ? " (Site-wide)" : "";
    const cards = [
      { lbl: "Total Website Visits", val: fmtNum(s.totalVisits), sub: `${fmtNum(s.totalPageViews !== undefined ? s.totalPageViews : s.totalVisits)} page views${siteWideNote}` },
      { lbl: "Estimated Unique Visitors", val: fmtNum(s.uniqueVisitors), sub: `Anonymous estimate (deduplicated)${siteWideNote}` },
      { lbl: "Total Class Opens", val: fmtNum(s.totalClassOpens), sub: `${fmtNum(s.totalTermOpens)} term opens` },
      { lbl: "Total Chapter Opens", val: fmtNum(s.totalChapterOpens), sub: "Chapter expansions" },
      { lbl: "Total Video Clicks", val: fmtNum(s.totalVideoClicks), sub: "Video modal clicks" },
      { lbl: "Total Videos Played", val: fmtNum(s.totalVideosPlayed), sub: `${fmtNum(s.totalVideoCompletes || 0)} completions` },
      { lbl: "Total Watch Hours", val: fmtHours(s.totalWatchSeconds), sub: `${fmtDuration(s.totalWatchSeconds)} active total` },
      { lbl: "Average Watch Time", val: fmtDuration(s.avgWatchSeconds), sub: "Per playback session" }
    ];
    $("#analyticsKpiGrid").innerHTML = cards.map(c => `
      <div class="stat-card">
        <div class="stat-label">${esc(c.lbl)}</div>
        <div class="stat-val">${esc(c.val)}</div>
        <div class="stat-sub">${esc(c.sub)}</div>
      </div>
    `).join("");
  }

  function renderVisitorTrendChart(trend) {
    const el = $("#chartVisitorTrend");
    if (!trend.length) {
      el.innerHTML = `<div class="empty-state">No visits recorded in this date range yet.</div>`;
      return;
    }
    const W = 540, H = 185, PAD_L = 40, PAD_R = 14, PAD_T = 16, PAD_B = 28;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;
    const maxVal = Math.max(1, ...trend.flatMap(d => [d.visits || 0, d.uniqueVisitors || 0]));
    const xAt = i => trend.length === 1 ? PAD_L + plotW / 2 : PAD_L + (i / (trend.length - 1)) * plotW;
    const yAt = v => PAD_T + plotH - ((Number(v) || 0) / maxVal) * plotH;

    const makePts = key => trend.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d[key]).toFixed(1)}`).join(" ");
    const gridYs = [0, 0.5, 1].map(f => {
      const val = Math.round(maxVal * f);
      const y = yAt(val).toFixed(1);
      return `<line x1="${PAD_L}" y1="${y}" x2="${W - PAD_R}" y2="${y}" stroke="#e3e7f3" stroke-dasharray="3 3"/><text x="${PAD_L - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="10" fill="#6b7294">${val}</text>`;
    }).join("");

    const labelStep = Math.max(1, Math.ceil(trend.length / 6));
    const xLabels = trend.map((d, i) => {
      if (i % labelStep !== 0 && i !== trend.length - 1) return "";
      const shortDate = String(d.date || "").slice(5);
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#6b7294">${esc(shortDate)}</text>`;
    }).join("");

    const dots = trend.map((d, i) => {
      const cx = xAt(i).toFixed(1);
      const tip = `${d.date}: ${d.visits} visits, ${d.uniqueVisitors} unique visitors`;
      return `
        <circle cx="${cx}" cy="${yAt(d.visits).toFixed(1)}" r="3.5" fill="#2d479e"><title>${esc(tip)}</title></circle>
        <circle cx="${cx}" cy="${yAt(d.uniqueVisitors).toFixed(1)}" r="3.5" fill="#18864b"><title>${esc(tip)}</title></circle>
      `;
    }).join("");

    el.innerHTML = `
      <svg class="svg-trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily website visits trend">
        ${gridYs}
        ${trend.length > 1 ? `<polyline fill="none" stroke="#2d479e" stroke-width="2.2" points="${makePts("visits")}"/>` : ""}
        ${trend.length > 1 ? `<polyline fill="none" stroke="#18864b" stroke-width="2.2" points="${makePts("uniqueVisitors")}"/>` : ""}
        ${dots}
        ${xLabels}
      </svg>
      <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:0.8rem;margin-top:6px;color:var(--muted)">
        <span><strong style="color:#2d479e">●</strong> Total Visits</span>
        <span><strong style="color:#18864b">●</strong> Unique Visitors</span>
      </div>
    `;
  }

  function renderLanguageComparison(langs) {
    const el = $("#chartLanguage");
    if (!el) return;
    const keys = [
      { key: "en", label: "English", cls: "bar-fill" },
      { key: "ta", label: "Tamil (தமிழ்)", cls: "bar-fill-gold" }
    ];
    if (langs && langs.unspecified && (langs.unspecified.clicks > 0 || langs.unspecified.playbackSessions > 0 || langs.unspecified.totalWatchSeconds > 0)) {
      keys.push({ key: "unspecified", label: "Unspecified", cls: "bar-fill-green" });
    }
    const maxSec = Math.max(1, ...keys.map(k => (langs && langs[k.key] && langs[k.key].totalWatchSeconds) || 0));
    el.innerHTML = `
      <div class="lang-cards">
        ${keys.map(k => {
          const d = (langs && langs[k.key]) || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${esc(k.label)}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${k.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Total Watch: <strong>${fmtHours(d.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(d.totalWatchSeconds)})</span><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderDifficultyComparison(diff) {
    const levels = [
      { key: "low", label: "Easy Level", cls: "bar-fill-green" },
      { key: "medium", label: "Medium Level", cls: "bar-fill-gold" },
      { key: "high", label: "High Level", cls: "bar-fill" }
    ];
    const maxSec = Math.max(1, ...levels.map(l => (diff[l.key] && diff[l.key].totalWatchSeconds) || 0));
    $("#chartDifficulty").innerHTML = `
      <div class="diff-cards">
        ${levels.map(l => {
          const d = diff[l.key] || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, avgWatchSeconds: 0, manualOpens: 0, manualDownloads: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${l.label}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${l.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Video Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Watch Time: <strong>${fmtDuration(d.totalWatchSeconds)}</strong><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong><br>
                Manuals: <strong>${fmtNum(d.manualOpens || 0)}</strong> opens · <strong>${fmtNum(d.manualDownloads || 0)}</strong> downloads
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderLanguageComparison(langs) {
    const el = $("#chartLanguage");
    if (!el) return;
    const keys = [
      { key: "en", label: "English", cls: "bar-fill" },
      { key: "ta", label: "Tamil (தமிழ்)", cls: "bar-fill-gold" }
    ];
    if (langs && langs.unspecified && (langs.unspecified.clicks > 0 || langs.unspecified.playbackSessions > 0 || langs.unspecified.totalWatchSeconds > 0)) {
      keys.push({ key: "unspecified", label: "Unspecified", cls: "bar-fill-green" });
    }
    const maxSec = Math.max(1, ...keys.map(k => (langs && langs[k.key] && langs[k.key].totalWatchSeconds) || 0));
    el.innerHTML = `
      <div class="lang-cards">
        ${keys.map(k => {
          const d = (langs && langs[k.key]) || { clicks: 0, playbackSessions: 0, totalWatchSeconds: 0, watchHours: 0, avgWatchSeconds: 0 };
          const pct = Math.round(((d.totalWatchSeconds || 0) / maxSec) * 100);
          return `
            <div class="diff-card">
              <strong>${esc(k.label)}</strong>
              <div class="bar-track" style="margin-bottom:8px"><div class="bar-fill ${k.cls}" style="width:${pct}%"></div></div>
              <div class="diff-stat">
                Clicks: <strong>${fmtNum(d.clicks)}</strong><br>
                Played: <strong>${fmtNum(d.playbackSessions)}</strong><br>
                Total Watch: <strong>${fmtHours(d.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(d.totalWatchSeconds)})</span><br>
                Avg Watch: <strong>${fmtDuration(d.avgWatchSeconds)}</strong>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderAnalyticsClassesTable(classes) {
    const sorted = classes.slice().sort((a, b) => Number(a.cls) - Number(b.cls));
    if (!sorted.length) {
      $("#analyticsClassesTable").innerHTML = `<div class="empty-state">No classes configured.</div>`;
      return;
    }
    const sel = String(appState.analytics.classFilter);
    $("#analyticsClassesTable").innerHTML = `
      <table>
        <thead>
          <tr><th>Class</th><th>Opens</th><th>Chapter Opens</th><th>Video Clicks</th><th>Videos Played</th><th>Watch Time</th></tr>
        </thead>
        <tbody>
          ${sorted.map(c => `
            <tr class="clickable-row${sel === String(c.cls) ? " is-active" : ""}" data-ana-cls="${esc(c.cls)}">
              <td><strong>${esc(c.name || `Class ${c.cls}`)}</strong></td>
              <td>${fmtNum(c.opens)}</td>
              <td>${fmtNum(c.chapterOpens)}</td>
              <td>${fmtNum(c.videoClicks)}</td>
              <td>${fmtNum(c.videosPlayed)}</td>
              <td><strong>${fmtHours(c.totalWatchSeconds)}</strong> <span class="muted-text">(${fmtDuration(c.totalWatchSeconds)})</span></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
    $$("#analyticsClassesTable [data-ana-cls]").forEach(tr => {
      tr.onclick = () => {
        const cls = tr.dataset.anaCls;
        appState.analytics.classFilter = appState.analytics.classFilter === cls ? "all" : cls;
        appState.analytics.termFilter = "all";
        populateAnalyticsDropdowns();
        loadAnalyticsReport();
      };
    });
  }

  function sortIndicator(sortSpec, key) {
    if (sortSpec.key !== key) return " ↕";
    return sortSpec.dir === "asc" ? " ▲" : " ▼";
  }

  function renderAnalyticsChaptersTable(chapters) {
    const ana = appState.analytics;
    const q = ana.chapterSearch;
    const filtered = q
      ? chapters.filter(c => `${c.no} ${c.title} ${c.termLabel} Class ${c.cls}`.toLowerCase().includes(q))
      : chapters;

    $("#anaChapterSectionSub").textContent = ana.classFilter === "all"
      ? `Showing ${filtered.length} chapters dynamically across all classes`
      : `Showing ${filtered.length} chapters for Class ${ana.classFilter}${ana.termFilter !== "all" ? ` · Term ${ana.termFilter}` : ""}`;

    if (!filtered.length) {
      $("#analyticsChaptersTable").innerHTML = `<div class="empty-state">No chapters match current filters.</div>`;
      return;
    }

    const sorted = sortItems(filtered, ana.chapterSort, [
      "cls", "opens", "videoClicks", "videosPlayed", "totalWatchSeconds"
    ]);
    const cols = [
      { key: "cls", label: "Class / Term" },
      { key: "title", label: "Chapter Name" },
      { key: "opens", label: "Chapter Opens" },
      { key: "videoClicks", label: "Video Clicks" },
      { key: "videosPlayed", label: "Videos Played" },
      { key: "totalWatchSeconds", label: "Total Watch Time" }
    ];

    $("#analyticsChaptersTable").innerHTML = `
      <table>
        <thead>
          <tr>${cols.map(col => `<th class="sort-th" data-ch-sort="${col.key}">${col.label}${sortIndicator(ana.chapterSort, col.key)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${sorted.map(c => `
            <tr>
              <td><strong>Class ${esc(c.cls)}</strong><br><span class="muted-text">${esc(c.termLabel)}</span></td>
              <td><strong>${esc(c.no)}</strong> ${esc(c.title)}</td>
              <td>${fmtNum(c.opens)}</td>
              <td>${fmtNum(c.videoClicks)}</td>
              <td>${fmtNum(c.videosPlayed)}</td>
              <td>${fmtDuration(c.totalWatchSeconds)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
    $$("#analyticsChaptersTable [data-ch-sort]").forEach(th => {
      th.onclick = () => {
        const k = th.dataset.chSort;
        if (ana.chapterSort.key === k) ana.chapterSort.dir = ana.chapterSort.dir === "asc" ? "desc" : "asc";
        else ana.chapterSort = { key: k, dir: k === "title" ? "asc" : "desc" };
        renderAnalyticsChaptersTable(chapters);
      };
    });
  }

  function renderAnalyticsVideosTable(videos) {
    const ana = appState.analytics;
    const q = ana.videoSearch;
    const filtered = q
      ? videos.filter(v => {
          const langSearch = v.language === "ta" ? "ta tamil தமிழ்" : v.language === "unspecified" ? "unspecified" : "en english";
          return `${v.title} ${v.videoId} ${v.chapterTitle} ${v.difficultyLevel} ${langSearch} Class ${v.cls}`.toLowerCase().includes(q);
        })
      : videos;

    if (!filtered.length) {
      $("#analyticsVideosTable").innerHTML = `<div class="empty-state">No videos match current filters.</div>`;
      return;
    }

    const sorted = sortItems(filtered, ana.videoSort, [
      "clicks", "playbackSessions", "totalWatchSeconds", "avgWatchSeconds"
    ]);
    const cols = [
      { key: "title", label: "Video Title" },
      { key: "cls", label: "Class" },
      { key: "termLabel", label: "Term" },
      { key: "chapterTitle", label: "Chapter" },
      { key: "difficultyLevel", label: "Difficulty Level" },
      { key: "language", label: "Language" },
      { key: "clicks", label: "Clicks" },
      { key: "playbackSessions", label: "Playback Sessions" },
      { key: "totalWatchSeconds", label: "Total Watch Time" },
      { key: "avgWatchSeconds", label: "Avg Watch / Session" }
    ];

    $("#analyticsVideosTable").innerHTML = `
      <table>
        <thead>
          <tr>${cols.map(col => `<th class="sort-th" data-vid-sort="${col.key}">${col.label}${sortIndicator(ana.videoSort, col.key)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${sorted.map(v => {
            const langNorm = v.language === "ta" ? "ta" : (v.language === "unspecified" ? "unspecified" : "en");
            const langDisplay = langNorm === "ta" ? "தமிழ்" : (langNorm === "unspecified" ? "Unspecified" : "English");
            const langCls = langNorm === "ta" ? "tag-lang-ta" : "tag-lang-en";
            return `
            <tr>
              <td><strong>${esc(v.title || v.videoId)}</strong></td>
              <td>Class ${esc(v.cls)}</td>
              <td>${esc(v.termLabel || "")}</td>
              <td>${esc(v.chapterNo || "")} ${esc(v.chapterTitle || "")}</td>
              <td><span class="tag tag-pub">${esc(levelLabelDisplay(v.difficultyLevel || "low"))}</span></td>
              <td><span class="tag ${langCls}">${esc(langDisplay)}</span></td>
              <td>${fmtNum(v.clicks)}</td>
              <td>${fmtNum(v.playbackSessions)}</td>
              <td>${fmtDuration(v.totalWatchSeconds)}</td>
              <td>${fmtDuration(v.avgWatchSeconds)}</td>
            </tr>
          `;
          }).join("")}
        </tbody>
      </table>
    `;

    $$("#analyticsVideosTable [data-vid-sort]").forEach(th => {
      th.onclick = () => {
        const k = th.dataset.vidSort;
        if (ana.videoSort.key === k) ana.videoSort.dir = ana.videoSort.dir === "asc" ? "desc" : "asc";
        else ana.videoSort = { key: k, dir: ["title", "termLabel", "chapterTitle"].includes(k) ? "asc" : "desc" };
        renderAnalyticsVideosTable(videos);
      };
    });
  }

  function renderAnalyticsManualsSection(manuals, diff = {}, langs = {}, summary = {}) {
    const breakEl = $("#analyticsManualBreakdown");
    const tableEl = $("#analyticsManualsTable");
    if (!breakEl || !tableEl) return;

    const totalOpens = summary.totalManualOpens !== undefined ? summary.totalManualOpens : manuals.reduce((s, m) => s + Number(m.opens || 0), 0);
    const totalDownloads = summary.totalManualDownloads !== undefined ? summary.totalManualDownloads : manuals.reduce((s, m) => s + Number(m.downloads || 0), 0);
    const enD = (langs && langs.en) || {};
    const taD = (langs && langs.ta) || {};
    const easyD = (diff && diff.low) || {};
    const medD = (diff && diff.medium) || {};
    const highD = (diff && diff.high) || {};

    breakEl.innerHTML = `
      <div class="stat-card"><div class="stat-label">Total Manual Opens</div><div class="stat-val">${fmtNum(totalOpens)}</div><div class="stat-sub">View Manual clicks</div></div>
      <div class="stat-card"><div class="stat-label">Total Manual Downloads</div><div class="stat-val">${fmtNum(totalDownloads)}</div><div class="stat-sub">Download Manual clicks</div></div>
      <div class="stat-card"><div class="stat-label">By Difficulty</div><div class="diff-stat">Easy: <strong>${fmtNum(easyD.manualOpens || 0)}</strong> / ${fmtNum(easyD.manualDownloads || 0)} dl<br>Medium: <strong>${fmtNum(medD.manualOpens || 0)}</strong> / ${fmtNum(medD.manualDownloads || 0)} dl<br>High: <strong>${fmtNum(highD.manualOpens || 0)}</strong> / ${fmtNum(highD.manualDownloads || 0)} dl</div></div>
      <div class="stat-card"><div class="stat-label">By Language</div><div class="diff-stat">English: <strong>${fmtNum(enD.manualOpens || 0)}</strong> opens · <strong>${fmtNum(enD.manualDownloads || 0)}</strong> downloads<br>தமிழ்: <strong>${fmtNum(taD.manualOpens || 0)}</strong> opens · <strong>${fmtNum(taD.manualDownloads || 0)}</strong> downloads</div></div>
    `;

    const ana = appState.analytics;
    const q = ana.manualSearch || "";
    const filtered = q
      ? manuals.filter(m => {
          const langSearch = m.language === "ta" ? "ta tamil தமிழ்" : "en english";
          return `${m.title} ${m.manualId} ${m.chapterTitle || ""} ${levelLabelDisplay(m.difficultyLevel)} ${langSearch} Class ${m.cls}`.toLowerCase().includes(q);
        })
      : manuals;

    if (!filtered.length) {
      tableEl.innerHTML = `<div class="empty-state">No GeoGebra Manuals match current filters.</div>`;
      return;
    }

    const sorted = sortItems(filtered, ana.manualSort || { key: "opens", dir: "desc" }, ["opens", "downloads", "cls"]);
    const cols = [
      { key: "title", label: "GeoGebra Manual Title" },
      { key: "cls", label: "Class" },
      { key: "termLabel", label: "Term" },
      { key: "chapterTitle", label: "Chapter" },
      { key: "difficultyLevel", label: "Difficulty Level" },
      { key: "language", label: "Language" },
      { key: "opens", label: "Opens" },
      { key: "downloads", label: "Downloads" }
    ];

    tableEl.innerHTML = `
      <table>
        <thead>
          <tr>${cols.map(col => `<th class="sort-th" data-man-sort="${col.key}">${col.label}${sortIndicator(ana.manualSort || { key: "opens", dir: "desc" }, col.key)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${sorted.map(m => {
            const langNorm = m.language === "ta" ? "ta" : "en";
            const langDisplay = langNorm === "ta" ? "தமிழ்" : "English";
            const langCls = langNorm === "ta" ? "tag-lang-ta" : "tag-lang-en";
            return `
              <tr>
                <td><strong>${esc(m.title || m.manualId)}</strong></td>
                <td>Class ${esc(m.cls)}</td>
                <td>${esc(m.termLabel || "")}</td>
                <td>${m.chapterNo ? `${esc(m.chapterNo)} ${esc(m.chapterTitle || "")}` : "Standalone"}</td>
                <td><span class="tag tag-pub">${esc(levelLabelDisplay(m.difficultyLevel || "low"))}</span></td>
                <td><span class="tag ${langCls}">${esc(langDisplay)}</span></td>
                <td>${fmtNum(m.opens)}</td>
                <td>${fmtNum(m.downloads)}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;

    $$("#analyticsManualsTable [data-man-sort]").forEach(th => {
      th.onclick = () => {
        const k = th.dataset.manSort;
        if (ana.manualSort.key === k) ana.manualSort.dir = ana.manualSort.dir === "asc" ? "desc" : "asc";
        else ana.manualSort = { key: k, dir: ["title", "termLabel", "chapterTitle"].includes(k) ? "asc" : "desc" };
        renderAnalyticsManualsSection(manuals, diff, langs, summary);
      };
    });
  }

  /* ---- Sync Replace Context Banner when selecting Replace Video File ---- */
  $("#videoItemsList").addEventListener("click", e => {
    const repBtn = e.target.closest("[data-replace-video]");
    if (repBtn) {
      setTimeout(() => {
        syncReplaceContextBanner($("#replaceVideoId") ? $("#replaceVideoId").value : repBtn.dataset.replaceVideo);
      }, 0);
    }
  });

  /* ---- Global Preview Handler (Videos & PDFs) ---- */
  document.addEventListener("click", e => {
    const pv = e.target.closest("[data-preview-kind]");
    if (!pv) return;
    const kind = pv.dataset.previewKind;
    const url = pv.dataset.previewUrl || "";
    const title = pv.dataset.previewTitle || "Preview";
    const itemId = pv.dataset.previewId || "";
    const itemStatus = pv.dataset.previewStatus || "";
    const isStaged = pv.dataset.previewStaged === "1";
    const base = (appState.capabilities?.isVercel && appState.liveStudentUrl) ? appState.liveStudentUrl.replace(/\/+$/, "") : "";
    const isManagedBlob = /\.blob\.vercel-storage\.com\//i.test(url);
    const useGithubPreview = isStaged || (!isManagedBlob && !/^https?:\/\//i.test(url) && itemStatus === "draft");
    const resolved = useGithubPreview
      ? (kind === "video" && itemId
        ? `/api/github/preview?videoId=${encodeURIComponent(itemId)}`
        : kind === "chapter-manual" && itemId
          ? `/api/github/preview?chapterManualId=${encodeURIComponent(itemId)}`
          : kind === "manual" && itemId
            ? `/api/github/preview?manualId=${encodeURIComponent(itemId)}`
            : `/api/github/preview?path=${encodeURIComponent(url)}`)
      : isManagedBlob
        ? `/api/blob/preview?url=${encodeURIComponent(url)}`
        : (url.startsWith("http") ? url : base + "/" + url.replace(/^\/+/, ""));

    if (kind === "manual" || kind === "chapter-manual") {
      openModal(`GeoGebra Manual Preview: ${title}`, `
        <iframe class="preview-iframe" src="${esc(resolved)}" title="${esc(title)}"></iframe>
        <div class="form-actions" style="margin-top:12px">
          <a href="${esc(resolved)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Open Manual in New Tab ↗</a>
        </div>
      `);
      return;
    }

    if (kind === "video") {
      const vidId = pv.dataset.previewId || "";
      const vidSize = Number(pv.dataset.previewSize || 0);
      const vidStatus = pv.dataset.previewStatus || "";
      const gd = resolved.match(/^https?:\/\/drive\.google\.com\/file\/d\/([^/?#]+)/i);
      const yt = resolved.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
      let playerHtml;
      let isNative = false;
      if (gd) {
        playerHtml = `<iframe class="preview-iframe" src="https://drive.google.com/file/d/${esc(gd[1])}/preview" allowfullscreen></iframe>`;
      } else if (yt) {
        playerHtml = `<iframe class="preview-iframe" src="https://www.youtube.com/embed/${esc(yt[1])}" allowfullscreen></iframe>`;
      } else {
        isNative = true;
        playerHtml = `<video id="adminPreviewVideo" class="preview-video" src="${esc(resolved)}" controls autoplay playsinline preload="metadata"></video>`;
      }
      const sizeStr = vidSize > 0 ? formatBytes(vidSize) : "Unknown size";
      openModal(`Video Preview: ${title}`, `
        ${playerHtml}
        <div id="adminPreviewMeta" class="muted-text" style="margin-top:10px">
          ${isNative ? "Loading video metadata &amp; duration…" : `Size: ${esc(sizeStr)}`}
        </div>
        <div id="adminPreviewWarn" class="alert-box alert-danger" style="margin-top:8px" hidden></div>
        <div class="form-actions" style="margin-top:10px">
          <button type="button" class="btn btn-ghost btn-sm" id="verifyPlaybackBtn">Verify Storage &amp; Student Proxy</button>
        </div>
        <div id="verifyPlaybackResult" class="muted-text" style="margin-top:6px"></div>
        <p class="muted-text" style="margin-top:8px">Path: <code>${esc(url)}</code></p>
      `);
      if (isNative) {
        const pvEl = $("#adminPreviewVideo");
        const metaEl = $("#adminPreviewMeta");
        const warnEl = $("#adminPreviewWarn");
        if (pvEl && typeof pvEl.addEventListener === "function") {
          pvEl.addEventListener("loadedmetadata", () => {
            const dur = Number.isFinite(pvEl.duration) && pvEl.duration > 0 ? fmtDuration(Math.round(pvEl.duration)) : "Unknown duration";
            if (metaEl) metaEl.textContent = `Duration: ${dur} · File Size: ${sizeStr}`;
          });
          pvEl.addEventListener("error", async () => {
            let reason = "Unable to retrieve or play this video. It may be an unsupported codec or unavailable in Private Blob storage.";
            if (isManagedBlob) {
              try {
                const pr = await fetch(resolved, { method: "HEAD", credentials: "same-origin" });
                if (!pr.ok) {
                  const prGet = await fetch(resolved, { method: "GET", headers: { Range: "bytes=0-0" }, credentials: "same-origin" });
                  const j = await prGet.json().catch(() => null);
                  if (j && j.error) reason = j.error;
                }
              } catch {}
            }
            if (metaEl) metaEl.textContent = `File Size: ${sizeStr}`;
            if (warnEl) {
              warnEl.textContent = reason;
              warnEl.hidden = false;
            }
          });
        }
      }
      const vBtn = $("#verifyPlaybackBtn");
      const vRes = $("#verifyPlaybackResult");
      if (vBtn && vRes) {
        vBtn.onclick = async () => {
          vBtn.disabled = true;
          vRes.textContent = "Checking storage access & Range streaming…";
          try {
            const chk = await api("/api/videos/verify-playback", {
              method: "POST",
              body: { videoId: vidId, url, status: vidStatus }
            });
            if (chk.ok) {
              const proxyTxt = chk.studentProxyOk === true ? " · Live Student /api/media Proxy OK" : "";
              vRes.innerHTML = `<span class="tag tag-pub">Verified Playable</span> Size: ${esc(formatBytes(chk.sizeBytes || vidSize))} · MIME: ${esc(chk.contentType || "video/mp4")}${esc(proxyTxt)}`;
            } else {
              vRes.innerHTML = `<span class="tag tag-draft">Verification Failed</span> ${esc(chk.error || "Video could not be retrieved.")}`;
            }
          } catch (err) {
            vRes.innerHTML = `<span class="tag tag-draft">Verification Error</span> ${esc(err.message)}`;
          } finally {
            vBtn.disabled = false;
          }
        };
      }
    }
  });

  /* ---- Boot ---- */
  (async function boot() {
    try {
      const session = await api("/api/auth/session");
      if (session.capabilities) appState.capabilities = session.capabilities;
      if (session.authenticated) {
        appState.authenticated = true;
        appState.username = session.username;
        $("#userLabel").textContent = session.username;
        $("#authScreen").hidden = true;
        $("#adminShell").hidden = false;
        await refreshAll();
        await restoreActivePublishJobIfAny();
      } else {
        appState.envMissing = Boolean(session.envMissing);
        showAuthGate(Boolean(session.setupRequired), Boolean(session.sessionExpired), session.sessionExpired ? "Your session has expired. Please log in again." : "");
      }
    } catch (err) {
      if (err && (err.code === "staging_repo_not_configured" || err.code === "staging_repo_same_as_main" || err.code === "staging_repo_must_be_private")) {
        const panel = $("#migrationSummaryPanel");
        if (panel) panel.innerHTML = `<div class="alert-box alert-danger"><strong>GitHub Staging Configuration Error:</strong> ${esc(err.message)}</div>`;
        toast(err.message, "err");
      } else {
        showAuthGate(false);
        toast("Unable to reach Admin Server. Start locally with: npm start --prefix admin (or node admin/local-server.js)", "err");
      }
    }
  })();
})();
