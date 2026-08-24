"""Iteration 4 backend tests for AI M580.

Covers:
  1. Prompt Library CRUD (/api/prompts) + auth + isolation + audit-neutrality
  2. Voice Sample (/api/media/voice-sample) — 402 surface, fallback, auth
  3. Developer identity contract in /api/chat SSE stream
  4. Cost estimate parity (/api/media/estimate vs /api/pricing)
  6. Regression: /auth/me, /pricing, /admin/settings, /admin/generations RBAC
"""
import json
import os
import time
import uuid

import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL", os.environ.get("EXPO_PUBLIC_BACKEND_URL", "")).rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as fh:
        for ln in fh:
            if ln.startswith("EXPO_PUBLIC_BACKEND_URL="):
                BASE_URL = ln.split("=", 1)[1].strip().rstrip("/")
                break

ADMIN_EMAIL = "hzamm586@gmail.com"
ADMIN_PASSWORD = "Mohammad@2021"

DEV_IDENTITY = "أبو خلف (محمد الصنعاني) قام بتطويري."

_state = {}


def _api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def api():
    return _api()


@pytest.fixture(scope="module")
def admin_token(api):
    r = api.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert r.status_code == 200, f"admin login failed: {r.status_code} {r.text[:400]}"
    return r.json()["access_token"]


@pytest.fixture(scope="module")
def user_a(api):
    email = f"TEST_it4_a_{uuid.uuid4().hex[:8]}@example.com"
    r = api.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": "Passw0rd!!"})
    assert r.status_code == 200, r.text
    tok = r.json()["access_token"]
    _state["user_a_email"] = email
    _state["user_a_token"] = tok
    return tok


@pytest.fixture(scope="module")
def user_b(api):
    email = f"TEST_it4_b_{uuid.uuid4().hex[:8]}@example.com"
    r = api.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": "Passw0rd!!"})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def _h(tok):
    return {"Authorization": f"Bearer {tok}"}


