"""
Iteration 3 backend regression:
  - /api/pricing complete cost table (exact assertions for review-request rows)
  - RBAC sweep (admin vs user vs anon)
  - VoiceOverIn.voice_key optional → admin default applied
  - /api/images/generate surfaces Arabic 'رصيد' error when WaveSpeed balance is 0
  - /api/admin/generations feed shape (cost_credits, cost_usd, prediction_ids, model)
"""
from __future__ import annotations

import os
import time
import uuid
import pytest
import requests

BASE_URL = (os.environ.get("EXPO_BACKEND_URL") or os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "").rstrip("/")
assert BASE_URL, "EXPO_BACKEND_URL not set"
API = f"{BASE_URL}/api"

ADMIN_EMAIL = "hzamm586@gmail.com"
ADMIN_PASSWORD = "Mohammad@2021"

_state: dict = {}


@pytest.fixture(scope="module")
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


def _auth(tok): return {"Authorization": f"Bearer {tok}"}


def test_01_login_admin_and_register_user(s):
    r = s.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert r.status_code == 200, r.text
    _state["admin_token"] = r.json()["access_token"]
    email = f"TEST_it3_{uuid.uuid4().hex[:8]}@example.com"
    r = s.post(f"{API}/auth/register", json={"email": email, "password": "P@ssw0rd12!", "name": "IT3"})
    assert r.status_code == 200, r.text
    _state["user_token"] = r.json()["access_token"]
    _state["user_id"] = r.json()["user"]["id"]
    _state["user_email"] = email


# ---------------- pricing ----------------
def test_02_pricing_public_no_auth(s):
    r = requests.get(f"{API}/pricing")  # fresh, no auth header
    assert r.status_code == 200, r.text
    p = r.json()
    # credit_conversion
    cc = p["credit_conversion"]
    assert cc["credits_per_usd"] == 1000
    assert abs(cc["usd_per_credit"] - 0.001) < 1e-9
    # image
    assert p["image"]["credits"] == 5
    assert p["image"]["usd"] == 0.005
    assert "text-to-image" in p["image"]["model"]

    # video tables
    t720 = p["video_720p_table"]
    t1080 = p["video_1080p_table"]
    assert isinstance(t720, list) and len(t720) == 8
    assert isinstance(t1080, list) and len(t1080) == 8
    durations = [4, 6, 8, 10, 15, 20, 30, 60]
    assert [row["seconds"] for row in t720] == durations
    assert [row["seconds"] for row in t1080] == durations
    for row in t720 + t1080:
        assert set(row) == {"seconds", "credits", "usd", "chunks"}

    # exact rows from review-request
    r4_720 = next(r for r in t720 if r["seconds"] == 4)
    assert r4_720["credits"] == 80 and abs(r4_720["usd"] - 0.08) < 1e-6 and r4_720["chunks"] == [4]
    r60_720 = next(r for r in t720 if r["seconds"] == 60)
    assert r60_720["credits"] == 1200 and abs(r60_720["usd"] - 1.20) < 1e-6 and r60_720["chunks"] == [20, 20, 20]
    r30_1080 = next(r for r in t1080 if r["seconds"] == 30)
    assert r30_1080["credits"] == 1200 and abs(r30_1080["usd"] - 1.20) < 1e-6 and r30_1080["chunks"] == [15, 15]


# ---------------- RBAC ----------------
@pytest.mark.parametrize("path", ["/admin/stats", "/admin/settings", "/admin/generations"])
def test_03_admin_get_rejects_user_403(s, path):
    r = s.get(f"{API}{path}", headers=_auth(_state["user_token"]))
    assert r.status_code == 403, f"{path} => {r.status_code}: {r.text[:120]}"


def test_04_admin_settings_patch_rejects_user(s):
    r = s.patch(f"{API}/admin/settings",
                headers=_auth(_state["user_token"]),
                json={"default_voice_key": "male_omar"})
    assert r.status_code == 403


def test_05_admin_stats_and_settings_200_for_admin(s):
    h = _auth(_state["admin_token"])
    r = s.get(f"{API}/admin/stats", headers=h)
    assert r.status_code == 200
    r = s.get(f"{API}/admin/settings", headers=h)
    assert r.status_code == 200
    st = r.json()
    assert "default_voice_key" in st
    _state["settings_before"] = st


