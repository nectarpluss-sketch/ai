"""NOVA AI backend tests — iteration 2 (JWT auth + data isolation + chat + images + video validation).

CRITICAL: Never send a VALID /api/video/create prompt (>=3 chars & real) while no video provider is configured.
Chat + image generation ARE allowed (Emergent credits).
"""
import os
import json
import time
import uuid
import pytest
import requests

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")


def _fresh_email(tag="a"):
    return f"nova_qa_{tag}_{int(time.time())}_{uuid.uuid4().hex[:6]}@test.com"


def _register(email=None, password="password123", name="QA", tag="a"):
    email = email or _fresh_email(tag)
    r = requests.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": password, "name": name}, timeout=30)
    return r, email


def _auth(token):
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


# ---------- Health ----------
class TestHealth:
    def test_root(self):
        r = requests.get(f"{BASE_URL}/api/", timeout=15)
        assert r.status_code == 200
        data = r.json()
        assert data.get("chat_model") == "gpt-5.4"
        assert data.get("video_model") is None


# ---------- Auth ----------
class TestAuth:
    def test_register_and_me(self):
        r, email = _register()
        assert r.status_code == 200, r.text
        body = r.json()
        assert "access_token" in body and body.get("user", {}).get("email") == email
        tok = body["access_token"]

        me = requests.get(f"{BASE_URL}/api/auth/me", headers=_auth(tok), timeout=15)
        assert me.status_code == 200
        assert me.json().get("email") == email

    def test_register_duplicate_409(self):
        r, email = _register()
        assert r.status_code == 200
        r2 = requests.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": "password123"}, timeout=15)
        assert r2.status_code == 409, r2.text
        assert "error" in r2.json()

    def test_login_wrong_password_401(self):
        r, email = _register()
        assert r.status_code == 200
        wrong = requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": "WRONG_pw_xx"}, timeout=15)
        assert wrong.status_code == 401
        assert "error" in wrong.json()

    def test_login_success(self):
        r, email = _register()
        assert r.status_code == 200
        ok = requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": "password123"}, timeout=15)
        assert ok.status_code == 200
        assert "access_token" in ok.json()

    def test_me_without_token_401(self):
        r = requests.get(f"{BASE_URL}/api/auth/me", timeout=15)
        assert r.status_code == 401

    def test_logout_revokes_token(self):
        r, _ = _register()
        assert r.status_code == 200
        tok = r.json()["access_token"]

        lo = requests.post(f"{BASE_URL}/api/auth/logout", headers=_auth(tok), timeout=15)
        assert lo.status_code == 200

        me2 = requests.get(f"{BASE_URL}/api/auth/me", headers=_auth(tok), timeout=15)
        assert me2.status_code == 401, f"revoked token still works: {me2.text}"


def _sse_events(resp, max_bytes=200000, timeout_s=90):
    events, done, buf, total = [], False, "", 0
    start = time.time()
    for chunk in resp.iter_content(chunk_size=1024, decode_unicode=True):
        if chunk is None:
            continue
        buf += chunk
        total += len(chunk)
        while "\n" in buf:
            line, buf = buf.split("\n", 1)
            line = line.strip()
            if not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if payload == "[DONE]":
                done = True
                continue
            try:
                events.append(json.loads(payload))
            except Exception:
                events.append({"_raw": payload})
        if done or total > max_bytes or (time.time() - start) > timeout_s:
            break
    return events, done


# ---------- Chat + Conversations ----------
class TestChat:
    @classmethod
    def setup_class(cls):
        r, _ = _register(tag="chat")
        assert r.status_code == 200
        cls.tok = r.json()["access_token"]

    def test_chat_requires_auth(self):
        r = requests.post(f"{BASE_URL}/api/chat", json={"message": "hi"}, timeout=15)
        assert r.status_code == 401

    def test_chat_stream_and_persistence(self):
        r = requests.post(
            f"{BASE_URL}/api/chat",
            headers=_auth(self.tok),
            json={"message": "قل مرحبا"},
            stream=True, timeout=90,
        )
        assert r.status_code == 200
        assert "text/event-stream" in r.headers.get("content-type", "")
        events, done = _sse_events(r)
        assert done, f"missing [DONE]; events={events[:5]}"

        # First event must contain conversation_id
        conv_ids = [e.get("conversation_id") for e in events if isinstance(e, dict) and e.get("conversation_id")]
        assert conv_ids, f"no conversation_id in stream; events={events[:5]}"
        conv_id = conv_ids[0]

        deltas = [e.get("delta") for e in events if isinstance(e, dict) and e.get("delta")]
        assert deltas and "".join(deltas).strip() != ""

        # Persisted: list + get
        lst = requests.get(f"{BASE_URL}/api/conversations", headers=_auth(self.tok), timeout=15)
        assert lst.status_code == 200
        assert any(c["id"] == conv_id for c in lst.json())

        got = requests.get(f"{BASE_URL}/api/conversations/{conv_id}", headers=_auth(self.tok), timeout=15)
        assert got.status_code == 200
        msgs = got.json().get("messages", [])
        roles = [m["role"] for m in msgs]
        assert "user" in roles and "assistant" in roles

        # Rename
        rn = requests.patch(f"{BASE_URL}/api/conversations/{conv_id}", headers=_auth(self.tok), json={"title": "TEST_renamed"}, timeout=15)
        assert rn.status_code == 200
        lst2 = requests.get(f"{BASE_URL}/api/conversations", headers=_auth(self.tok), timeout=15)
        assert any(c["id"] == conv_id and c["title"] == "TEST_renamed" for c in lst2.json())

        # Delete
        dl = requests.delete(f"{BASE_URL}/api/conversations/{conv_id}", headers=_auth(self.tok), timeout=15)
        assert dl.status_code == 200
        after = requests.get(f"{BASE_URL}/api/conversations/{conv_id}", headers=_auth(self.tok), timeout=15)
        assert after.status_code == 404


