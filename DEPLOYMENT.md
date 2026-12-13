# MEDHA Dual-Project Vercel Deployment Guide

MEDHA deploys cleanly as **two separate Vercel projects** sharing one GitHub repository, using persistent storage without a traditional database.

> **Important Naming Rule:** Custom environment variables avoid the `VERCEL_*` prefix (which Vercel reserves for system variables). Always use `MEDHA_VERCEL_TOKEN`, `MEDHA_STUDENT_PROJECT_ID`, and `MEDHA_VERCEL_TEAM_ID`.

---

## 1. Student Website (Public Production Site)

- **Root Directory:** `.` *(repository root)*
- **Framework Preset:** `Other`
- **Build Command:** *(empty)*
- **Output Directory:** *(empty)*
- **Security Isolation:** [vercel.json](vercel.json) blocks `/admin`, `/admin/*`, `/lib/*`, `/data/analytics.json`, `/.env.example`, and `/DEPLOYMENT.md` via `/api/deny` (`404`).

### Environment Variables (Student Project)
Configure at least one shared persistent storage provider (matching the Admin project):
- `BLOB_READ_WRITE_TOKEN` — Private Vercel Blob token
- *(Or)* `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`

---

## 2. Admin Panel (Separate Protected Site)

- **Root Directory:** `admin`
- **Framework Preset:** `Node.js` *(auto-detected via `admin/package.json` & `admin/server.js`)*
- **Install Command:** *(Default — runs `npm install` inside `admin/`)*
- **Build Command:** *(Default / Leave empty)*
- **Output Directory:** *(Default / Leave empty)*

### Environment Variables (Admin Project)
| Variable | Required | Purpose |
|---|---|---|
| `MEDHA_ADMIN_USER` | Yes (Vercel) | Admin portal login username |
| `MEDHA_ADMIN_PASS` | Yes (Vercel) | Admin portal login password *(or `MEDHA_ADMIN_PASS_HASH` + `MEDHA_ADMIN_SALT`)* |
| `MEDHA_SESSION_SECRET` | Yes (Vercel) | Secret (`32+` chars) signing `HttpOnly; Secure` session cookies |
| `BLOB_READ_WRITE_TOKEN` | Yes (Vercel) | Shared Private Blob token for CMS drafts, analytics & large Video/PDF client uploads |
| `GITHUB_TOKEN` | Yes (Publish) | Fine-grained GitHub PAT with `Contents: Read and write` on repo |
| `GITHUB_REPO` | Yes (Publish) | `owner/repo` target repository |
| `GITHUB_BRANCH` | Optional | Production branch (default: `main`) |
| `MEDHA_LIVE_URL` | Yes (Verify) | Public Student Website URL (`https://...`) |
| `MEDHA_VERCEL_TOKEN` | Optional | Vercel API access token for checking Student deployment build state |
| `MEDHA_STUDENT_PROJECT_ID` | Optional | Student Website Vercel Project ID (`prj_...`) |
| `MEDHA_VERCEL_TEAM_ID` | Optional | Vercel Team ID (`team_...`), only if under a team |
| `UPSTASH_REDIS_REST_URL` / `TOKEN` | Optional | Alternative/companion persistent store |

---

## 3. Local Development

```bash
node admin/local-server.js
# or inside admin/: npm start
```

- Student Preview: `http://127.0.0.1:3030/`
- Admin Portal: `http://127.0.0.1:3030/admin/`
- Copy `admin/.env.example` to `admin/.env` if configuring cloud tokens locally (ignored by Git).
