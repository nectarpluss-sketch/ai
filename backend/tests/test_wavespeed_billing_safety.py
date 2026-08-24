"""
CRITICAL — verify wavespeed.submit() cannot cause double-billing.

Per WaveSpeed docs, blindly retrying a submission POST that may have already
been accepted+billed by the server is what caused the user's balance drop.
This suite proves the fix in /app/backend/wavespeed.py:

  a) 3 sequential 500s → submit() raises on the FIRST 500 (single POST).
  b) 429 → 200 → submit() retries and returns the ID.
  c) httpx.ReadTimeout → submit() raises "no retry to avoid double billing"
     without a second POST.
  d) httpx.ConnectError once then 200 → submit() retries and succeeds.

We use `respx` to mock the httpx transport at the URL level so the exact
number of POSTs made by submit() is observable via .call_count.
"""
from __future__ import annotations

import asyncio
import os

import httpx
import pytest
import respx

# Ensure API key is populated before importing the module (submit() short-circuits
# with "WAVESPEED_API_KEY missing" if empty).
os.environ.setdefault("WAVESPEED_API_KEY", "test-dummy-key")

from backend import wavespeed  # noqa: E402

T2I_URL = f"{wavespeed.BASE_URL}/{wavespeed.MODEL_T2I}"

# Save the original before any monkeypatching to avoid infinite recursion when
# the patch replacement itself calls asyncio.sleep().
_REAL_ASYNCIO_SLEEP = asyncio.sleep


async def _instant_sleep(*_a, **_kw):
    await _REAL_ASYNCIO_SLEEP(0)


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro) if not asyncio.iscoroutine(coro) or asyncio.get_event_loop().is_running() else asyncio.run(coro)


# --- (a) 3 sequential 500s → raise on the FIRST 500, exactly one POST ---
@respx.mock
def test_submit_5xx_no_retry_raises_on_first_500():
    route = respx.post(T2I_URL).mock(side_effect=[
        httpx.Response(500, json={"code": 500, "message": "internal"}),
        httpx.Response(500, json={"code": 500, "message": "internal"}),
        httpx.Response(500, json={"code": 500, "message": "internal"}),
    ])
    # Speed up the (unused) retry sleep in case the code accidentally retries.
    with pytest.raises(RuntimeError) as ei:
        asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    assert "500" in str(ei.value) or "internal" in str(ei.value).lower()
    assert route.call_count == 1, (
        f"5xx MUST NOT be retried (double-billing risk); got {route.call_count} POSTs"
    )


# --- (b) 429 then 200 → retry and return the ID ---
@respx.mock
def test_submit_429_then_200_retries_and_succeeds(monkeypatch):
    # Neutralise the sleep between the 429 and the 200 to keep the test fast.
    monkeypatch.setattr(wavespeed.asyncio, "sleep", _instant_sleep)
    route = respx.post(T2I_URL).mock(side_effect=[
        httpx.Response(429, headers={"Retry-After": "0"},
                       json={"code": 429, "message": "rate limit"}),
        httpx.Response(200, json={"code": 200, "data": {"id": "req-42"}}),
    ])
    rid = asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    assert rid == "req-42"
    assert route.call_count == 2, f"expected 429→200 to make 2 POSTs, got {route.call_count}"


# --- (c) httpx.ReadTimeout → raise, NO retry ---
@respx.mock
def test_submit_read_timeout_raises_no_retry():
    route = respx.post(T2I_URL).mock(side_effect=httpx.ReadTimeout("read timeout"))
    with pytest.raises(RuntimeError) as ei:
        asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    msg = str(ei.value)
    assert "no retry to avoid double billing" in msg, f"unexpected error: {msg}"
    assert route.call_count == 1, (
        f"ReadTimeout must NOT retry (may have been billed); got {route.call_count} POSTs"
    )


# --- (d) ConnectError once then 200 → retry and succeed ---
@respx.mock
def test_submit_connect_error_then_200_retries(monkeypatch):
    monkeypatch.setattr(wavespeed.asyncio, "sleep", _instant_sleep)
    route = respx.post(T2I_URL).mock(side_effect=[
        httpx.ConnectError("cannot open socket"),
        httpx.Response(200, json={"code": 200, "data": {"id": "req-connect-ok"}}),
    ])
    rid = asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    assert rid == "req-connect-ok"
    assert route.call_count == 2


# --- (e) explicit: 4xx client errors are surfaced immediately, no retry ---
@respx.mock
def test_submit_400_no_retry():
    route = respx.post(T2I_URL).mock(return_value=httpx.Response(
        400, json={"code": 400, "message": "bad payload"}))
    with pytest.raises(RuntimeError):
        asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    assert route.call_count == 1


# --- (f) 402/'insufficient credits' → Arabic friendly error, no retry ---
@respx.mock
def test_submit_insufficient_credits_arabic_message():
    route = respx.post(T2I_URL).mock(return_value=httpx.Response(
        402, json={"code": 402, "message": "Insufficient credits, please top up."}))
    with pytest.raises(RuntimeError) as ei:
        asyncio.run(wavespeed.submit(wavespeed.MODEL_T2I, {"prompt": "x"}))
    assert "رصيد" in str(ei.value)
    assert route.call_count == 1