# ---------- Images ----------
class TestImages:
    @classmethod
    def setup_class(cls):
        r, _ = _register(tag="img")
        assert r.status_code == 200
        cls.tok = r.json()["access_token"]

    def test_images_requires_auth(self):
        r = requests.get(f"{BASE_URL}/api/images", timeout=15)
        assert r.status_code == 401

    def test_images_short_prompt_400(self):
        r = requests.post(f"{BASE_URL}/api/images/generate", headers=_auth(self.tok), json={"prompt": "a"}, timeout=30)
        assert r.status_code == 400
        assert "error" in r.json()

    def test_images_generate_list_serve_delete(self):
        r = requests.post(f"{BASE_URL}/api/images/generate", headers=_auth(self.tok), json={"prompt": "a red apple, minimal"}, timeout=180)
        assert r.status_code == 200, f"generate failed: {r.status_code} {r.text[:400]}"
        body = r.json()
        assert body.get("id") and body.get("url", "").startswith("/api/files/")
        img_id, url = body["id"], body["url"]

        # List includes it
        lst = requests.get(f"{BASE_URL}/api/images", headers=_auth(self.tok), timeout=15)
        assert lst.status_code == 200
        assert any(i["id"] == img_id for i in lst.json())

        # Serve file via ?token=
        path = url[len("/api/files/"):]
        served = requests.get(f"{BASE_URL}/api/files/{path}", params={"token": self.tok}, timeout=60)
        assert served.status_code == 200
        assert served.headers.get("content-type", "").startswith("image/")
        assert len(served.content) > 500

        # Unauthorized without token
        no_tok = requests.get(f"{BASE_URL}/api/files/{path}", timeout=15)
        assert no_tok.status_code == 401

        # Delete
        dl = requests.delete(f"{BASE_URL}/api/images/{img_id}", headers=_auth(self.tok), timeout=15)
        assert dl.status_code == 200
        lst2 = requests.get(f"{BASE_URL}/api/images", headers=_auth(self.tok), timeout=15)
        assert not any(i["id"] == img_id for i in lst2.json())


# ---------- Data isolation ----------
class TestIsolation:
    def test_user_b_cannot_see_user_a(self):
        ra, _ = _register(tag="isoA")
        rb, _ = _register(tag="isoB")
        assert ra.status_code == 200 and rb.status_code == 200
        tok_a, tok_b = ra.json()["access_token"], rb.json()["access_token"]

        # A creates a conversation via chat
        r = requests.post(f"{BASE_URL}/api/chat", headers=_auth(tok_a), json={"message": "hi"}, stream=True, timeout=90)
        assert r.status_code == 200
        events, done = _sse_events(r)
        assert done
        conv_id = next((e.get("conversation_id") for e in events if isinstance(e, dict) and e.get("conversation_id")), None)
        assert conv_id

        # B cannot list or open A's conversation
        lst_b = requests.get(f"{BASE_URL}/api/conversations", headers=_auth(tok_b), timeout=15)
        assert lst_b.status_code == 200
        assert not any(c["id"] == conv_id for c in lst_b.json())

        got_b = requests.get(f"{BASE_URL}/api/conversations/{conv_id}", headers=_auth(tok_b), timeout=15)
        assert got_b.status_code == 404

        # B's image and video lists are empty (independent)
        imgs_b = requests.get(f"{BASE_URL}/api/images", headers=_auth(tok_b), timeout=15)
        vids_b = requests.get(f"{BASE_URL}/api/videos", headers=_auth(tok_b), timeout=15)
        assert imgs_b.status_code == 200 and vids_b.status_code == 200
        assert imgs_b.json() == []
        assert vids_b.json() == []


# ---------- Video validation only ----------
class TestVideoValidation:
    @classmethod
    def setup_class(cls):
        r, _ = _register(tag="vid")
        assert r.status_code == 200
        cls.tok = r.json()["access_token"]

    def test_video_requires_auth(self):
        r = requests.post(f"{BASE_URL}/api/video/create", json={"prompt": "a"}, timeout=15)
        assert r.status_code == 401

    def test_short_prompt_400(self):
        r = requests.post(f"{BASE_URL}/api/video/create", headers=_auth(self.tok), json={"prompt": "a"}, timeout=15)
        assert r.status_code == 400
        body = r.json()
        assert "error" in body
        assert "id" not in body  # no provider job created

    def test_empty_prompt_400(self):
        r = requests.post(f"{BASE_URL}/api/video/create", headers=_auth(self.tok), json={"prompt": ""}, timeout=15)
        assert r.status_code == 400

    def test_status_fake_id_returns_error(self):
        # Well-formed but non-existent job id — must NOT trigger job creation
        r = requests.get(f"{BASE_URL}/api/video/status", params={"id": "fakejob1234"}, headers=_auth(self.tok), timeout=30)
        # Owned by this user? No -> 404 from our DB check
        assert r.status_code in (404, 502), f"unexpected {r.status_code}: {r.text}"
        assert "error" in r.json()
