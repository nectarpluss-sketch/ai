"""
WaveSpeedAI HTTP client + credit-cost helpers.

All secrets stay in this module (loaded from os.environ). Never expose the API
key or raw model IDs to the frontend.
"""
from __future__ import annotations

import asyncio
import math
import os
from typing import Any, Optional

import httpx

WAVESPEED_API_KEY = os.environ.get("WAVESPEED_API_KEY", "")
BASE_URL = "https://api.wavespeed.ai/api/v3"

# ---- Model IDs (fixed) ----
MODEL_T2I = "pruna-ai/p-image/text-to-image"
MODEL_T2V = "pruna-ai/p-video/text-to-video"
MODEL_I2V = "pruna-ai/p-video/image-to-video"
MODEL_TTS = "inworld/inworld-1.5-mini/text-to-speech"

# ---- USD pricing (per WaveSpeedAI docs) ----
PRICE_T2I_USD = 0.005
PRICE_V_720_PER_S_USD = 0.02
PRICE_V_1080_PER_S_USD = 0.04
PRICE_TTS_PER_1K_USD = 0.005

# ---- Credit conversion: 1 USD = 1000 credits ----
# So T2I=5, TTS≈5/K chars, T2V 720p=20/sec, T2V 1080p=40/sec.
USD_TO_CREDITS = 1000.0

# ---- P-Video hard limits ----
# Pruna's official docs cap `duration` at 10 seconds per single request. Anything
# beyond that risks a silent "failed" status from the provider. Longer user-facing
# durations (up to V_MAX_SECONDS) are transparently split by plan_video_chunks()
# and merged back together with ffmpeg — see media_pipeline.py.
V_CHUNK_MAX_SECONDS = 10  # Pruna P-Video documented safe max per single request
V_MIN_SECONDS = 4  # product minimum
V_MAX_SECONDS = 60  # product maximum

# ---- Arabic voice roster (WaveSpeedAI Inworld) ----
AR_VOICES = {
    "female_nour": {"voice_id": "Nour", "label": "نور (أنثى)"},
    "male_omar": {"voice_id": "Omar", "label": "عمر (ذكر)"},
}


def _headers() -> dict:
    return {
        "Authorization": f"Bearer {WAVESPEED_API_KEY}",
        "Content-Type": "application/json",
    }


# ---------------------------------------------------------------------------
# Cost calculator (deterministic — matches documented per-unit prices)
# ---------------------------------------------------------------------------
def usd_to_credits(usd: float) -> int:
    return max(1, math.ceil(float(usd) * USD_TO_CREDITS))


def cost_image() -> int:
    return usd_to_credits(PRICE_T2I_USD)


def cost_video_seconds(duration_s: int, resolution: str) -> int:
    per_sec = PRICE_V_1080_PER_S_USD if resolution == "1080p" else PRICE_V_720_PER_S_USD
    return usd_to_credits(int(duration_s) * per_sec)


def cost_tts_chars(text: str) -> int:
    chars = max(1, len(text or ""))
    return usd_to_credits(math.ceil(chars / 1000.0) * PRICE_TTS_PER_1K_USD)


# ---------------------------------------------------------------------------
# Chunking plan for durations > V_CHUNK_MAX_SECONDS
# ---------------------------------------------------------------------------
def plan_video_chunks(duration_s: int) -> list[int]:
    """Split a requested duration into <=20s chunks as evenly as possible.
    Guarantees: sum(result) == duration_s, all chunks >= 1s and <= 20s."""
    d = max(V_MIN_SECONDS, min(V_MAX_SECONDS, int(duration_s)))
    if d <= V_CHUNK_MAX_SECONDS:
        return [d]
    n_chunks = math.ceil(d / V_CHUNK_MAX_SECONDS)
    base = d // n_chunks
    remainder = d - base * n_chunks
    chunks = [base + (1 if i < remainder else 0) for i in range(n_chunks)]
    return chunks