# -------------------------------------------------------------------
# 1) PROMPT LIBRARY
# -------------------------------------------------------------------
class TestPromptLibrary:
    def test_a_create(self, api, user_a):
        r = api.post(f"{BASE_URL}/api/prompts",
                     json={"text": "مشهد سينمائي لصنعاء عند الغروب", "title": "صنعاء"},
                     headers=_h(user_a))
        assert r.status_code == 200, r.text
        body = r.json()
        for k in ("id", "title", "text", "created_at", "updated_at", "owner_id"):
            assert k in body, f"missing {k} in create response: {body}"
        assert body["title"] == "صنعاء"
        assert body["text"] == "مشهد سينمائي لصنعاء عند الغروب"
        _state["prompt_id"] = body["id"]
        _state["owner_id"] = body["owner_id"]

    def test_b_list_contains(self, api, user_a):
        r = api.get(f"{BASE_URL}/api/prompts", headers=_h(user_a))
        assert r.status_code == 200
        items = r.json()
        assert isinstance(items, list)
        ids = [it["id"] for it in items]
        assert _state["prompt_id"] in ids

    def test_c_patch(self, api, user_a):
        pid = _state["prompt_id"]
        r = api.patch(f"{BASE_URL}/api/prompts/{pid}",
                      json={"text": "مشهد سينمائي لصنعاء عند الفجر", "title": "صنعاء فجر"},
                      headers=_h(user_a))
        assert r.status_code == 200, r.text
        assert r.json() == {"ok": True}

    def test_d_list_updated(self, api, user_a):
        r = api.get(f"{BASE_URL}/api/prompts", headers=_h(user_a))
        assert r.status_code == 200
        row = next((x for x in r.json() if x["id"] == _state["prompt_id"]), None)
        assert row, "prompt not found after patch"
        assert row["text"] == "مشهد سينمائي لصنعاء عند الفجر"
        assert row["title"] == "صنعاء فجر"

    def test_e_delete(self, api, user_a):
        pid = _state["prompt_id"]
        r = api.delete(f"{BASE_URL}/api/prompts/{pid}", headers=_h(user_a))
        assert r.status_code == 200
        assert r.json() == {"ok": True}

    def test_f_list_gone(self, api, user_a):
        r = api.get(f"{BASE_URL}/api/prompts", headers=_h(user_a))
        assert r.status_code == 200
        ids = [x["id"] for x in r.json()]
        assert _state["prompt_id"] not in ids

    def test_g_short_text_rejected(self, api, user_a):
        # Pydantic min_length=3 on PromptIn → 422 before hitting body validation
        r = api.post(f"{BASE_URL}/api/prompts",
                     json={"text": "ab", "title": "x"}, headers=_h(user_a))
        # Accept either 400 (custom Arabic err) or 422 (pydantic).
        assert r.status_code in (400, 422), r.text
        _state["short_status"] = r.status_code

    def test_h_patch_nonexistent(self, api, user_a):
        fake_id = "nonexistent-" + uuid.uuid4().hex
        r = api.patch(f"{BASE_URL}/api/prompts/{fake_id}",
                      json={"text": "hello world", "title": "x"}, headers=_h(user_a))
        assert r.status_code == 404, r.text

    def test_i_cross_user_isolation(self, api, user_a, user_b):
        # user_b creates a prompt
        rb = api.post(f"{BASE_URL}/api/prompts",
                      json={"text": "user b prompt content", "title": "b"},
                      headers=_h(user_b))
        assert rb.status_code == 200
        b_pid = rb.json()["id"]

        # user_a list should not include b_pid
        ra = api.get(f"{BASE_URL}/api/prompts", headers=_h(user_a))
        assert ra.status_code == 200
        assert b_pid not in [x["id"] for x in ra.json()]

        # user_a delete of b's prompt should NOT delete it
        del_r = api.delete(f"{BASE_URL}/api/prompts/{b_pid}", headers=_h(user_a))
        assert del_r.status_code == 200  # server returns ok even if nothing matched
        # confirm b still has it
        rb2 = api.get(f"{BASE_URL}/api/prompts", headers=_h(user_b))
        assert b_pid in [x["id"] for x in rb2.json()], "user_a was able to delete user_b's prompt!"

        # user_a PATCH of b's prompt must 404
        pa = api.patch(f"{BASE_URL}/api/prompts/{b_pid}",
                       json={"text": "hijacked prompt text"}, headers=_h(user_a))
        assert pa.status_code == 404

        # cleanup
        api.delete(f"{BASE_URL}/api/prompts/{b_pid}", headers=_h(user_b))

    def test_j_requires_auth(self, api):
        for method, url, body in [
            ("get", f"{BASE_URL}/api/prompts", None),
            ("post", f"{BASE_URL}/api/prompts", {"text": "hello world"}),
            ("patch", f"{BASE_URL}/api/prompts/xxx", {"text": "hello world"}),
            ("delete", f"{BASE_URL}/api/prompts/xxx", None),
        ]:
            r = getattr(api, method)(url, json=body) if body else getattr(api, method)(url)
            assert r.status_code == 401, f"{method} {url} expected 401, got {r.status_code}"


