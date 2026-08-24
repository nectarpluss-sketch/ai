# AI M580 — Product Requirements Document

Last updated: 2026-08-24 (iteration 7 — video chunking + provider hardening)

## Overview
AI M580 is a full-stack Arabic-first AI mobile app on Expo + FastAPI + MongoDB.
It offers streaming AI chat, AI image generation, AI video generation with automatic
chunking + Arabic voice-over, real image search from the internet, image-to-image
editing, and a manual subscription system for PRO/PREMIUM plans.

All generative-media traffic (T2I / T2V / I2V / Arabic TTS) goes through
**WaveSpeedAI**. Chat and Vision analysis go through the **Emergent LLM Key**.

## Iteration 7 changes (root-cause fix for "Provider rejected" video error)
1. **Video chunk limit corrected**: `V_CHUNK_MAX_SECONDS` was 20s → now **10s** to match
   Pruna's *official* p-video docs (duration range 1–10). All user-facing durations
   4–60s are transparently split by `plan_video_chunks()` and merged by ffmpeg.
2. **ffmpeg installed** (`apt-get install -y ffmpeg`) — the container had shipped
   without it, which caused every chunked video to fail during the merge step.
3. **Detailed provider error surfacing**: `poll_until_done()` now includes the
   raw provider message (e.g. `provider failed: <reason>`) in the exception. The
   video job handler writes a full `audit_logs` row (`video.provider_error`) and
   stores an Arabic-friendly message in `media_jobs.error` while keeping the
   raw detail in `media_jobs.error_detail` for admins.
4. **Verified end-to-end** with real WaveSpeed calls:
   - 4s / 8s / 10s → single-chunk generation ✓
   - 15s → chunked 8s+7s, merged with Arabic TTS overlay ✓
   - 20s → chunked 10s+10s, no audio ✓
5. WhatsApp CTA removed from the /subscribe page per user request.

## Manual Subscription System (iteration 6, still active)
- Plans: PRO ($10 / 4,000 credits) & PREMIUM ($18 / 8,000 credits), 30 days.
- `POST /api/subscriptions/request` creates a `pending` row (409 if one already pending).
- `POST /api/admin/subscription-requests/{id}/approve` — atomic claim:
  `updateOne({id, status:'pending'}, {status:'approving'})` before crediting, with a
  best-effort refund + reset if any downstream write fails.
- `POST /api/admin/subscription-requests/{id}/reject` — atomic conditional update.
- Frontend: `/upgrade`, `/subscribe`, admin `طلبات الاشتراك` tab, admin
  `إعدادات الدفع` tab.


## Core Requirements Delivered
1. **Branding**: renamed to “AI M580”. New Neural-Core app icon set (icon.png,
   adaptive-icon.png, favicon.png). App shell colors, typography, and layout preserved.
2. **Media generation via WaveSpeedAI**:
   - Cheapest text-to-image: `pruna-ai/p-image/text-to-image` ($0.005/image).
   - Text-to-video: `pruna-ai/p-video/text-to-video` (720p/1080p, up to 20s per chunk).
   - Image-to-video: `pruna-ai/p-video/image-to-video` (first chunk seeded from a
     user-uploaded image).
   - Arabic TTS: `inworld/inworld-1.5-mini/text-to-speech` with `Nour` (female) and
     `Omar` (male) voice IDs.
3. **Video pipeline**: 4–60 seconds supported. Requests >20s are split into <=20s
   chunks, generated concurrently, downloaded, and merged with **ffmpeg**. Optional
   Arabic voice-over is generated via WaveSpeed Inworld and overlaid on the final MP4.
   Users can disable audio.
4. **Credits system**:
   - Deterministic cost table: 1 USD = 1000 credits.
   - `POST /api/media/estimate` returns an upfront cost breakdown and sufficiency check.
   - Credits are **checked before** submission and **deducted only after** the job
     completes successfully.
   - New users receive 100 credits at signup. Admins are exempt from checks.
5. **Admin dashboard (backend API)**: `hzamm586@gmail.com` / `Mohammad@2021`
   is seeded as the initial admin on every startup. All `/api/admin/*` endpoints are
   role-guarded:
   - `GET /admin/stats`, `GET /admin/users`, `GET /admin/users/{id}`, `GET /admin/logs`
   - `PATCH /admin/users/{id}/credits`, `PATCH /admin/users/{id}/role`,
     `PATCH /admin/users/{id}/active`, `DELETE /admin/users/{id}`
   - `GET /admin/content/images`, `GET /admin/content/videos`
   - Every admin mutation is written to `db.audit_logs`.
6. **Vision AI builder**: `POST /api/apps/generate-from-image` accepts an uploaded
   image (via `/api/images/upload`) and asks GPT-5.4 to describe an app matching the
   image before generating the spec. The frontend Builder screen has a discreet “+”
   button that keeps the existing input layout intact.

## API Surface
- Auth: `/api/auth/{register,login,logout,me}`
- Chat: `/api/chat` (SSE), `/api/conversations` CRUD
- Images: `/api/images/generate`, `/api/images/upload`, `/api/images`, `/api/images/{id}` DELETE
- Media: `/api/pricing`, `/api/media/estimate`, `/api/media/video`, `/api/media/jobs/{id}`
- Videos: `/api/videos` list, `/api/videos/{id}` DELETE, `/api/video/status?id=` legacy
- App builder: `/api/apps` list, `/api/apps/generate`, `/api/apps/generate-from-image`,
  `/api/apps/{id}` GET/DELETE, `/api/apps/{id}/edit`, `/api/apps/{id}/versions/{n}`
- Admin: as listed above
- Files: `/api/files/{path}` (Bearer or `?token=` query, per-owner)

## Storage
- MongoDB collections: `users`, `revoked_tokens`, `conversations`, `messages`,
  `images`, `videos`, `media_jobs`, `app_projects`, `app_versions`,
  `audit_logs`, `credit_transactions`.
- Generated media artifacts stored in Emergent Object Storage under `ai-m580/`.

## Secrets (backend/.env only)
- `MONGO_URL`, `DB_NAME`
- `EMERGENT_LLM_KEY` (chat + vision)
- `WAVESPEED_API_KEY` (all media generation)
- `JWT_SECRET`, `JWT_EXPIRE_DAYS`
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` (initial admin seed)