# ---------------------------------------------------------------------------
# Low-level submit + poll
#
# BILLING SAFETY: WaveSpeed docs explicitly warn — never blindly retry the
# submission POST because a request that was accepted+billed but returned a
# 5xx to the client would be double-billed on retry. So `submit()` retries
# ONLY on 429 (rate limit — request was rejected before billing) and pre-send
# ConnectError (socket never opened). Anything that could have reached the
# billing engine (5xx / read timeout after send) is surfaced immediately and
# the caller decides whether to retry manually.
# The result GET, however, is fully idempotent — `poll_until_done` retries
# freely on 429/5xx/timeouts.
# ---------------------------------------------------------------------------
_POLL_RETRY_STATUSES = {429, 500, 502, 503, 504}


async def submit(model_id: str, payload: dict) -> str:
    if not WAVESPEED_API_KEY:
        raise RuntimeError("WAVESPEED_API_KEY missing")
    delay = 3.0
    last_err: Optional[Exception] = None
    for attempt in range(3):
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10)) as c:
                r = await c.post(f"{BASE_URL}/{model_id}", headers=_headers(), json=payload)
        except httpx.ConnectError as e:
            # Socket never opened — the request could not have reached the
            # billing engine, so retrying is safe.
            last_err = e
            await asyncio.sleep(delay)
            delay = min(delay * 1.7, 20.0)
            continue
        except (httpx.ReadTimeout, httpx.WriteTimeout, httpx.PoolTimeout, httpx.TimeoutException) as e:
            # Request may have been accepted server-side and billed even though
            # the client did not read the response back. DO NOT RETRY.
            raise RuntimeError(f"WaveSpeed submit timed out — no retry to avoid double billing: {e}")

        # Try to parse JSON regardless of status — WaveSpeed sends structured
        # error bodies even on 400/401/402 so we can surface a real message.
        try:
            body = r.json()
        except Exception:  # noqa: BLE001
            body = {"code": r.status_code, "message": r.text[:400]}
        code = int(body.get("code") or r.status_code)
        message = str(body.get("message") or "").strip()

        if "insufficient credits" in message.lower():
            raise RuntimeError("رصيد حساب WaveSpeed غير كافٍ — يرجى شحن رصيد الحساب لدى المزوّد.")

        # ONLY 429 is safe to retry on submission — WaveSpeed did not accept
        # the request so no billing occurred.
        if r.status_code == 429:
            ra = r.headers.get("Retry-After")
            wait = float(ra) if ra and ra.replace(".", "", 1).isdigit() else delay
            last_err = RuntimeError(f"WaveSpeed 429: {message[:200] or 'rate limit'}")
            await asyncio.sleep(min(wait, 30.0))
            delay = min(delay * 1.7, 20.0)
            continue

        # Anything else — including 5xx — is surfaced immediately. Retrying a
        # 5xx would risk duplicate billing if the request had already been
        # accepted by the billing engine.
        if r.status_code >= 400 or code not in (0, 200):
            raise RuntimeError(f"WaveSpeed {r.status_code}: {message or r.text[:200] or 'unknown error'}")

        data = body.get("data") or body
        req_id = data.get("id") or data.get("request_id")
        if not req_id:
            raise RuntimeError("WaveSpeed response missing task ID")
        return str(req_id)

    raise RuntimeError(f"WaveSpeed submit failed after retries: {last_err}")


