# AI M580 — Product Requirements Document

Last updated: 2026-08-25 (iteration 8 — session persistence + creator identity)

## Overview
AI M580 is a full-stack Arabic-first AI mobile app on Expo + FastAPI + MongoDB.
It offers streaming AI chat, AI image generation, AI video generation with automatic
chunking + Arabic voice-over, real image search from the internet, image-to-image
editing, and a manual subscription system for PRO/PREMIUM plans.

## Iteration 8 changes (final polish requested by user)

1. **Session persistence — root-cause fix**. The previous `AuthContext` cleared
   the token on *any* `/api/auth/me` error, so a transient network hiccup or a
   500 during cold-start silently logged the user out. The new implementation:
   - Stores `access_token` in `SecureStore` (native) / AsyncStorage (web) and a
     JSON snapshot of the user under `aim580_user_cache_v1` (AsyncStorage).
   - On cold start, restores BOTH instantly — the user never sees the login screen
     if a valid token exists on disk.
   - `/api/auth/me` runs in the background AFTER restore. It only clears the
     session on HTTP **401 / 403** (real auth failures). Network errors, 5xx,
     offline launches keep the cached session intact.
   - Adds `AppState` listener so the token is re-validated when the app returns
     to the foreground (fresh credits/plan/role without a full reload).
   - The API client now attaches `.status` to thrown errors so the auth layer
     can distinguish real auth failures from transient failures.

2. **Creator identity — extended**. The chat system prompt now answers three
   variations of the identity question:
   - Who developed you? → `أبو خلف (محمد الصنعاني) قام بتطويري.` (unchanged)
   - Who owns the idea? → `الفكرة: فكرة أحمد الابي.`
   - Combined question → `طوّرني أبو خلف (محمد الصنعاني)، والفكرة: فكرة أحمد الابي.`
   Verified live against the streaming `/api/chat` endpoint for 5 phrasings.

3. Segmind key stored server-side (`.env` → `SEGMIND_API_KEY`) but the provider
   swap itself has NOT been executed. All generation traffic still goes to
   WaveSpeed as agreed with the user.

## Iteration 7 (previous, still active)
- `V_CHUNK_MAX_SECONDS = 10` matches Pruna's documented safe range.
- ffmpeg installed for real chunk merges.
- Provider errors surfaced to `audit_logs` with an Arabic friendly wrapper.

## Iteration 6 (previous, still active)
- Manual subscription flow (PRO $10 / 4,000, PREMIUM $18 / 8,000).
- Atomic pending→approving→approved transition with best-effort rollback.
- Admin subscription requests + payment settings tabs.
- Upgrade + Subscribe screens with dynamic credit / plan CTA.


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