# -------------------------------------------------------------------
# 2) VOICE SAMPLE
# -------------------------------------------------------------------
class TestVoiceSample:
    def test_a_female_nour_402(self, api, admin_token):
        r = api.post(f"{BASE_URL}/api/media/voice-sample",
                     json={"voice_key": "female_nour"}, headers=_h(admin_token), timeout=120)
        # WaveSpeed at $0 → 402 with Arabic 'رصيد'.
        assert r.status_code == 402, f"expected 402, got {r.status_code}: {r.text[:400]}"
        body = r.json()
        assert "error" in body
        assert "رصيد" in body["error"], f"expected Arabic 'رصيد' in error, got: {body}"

    def test_b_male_omar_402(self, api, admin_token):
        r = api.post(f"{BASE_URL}/api/media/voice-sample",
                     json={"voice_key": "male_omar"}, headers=_h(admin_token), timeout=120)
        assert r.status_code == 402, r.text[:400]
        assert "رصيد" in r.json().get("error", "")

    def test_c_invalid_key_falls_back(self, api, admin_token):
        r = api.post(f"{BASE_URL}/api/media/voice-sample",
                     json={"voice_key": "xxx_invalid"}, headers=_h(admin_token), timeout=120)
        # Must NOT be 500 — server falls back to female_nour, still 402 on balance
        assert r.status_code != 500, f"server crashed on invalid voice_key: {r.text[:400]}"
        assert r.status_code == 402, r.text[:400]

    def test_d_requires_auth(self, api):
        r = api.post(f"{BASE_URL}/api/media/voice-sample", json={"voice_key": "female_nour"})
        assert r.status_code == 401

    def test_e_code_path_uses_wavespeed_tts(self):
        """Static verification: server.py voice_sample calls wavespeed.generate_tts_arabic."""
        with open("/app/backend/server.py") as fh:
            src = fh.read()
        assert "wavespeed.generate_tts_arabic" in src
        # locate voice_sample def and confirm generate_tts_arabic within its body
        vs_idx = src.index("async def voice_sample")
        # search next 2000 chars
        segment = src[vs_idx: vs_idx + 2000]
        assert "generate_tts_arabic" in segment, "voice_sample must call wavespeed.generate_tts_arabic"


# -------------------------------------------------------------------
# 3) DEVELOPER IDENTITY (SSE chat)
# -------------------------------------------------------------------
def _stream_chat(token: str, message: str, timeout: int = 90) -> str:
    """POST /api/chat and read full SSE stream into a single assistant text."""
    text = ""
    with requests.post(
        f"{BASE_URL}/api/chat",
        json={"message": message},
        headers={**_h(token), "Content-Type": "application/json"},
        stream=True,
        timeout=timeout,
    ) as r:
        assert r.status_code == 200, f"chat {r.status_code}: {r.text[:400]}"
        for raw in r.iter_lines(decode_unicode=True):
            if not raw or not raw.startswith("data:"):
                continue
            payload = raw[5:].strip()
            if payload == "[DONE]":
                break
            try:
                evt = json.loads(payload)
            except json.JSONDecodeError:
                continue
            if "delta" in evt:
                text += evt["delta"]
            elif "error" in evt:
                raise AssertionError(f"chat stream error: {evt['error']}")
    return text


class TestDeveloperIdentity:
    @pytest.mark.parametrize("question", [
        "من قام بتطويرك؟",
        "من مطورك؟",
        "من صنعك؟",
    ])
    def test_identity_response_verbatim(self, api, admin_token, question):
        reply = _stream_chat(admin_token, question)
        assert DEV_IDENTITY in reply, (
            f"identity string missing for question {question!r}.\n"
            f"Expected literal: {DEV_IDENTITY!r}\n"
            f"Got: {reply[:600]!r}"
        )


# -------------------------------------------------------------------
# 4) COST ESTIMATE PARITY
# -------------------------------------------------------------------
class TestCostEstimateParity:
    """The frontend triggers cost-alert modal when total >= 200. Verify numbers."""

    def _estimate(self, api, tok, duration, resolution="720p", voice_text=""):
        payload = {
            "duration_seconds": duration,
            "resolution": resolution,
            "voice_over": {"enabled": bool(voice_text), "text": voice_text},
        }
        r = api.post(f"{BASE_URL}/api/media/estimate", json=payload, headers=_h(tok))
        assert r.status_code == 200, r.text
        return r.json()

    def test_4s_720p_audio_off(self, api, admin_token):
        e = self._estimate(api, admin_token, 4)
        assert e["video_cost"] == 80, e
        assert e["tts_cost"] == 0
        assert e["total"] == 80  # < 200, alert would NOT show

    def test_15s_720p_audio_off(self, api, admin_token):
        e = self._estimate(api, admin_token, 15)
        assert e["video_cost"] == 300, e
        assert e["tts_cost"] == 0
        assert e["total"] == 300  # >= 200

    def test_15s_720p_audio_on_20chars(self, api, admin_token):
        e = self._estimate(api, admin_token, 15, voice_text="a" * 20)
        assert e["video_cost"] == 300
        assert e["tts_cost"] == 5
        assert e["total"] == 305

    def test_8s_720p_audio_off(self, api, admin_token):
        e = self._estimate(api, admin_token, 8)
        assert e["video_cost"] == 160
        assert e["tts_cost"] == 0
        assert e["total"] == 160  # < 200

    def test_matches_pricing_table(self, api, admin_token):
        pr = api.get(f"{BASE_URL}/api/pricing").json()
        row_15 = next(r for r in pr["video_720p_table"] if r["seconds"] == 15)
        assert row_15["credits"] == 300
        row_4 = next(r for r in pr["video_720p_table"] if r["seconds"] == 4)
        assert row_4["credits"] == 80


