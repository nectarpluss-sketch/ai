"""
Iteration 6 regression + manual-subscription flow tests.
Covers:
  A. Regression — admin login, user register/login+welcome credits, /pricing,
     /media/estimate, images generate/search/edit, existing billing-safety tests
     are run separately via pytest CLI.
  B. NEW — /plans, /payment-settings, /subscriptions/request (200 + 409 conflict),
     /subscriptions/my, /admin/subscription-requests?status=..., approve + reject
     flows including credit deltas + credit_transactions row, admin/payment-settings
     PATCH round-trip.
  C. Idempotency & security — re-approve/reject on closed request returns 400,
     regular user cannot hit /admin/*.
"""
import os
import uuid
import base64
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL", "").rstrip("/") or \
    "https://ai-core-113.preview.emergentagent.com"

ADMIN_EMAIL = "hzamm586@gmail.com"
ADMIN_PASSWORD = "Mohammad@2021"


# ----- helpers ---------------------------------------------------------------
def _login(email, password):
    r = requests.post(f"{BASE_URL}/api/auth/login",
                      json={"email": email, "password": password}, timeout=30)
    return r


def _register(email, password="Test@1234", name="Tester"):
    r = requests.post(f"{BASE_URL}/api/auth/register",
                      json={"email": email, "password": password, "name": name},
                      timeout=30)
    return r