async def poll_until_done(request_id: str, timeout_s: int = 900, on_progress=None) -> list[str]:
    started = asyncio.get_running_loop().time()
    delay = 2.0
    async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10)) as c:
        while asyncio.get_running_loop().time() - started < timeout_s:
            try:
                r = await c.get(f"{BASE_URL}/predictions/{request_id}/result", headers=_headers())
            except (httpx.RequestError, httpx.TimeoutException):
                # GET is idempotent — always safe to retry.
                await asyncio.sleep(delay)
                delay = min(delay * 1.4, 8.0)
                continue
            if r.status_code in _POLL_RETRY_STATUSES:
                ra = r.headers.get("Retry-After")
                wait = float(ra) if ra and ra.replace(".", "", 1).isdigit() else delay
                await asyncio.sleep(min(wait, 30.0))
                delay = min(delay * 1.4, 8.0)
                continue
            r.raise_for_status()
            body = r.json()
            data = body.get("data") or body
            status = data.get("status")
            if on_progress:
                try:
                    on_progress(status, data)
                except Exception:  # noqa: BLE001
                    pass
            if status == "completed":
                return data.get("outputs") or []
            if status in ("failed", "cancelled", "timeout"):
                # Surface as much detail as WaveSpeed provides — the caller writes this to
                # media_jobs.error so admins can see the exact provider rejection reason.
                err = data.get("error") or data.get("message") or status
                if isinstance(err, dict):
                    err = err.get("message") or err.get("detail") or str(err)
                raise RuntimeError(f"provider {status}: {err}")
            await asyncio.sleep(delay)
            delay = min(delay * 1.4, 8.0)
    raise TimeoutError("WaveSpeed task timed out")


# ---------------------------------------------------------------------------
# High-level convenience wrappers — return (url, prediction_id) for auditability
# ---------------------------------------------------------------------------
async def generate_image(prompt: str, aspect_ratio: str = "1:1", size: int = 1024) -> tuple[str, str]:
    payload = {
        "prompt": prompt,
        "aspect_ratio": aspect_ratio,
        "width": size,
        "height": size,
        "output_format": "png",
        "seed": -1,
    }
    rid = await submit(MODEL_T2I, payload)
    outputs = await poll_until_done(rid, timeout_s=240)
    if not outputs:
        raise RuntimeError("empty output")
    return outputs[0], rid


async def generate_video_text(prompt: str, duration: int, resolution: str = "720p", aspect_ratio: str = "9:16") -> tuple[str, str]:
    duration = max(1, min(V_CHUNK_MAX_SECONDS, int(duration)))
    payload = {
        "prompt": prompt,
        "duration": duration,
        "resolution": resolution,
        "aspect_ratio": aspect_ratio,
        "save_audio": False,
        "seed": -1,
    }
    rid = await submit(MODEL_T2V, payload)
    outputs = await poll_until_done(rid, timeout_s=900)
    if not outputs:
        raise RuntimeError("empty output")
    return outputs[0], rid


async def generate_video_image(image_url: str, prompt: str, duration: int, resolution: str = "720p") -> tuple[str, str]:
    duration = max(1, min(V_CHUNK_MAX_SECONDS, int(duration)))
    payload = {
        "image": image_url,
        "prompt": prompt,
        "duration": duration,
        "resolution": resolution,
        "save_audio": False,
        "seed": -1,
    }
    rid = await submit(MODEL_I2V, payload)
    outputs = await poll_until_done(rid, timeout_s=900)
    if not outputs:
        raise RuntimeError("empty output")
    return outputs[0], rid


async def generate_tts_arabic(text: str, voice_key: str = "female_nour", speaking_rate: float = 1.0) -> tuple[str, str]:
    voice = AR_VOICES.get(voice_key) or AR_VOICES["female_nour"]
    payload = {
        "text": text,
        "voice_id": voice["voice_id"],
        "speaking_rate": max(0.5, min(1.5, float(speaking_rate))),
        "temperature": 1.0,
    }
    rid = await submit(MODEL_TTS, payload)
    outputs = await poll_until_done(rid, timeout_s=240)
    if not outputs:
        raise RuntimeError("empty output")
    return outputs[0], rid


async def download_bytes(url: str) -> bytes:
    async with httpx.AsyncClient(timeout=httpx.Timeout(300, connect=15), follow_redirects=True) as c:
        r = await c.get(url)
        r.raise_for_status()
        return r.content