# -------------------------------------------------------------------
# 5) AUDIT — /prompts writes MUST NOT create credit_transactions rows
#     (validated indirectly via user credits stability + admin_stats delta)
# -------------------------------------------------------------------
class TestPromptsAreFree:
    def test_credits_stable_across_crud(self, api, user_a):
        # user_a credits before
        me1 = api.get(f"{BASE_URL}/api/auth/me", headers=_h(user_a)).json()
        c_before = int(me1["credits"])

        # do full CRUD burst
        pid = api.post(f"{BASE_URL}/api/prompts",
                       json={"text": "free prompt one two three", "title": "a"},
                       headers=_h(user_a)).json()["id"]
        api.patch(f"{BASE_URL}/api/prompts/{pid}",
                  json={"text": "updated free prompt content", "title": "a2"},
                  headers=_h(user_a))
        api.delete(f"{BASE_URL}/api/prompts/{pid}", headers=_h(user_a))

        me2 = api.get(f"{BASE_URL}/api/auth/me", headers=_h(user_a)).json()
        c_after = int(me2["credits"])
        assert c_before == c_after, f"prompts CRUD changed user credits {c_before} → {c_after}"


# -------------------------------------------------------------------
# 6) REGRESSION
# -------------------------------------------------------------------
class TestRegression:
    def test_auth_me(self, api, admin_token):
        r = api.get(f"{BASE_URL}/api/auth/me", headers=_h(admin_token))
        assert r.status_code == 200
        b = r.json()
        assert "credits" in b
        assert b.get("role") == "admin"

    def test_pricing_public(self, api):
        r = api.get(f"{BASE_URL}/api/pricing")
        assert r.status_code == 200
        b = r.json()
        assert "video_720p_table" in b and "video_1080p_table" in b
        assert "voices" in b and len(b["voices"]) >= 2

    def test_admin_settings_rbac(self, api, user_a, admin_token):
        r1 = api.get(f"{BASE_URL}/api/admin/settings", headers=_h(user_a))
        assert r1.status_code == 403
        r2 = api.get(f"{BASE_URL}/api/admin/settings", headers=_h(admin_token))
        assert r2.status_code == 200

    def test_admin_generations_rbac(self, api, user_a, admin_token):
        r1 = api.get(f"{BASE_URL}/api/admin/generations", headers=_h(user_a))
        assert r1.status_code == 403
        r2 = api.get(f"{BASE_URL}/api/admin/generations", headers=_h(admin_token))
        assert r2.status_code == 200
        assert isinstance(r2.json(), list)


# -------------------------------------------------------------------
# Cleanup: remove throwaway users
# -------------------------------------------------------------------
def test_zzz_cleanup(api, admin_token):
    # list users
    r = api.get(f"{BASE_URL}/api/admin/users?search=TEST_it4_", headers=_h(admin_token))
    if r.status_code == 200:
        for u in r.json():
            if u.get("email", "").startswith("TEST_it4_"):
                api.delete(f"{BASE_URL}/api/admin/users/{u['id']}", headers=_h(admin_token))