# ---------------- Arabic 'رصيد' error on /images/generate ----------------
def test_06_images_generate_surfaces_arabic_balance_error(s):
    """WaveSpeed account is at $0 — /images/generate must surface the Arabic message.

    NOTE: Cloudflare/ingress rewrites upstream 5xx JSON to its own HTML 502 page for
    external callers, so we hit the backend directly via localhost:8001 to see the
    actual JSONResponse body written by server.py:502.
    """
    LOCAL = "http://127.0.0.1:8001/api"
    h = _auth(_state["admin_token"])
    r = requests.post(f"{LOCAL}/images/generate", headers={**h, "Content-Type": "application/json"},
                      json={"prompt": "قطة صغيرة", "aspect_ratio": "1:1"}, timeout=120)
    assert r.status_code == 502, f"expected 502 while balance=0, got {r.status_code}: {r.text[:200]}"
    body = r.json()
    assert "error" in body, f"body missing 'error' key: {body}"
    assert "رصيد" in body["error"], f"expected Arabic 'رصيد' in error, got: {body['error']}"


# ---------------- Voice-key optional default ----------------
def test_07_video_uses_admin_default_voice_key(s):
    """POST /media/video with voice_over.enabled=true but NO voice_key must fall back to admin default."""
    h = _auth(_state["admin_token"])
    # set admin default → male_omar
    r = s.patch(f"{API}/admin/settings", headers=h, json={"default_voice_key": "male_omar"})
    assert r.status_code == 200, r.text
    payload = {
        "prompt": "لقطة سينمائية للجبال",
        "duration_seconds": 4,
        "resolution": "720p",
        "aspect_ratio": "9:16",
        "mode": "text_to_video",
        "voice_over": {"enabled": True, "text": "مرحبا"},   # no voice_key
    }
    r = s.post(f"{API}/media/video", headers=h, json=payload)
    assert r.status_code == 200, r.text
    jid = r.json()["job_id"]
    _state["failed_job_id"] = jid
    # inspect stored job
    j = s.get(f"{API}/media/jobs/{jid}", headers=h).json()
    # The persisted voice_key on the doc must be 'male_omar' (from admin default)
    assert j.get("voice_key") == "male_omar", (
        f"expected voice_key='male_omar' from admin default, got job={j}"
    )
    # Give the async task a beat to fail on WaveSpeed 0-balance
    time.sleep(4)


# ---------------- failed job row shape via /admin/generations ----------------
def test_08_admin_generations_shape_and_arabic_error(s):
    h = _auth(_state["admin_token"])
    r = s.get(f"{API}/admin/generations", headers=h, params={"limit": 50})
    assert r.status_code == 200, r.text
    feed = r.json()
    assert isinstance(feed, list) and feed, "feed empty"
    jid = _state.get("failed_job_id")
    row = next((x for x in feed if x.get("id") == jid), None)
    assert row is not None, f"job {jid} not in feed"
    # Required shape from review-request
    for k in ("type", "cost_credits", "cost_usd", "prediction_ids", "model"):
        assert k in row, f"missing key {k} in row {row}"
    assert row["type"] == "video"
    assert isinstance(row["prediction_ids"], list)
    # chunk_prediction_ids never written (submission raised before completion) → empty list
    assert row["prediction_ids"] == [], f"failed job should have empty prediction_ids, got {row['prediction_ids']}"
    assert row["model"] and "text-to-video" in row["model"]
    # error must be the Arabic friendly message
    if row.get("error"):
        assert "رصيد" in row["error"], f"expected Arabic 'رصيد' in error, got: {row['error']}"


# ---------------- restore settings + cleanup user ----------------
def test_99_cleanup(s):
    h = _auth(_state["admin_token"])
    st = _state.get("settings_before") or {}
    if st:
        s.patch(f"{API}/admin/settings", headers=h,
                json={"default_voice_key": st.get("default_voice_key", "female_nour")})
    uid_ = _state.get("user_id")
    if uid_:
        s.delete(f"{API}/admin/users/{uid_}", headers=h)
    jid = _state.get("failed_job_id")
    if jid:
        s.delete(f"{API}/videos/{jid}", headers=h)