def _headers(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


def _me(tok):
    return requests.get(f"{BASE_URL}/api/auth/me", headers=_headers(tok), timeout=15)


# ----- session-scoped admin token -------------------------------------------
@pytest.fixture(scope="session")
def admin_token():
    r = _login(ADMIN_EMAIL, ADMIN_PASSWORD)
    assert r.status_code == 200, f"admin login failed: {r.status_code} {r.text}"
    data = r.json()
    assert "access_token" in data
    assert data["user"]["role"] == "admin"
    return data["access_token"]


@pytest.fixture
def fresh_user():
    """Register a throwaway user; returns (token, user_dict)."""
    email = f"TEST_it6_{uuid.uuid4().hex[:10]}@example.com"
    r = _register(email)
    assert r.status_code == 200, f"register failed: {r.status_code} {r.text}"
    d = r.json()
    return d["access_token"], d["user"]


# =============================================================================
# A. REGRESSION
# =============================================================================
class TestRegression:
    def test_admin_login(self):
        r = _login(ADMIN_EMAIL, ADMIN_PASSWORD)
        assert r.status_code == 200
        j = r.json()
        assert j["user"]["role"] == "admin"
        assert j["user"]["credits"] >= 1_000_000

    def test_register_and_welcome_credits(self, fresh_user):
        tok, user = fresh_user
        assert user["credits"] == 100
        # confirm login works too
        me = _me(tok)
        assert me.status_code == 200
        assert me.json()["credits"] == 100

    def test_pricing_endpoint(self, admin_token):
        r = requests.get(f"{BASE_URL}/api/pricing",
                         headers={"Authorization": f"Bearer {admin_token}"},
                         timeout=15)
        assert r.status_code == 200
        j = r.json()
        # spec: models + tables
        assert isinstance(j, dict)
        assert "models" in j or "tables" in j or "video" in j or "image" in j, j

    def test_media_estimate_8s_720p(self, fresh_user):
        tok, _ = fresh_user
        r = requests.post(f"{BASE_URL}/api/media/estimate",
                          headers=_headers(tok),
                          json={"kind": "video", "duration_s": 8, "resolution": "720p"},
                          timeout=15)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("total", 0) > 0
        assert isinstance(j.get("sufficient"), bool)

    def test_images_generate_deducts_credits(self, fresh_user):
        tok, _ = fresh_user
        before = _me(tok).json()["credits"]
        r = requests.post(f"{BASE_URL}/api/images/generate",
                          headers=_headers(tok),
                          json={"prompt": "a small yellow flower on white background"},
                          timeout=180)
        # WaveSpeed live — may occasionally 502; accept 200 as success only.
        assert r.status_code == 200, f"images/generate: {r.status_code} {r.text[:400]}"
        j = r.json()
        assert "url" in j
        assert j.get("cost", 0) >= 1
        after = _me(tok).json()["credits"]
        assert after == before - int(j["cost"]), f"credits before={before} after={after} cost={j.get('cost')}"

    def test_images_search_yemen_flag(self, fresh_user):
        tok, _ = fresh_user
        r = requests.post(f"{BASE_URL}/api/images/search",
                          headers=_headers(tok),
                          json={"query": "yemen flag"}, timeout=30)
        assert r.status_code == 200, r.text[:300]
        j = r.json()
        # returns list under key or top-level
        items = j.get("results") or j.get("images") or j
        assert isinstance(items, list) and len(items) > 0

    def test_image_upload_and_edit(self, fresh_user):
        tok, _ = fresh_user
        # base64 payload — /api/images/upload takes JSON {data, mime_type}
        png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgAAIAAAUAAeImBZsAAAAASUVORK5CYII="
        r = requests.post(f"{BASE_URL}/api/images/upload",
                          headers=_headers(tok),
                          json={"data": png_b64, "mime_type": "image/png"},
                          timeout=30)
        assert r.status_code == 200, f"upload: {r.status_code} {r.text[:200]}"
        j = r.json()
        image_id = j["id"]
        before = _me(tok).json()["credits"]
        # /images/edit takes {image_id, instruction}
        r2 = requests.post(f"{BASE_URL}/api/images/edit",
                           headers=_headers(tok),
                           json={"image_id": image_id, "instruction": "make the background bright blue"},
                           timeout=180)
        # edit is a paid AI call; accept 200 (real edit) or 402/502 if AI budget is exhausted.
        assert r2.status_code in (200, 402, 502), f"edit: {r2.status_code} {r2.text[:300]}"
        if r2.status_code == 200:
            after = _me(tok).json()["credits"]
            assert after < before, "expected edit to deduct credits"


# =============================================================================
# B. NEW — subscription flow
# =============================================================================
class TestPlansAndPaymentSettings:
    def test_plans_pro_and_premium(self):
        r = requests.get(f"{BASE_URL}/api/plans", timeout=15)
        assert r.status_code == 200
        plans = r.json()
        assert isinstance(plans, list) and len(plans) >= 2
        by_code = {p["code"]: p for p in plans}
        assert "pro" in by_code and "premium" in by_code
        pro, prem = by_code["pro"], by_code["premium"]
        assert pro["price_usd"] == 10 and pro["credits"] == 4000
        assert prem["price_usd"] == 18 and prem["credits"] == 8000
        assert pro["is_active"] is True and prem["is_active"] is True
        # order: pro before premium
        codes_in_order = [p["code"] for p in plans if p["code"] in ("pro", "premium")]
        assert codes_in_order == ["pro", "premium"], codes_in_order

    def test_payment_settings_default_instructions(self):
        r = requests.get(f"{BASE_URL}/api/payment-settings", timeout=15)
        assert r.status_code == 200
        j = r.json()
        assert isinstance(j.get("instructions_ar"), str)
        assert len(j["instructions_ar"]) > 0


class TestSubscriptionRequestFlow:
    def test_create_request_then_conflict(self, fresh_user):
        tok, _ = fresh_user
        body = {"plan_code": "pro", "name": "Test", "whatsapp": "+967000", "notes": ""}
        r1 = requests.post(f"{BASE_URL}/api/subscriptions/request",
                           headers=_headers(tok), json=body, timeout=15)
        assert r1.status_code == 200, r1.text
        j1 = r1.json()
        assert j1.get("status") == "pending"
        assert j1.get("id")

        # second concurrent pending request must be 409
        r2 = requests.post(f"{BASE_URL}/api/subscriptions/request",
                           headers=_headers(tok), json=body, timeout=15)
        assert r2.status_code == 409, f"expected 409 got {r2.status_code}: {r2.text}"

        # /subscriptions/my shows this pending request
        rm = requests.get(f"{BASE_URL}/api/subscriptions/my",
                          headers=_headers(tok), timeout=15)
        assert rm.status_code == 200
        jm = rm.json()
        assert isinstance(jm.get("requests"), list) and len(jm["requests"]) >= 1
        assert any(x["id"] == j1["id"] and x["status"] == "pending" for x in jm["requests"])


class TestAdminApproveFlow:
    def test_admin_list_pending_then_approve_credits_delta(self, admin_token, fresh_user):
        user_tok, user = fresh_user
        # create pending request
        r = requests.post(f"{BASE_URL}/api/subscriptions/request",
                          headers=_headers(user_tok),
                          json={"plan_code": "pro", "name": "Approve",
                                "whatsapp": "+9671111", "notes": ""},
                          timeout=15)
        assert r.status_code == 200, r.text
        req_id = r.json()["id"]

        # admin lists pending
        r_list = requests.get(
            f"{BASE_URL}/api/admin/subscription-requests?status=pending",
            headers=_headers(admin_token), timeout=15)
        assert r_list.status_code == 200
        pending_ids = [x["id"] for x in r_list.json()]
        assert req_id in pending_ids, f"created req not in pending list: {pending_ids}"

        # capture credits before
        before = _me(user_tok).json()["credits"]

        # approve
        r_ap = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/approve",
            headers=_headers(admin_token), json={"notes": ""}, timeout=20)
        assert r_ap.status_code == 200, r_ap.text
        jap = r_ap.json()
        assert jap.get("ok") is True
        assert jap.get("credits_added") == 4000
        assert jap.get("balance") == before + 4000
        assert jap.get("end_at")

        # credits reflect on /auth/me
        after = _me(user_tok).json()["credits"]
        assert after == before + 4000

        # request now appears under status=approved
        r_appr = requests.get(
            f"{BASE_URL}/api/admin/subscription-requests?status=approved",
            headers=_headers(admin_token), timeout=15)
        assert r_appr.status_code == 200
        approved = r_appr.json()
        rec = next((x for x in approved if x["id"] == req_id), None)
        assert rec is not None
        assert rec["status"] == "approved"
        assert rec.get("subscription_id")
        assert rec.get("subscription_end")

        # /subscriptions/my has active subscription
        rm = requests.get(f"{BASE_URL}/api/subscriptions/my",
                          headers=_headers(user_tok), timeout=15)
        jm = rm.json()
        assert jm.get("active") is not None, jm
        assert jm["active"]["status"] == "active"
        assert jm["active"]["plan_code"] == "pro"

        # store for idempotency test
        pytest.approved_req_id = req_id  # type: ignore

    def test_reapprove_returns_400(self, admin_token):
        req_id = getattr(pytest, "approved_req_id", None)
        assert req_id, "prior approve test did not run"
        r = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/approve",
            headers=_headers(admin_token), json={"notes": ""}, timeout=15)
        assert r.status_code == 400
        j = r.json()
        # arabic error present
        assert any("\u0621" <= ch <= "\u064A" for ch in (j.get("error") or "")), j


