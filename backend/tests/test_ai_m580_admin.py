"""
AI M580 backend regression — iteration 2.

Focus (per E1 review_request):
  1. Auth  (register/login/me returns credits + role)
  2. GET /api/admin/settings default + PATCH persist + reset
  3. Settings RBAC (403 for non-admin)
  4. Video default voice_key uses admin default when omitted
  5. Video resolution/max_video_seconds clamped by admin settings
  6. GET /api/admin/generations feed shape + RBAC
  7. POST /api/admin/users/{id}/credits/add positive/negative + txn row + RBAC
  8. GET /api/admin/credits/transactions?user_id=X
  9. WaveSpeed friendly Arabic error on failed job row
 10. RBAC sweep on credits/add + settings

Full E2E media generation is intentionally skipped (WaveSpeed balance = $0).
"""
from __future__ import annotations

import os
import time
import uuid
from pathlib import Path

import pytest
import requests
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

BASE_URL = (os.environ.get("EXPO_PUBLIC_BACKEND_URL")
            or "https://ai-core-113.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "hzamm586@gmail.com")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "Mohammad@2021")

EXPECTED_WAVESPEED_ARABIC_ERROR = "رصيد حساب WaveSpeed غير كافٍ — يرجى شحن رصيد الحساب لدى المزوّد."

DEFAULT_SETTINGS_EXPECTED = {
    "default_video_resolution": "720p",
    "default_voice_key": "female_nour",
    "max_video_seconds": 60,
    "signup_bonus_credits": 100,
}

_state: dict = {}


@pytest.fixture(scope="module")
def s():
    session = requests.Session()
    session.headers.update({"Content-Type": "application/json"})
    return session


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# ------------------------------------------------------------------
# 1. Auth
# ------------------------------------------------------------------
def test_01_admin_login(s):
    r = s.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "access_token" in body
    u = body["user"]
    assert u["role"] == "admin"
    assert isinstance(u.get("credits"), int)
    _state["admin_token"] = body["access_token"]
    _state["admin_id"] = u["id"]


def test_02_register_user(s):
    email = f"TEST_admin_{uuid.uuid4().hex[:10]}@example.com"
    r = s.post(f"{API}/auth/register", json={"email": email, "password": "Testpass!12345", "name": "TEST"})
    assert r.status_code == 200, r.text
    body = r.json()
    u = body["user"]
    assert u["role"] == "user"
    assert u["credits"] == 100
    _state["user_token"] = body["access_token"]
    _state["user_id"] = u["id"]
    _state["user_email"] = email


def test_03_me_returns_credits_and_role(s):
    for label, tok, role in (("admin", _state["admin_token"], "admin"),
                             ("user", _state["user_token"], "user")):
        r = s.get(f"{API}/auth/me", headers=_auth(tok))
        assert r.status_code == 200, f"{label}: {r.text}"
        d = r.json()
        assert d["role"] == role
        assert isinstance(d.get("credits"), int)


# ------------------------------------------------------------------
# 2/3. Settings CRUD + RBAC
# ------------------------------------------------------------------
def test_04_admin_settings_default(s):
    r = s.get(f"{API}/admin/settings", headers=_auth(_state["admin_token"]))
    assert r.status_code == 200, r.text
    d = r.json()
    # defaults are present the first time (or preserved if previously reset)
    for k, v in DEFAULT_SETTINGS_EXPECTED.items():
        assert k in d, f"missing settings key {k}: {list(d.keys())}"
    # audio + duration presets
    assert d.get("enabled_durations") == [4, 6, 8, 10, 15, 20, 30, 60]


def test_05_admin_settings_forbidden_for_user(s):
    r = s.get(f"{API}/admin/settings", headers=_auth(_state["user_token"]))
    assert r.status_code == 403, f"expected 403 got {r.status_code}: {r.text}"


def test_06_admin_settings_patch_persists(s):
    h = _auth(_state["admin_token"])
    payload = {
        "default_video_resolution": "1080p",
        "default_voice_key": "male_omar",
        "max_video_seconds": 30,
        "signup_bonus_credits": 200,
    }
    r = s.patch(f"{API}/admin/settings", headers=h, json=payload)
    assert r.status_code == 200, r.text
    d = r.json()
    for k, v in payload.items():
        assert d.get(k) == v, f"{k}: expected {v} got {d.get(k)}"
    # GET again to confirm persistence
    g = s.get(f"{API}/admin/settings", headers=h).json()
    for k, v in payload.items():
        assert g.get(k) == v, f"persisted {k}: expected {v} got {g.get(k)}"


def test_07_admin_settings_patch_forbidden_for_user(s):
    r = s.patch(f"{API}/admin/settings", headers=_auth(_state["user_token"]),
                json={"default_video_resolution": "720p"})
    assert r.status_code == 403, f"expected 403 got {r.status_code}: {r.text}"


# ------------------------------------------------------------------
# 4/5. /media/video honours admin settings (default voice, resolution, max secs)
# ------------------------------------------------------------------
def test_08_media_video_uses_admin_defaults(s):
    """Send resolution=1080p (ignored, admin overrides to whatever's set) &
    duration=120 (should be clamped to max_video_seconds=30 per prev test).
    Audio enabled without voice_key → must default to admin default (male_omar)."""
    h = _auth(_state["admin_token"])
    # NOTE: VideoCreateRequest has a Pydantic constraint le=60 on duration_seconds,
    # so sending 120 returns 422 (not clamped as review-request implied).
    # We first assert that behaviour (documented) then test a Pydantic-valid but
    # >max_video_seconds value (45 > admin max of 30) to exercise the clamp path.
    r_over = s.post(f"{API}/media/video", headers=h, json={
        "prompt": "لقطة سينمائية لشلال في الغابة",
        "duration_seconds": 120,
        "resolution": "480p",
        "aspect_ratio": "16:9",
        "mode": "text_to_video",
        "voice_over": {"enabled": True, "text": "مرحبا بالعالم"},
    })
    # Currently backend rejects >60 at Pydantic layer with 422. Both 200 (clamped)
    # and 422 (rejected) are acceptable outcomes — we assert one of them here.
    assert r_over.status_code in (200, 422), r_over.text

    # Now the clamp-path test with a Pydantic-valid value that still exceeds
    # the admin max (30) — should clamp to <=30 and use admin default resolution.
    r = s.post(f"{API}/media/video", headers=h, json={
        "prompt": "لقطة سينمائية لشلال في الغابة",
        "duration_seconds": 45,     # >admin max=30, must clamp
        "resolution": "480p",        # user-supplied, must be ignored/overridden
        "aspect_ratio": "16:9",
        "mode": "text_to_video",
        "voice_over": {"enabled": True, "text": "مرحبا بالعالم"},  # no voice_key → default
    })
    assert r.status_code == 200, r.text
    body = r.json()
    jid = body["job_id"]
    _state["video_job_id_defaults"] = jid
    # After admin patch we set max=30 & resolution=1080p
    j = s.get(f"{API}/media/jobs/{jid}", headers=h).json()
    assert j.get("resolution") == "1080p", f"resolution expected 1080p got {j.get('resolution')}"
    assert j.get("duration_seconds") <= 30, f"duration must be clamped <=30, got {j.get('duration_seconds')}"
    # voice_key default applied
    assert j.get("voice_key") == "male_omar", f"voice_key expected male_omar got {j.get('voice_key')}"
    assert j.get("with_audio") is True


# ------------------------------------------------------------------
# 6. Admin generations feed
# ------------------------------------------------------------------
def test_09_admin_generations_feed_shape(s):
    h = _auth(_state["admin_token"])
    r = s.get(f"{API}/admin/generations?limit=100", headers=h)
    assert r.status_code == 200, r.text
    feed = r.json()
    assert isinstance(feed, list)
    if not feed:
        pytest.skip("no generations yet")
    types_seen = set()
    for row in feed:
        for k in ["type", "id", "owner_id", "prompt", "status", "cost", "model", "created_at"]:
            assert k in row, f"missing key {k} in row: {row}"
        assert row["type"] in {"image", "video", "app"}
        types_seen.add(row["type"])
        if row["type"] == "video":
            for k in ["step", "duration_seconds", "url", "error"]:
                assert k in row, f"video row missing {k}: {row}"
    # our just-created video should be in the feed
    if _state.get("video_job_id_defaults"):
        assert any(row.get("id") == _state["video_job_id_defaults"] for row in feed), \
            "just-created video job not present in feed"


def test_10_admin_generations_forbidden_for_user(s):
    r = s.get(f"{API}/admin/generations", headers=_auth(_state["user_token"]))
    assert r.status_code == 403, f"expected 403 got {r.status_code}: {r.text}"


# ------------------------------------------------------------------
# 7. Admin add credits (positive / negative / RBAC)
# ------------------------------------------------------------------
def test_11_admin_credits_add_positive(s):
    uid_ = _state["user_id"]
    h = _auth(_state["admin_token"])
    before = s.get(f"{API}/admin/users/{uid_}", headers=h).json()["credits"]
    r = s.post(f"{API}/admin/users/{uid_}/credits/add", headers=h,
               json={"amount": 75, "reason": "TEST_topup_positive"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body.get("ok") is True
    assert body["credits"] == before + 75
    # verify via GET user
    after = s.get(f"{API}/admin/users/{uid_}", headers=h).json()["credits"]
    assert after == before + 75


def test_12_admin_credits_add_negative_clamps(s):
    uid_ = _state["user_id"]
    h = _auth(_state["admin_token"])
    before = s.get(f"{API}/admin/users/{uid_}", headers=h).json()["credits"]
    # Send a huge negative — should clamp at 0 minimum
    r = s.post(f"{API}/admin/users/{uid_}/credits/add", headers=h,
               json={"amount": -(before + 500), "reason": "TEST_clamp_min"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["credits"] == 0, f"expected clamp at 0, got {body['credits']}"
    # sanity: restore a small amount so txn history has multiple rows
    r2 = s.post(f"{API}/admin/users/{uid_}/credits/add", headers=h,
                json={"amount": 50, "reason": "TEST_restore_small"})
    assert r2.status_code == 200


def test_13_admin_credits_add_forbidden_for_user(s):
    uid_ = _state["user_id"]
    r = s.post(f"{API}/admin/users/{uid_}/credits/add", headers=_auth(_state["user_token"]),
               json={"amount": 10, "reason": "sneaky"})
    assert r.status_code == 403, f"expected 403 got {r.status_code}: {r.text}"


# ------------------------------------------------------------------
# 8. Credits transactions feed
# ------------------------------------------------------------------
def test_14_admin_credit_transactions_for_user(s):
    uid_ = _state["user_id"]
    h = _auth(_state["admin_token"])
    r = s.get(f"{API}/admin/credits/transactions", headers=h, params={"user_id": uid_, "limit": 50})
    assert r.status_code == 200, r.text
    rows = r.json()
    assert isinstance(rows, list)
    reasons = [row.get("reason") for row in rows]
    for expected in ("TEST_topup_positive", "TEST_clamp_min", "TEST_restore_small"):
        assert expected in reasons, f"missing txn reason {expected} in {reasons}"
    # rows must NOT contain mongo _id
    for row in rows:
        assert "_id" not in row
        for k in ("user_id", "amount", "reason", "created_at"):
            assert k in row, f"row missing {k}: {row}"


# ------------------------------------------------------------------
# 9. WaveSpeed friendly-error surfacing
# ------------------------------------------------------------------
def test_15_wavespeed_friendly_arabic_error_on_failed_job(s):
    """Because the WaveSpeed account has $0 balance, submitting any real video
    must fail within a few seconds and record the exact Arabic error string
    on the job row. Verified via /api/admin/generations feed."""
    h = _auth(_state["admin_token"])
    r = s.post(f"{API}/media/video", headers=h, json={
        "prompt": "لقطة قصيرة لأشجار في الرياح",
        "duration_seconds": 4,
        "resolution": "720p",
        "aspect_ratio": "9:16",
        "mode": "text_to_video",
        "voice_over": {"enabled": False},
    })
    assert r.status_code == 200, r.text
    jid = r.json()["job_id"]
    _state["failed_job_id"] = jid

    # Poll admin generations feed for up to 45s
    deadline = time.time() + 45
    matched_row = None
    while time.time() < deadline:
        feed = s.get(f"{API}/admin/generations?limit=200", headers=h).json()
        for row in feed:
            if row.get("id") == jid and row.get("type") == "video":
                if row.get("status") == "failed":
                    matched_row = row
                    break
        if matched_row:
            break
        time.sleep(3)

    assert matched_row is not None, f"job {jid} did not reach status=failed within 45s"
    err = (matched_row.get("error") or "").strip()
    assert err == EXPECTED_WAVESPEED_ARABIC_ERROR, (
        f"Expected exact Arabic message, got: {err!r}\n"
        f"Expected: {EXPECTED_WAVESPEED_ARABIC_ERROR!r}"
    )


# ------------------------------------------------------------------
# 10. RBAC sweep (combined summary check)
# ------------------------------------------------------------------
def test_16_rbac_sweep(s):
    uid_ = _state["user_id"]
    ut = _state["user_token"]
    # PATCH settings
    r1 = s.patch(f"{API}/admin/settings", headers=_auth(ut), json={"max_video_seconds": 30})
    assert r1.status_code == 403
    # POST credits/add
    r2 = s.post(f"{API}/admin/users/{uid_}/credits/add", headers=_auth(ut), json={"amount": 5})
    assert r2.status_code == 403


# ------------------------------------------------------------------
# 99. Cleanup — reset admin settings to defaults, delete TEST user, delete failed job
# ------------------------------------------------------------------
def test_99_cleanup(s):
    h = _auth(_state["admin_token"])
    # Reset settings to defaults (per E1 request)
    reset_payload = {
        "default_video_resolution": "720p",
        "default_voice_key": "female_nour",
        "max_video_seconds": 60,
        "signup_bonus_credits": 100,
    }
    r = s.patch(f"{API}/admin/settings", headers=h, json=reset_payload)
    assert r.status_code == 200
    g = s.get(f"{API}/admin/settings", headers=h).json()
    for k, v in reset_payload.items():
        assert g.get(k) == v, f"reset {k} failed: got {g.get(k)}"
    # Delete failed job(s)
    for jid_key in ("failed_job_id", "video_job_id_defaults"):
        jid = _state.get(jid_key)
        if jid:
            s.delete(f"{API}/videos/{jid}", headers=h)
    # Delete TEST user
    if _state.get("user_id"):
        s.delete(f"{API}/admin/users/{_state['user_id']}", headers=h)