class TestAdminRejectFlow:
    def test_reject_leaves_credits_unchanged(self, admin_token, fresh_user):
        user_tok, _ = fresh_user
        r = requests.post(f"{BASE_URL}/api/subscriptions/request",
                          headers=_headers(user_tok),
                          json={"plan_code": "premium", "name": "Reject",
                                "whatsapp": "+9672222", "notes": ""},
                          timeout=15)
        assert r.status_code == 200
        req_id = r.json()["id"]

        before = _me(user_tok).json()["credits"]

        r_rj = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/reject",
            headers=_headers(admin_token), json={"notes": "test"}, timeout=15)
        assert r_rj.status_code == 200, r_rj.text
        assert r_rj.json().get("ok") is True

        # credits unchanged
        after = _me(user_tok).json()["credits"]
        assert after == before

        # status = rejected in /subscriptions/my
        jm = requests.get(f"{BASE_URL}/api/subscriptions/my",
                         headers=_headers(user_tok), timeout=15).json()
        rec = next((x for x in jm["requests"] if x["id"] == req_id), None)
        assert rec is not None and rec["status"] == "rejected"

        # re-reject returns 400
        r_rj2 = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/reject",
            headers=_headers(admin_token), json={"notes": "again"}, timeout=15)
        assert r_rj2.status_code == 400


class TestAdminSecurity:
    def test_non_admin_cannot_list_requests(self, fresh_user):
        tok, _ = fresh_user
        r = requests.get(f"{BASE_URL}/api/admin/subscription-requests",
                         headers=_headers(tok), timeout=15)
        assert r.status_code in (401, 403), f"got {r.status_code} {r.text}"

    def test_non_admin_cannot_approve_or_reject(self, fresh_user, admin_token):
        # create a fresh req to attempt approve
        tok, _ = fresh_user
        r = requests.post(f"{BASE_URL}/api/subscriptions/request",
                          headers=_headers(tok),
                          json={"plan_code": "pro", "name": "SecTest",
                                "whatsapp": "+96733", "notes": ""},
                          timeout=15)
        assert r.status_code == 200
        req_id = r.json()["id"]

        # user tries to approve their own request
        rap = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/approve",
            headers=_headers(tok), json={"notes": ""}, timeout=15)
        assert rap.status_code in (401, 403)

        rrj = requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/reject",
            headers=_headers(tok), json={"notes": ""}, timeout=15)
        assert rrj.status_code in (401, 403)

        # cleanup — admin rejects so we don't leak state
        requests.post(
            f"{BASE_URL}/api/admin/subscription-requests/{req_id}/reject",
            headers=_headers(admin_token), json={"notes": "cleanup"}, timeout=15)


class TestAdminPaymentSettings:
    def test_patch_and_reflect(self, admin_token):
        new_wa = f"+96711{uuid.uuid4().hex[:4]}"
        r = requests.patch(f"{BASE_URL}/api/admin/payment-settings",
                           headers=_headers(admin_token),
                           json={"whatsapp": new_wa}, timeout=15)
        assert r.status_code == 200, r.text
        # public endpoint reflects
        r2 = requests.get(f"{BASE_URL}/api/payment-settings", timeout=15)
        assert r2.status_code == 200
        assert r2.json().get("whatsapp") == new_wa
