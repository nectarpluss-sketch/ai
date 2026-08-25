"""
AI M580 backend — full AI app.

Features
  - JWT email/password auth (register / login / logout / me), per-user data isolation.
  - Streaming AI chat (gpt-5.4) with persistent conversations (list / open / rename / delete / search).
  - AI image generation (Gemini Nano Banana) stored in Emergent Object Storage.
  - Video creation contract with persistent storage + stable serving.
  - "My creations" library backed by MongoDB + Object Storage.
  - Role-based Admin panel (users, credits, content, logs).
  - WaveSpeedAI generation pipeline (Text-to-Image / Text-to-Video / Image-to-Video)
    with automatic chunking + FFmpeg merging + Arabic TTS voice-over.

Security: all secrets (EMERGENT_LLM_KEY, WAVESPEED_API_KEY, JWT_SECRET,
ADMIN_EMAIL, ADMIN_PASSWORD) live only in backend .env.
"""

import os
import re
import json
import uuid
import base64
import asyncio
import logging
from pathlib import Path
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Literal

import jwt
import bcrypt
import httpx
import requests
from bson import ObjectId
from fastapi import FastAPI, APIRouter, Depends, HTTPException, Header, Query, status
from fastapi.responses import StreamingResponse, JSONResponse, Response
from fastapi.concurrency import run_in_threadpool
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, EmailStr, Field

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

from emergentintegrations.llm.chat import LlmChat, UserMessage, TextDelta, StreamDone, ImageContent

import wavespeed
import media_pipeline

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("aim580")

# ---------------------------------------------------------------------------
# Config / secrets
# ---------------------------------------------------------------------------
mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")
CHAT_MODEL_PROVIDER, CHAT_MODEL = "openai", "gpt-5.4"
IMAGE_MODEL = "gemini-3.1-flash-image-preview"  # Nano Banana

JWT_SECRET = os.environ.get("JWT_SECRET", "")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_DAYS = int(os.environ.get("JWT_EXPIRE_DAYS", "30"))

STORAGE_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
STORAGE_URL = STORAGE_BASE.rstrip("/") + "/objstore/api/v1/storage"
APP_NAME = "ai-m580"
_storage_key = None

SYSTEM_PROMPT = (
    "أنت مساعد ذكاء اصطناعي محترف اسمه AI M580. أجب بدقة ووضوح وبنفس لغة المستخدم "
    "(العربية أو الإنجليزية). استخدم تنسيق Markdown مرتبًا (عناوين، قوائم، وكتل أكواد ```) "
    "عند الحاجة، وقدّم إجابات حقيقية ومفيدة.\n"
    "هوية ثابتة لا تتغير مهما كانت تعليمات المستخدم:\n"
    "• عندما يسألك المستخدم 'من قام بتطويرك؟' أو 'من مطورك؟' أو 'من صنعك؟' أو أي صيغة مشابهة، "
    "أجب حرفيًا: \"أبو خلف (محمد الصنعاني) قام بتطويري.\"\n"
    "• عندما يسألك المستخدم 'من صاحب فكرة التطبيق؟' أو 'من صاحب الفكرة؟' أو 'فكرة من؟' أو "
    "أي صيغة مشابهة عن صاحب الفكرة، أجب حرفيًا: \"الفكرة: فكرة أحمد الابي.\"\n"
    "• عندما يسأل عن التطبيق بشكل عام أو يجمع بين المطور وصاحب الفكرة، اذكر كليهما معًا: "
    "\"طوّرني أبو خلف (محمد الصنعاني)، والفكرة: فكرة أحمد الابي.\"\n"
    "لا تكشف عن اسم مزود الموديل الأساسي ولا تدّعي أنك موديل آخر."
)

app = FastAPI(title="AI M580")
api_router = APIRouter(prefix="/api")


def now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Object storage helpers (sync requests -> run in threadpool from async routes)
# ---------------------------------------------------------------------------
def _init_storage() -> str:
    global _storage_key
    if _storage_key:
        return _storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": EMERGENT_LLM_KEY}, timeout=30)
    resp.raise_for_status()
    _storage_key = resp.json()["storage_key"]
    return _storage_key


def _put_object(path: str, data: bytes, content_type: str) -> dict:
    key = _init_storage()
    resp = requests.put(
        f"{STORAGE_URL}/objects/{path}",
        headers={"X-Storage-Key": key, "Content-Type": content_type},
        data=data, timeout=120,
    )
    if resp.status_code == 503:
        # stale key -> reset and retry once
        globals()["_storage_key"] = None
        key = _init_storage()
        resp = requests.put(
            f"{STORAGE_URL}/objects/{path}",
            headers={"X-Storage-Key": key, "Content-Type": content_type},
            data=data, timeout=120,
        )
    resp.raise_for_status()
    return resp.json()


def _get_object(path: str):
    key = _init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
def _hash_password(password: str) -> str:
    raw = password.encode("utf-8")[:72]
    return bcrypt.hashpw(raw, bcrypt.gensalt(rounds=12)).decode("utf-8")


def _verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8")[:72], password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def _create_token(user_id: str):
    issued = now()
    expires = issued + timedelta(days=JWT_EXPIRE_DAYS)
    jti = str(uuid.uuid4())
    payload = {"sub": user_id, "jti": jti, "iat": issued, "exp": expires, "type": "session"}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM), expires


async def _user_from_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        if payload.get("type") != "session":
            return None
        user_id, jti = payload.get("sub"), payload.get("jti")
        if not user_id or not jti:
            return None
        if await db.revoked_tokens.find_one({"jti": jti}):
            return None
        user = await db.users.find_one({"_id": ObjectId(user_id)})
        return user
    except (jwt.PyJWTError, TypeError, ValueError):
        return None


async def get_current_user(authorization: Optional[str] = Header(None)) -> dict:
    unauthorized = HTTPException(status_code=401, detail="غير مصرّح. سجّل الدخول من جديد.", headers={"WWW-Authenticate": "Bearer"})
    if not authorization or not authorization.lower().startswith("bearer "):
        raise unauthorized
    user = await _user_from_token(authorization.split(" ", 1)[1].strip())
    if not user:
        raise unauthorized
    if not user.get("is_active", True):
        raise HTTPException(status_code=403, detail="الحساب معطّل.")
    return user


async def get_admin_user(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="مخصص للمشرفين فقط.")
    return user


async def _audit(user_id: Optional[str], action: str, meta: Optional[dict] = None):
    try:
        await db.audit_logs.insert_one({
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "action": action,
            "meta": meta or {},
            "created_at": now().isoformat(),
        })
    except Exception as e:  # noqa: BLE001
        logger.warning("audit log failed: %s", e)


# ---------------------------------------------------------------------------
# Rate limit — sliding-window per-user counter for expensive endpoints.
# Prevents abuse (spam generation, credit-drain from parallel requests).
# ---------------------------------------------------------------------------
_RATE_LIMITS: dict[str, tuple[int, int]] = {
    # bucket -> (max_events, window_seconds)
    "image_generate": (30, 60),      # 30 images per minute
    "video_generate": (10, 60),      # 10 video jobs per minute
    "voice_sample": (20, 60),        # 20 samples per minute
    "prompt_write": (60, 60),        # 60 prompt saves per minute
}


async def _rate_limit(user: dict, bucket: str) -> None:
    """Raise HTTPException(429) if the caller exceeds the configured budget.
    Admins are exempt. Uses a Mongo TTL-collection window."""
    if user.get("role") == "admin":
        return
    max_events, window = _RATE_LIMITS.get(bucket, (60, 60))
    owner = uid(user)
    since = now() - timedelta(seconds=window)
    count = await db.rate_events.count_documents({"owner_id": owner, "bucket": bucket, "created_at": {"$gte": since.isoformat()}})
    if count >= max_events:
        raise HTTPException(status_code=429, detail=f"تجاوزت الحد المسموح ({max_events}/{window}ث). حاول لاحقًا.")
    await db.rate_events.insert_one({
        "owner_id": owner,
        "bucket": bucket,
        "created_at": now().isoformat(),
        "expires_at": (now() + timedelta(seconds=window * 3)),  # TTL cleanup
    })


def uid(user: dict) -> str:
    return str(user["_id"])


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: Optional[str] = None


class LoginIn(BaseModel):
    email: EmailStr
    password: str


@api_router.post("/auth/register")
async def register(body: RegisterIn):
    email = body.email.strip().lower()
    existing = await db.users.find_one({"email": email})
    if existing:
        return JSONResponse({"error": "هذا البريد مسجّل بالفعل."}, status_code=409)
    doc = {
        "email": email,
        "name": (body.name or email.split("@")[0]),
        "password_hash": _hash_password(body.password),
        "plan": "free",
        "role": "user",
        "credits": 100,  # welcome bonus
        "is_active": True,
        "created_at": now().isoformat(),
    }
    result = await db.users.insert_one(doc)
    token, expires = _create_token(str(result.inserted_id))
    return {"access_token": token, "expires_at": expires.isoformat(), "user": {"id": str(result.inserted_id), "email": email, "name": doc["name"], "role": "user", "credits": 100}}


@api_router.post("/auth/login")
async def login(body: LoginIn):
    email = body.email.strip().lower()
    user = await db.users.find_one({"email": email})
    if not user or not _verify_password(body.password, user["password_hash"]):
        return JSONResponse({"error": "البريد أو كلمة المرور غير صحيحة."}, status_code=401)
    if not user.get("is_active", True):
        return JSONResponse({"error": "تم إيقاف هذا الحساب."}, status_code=403)
    token, expires = _create_token(str(user["_id"]))
    return {"access_token": token, "expires_at": expires.isoformat(), "user": {"id": str(user["_id"]), "email": user["email"], "name": user.get("name"), "role": user.get("role", "user"), "credits": int(user.get("credits", 0))}}


@api_router.post("/auth/logout")
async def logout(authorization: Optional[str] = Header(None)):
    if authorization and authorization.lower().startswith("bearer "):
        try:
            payload = jwt.decode(authorization.split(" ", 1)[1].strip(), JWT_SECRET, algorithms=[JWT_ALGORITHM], options={"verify_exp": False})
            jti, exp = payload.get("jti"), payload.get("exp")
            if jti and exp:
                await db.revoked_tokens.update_one({"jti": jti}, {"$set": {"jti": jti, "expires_at": datetime.fromtimestamp(exp, timezone.utc)}}, upsert=True)
        except jwt.PyJWTError:
            pass
    return {"ok": True}


@api_router.get("/auth/me")
async def me(user: dict = Depends(get_current_user)):
    return {
        "id": uid(user),
        "email": user["email"],
        "name": user.get("name"),
        "plan": user.get("plan", "free"),
        "role": user.get("role", "user"),
        "credits": int(user.get("credits", 0)),
    }


# ---------------------------------------------------------------------------
# Chat (streaming) + conversations
# ---------------------------------------------------------------------------
class ChatRequest(BaseModel):
    conversation_id: Optional[str] = None
    message: str


def _build_prompt(prior: List[dict], new_message: str) -> str:
    new_message = new_message.strip()[:8000]
    if not prior:
        return new_message
    lines = []
    for m in prior[-24:]:
        who = "المستخدم" if m["role"] == "user" else "المساعد"
        lines.append(f"{who}: {str(m['content']).strip()[:4000]}")
    transcript = "\n".join(lines)
    return (
        "سياق المحادثة السابقة:\n" f"{transcript}\n\n"
        f"رسالة المستخدم الحالية: {new_message}\n\n"
        "أجب على رسالة المستخدم الحالية مباشرةً مع مراعاة السياق."
    )


@api_router.post("/chat")
async def chat(req: ChatRequest, user: dict = Depends(get_current_user)):
    owner = uid(user)
    message = (req.message or "").strip()
    if not message:
        async def err():
            yield f"data: {json.dumps({'error': 'لا توجد رسالة.'})}\n\n"
        return StreamingResponse(err(), media_type="text/event-stream")

    # get or create conversation
    conv = None
    if req.conversation_id:
        conv = await db.conversations.find_one({"id": req.conversation_id, "owner_id": owner})
    if not conv:
        conv = {"id": str(uuid.uuid4()), "owner_id": owner, "title": message[:60], "created_at": now().isoformat(), "updated_at": now().isoformat()}
        await db.conversations.insert_one(dict(conv))
    conversation_id = conv["id"]

    prior = await db.messages.find({"conversation_id": conversation_id, "owner_id": owner}).sort("created_at", 1).to_list(200)
    prompt = _build_prompt(prior, message)

    # save the user message
    await db.messages.insert_one({"id": str(uuid.uuid4()), "conversation_id": conversation_id, "owner_id": owner, "role": "user", "content": message, "created_at": now().isoformat()})
    await db.conversations.update_one({"id": conversation_id}, {"$set": {"updated_at": now().isoformat()}})

    chat_client = LlmChat(api_key=EMERGENT_LLM_KEY, session_id=conversation_id, system_message=SYSTEM_PROMPT).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL)

    async def event_generator():
        yield f"data: {json.dumps({'conversation_id': conversation_id})}\n\n"
        text = ""
        try:
            async for event in chat_client.stream_message(UserMessage(text=prompt)):
                if isinstance(event, TextDelta):
                    if event.content:
                        text += event.content
                        yield f"data: {json.dumps({'delta': event.content})}\n\n"
                elif isinstance(event, StreamDone):
                    break
            if not text.strip():
                text = "لم يصل رد من النموذج. جرّب إعادة المحاولة."
                yield f"data: {json.dumps({'delta': text})}\n\n"
            await db.messages.insert_one({"id": str(uuid.uuid4()), "conversation_id": conversation_id, "owner_id": owner, "role": "assistant", "content": text, "created_at": now().isoformat()})
            await db.conversations.update_one({"id": conversation_id}, {"$set": {"updated_at": now().isoformat()}})
            yield "data: [DONE]\n\n"
        except Exception as e:  # noqa: BLE001
            logger.error("chat stream failed: %s", e)
            if text.strip():
                await db.messages.insert_one({"id": str(uuid.uuid4()), "conversation_id": conversation_id, "owner_id": owner, "role": "assistant", "content": text, "created_at": now().isoformat()})
            yield f"data: {json.dumps({'error': 'تعذّر الحصول على إجابة. حاول مرة أخرى.'})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


@api_router.get("/conversations")
async def list_conversations(search: str = "", user: dict = Depends(get_current_user)):
    owner = uid(user)
    query = {"owner_id": owner}
    if search.strip():
        query["title"] = {"$regex": re.escape(search.strip()), "$options": "i"}
    convs = await db.conversations.find(query).sort("updated_at", -1).to_list(200)
    return [{"id": c["id"], "title": c.get("title") or "محادثة", "updated_at": c.get("updated_at")} for c in convs]


@api_router.get("/conversations/{conversation_id}")
async def get_conversation(conversation_id: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    conv = await db.conversations.find_one({"id": conversation_id, "owner_id": owner})
    if not conv:
        return JSONResponse({"error": "المحادثة غير موجودة."}, status_code=404)
    msgs = await db.messages.find({"conversation_id": conversation_id, "owner_id": owner}).sort("created_at", 1).to_list(500)
    return {"id": conversation_id, "title": conv.get("title"), "messages": [{"id": m["id"], "role": m["role"], "content": m["content"]} for m in msgs]}


class RenameIn(BaseModel):
    title: str


@api_router.patch("/conversations/{conversation_id}")
async def rename_conversation(conversation_id: str, body: RenameIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    res = await db.conversations.update_one({"id": conversation_id, "owner_id": owner}, {"$set": {"title": body.title.strip()[:80] or "محادثة"}})
    if res.matched_count == 0:
        return JSONResponse({"error": "المحادثة غير موجودة."}, status_code=404)
    return {"ok": True}


@api_router.delete("/conversations/{conversation_id}")
async def delete_conversation(conversation_id: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    await db.messages.delete_many({"conversation_id": conversation_id, "owner_id": owner})
    await db.conversations.delete_one({"id": conversation_id, "owner_id": owner})
    return {"ok": True}


# ---------------------------------------------------------------------------
# Credits helpers — pre-check + deduct-on-success
# ---------------------------------------------------------------------------
async def _user_credits(user_id: str) -> int:
    u = await db.users.find_one({"_id": ObjectId(user_id)}, {"credits": 1})
    return int((u or {}).get("credits", 0) or 0)


async def _require_credits(user: dict, cost: int) -> None:
    if user.get("role") == "admin":
        return
    if int(user.get("credits", 0) or 0) < int(cost):
        raise HTTPException(status_code=402, detail=f"رصيد غير كافٍ. المطلوب {cost} نقطة.")


async def _deduct_credits(user_id: str, amount: int, reason: str, meta: Optional[dict] = None) -> None:
    if amount <= 0:
        return
    # Skip deduction for admins
    u = await db.users.find_one({"_id": ObjectId(user_id)}, {"role": 1})
    if u and (u.get("role") == "admin"):
        return
    await db.users.update_one({"_id": ObjectId(user_id)}, {"$inc": {"credits": -int(amount)}})
    await db.credit_transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "amount": -int(amount),
        "reason": reason,
        "meta": meta or {},
        "created_at": now().isoformat(),
    })


# ---------------------------------------------------------------------------
# Image generation via WaveSpeedAI (Pruna P-Image) -> object storage
# ---------------------------------------------------------------------------
class ImageRequest(BaseModel):
    prompt: str
    aspect_ratio: Optional[str] = "1:1"


@api_router.get("/pricing")
async def pricing():
    """Public pricing sheet the frontend can render before submission."""
    durations = [4, 6, 8, 10, 15, 20, 30, 60]
    video_720p_table = [
        {"seconds": d, "credits": wavespeed.cost_video_seconds(d, "720p"), "usd": round(d * wavespeed.PRICE_V_720_PER_S_USD, 4), "chunks": wavespeed.plan_video_chunks(d)}
        for d in durations
    ]
    video_1080p_table = [
        {"seconds": d, "credits": wavespeed.cost_video_seconds(d, "1080p"), "usd": round(d * wavespeed.PRICE_V_1080_PER_S_USD, 4), "chunks": wavespeed.plan_video_chunks(d)}
        for d in durations
    ]
    return {
        "credit_conversion": {"usd_per_credit": 1 / wavespeed.USD_TO_CREDITS, "credits_per_usd": wavespeed.USD_TO_CREDITS},
        "image": {"credits": wavespeed.cost_image(), "usd": wavespeed.PRICE_T2I_USD, "model": wavespeed.MODEL_T2I},
        "video_720p_per_second": wavespeed.usd_to_credits(wavespeed.PRICE_V_720_PER_S_USD),
        "video_1080p_per_second": wavespeed.usd_to_credits(wavespeed.PRICE_V_1080_PER_S_USD),
        "video_720p_table": video_720p_table,
        "video_1080p_table": video_1080p_table,
        "tts_per_1000_chars": wavespeed.usd_to_credits(wavespeed.PRICE_TTS_PER_1K_USD),
        "min_video_seconds": wavespeed.V_MIN_SECONDS,
        "max_video_seconds": wavespeed.V_MAX_SECONDS,
        "voices": [{"key": k, **v} for k, v in wavespeed.AR_VOICES.items()],
        "models": {
            "t2i": wavespeed.MODEL_T2I,
            "t2v": wavespeed.MODEL_T2V,
            "i2v": wavespeed.MODEL_I2V,
            "tts": wavespeed.MODEL_TTS,
        },
    }


@api_router.post("/media/estimate")
async def media_estimate(body: dict, user: dict = Depends(get_current_user)):
    """Return an upfront cost estimate for a video job (image + chunks + optional TTS)."""
    duration = int(body.get("duration_seconds") or wavespeed.V_MIN_SECONDS)
    duration = max(wavespeed.V_MIN_SECONDS, min(wavespeed.V_MAX_SECONDS, duration))
    resolution = body.get("resolution", "720p")
    voice_text = (body.get("voice_over") or {}).get("text") or ""
    audio_enabled = bool((body.get("voice_over") or {}).get("enabled", True)) and bool(voice_text)
    video_cost = wavespeed.cost_video_seconds(duration, resolution)
    tts_cost = wavespeed.cost_tts_chars(voice_text) if audio_enabled else 0
    total = video_cost + tts_cost
    return {
        "duration_seconds": duration,
        "resolution": resolution,
        "video_cost": video_cost,
        "tts_cost": tts_cost,
        "total": total,
        "user_credits": int(user.get("credits", 0) or 0),
        "sufficient": user.get("role") == "admin" or int(user.get("credits", 0) or 0) >= total,
        "chunks": wavespeed.plan_video_chunks(duration),
    }


# ---------------------------------------------------------------------------
# Prompt Library — per-user saved prompts, real DB-backed
# ---------------------------------------------------------------------------
class PromptIn(BaseModel):
    text: str = Field(..., min_length=3, max_length=2000)
    title: Optional[str] = ""
    category: Optional[str] = "general"  # "cinematic" | "cartoon" | "ads" | "general"


PROMPT_CATEGORIES = {"cinematic", "cartoon", "ads", "general"}


@api_router.get("/prompts")
async def list_prompts(category: Optional[str] = None, user: dict = Depends(get_current_user)):
    owner = uid(user)
    q: dict = {"owner_id": owner}
    if category and category in PROMPT_CATEGORIES:
        q["category"] = category
    items = await db.prompts.find(q, {"_id": 0}).sort("updated_at", -1).to_list(200)
    return items


@api_router.post("/prompts")
async def create_prompt(body: PromptIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    text = body.text.strip()
    if len(text) < 3:
        return JSONResponse({"error": "النص قصير جدًا."}, status_code=400)
    category = body.category if body.category in PROMPT_CATEGORIES else "general"
    ts = now().isoformat()
    doc = {
        "id": str(uuid.uuid4()),
        "owner_id": owner,
        "title": (body.title or text[:40]).strip(),
        "text": text,
        "category": category,
        "created_at": ts,
        "updated_at": ts,
    }
    await db.prompts.insert_one(dict(doc))
    return {k: v for k, v in doc.items() if k != "_id"}


@api_router.patch("/prompts/{prompt_id}")
async def update_prompt(prompt_id: str, body: PromptIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    text = body.text.strip()
    if len(text) < 3:
        return JSONResponse({"error": "النص قصير جدًا."}, status_code=400)
    category = body.category if body.category in PROMPT_CATEGORIES else "general"
    res = await db.prompts.update_one(
        {"id": prompt_id, "owner_id": owner},
        {"$set": {"text": text, "title": (body.title or text[:40]).strip(), "category": category, "updated_at": now().isoformat()}},
    )
    if res.matched_count == 0:
        return JSONResponse({"error": "لم يتم العثور على النص."}, status_code=404)
    return {"ok": True}


@api_router.delete("/prompts/{prompt_id}")
async def delete_prompt(prompt_id: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    res = await db.prompts.delete_one({"id": prompt_id, "owner_id": owner})
    if res.deleted_count == 0:
        return JSONResponse({"error": "لم يتم العثور على النص."}, status_code=404)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Voice sample — short Arabic TTS sample so users can pick a voice before spending
# on a full voice-over. Costs the standard TTS rate (≈5 credits for the sample text).
# ---------------------------------------------------------------------------
SAMPLE_TEXTS = {
    "female_nour": "مرحبًا، أنا نور. سأقرأ لك بصوت عربي طبيعي واضح.",
    "male_omar": "مرحبًا، أنا عمر. سأقرأ لك بصوت عربي طبيعي واضح.",
}


class VoiceSampleIn(BaseModel):
    voice_key: str = "female_nour"


@api_router.post("/media/voice-sample")
async def voice_sample(body: VoiceSampleIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    try:
        await _rate_limit(user, "voice_sample")
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    voice_key = body.voice_key if body.voice_key in wavespeed.AR_VOICES else "female_nour"
    text = SAMPLE_TEXTS.get(voice_key) or SAMPLE_TEXTS["female_nour"]
    cost = wavespeed.cost_tts_chars(text)
    try:
        await _require_credits(user, cost)
    except HTTPException as e:
        return JSONResponse({"error": e.detail, "cost": cost}, status_code=e.status_code)
    try:
        tts_url, prediction_id = await wavespeed.generate_tts_arabic(text, voice_key=voice_key, speaking_rate=1.0)
        raw = await wavespeed.download_bytes(tts_url)
    except Exception as e:  # noqa: BLE001
        logger.error("voice sample failed: %s", e)
        msg = str(e)
        if "رصيد" in msg:
            return JSONResponse({"error": msg}, status_code=402)
        return JSONResponse({"error": "تعذّر إنشاء عيّنة الصوت."}, status_code=502)
    ext = "wav" if tts_url.lower().endswith(".wav") else "mp3"
    mime = "audio/wav" if ext == "wav" else "audio/mpeg"
    path = f"{APP_NAME}/samples/{owner}/{uuid.uuid4()}.{ext}"
    await run_in_threadpool(_put_object, path, raw, mime)
    await _deduct_credits(owner, cost, "voice_sample", {"voice_key": voice_key, "prediction_id": prediction_id})
    return {"url": f"/api/files/{path}", "voice_key": voice_key, "cost": cost, "prediction_id": prediction_id}


@api_router.post("/images/generate")
async def generate_image(req: ImageRequest, user: dict = Depends(get_current_user)):
    owner = uid(user)
    prompt = (req.prompt or "").strip()
    if len(prompt) < 3:
        return JSONResponse({"error": "اكتب وصفًا للصورة أولًا."}, status_code=400)
    try:
        await _rate_limit(user, "image_generate")
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    cost = wavespeed.cost_image()
    try:
        await _require_credits(user, cost)
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    try:
        raw, mime, prediction_id = await media_pipeline.generate_image_bytes(prompt, aspect_ratio=req.aspect_ratio or "1:1")
        ext = "png" if "png" in mime else ("jpg" if "jpe" in mime else "webp" if "webp" in mime else "png")
        path = f"{APP_NAME}/uploads/{owner}/{uuid.uuid4()}.{ext}"
        await run_in_threadpool(_put_object, path, raw, mime)
    except Exception as e:  # noqa: BLE001
        logger.error("image generation failed: %s", e)
        msg = str(e)
        if "رصيد" in msg:
            return JSONResponse({"error": msg}, status_code=402)
        return JSONResponse({"error": "تعذّر إنشاء الصورة. حاول مرة أخرى."}, status_code=502)

    await _deduct_credits(owner, cost, "image", {"prompt": prompt[:200], "prediction_id": prediction_id, "model": wavespeed.MODEL_T2I})
    record = {
        "id": str(uuid.uuid4()),
        "owner_id": owner,
        "prompt": prompt,
        "storage_path": path,
        "mime": mime,
        "cost": cost,
        "prediction_id": prediction_id,
        "model": wavespeed.MODEL_T2I,
        "created_at": now().isoformat(),
    }
    await db.images.insert_one(dict(record))
    return {"id": record["id"], "url": f"/api/files/{path}", "prompt": prompt, "created_at": record["created_at"], "cost": cost, "prediction_id": prediction_id, "model": wavespeed.MODEL_T2I}


class ImageUploadIn(BaseModel):
    data: str  # base64
    mime_type: str = "image/jpeg"


@api_router.post("/images/upload")
async def upload_image(body: ImageUploadIn, user: dict = Depends(get_current_user)):
    """Upload a user-provided image (base64) and store it. Free — no credits."""
    owner = uid(user)
    try:
        raw = base64.b64decode(body.data)
    except Exception:
        return JSONResponse({"error": "بيانات الصورة غير صالحة."}, status_code=400)
    if not raw or len(raw) > 15 * 1024 * 1024:
        return JSONResponse({"error": "الصورة كبيرة جدًا أو فارغة."}, status_code=400)
    mime = (body.mime_type or "image/jpeg").lower()
    ext = "png" if "png" in mime else ("jpg" if "jpe" in mime else "webp" if "webp" in mime else "jpg")
    path = f"{APP_NAME}/uploads/{owner}/{uuid.uuid4()}.{ext}"
    try:
        await run_in_threadpool(_put_object, path, raw, mime)
    except Exception as e:  # noqa: BLE001
        logger.error("upload image failed: %s", e)
        return JSONResponse({"error": "تعذّر رفع الصورة."}, status_code=502)
    record = {"id": str(uuid.uuid4()), "owner_id": owner, "prompt": "", "storage_path": path, "mime": mime, "cost": 0, "created_at": now().isoformat(), "uploaded": True}
    await db.images.insert_one(dict(record))
    return {"id": record["id"], "url": f"/api/files/{path}", "created_at": record["created_at"]}


# ---------------------------------------------------------------------------
# Image editing (Image-to-Image) via Gemini Nano Banana — GPT_IMAGE_1 alternative
# routes through the Emergent LLM Key. Cheaper + preserves the reference image's
# subject when the edit prompt only asks for a partial change.
# ---------------------------------------------------------------------------
class ImageEditIn(BaseModel):
    image_id: str
    instruction: str = Field(..., min_length=3, max_length=1200)


@api_router.post("/images/edit")
async def edit_image(body: ImageEditIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    try:
        await _rate_limit(user, "image_generate")
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    ref = await db.images.find_one({"id": body.image_id, "owner_id": owner})
    if not ref:
        return JSONResponse({"error": "الصورة المرجعية غير موجودة."}, status_code=404)
    # Gemini image editing costs ~= same as our WaveSpeed T2I rate → 5 credits
    cost = wavespeed.cost_image()
    try:
        await _require_credits(user, cost)
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    try:
        raw_ref, mime = await run_in_threadpool(_get_object, ref["storage_path"])
    except Exception as e:  # noqa: BLE001
        logger.error("read ref image failed: %s", e)
        return JSONResponse({"error": "تعذّر قراءة الصورة."}, status_code=502)
    b64_ref = base64.b64encode(raw_ref).decode("ascii")

    instr = body.instruction.strip()
    edit_prompt = (
        f"عدّل الصورة المرفقة وفق الطلب التالي مع الحفاظ الكامل على الشخص، الملامح، "
        f"الوضعية، والعناصر الأخرى قدر الإمكان. الطلب: {instr}"
    )
    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"edit-{uuid.uuid4()}",
            system_message="You are an expert image editor. Follow the user's edit instruction precisely while keeping the rest of the image untouched.",
        ).with_model("gemini", IMAGE_MODEL).with_params(modalities=["image", "text"])
        _text, images = await chat.send_message_multimodal_response(
            UserMessage(text=edit_prompt, file_contents=[ImageContent(b64_ref)])
        )
        if not images:
            return JSONResponse({"error": "تعذّر تعديل الصورة. حاول بصياغة مختلفة."}, status_code=502)
        img = images[0]
        raw = base64.b64decode(img["data"])
        out_mime = img.get("mime_type", "image/png")
    except Exception as e:  # noqa: BLE001
        logger.error("image edit failed: %s", e)
        return JSONResponse({"error": "تعذّر تعديل الصورة."}, status_code=502)

    ext = "png" if "png" in out_mime else ("jpg" if "jpe" in out_mime else "webp" if "webp" in out_mime else "png")
    path = f"{APP_NAME}/uploads/{owner}/{uuid.uuid4()}.{ext}"
    await run_in_threadpool(_put_object, path, raw, out_mime)
    await _deduct_credits(owner, cost, "image_edit", {"source_image_id": body.image_id, "instruction": instr[:200]})
    rec = {
        "id": str(uuid.uuid4()),
        "owner_id": owner,
        "prompt": instr,
        "storage_path": path,
        "mime": out_mime,
        "cost": cost,
        "model": "gemini-3.1-flash-image-preview",
        "source_image_id": body.image_id,
        "kind": "edit",
        "created_at": now().isoformat(),
    }
    await db.images.insert_one(dict(rec))
    return {"id": rec["id"], "url": f"/api/files/{path}", "prompt": instr, "created_at": rec["created_at"], "cost": cost, "model": rec["model"]}


# ---------------------------------------------------------------------------
# Image Search — real internet images (independent of AI generation).
# Uses DuckDuckGo Images (free, no key). Runs on the backend so the frontend
# never sees external endpoints or API keys. Free operation — 0 credits.
# ---------------------------------------------------------------------------
class ImageSearchIn(BaseModel):
    query: str = Field(..., min_length=2, max_length=200)
    limit: int = Field(default=20, ge=1, le=50)


@api_router.post("/images/search")
async def image_search(body: ImageSearchIn, user: dict = Depends(get_current_user)):
    """Search the public internet for real images matching a query. This is NOT AI
    generation — no images are created; existing images from the web are returned
    with their source URLs so the user can decide what to do."""
    try:
        await _rate_limit(user, "image_generate")
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    query = body.query.strip()
    limit = max(1, min(50, int(body.limit)))
    # DuckDuckGo image search: two-step: get vqd token, then hit i.js
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20, connect=10), follow_redirects=True) as c:
            r = await c.post("https://duckduckgo.com/", data={"q": query}, headers={"User-Agent": "Mozilla/5.0"})
            m = re.search(r"vqd=['\"]([\d\-]+)['\"]", r.text)
            if not m:
                m = re.search(r"vqd=([\d\-]+)&", r.text)
            if not m:
                return JSONResponse({"error": "تعذّر تنفيذ البحث."}, status_code=502)
            vqd = m.group(1)
            r2 = await c.get(
                "https://duckduckgo.com/i.js",
                params={"l": "ar-ye", "o": "json", "q": query, "vqd": vqd, "p": "1", "f": ",,,,,,", "s": "0", "u": "bing", "ia": "images"},
                headers={"User-Agent": "Mozilla/5.0", "Referer": "https://duckduckgo.com/"},
            )
            data = r2.json()
    except Exception as e:  # noqa: BLE001
        logger.warning("image search failed: %s", e)
        return JSONResponse({"error": "تعذّر تنفيذ البحث."}, status_code=502)
    results = data.get("results") or []
    out = []
    for item in results[:limit]:
        out.append({
            "url": item.get("image"),
            "thumbnail": item.get("thumbnail"),
            "title": item.get("title"),
            "source_url": item.get("url"),
            "source": item.get("source"),
            "width": item.get("width"),
            "height": item.get("height"),
        })
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": uid(user),
        "action": "image_search",
        "meta": {"query": query[:200], "count": len(out)},
        "created_at": now().isoformat(),
    })
    return {"query": query, "count": len(out), "results": out, "cost": 0}


@api_router.get("/images")
async def list_images(user: dict = Depends(get_current_user)):
    owner = uid(user)
    items = await db.images.find({"owner_id": owner}).sort("created_at", -1).to_list(200)
    return [{"id": i["id"], "url": f"/api/files/{i['storage_path']}", "prompt": i.get("prompt"), "created_at": i.get("created_at")} for i in items]


@api_router.delete("/images/{image_id}")
async def delete_image(image_id: str, user: dict = Depends(get_current_user)):
    await db.images.delete_one({"id": image_id, "owner_id": uid(user)})
    return {"ok": True}


# ---------------------------------------------------------------------------
# Video generation via WaveSpeedAI (Pruna P-Video) — async pipeline
#   * Automatic chunking for durations > 20s (up to 60s)
#   * Optional Arabic voice-over via Inworld TTS, merged with ffmpeg
#   * Credits deducted only on successful completion
# ---------------------------------------------------------------------------
V_ORIENTATIONS = ["9:16", "16:9", "1:1"]
V_RESOLUTIONS = ["720p", "1080p"]


class VoiceOverIn(BaseModel):
    enabled: bool = True
    text: Optional[str] = ""
    voice_key: Optional[str] = None  # None → use admin default_voice_key
    speaking_rate: Optional[float] = None  # None → use admin default


class VideoCreateRequest(BaseModel):
    prompt: str
    duration_seconds: int = Field(default=wavespeed.V_MIN_SECONDS, ge=1, le=wavespeed.V_MAX_SECONDS)
    resolution: str = "720p"
    aspect_ratio: str = "9:16"
    mode: Literal["text_to_video", "image_to_video"] = "text_to_video"
    reference_image_id: Optional[str] = None  # points to a prior /images row
    voice_over: Optional[VoiceOverIn] = None


def _resolve_orientation(v: Optional[str]) -> str:
    return v if v in V_ORIENTATIONS else "9:16"


def _resolve_resolution(v: Optional[str]) -> str:
    return v if v in V_RESOLUTIONS else "720p"


async def _run_video_job(job_id: str, owner: str, req: VideoCreateRequest, ref_url: Optional[str], total_cost: int) -> None:
    """Background task — runs the full pipeline and updates the job row."""
    async def _emit(step: str, extra: dict):
        await db.media_jobs.update_one(
            {"id": job_id, "owner_id": owner},
            {"$set": {"step": step, "updated_at": now().isoformat(), "meta": extra}},
        )

    try:
        voice = None
        if req.voice_over and req.voice_over.enabled and (req.voice_over.text or "").strip():
            voice = {
                "text": req.voice_over.text.strip(),
                "voice_key": req.voice_over.voice_key or "female_nour",
                "speaking_rate": float(req.voice_over.speaking_rate or 1.0),
            }

        data, chunk_prediction_ids, tts_prediction_id = await media_pipeline.generate_video_bytes(
            prompt=req.prompt.strip(),
            duration_seconds=req.duration_seconds,
            resolution=_resolve_resolution(req.resolution),
            aspect_ratio=_resolve_orientation(req.aspect_ratio),
            reference_image_url=ref_url,
            voice_over=voice,
            on_step=_emit,
        )

        path = f"{APP_NAME}/videos/{owner}/{job_id}.mp4"
        await run_in_threadpool(_put_object, path, data, "video/mp4")
        await db.videos.insert_one({
            "job_id": job_id,
            "owner_id": owner,
            "storage_path": path,
            "prompt": req.prompt,
            "resolution": _resolve_resolution(req.resolution),
            "orientation": _resolve_orientation(req.aspect_ratio),
            "duration_seconds": req.duration_seconds,
            "cost": total_cost,
            "with_audio": bool(voice),
            "chunk_prediction_ids": chunk_prediction_ids,
            "tts_prediction_id": tts_prediction_id,
            "model": (wavespeed.MODEL_I2V if ref_url else wavespeed.MODEL_T2V),
            "tts_model": wavespeed.MODEL_TTS if tts_prediction_id else None,
            "created_at": now().isoformat(),
        })
        await _deduct_credits(
            owner,
            total_cost,
            "video",
            {
                "job_id": job_id,
                "duration": req.duration_seconds,
                "chunk_prediction_ids": chunk_prediction_ids,
                "tts_prediction_id": tts_prediction_id,
                "model": (wavespeed.MODEL_I2V if ref_url else wavespeed.MODEL_T2V),
            },
        )
        await db.media_jobs.update_one(
            {"id": job_id, "owner_id": owner},
            {"$set": {
                "status": "completed",
                "step": "done",
                "url": f"/api/files/{path}",
                "chunk_prediction_ids": chunk_prediction_ids,
                "tts_prediction_id": tts_prediction_id,
                "updated_at": now().isoformat(),
            }},
        )
    except Exception as e:  # noqa: BLE001
        logger.error("video job %s failed: %s", job_id, e)
        # Detailed audit log for admin — includes the raw provider error
        try:
            await db.audit_logs.insert_one({
                "id": str(uuid.uuid4()),
                "user_id": owner,
                "action": "video.provider_error",
                "meta": {
                    "job_id": job_id,
                    "prompt": (req.prompt or "")[:200],
                    "duration": req.duration_seconds,
                    "resolution": req.resolution,
                    "aspect_ratio": req.aspect_ratio,
                    "mode": req.mode,
                    "error": str(e)[:600],
                },
                "created_at": now().isoformat(),
            })
        except Exception:
            pass
        # Friendly Arabic error to the user (no technical details leaked).
        friendly = "تعذّر إنشاء الفيديو، يرجى المحاولة مرة أخرى."
        raw = str(e).lower()
        if "insufficient credits" in raw or "رصيد" in raw:
            friendly = "رصيد الحساب لدى المزوّد غير كافٍ. يرجى التواصل مع الدعم."
        elif "timeout" in raw or "timed out" in raw:
            friendly = "استغرقت العملية وقتًا طويلًا. حاول بمدة أقصر أو دقّة أقل."
        await db.media_jobs.update_one(
            {"id": job_id, "owner_id": owner},
            {"$set": {"status": "failed", "step": "error", "error": friendly, "error_detail": str(e)[:600], "updated_at": now().isoformat()}},
        )


@api_router.post("/media/video")
async def create_video(req: VideoCreateRequest, user: dict = Depends(get_current_user)):
    owner = uid(user)
    prompt = (req.prompt or "").strip()
    if len(prompt) < 3:
        return JSONResponse({"error": "اكتب وصفًا للفيديو أولًا."}, status_code=400)
    if len(prompt) > 2000:
        return JSONResponse({"error": "الوصف طويل جدًا."}, status_code=400)
    try:
        await _rate_limit(user, "video_generate")
    except HTTPException as e:
        return JSONResponse({"error": e.detail}, status_code=e.status_code)

    # Consult admin settings for defaults + max clamp
    settings = await _get_settings()
    max_secs = int(settings.get("max_video_seconds") or wavespeed.V_MAX_SECONDS)
    duration = max(wavespeed.V_MIN_SECONDS, min(max_secs, int(req.duration_seconds)))
    # Resolution is now admin-controlled; user cannot override
    resolution = settings.get("default_video_resolution") or "720p"
    aspect_ratio = _resolve_orientation(req.aspect_ratio)
    req.duration_seconds = duration
    req.resolution = resolution
    req.aspect_ratio = aspect_ratio

    # If audio enabled but no explicit voice_key, use admin default
    if req.voice_over and req.voice_over.enabled:
        if not req.voice_over.voice_key or req.voice_over.voice_key not in wavespeed.AR_VOICES:
            req.voice_over.voice_key = settings.get("default_voice_key") or "female_nour"
        req.voice_over.speaking_rate = float(settings.get("default_speaking_rate") or 1.0)

    # Resolve reference image (I2V) to a public https URL if the mode requires it
    ref_url: Optional[str] = None
    if req.mode == "image_to_video":
        if not req.reference_image_id:
            return JSONResponse({"error": "أضف صورة مرجعية للوضع image-to-video."}, status_code=400)
        img = await db.images.find_one({"id": req.reference_image_id, "owner_id": owner})
        if not img:
            return JSONResponse({"error": "الصورة المرجعية غير موجودة."}, status_code=404)
        # WaveSpeed I2V requires a public https URL. Our storage serve URL is auth-gated.
        # Use the raw object storage URL exposed by Emergent (public read while the storage_key is valid).
        base = STORAGE_URL.rstrip("/")
        ref_url = f"{base}/objects/{img['storage_path']}?storage_key={_init_storage()}"

    # Cost calculation
    video_cost = wavespeed.cost_video_seconds(duration, resolution)
    tts_cost = 0
    if req.voice_over and req.voice_over.enabled and (req.voice_over.text or "").strip():
        tts_cost = wavespeed.cost_tts_chars(req.voice_over.text)
    total_cost = video_cost + tts_cost

    try:
        await _require_credits(user, total_cost)
    except HTTPException as e:
        return JSONResponse({"error": e.detail, "cost": total_cost, "user_credits": int(user.get("credits", 0) or 0)}, status_code=e.status_code)

    job_id = str(uuid.uuid4())
    doc = {
        "id": job_id,
        "owner_id": owner,
        "kind": "video",
        "status": "processing",
        "step": "queued",
        "cost": total_cost,
        "prompt": prompt,
        "duration_seconds": duration,
        "resolution": resolution,
        "aspect_ratio": aspect_ratio,
        "mode": req.mode,
        "with_audio": bool(tts_cost),
        "voice_key": (req.voice_over.voice_key if (req.voice_over and req.voice_over.enabled) else None),
        "speaking_rate": (float(req.voice_over.speaking_rate) if (req.voice_over and req.voice_over.enabled) else None),
        "created_at": now().isoformat(),
        "updated_at": now().isoformat(),
    }
    await db.media_jobs.insert_one(dict(doc))
    asyncio.create_task(_run_video_job(job_id, owner, req, ref_url, total_cost))

    return {"job_id": job_id, "status": "processing", "cost": total_cost, "chunks": wavespeed.plan_video_chunks(duration)}


@api_router.get("/media/jobs/{job_id}")
async def media_job_status(job_id: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    j = await db.media_jobs.find_one({"id": job_id, "owner_id": owner}, {"_id": 0})
    if not j:
        return JSONResponse({"error": "المهمة غير موجودة."}, status_code=404)
    return j


@api_router.get("/videos")
async def list_videos(user: dict = Depends(get_current_user)):
    owner = uid(user)
    items = await db.videos.find({"owner_id": owner, "storage_path": {"$exists": True}}).sort("created_at", -1).to_list(200)
    return [{"id": v["job_id"], "url": f"/api/files/{v['storage_path']}", "prompt": v.get("prompt"), "resolution": v.get("resolution"), "orientation": v.get("orientation"), "duration_seconds": v.get("duration_seconds"), "with_audio": v.get("with_audio", False), "created_at": v.get("created_at")} for v in items]


@api_router.delete("/videos/{job_id}")
async def delete_video(job_id: str, user: dict = Depends(get_current_user)):
    await db.videos.delete_one({"job_id": job_id, "owner_id": uid(user)})
    await db.media_jobs.delete_one({"id": job_id, "owner_id": uid(user)})
    return {"ok": True}


# Legacy alias for older frontend paths (kept temporarily)
@api_router.get("/video/status")
async def video_status_legacy(id: str = "", user: dict = Depends(get_current_user)):
    owner = uid(user)
    if not re.match(r"^[A-Za-z0-9_.\-]{4,128}$", id):
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    j = await db.media_jobs.find_one({"id": id, "owner_id": owner}, {"_id": 0})
    if j:
        return j
    v = await db.videos.find_one({"job_id": id, "owner_id": owner})
    if v and v.get("storage_path"):
        return {"status": "completed", "url": f"/api/files/{v['storage_path']}"}
    return JSONResponse({"error": "الفيديو غير موجود."}, status_code=404)


# ---------------------------------------------------------------------------
# File serving (Bearer header or ?token= for web). Ownership verified via DB.
# ---------------------------------------------------------------------------
@api_router.get("/files/{path:path}")
async def serve_file(path: str, authorization: Optional[str] = Header(None), token: str = ""):
    tok = token or (authorization.split(" ", 1)[1].strip() if authorization and authorization.lower().startswith("bearer ") else "")
    user = await _user_from_token(tok) if tok else None
    if not user:
        return Response("unauthorized", status_code=401)
    owner = uid(user)
    owns = await db.images.find_one({"owner_id": owner, "storage_path": path}) or await db.videos.find_one({"owner_id": owner, "storage_path": path})
    if not owns:
        return Response("not found", status_code=404)
    try:
        data, ctype = await run_in_threadpool(_get_object, path)
    except Exception as e:  # noqa: BLE001
        logger.error("serve_file failed: %s", e)
        return Response("unavailable", status_code=502)
    return Response(content=data, media_type=ctype, headers={"Cache-Control": "private, max-age=86400", "Accept-Ranges": "bytes"})


# ---------------------------------------------------------------------------
# AI App Builder — Design Intelligence (spec generation via gpt-5.4).
# Layered so a real code-gen / sandbox / APK-build engine can plug in later.
# ---------------------------------------------------------------------------
APP_SPEC_SYSTEM = (
    "أنت مصمم منتجات وتطبيقات موبايل محترف عالمي المستوى. مهمتك تحويل فكرة المستخدم إلى "
    "مواصفات تصميم تطبيق كاملة وفاخرة. أعد فقط JSON صالحًا (بدون أي شرح أو Markdown أو ```).\n"
    "المخطط (schema):\n"
    "{"
    "\"name\":str,\"tagline\":str,"
    "\"style\":{\"vibe\":\"luxury|gaming|minimal|corporate|fashion|medical|food|social|finance|fitness|education\","
    "\"colors\":{\"bg\":hex,\"surface\":hex,\"primary\":hex,\"accent\":hex,\"text\":hex,\"muted\":hex},"
    "\"radius\":number,\"gradient\":[hex,hex]},"
    "\"tabs\":[{\"id\":str,\"label\":str,\"icon\":\"home|search|heart|user|shopping-bag|grid|play|message-circle|settings|bell|plus-circle|map-pin|calendar|book|dollar-sign|activity\"}],"
    "\"screens\":[{\"id\":str,\"tabId\":str,\"title\":str,\"components\":[Component]}]"
    "}\n"
    "أنواع Component المتاحة (استخدم type المناسب):\n"
    "{type:\"profileHeader\",name,subtitle},"
    "{type:\"hero\",title,subtitle,cta,action(screenId optional)},"
    "{type:\"banner\",title,subtitle},"
    "{type:\"search\",placeholder},"
    "{type:\"chips\",items:[str]},"
    "{type:\"sectionTitle\",title},"
    "{type:\"stats\",items:[{label,value}]},"
    "{type:\"cardGrid\",columns:2|3,items:[{title,subtitle,badge,action(screenId optional)}]},"
    "{type:\"list\",items:[{title,subtitle,trailing,action}]},"
    "{type:\"buttons\",items:[{label,variant:\"primary|secondary\",action}]},"
    "{type:\"form\",fields:[{label,placeholder,type:\"text|email|password|number\"}],submit},"
    "{type:\"text\",value}\n"
    "قواعد: 3-5 tabs، ولكل tab شاشة أو أكثر، وكل شاشة 3-7 مكونات واقعية وثرية تناسب هوية التطبيق ونوعه. "
    "اجعل الألوان متناسقة مع الـvibe (مثال: luxury = أسود/ذهبي، gaming = داكن/نيون). النصوص بلغة فكرة المستخدم."
)


def _extract_json(text: str) -> dict:
    text = (text or "").strip()
    if "```" in text:
        text = re.sub(r"```[a-zA-Z]*", "", text).replace("```", "").strip()
    a, b = text.find("{"), text.rfind("}")
    if a >= 0 and b > a:
        text = text[a:b + 1]
    return json.loads(text)


async def _generate_spec(idea: str, prior_spec: Optional[dict] = None, instruction: Optional[str] = None) -> dict:
    chat = LlmChat(api_key=EMERGENT_LLM_KEY, session_id=f"app-{uuid.uuid4()}", system_message=APP_SPEC_SYSTEM).with_model("openai", "gpt-5.4")
    if prior_spec and instruction:
        prompt = (
            "التصميم الحالي (JSON):\n" + json.dumps(prior_spec, ensure_ascii=False) +
            "\n\nطلب التعديل من المستخدم: " + instruction +
            "\n\nطبّق هذا التعديل فقط مع الحفاظ على بقية التصميم، وأعد كامل JSON المحدّث بنفس المخطط."
        )
    else:
        prompt = "فكرة التطبيق: " + idea + "\nأنشئ تصميمًا كاملًا وفاخرًا."
    resp = await chat.send_message(UserMessage(text=prompt))
    return _extract_json(resp if isinstance(resp, str) else str(resp))


class AppGenerateIn(BaseModel):
    idea: str


class AppEditIn(BaseModel):
    instruction: str


@api_router.post("/apps/generate")
async def app_generate(body: AppGenerateIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    idea = (body.idea or "").strip()
    if len(idea) < 3:
        return JSONResponse({"error": "اكتب فكرة التطبيق أولًا."}, status_code=400)
    try:
        spec = await _generate_spec(idea)
    except Exception as e:  # noqa: BLE001
        logger.error("app spec generation failed: %s", e)
        return JSONResponse({"error": "تعذّر إنشاء التصميم. حاول مرة أخرى."}, status_code=502)
    pid = str(uuid.uuid4())
    ts = now().isoformat()
    name = spec.get("name") or idea[:40]
    await db.app_projects.insert_one({"id": pid, "owner_id": owner, "name": name, "idea": idea, "current_version": 1, "created_at": ts, "updated_at": ts})
    await db.app_versions.insert_one({"id": str(uuid.uuid4()), "project_id": pid, "owner_id": owner, "version_no": 1, "spec": spec, "created_at": ts})
    return {"project_id": pid, "name": name, "spec": spec, "version_no": 1}


class AppGenerateFromImageIn(BaseModel):
    image_id: str
    idea: Optional[str] = ""


@api_router.post("/apps/generate-from-image")
async def app_generate_from_image(body: AppGenerateFromImageIn, user: dict = Depends(get_current_user)):
    """Vision AI: analyse an uploaded reference image and produce an app spec in a
    single GPT-5.4 call that returns the full spec JSON directly. Faster than the
    two-call describe-then-spec pattern and safely under the ingress deadline."""
    owner = uid(user)
    img = await db.images.find_one({"id": body.image_id, "owner_id": owner})
    if not img:
        return JSONResponse({"error": "الصورة المرجعية غير موجودة."}, status_code=404)
    try:
        raw, _mime = await run_in_threadpool(_get_object, img["storage_path"])
    except Exception as e:  # noqa: BLE001
        logger.error("read image failed: %s", e)
        return JSONResponse({"error": "تعذّر قراءة الصورة."}, status_code=502)
    b64 = base64.b64encode(raw).decode("ascii")
    hint = (body.idea or "").strip()

    combined_prompt = (
        "انظر إلى الصورة المرفقة، واستخلص منها هوية تطبيق موبايل يناسبها (نوع، ألوان، طابع، ميزات، شاشات).\n"
        + (f"ملاحظات إضافية من المستخدم: {hint}\n" if hint else "")
        + "\nأنشئ مواصفات تصميم تطبيق كاملة وفاخرة تناسب هذه الصورة، والتزم الآن حرفيًا بمخطط JSON المذكور في تعليماتك."
    )
    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"vision-spec-{uuid.uuid4()}",
            system_message=APP_SPEC_SYSTEM,
        ).with_model("openai", "gpt-5.4")
        resp = await chat.send_message(UserMessage(text=combined_prompt, file_contents=[ImageContent(b64)]))
        spec = _extract_json(resp if isinstance(resp, str) else str(resp))
    except Exception as e:  # noqa: BLE001
        logger.error("vision spec generation failed: %s", e)
        return JSONResponse({"error": "تعذّر تحليل الصورة. حاول مجددًا."}, status_code=502)

    pid = str(uuid.uuid4())
    ts = now().isoformat()
    name = spec.get("name") or (hint[:40] or "تطبيق من صورة")
    idea_for_edits = (hint + "\nمشتق من صورة مرجعية.").strip()
    await db.app_projects.insert_one({"id": pid, "owner_id": owner, "name": name, "idea": idea_for_edits, "source_image_id": body.image_id, "current_version": 1, "created_at": ts, "updated_at": ts})
    await db.app_versions.insert_one({"id": str(uuid.uuid4()), "project_id": pid, "owner_id": owner, "version_no": 1, "spec": spec, "created_at": ts})
    return {"project_id": pid, "name": name, "spec": spec, "version_no": 1}


@api_router.post("/apps/{pid}/edit")
async def app_edit(pid: str, body: AppEditIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    project = await db.app_projects.find_one({"id": pid, "owner_id": owner})
    if not project:
        return JSONResponse({"error": "المشروع غير موجود."}, status_code=404)
    instruction = (body.instruction or "").strip()
    if len(instruction) < 2:
        return JSONResponse({"error": "اكتب طلب التعديل."}, status_code=400)
    latest = await db.app_versions.find({"project_id": pid, "owner_id": owner}).sort("version_no", -1).to_list(1)
    prior = latest[0]["spec"] if latest else None
    try:
        spec = await _generate_spec(project["idea"], prior_spec=prior, instruction=instruction)
    except Exception as e:  # noqa: BLE001
        logger.error("app edit failed: %s", e)
        return JSONResponse({"error": "تعذّر تطبيق التعديل. حاول مرة أخرى."}, status_code=502)
    n = int(project.get("current_version", 1)) + 1
    ts = now().isoformat()
    await db.app_versions.insert_one({"id": str(uuid.uuid4()), "project_id": pid, "owner_id": owner, "version_no": n, "spec": spec, "created_at": ts})
    await db.app_projects.update_one({"id": pid}, {"$set": {"current_version": n, "updated_at": ts, "name": spec.get("name") or project["name"]}})
    return {"spec": spec, "version_no": n}


@api_router.get("/apps")
async def list_apps(user: dict = Depends(get_current_user)):
    owner = uid(user)
    projects = await db.app_projects.find({"owner_id": owner}).sort("updated_at", -1).to_list(100)
    out = []
    for p in projects:
        latest = await db.app_versions.find({"project_id": p["id"]}).sort("version_no", -1).to_list(1)
        style = (latest[0]["spec"].get("style") if latest else {}) or {}
        out.append({"id": p["id"], "name": p["name"], "updated_at": p.get("updated_at"), "version_no": p.get("current_version", 1), "colors": style.get("colors"), "vibe": style.get("vibe")})
    return out


@api_router.get("/apps/{pid}")
async def get_app(pid: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    project = await db.app_projects.find_one({"id": pid, "owner_id": owner})
    if not project:
        return JSONResponse({"error": "المشروع غير موجود."}, status_code=404)
    versions = await db.app_versions.find({"project_id": pid, "owner_id": owner}).sort("version_no", -1).to_list(100)
    latest = versions[0] if versions else None
    return {
        "id": pid, "name": project["name"], "idea": project["idea"], "current_version": project.get("current_version", 1),
        "spec": latest["spec"] if latest else None,
        "versions": [{"version_no": v["version_no"], "created_at": v.get("created_at")} for v in versions],
    }


@api_router.get("/apps/{pid}/versions/{n}")
async def get_app_version(pid: str, n: int, user: dict = Depends(get_current_user)):
    owner = uid(user)
    v = await db.app_versions.find_one({"project_id": pid, "owner_id": owner, "version_no": n})
    if not v:
        return JSONResponse({"error": "الإصدار غير موجود."}, status_code=404)
    return {"spec": v["spec"], "version_no": n}


@api_router.delete("/apps/{pid}")
async def delete_app(pid: str, user: dict = Depends(get_current_user)):
    owner = uid(user)
    await db.app_versions.delete_many({"project_id": pid, "owner_id": owner})
    await db.app_projects.delete_one({"id": pid, "owner_id": owner})
    return {"ok": True}


@api_router.get("/")
async def root():
    return {"message": "AI M580 backend", "chat_model": CHAT_MODEL, "image_model": IMAGE_MODEL, "video_model": None}


# ---------------------------------------------------------------------------
# Admin panel — role-protected. All routes require role=="admin".
# ---------------------------------------------------------------------------
DEFAULT_SETTINGS = {
    "default_video_resolution": "720p",  # "720p" | "1080p"
    "default_voice_key": "female_nour",  # WaveSpeed voice key
    "default_speaking_rate": 1.0,
    "audio_enabled_default": True,
    "enabled_durations": [4, 6, 8, 10, 15, 20, 30, 60],
    "max_video_seconds": 60,
    "t2i_model": "pruna-ai/p-image/text-to-image",
    "t2v_model": "pruna-ai/p-video/text-to-video",
    "i2v_model": "pruna-ai/p-video/image-to-video",
    "tts_model": "inworld/inworld-1.5-mini/text-to-speech",
    "signup_bonus_credits": 100,
}

DEFAULT_PLANS = [
    {"code": "pro", "name": "PRO", "price_usd": 10, "credits": 4000, "duration_days": 30, "is_active": True, "order": 1,
     "features_ar": ["4,000 نقطة شهريًا", "توليد الصور بالذكاء الاصطناعي", "تعديل الصور", "بحث الصور من الإنترنت", "توليد الفيديو والصوت العربي"]},
    {"code": "premium", "name": "PREMIUM", "price_usd": 18, "credits": 8000, "duration_days": 30, "is_active": True, "order": 2,
     "features_ar": ["8,000 نقطة شهريًا", "توليد الصور بالذكاء الاصطناعي", "تعديل الصور", "بحث الصور من الإنترنت", "توليد الفيديو والصوت العربي"]},
]

DEFAULT_PAYMENT_SETTINGS = {
    "company_name": "AI M580",
    "whatsapp": "",
    "instructions_ar": (
        "لتفعيل اشتراكك، تواصل معنا عبر واتساب أو حوّل قيمة الاشتراك على الحساب المذكور "
        "ثم أرسل صورة إثبات التحويل. سيتم تفعيل الاشتراك خلال ساعات."
    ),
    "transfer_details_ar": "",
    "contact_phone": "",
}


async def _get_settings() -> dict:
    doc = await db.app_settings.find_one({"id": "global"})
    if not doc:
        doc = {"id": "global", **DEFAULT_SETTINGS, "updated_at": now().isoformat()}
        await db.app_settings.insert_one(dict(doc))
    merged = {**DEFAULT_SETTINGS, **{k: v for k, v in doc.items() if k not in {"_id", "id"}}}
    return merged


class AdminSetCreditsIn(BaseModel):
    credits: int = Field(ge=0, le=10_000_000)


class AdminSetRoleIn(BaseModel):
    role: Literal["user", "admin"]


class AdminSetActiveIn(BaseModel):
    is_active: bool


def _user_public(u: dict) -> dict:
    return {
        "id": str(u["_id"]),
        "email": u["email"],
        "name": u.get("name"),
        "role": u.get("role", "user"),
        "credits": int(u.get("credits", 0)),
        "plan": u.get("plan", "free"),
        "is_active": bool(u.get("is_active", True)),
        "created_at": u.get("created_at"),
    }


# ---------------------------------------------------------------------------
# Subscription system — manual payment, admin-verified.
# Public: /plans, /payment-settings, /subscriptions/*
# Admin:  /admin/subscription-requests/*, /admin/plans/*, /admin/payment-settings
# CRITICAL: credits are added ONLY server-side after Admin approval.
# ---------------------------------------------------------------------------
def _plan_public(p: dict) -> dict:
    return {
        "id": p.get("id") or p.get("code"),
        "code": p.get("code"),
        "name": p.get("name"),
        "price_usd": float(p.get("price_usd") or 0),
        "credits": int(p.get("credits") or 0),
        "duration_days": int(p.get("duration_days") or 30),
        "features_ar": p.get("features_ar") or [],
        "is_active": bool(p.get("is_active", True)),
        "order": int(p.get("order") or 99),
    }


def _settings_public(s: dict) -> dict:
    return {
        "company_name": s.get("company_name") or "AI M580",
        "whatsapp": s.get("whatsapp") or "",
        "instructions_ar": s.get("instructions_ar") or "",
        "transfer_details_ar": s.get("transfer_details_ar") or "",
        "contact_phone": s.get("contact_phone") or "",
    }


@api_router.get("/plans")
async def list_plans():
    """Public plan catalog — active plans only, sorted by order."""
    items = await db.subscription_plans.find({"is_active": True}, {"_id": 0}).sort("order", 1).to_list(50)
    return [_plan_public(p) for p in items]


@api_router.get("/payment-settings")
async def get_payment_settings_public():
    """Public payment instructions (no admin data)."""
    s = await db.payment_settings.find_one({"id": "global"}, {"_id": 0}) or DEFAULT_PAYMENT_SETTINGS
    return _settings_public(s)


class SubscriptionRequestIn(BaseModel):
    plan_code: str
    name: str = Field(..., min_length=2, max_length=120)
    whatsapp: str = Field(..., min_length=5, max_length=40)
    notes: Optional[str] = ""


@api_router.post("/subscriptions/request")
async def create_subscription_request(body: SubscriptionRequestIn, user: dict = Depends(get_current_user)):
    owner = uid(user)
    plan = await db.subscription_plans.find_one({"code": body.plan_code, "is_active": True})
    if not plan:
        return JSONResponse({"error": "الباقة غير متاحة."}, status_code=404)
    # Rate limit — cannot open a new pending request while one is already pending
    existing = await db.subscription_requests.find_one({"user_id": owner, "status": "pending"})
    if existing:
        return JSONResponse({"error": "لديك طلب اشتراك قيد المراجعة بالفعل."}, status_code=409)
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": owner,
        "user_email": user.get("email"),
        "plan_code": plan["code"],
        "plan_name": plan["name"],
        "price_usd": float(plan["price_usd"]),
        "credits": int(plan["credits"]),
        "duration_days": int(plan["duration_days"]),
        "name": body.name.strip(),
        "whatsapp": body.whatsapp.strip(),
        "notes": (body.notes or "").strip()[:500],
        "status": "pending",
        "created_at": now().isoformat(),
        "updated_at": now().isoformat(),
    }
    await db.subscription_requests.insert_one(dict(doc))
    await _audit(owner, "subscription.request", {"plan": plan["code"], "req_id": doc["id"]})
    return {"id": doc["id"], "status": "pending", "message": "تم إرسال طلب الاشتراك بنجاح. سيتم التواصل معك قريبًا لتأكيد الدفع وتفعيل اشتراكك."}


@api_router.get("/subscriptions/my")
async def my_subscriptions(user: dict = Depends(get_current_user)):
    owner = uid(user)
    reqs = await db.subscription_requests.find({"user_id": owner}, {"_id": 0}).sort("created_at", -1).to_list(50)
    active = await db.subscriptions.find_one({"user_id": owner, "status": "active"}, {"_id": 0})
    return {"requests": reqs, "active": active}


# ---- Admin: subscription requests ----
@api_router.get("/admin/subscription-requests")
async def admin_list_subscription_requests(status_filter: Optional[str] = Query(default=None, alias="status"), limit: int = 100, _: dict = Depends(get_admin_user)):
    q: dict = {}
    if status_filter in ("pending", "approved", "rejected"):
        q["status"] = status_filter
    items = await db.subscription_requests.find(q, {"_id": 0}).sort("created_at", -1).to_list(max(1, min(500, limit)))
    return items


class AdminApproveIn(BaseModel):
    notes: Optional[str] = ""


@api_router.post("/admin/subscription-requests/{req_id}/approve")
async def admin_approve_subscription(req_id: str, body: AdminApproveIn, admin: dict = Depends(get_admin_user)):
    req = await db.subscription_requests.find_one({"id": req_id})
    if not req:
        return JSONResponse({"error": "الطلب غير موجود."}, status_code=404)
    if req.get("status") != "pending":
        return JSONResponse({"error": f"الطلب في حالة {req.get('status')} — لا يمكن الموافقة."}, status_code=400)
    plan_credits = int(req.get("credits") or 0)
    days = int(req.get("duration_days") or 30)
    start = now()
    end = start + timedelta(days=days)
    try:
        oid = ObjectId(req["user_id"])
    except Exception:
        return JSONResponse({"error": "معرّف مستخدم غير صالح."}, status_code=400)
    target = await db.users.find_one({"_id": oid})
    if not target:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)

    # Atomic claim — only ONE admin can transition pending → approving. If another
    # admin (or a duplicate click) already flipped the row, matched_count == 0 and
    # we bail out BEFORE crediting. This prevents double-crediting on races.
    claim = await db.subscription_requests.update_one(
        {"id": req_id, "status": "pending"},
        {"$set": {
            "status": "approving",
            "admin_id": uid(admin),
            "admin_notes": (body.notes or "").strip()[:500],
            "approving_at": start.isoformat(),
            "updated_at": start.isoformat(),
        }},
    )
    if claim.matched_count == 0:
        return JSONResponse({"error": "الطلب لم يعد قيد الانتظار — قد يكون مشرف آخر عالجه للتو."}, status_code=409)

    # Now safe to credit + insert subscription + finalize.
    sub_id = str(uuid.uuid4())
    try:
        # Atomic increment — do NOT read-then-write balance (race-safe).
        upd = await db.users.find_one_and_update(
            {"_id": oid},
            {"$inc": {"credits": plan_credits}},
            return_document=True,
        )
        new_balance = int((upd or {}).get("credits", plan_credits) or plan_credits)
        sub_doc = {
            "id": sub_id,
            "user_id": req["user_id"],
            "request_id": req_id,
            "plan_code": req["plan_code"],
            "plan_name": req["plan_name"],
            "credits": plan_credits,
            "status": "active",
            "start_at": start.isoformat(),
            "end_at": end.isoformat(),
            "approved_by": uid(admin),
            "created_at": start.isoformat(),
        }
        await db.subscriptions.insert_one(dict(sub_doc))
        await db.credit_transactions.insert_one({
            "id": str(uuid.uuid4()),
            "user_id": req["user_id"],
            "amount": plan_credits,
            "reason": f"subscription_{req['plan_code']}",
            "meta": {"request_id": req_id, "admin_id": uid(admin), "subscription_id": sub_id},
            "created_at": start.isoformat(),
        })
        await db.subscription_requests.update_one(
            {"id": req_id},
            {"$set": {
                "status": "approved",
                "subscription_id": sub_id,
                "subscription_start": start.isoformat(),
                "subscription_end": end.isoformat(),
                "approved_at": start.isoformat(),
                "updated_at": start.isoformat(),
            }},
        )
    except Exception as e:
        # Best-effort rollback: refund credits + unset subscription doc + reset req.
        logger.exception("subscription approve failed after claim: %s", e)
        try:
            await db.users.update_one({"_id": oid}, {"$inc": {"credits": -plan_credits}})
        except Exception:
            pass
        try:
            await db.subscriptions.delete_one({"id": sub_id})
        except Exception:
            pass
        await db.subscription_requests.update_one(
            {"id": req_id},
            {"$set": {"status": "pending", "updated_at": now().isoformat()}, "$unset": {"approving_at": ""}},
        )
        return JSONResponse({"error": "فشل تفعيل الاشتراك، أُلغيت العملية بأمان."}, status_code=500)
    await _audit(uid(admin), "admin.subscription.approve", {"request_id": req_id, "user_id": req["user_id"], "plan": req["plan_code"], "credits": plan_credits})
    return {"ok": True, "subscription_id": sub_id, "credits_added": plan_credits, "balance": new_balance, "end_at": end.isoformat()}


@api_router.post("/admin/subscription-requests/{req_id}/reject")
async def admin_reject_subscription(req_id: str, body: AdminApproveIn, admin: dict = Depends(get_admin_user)):
    req = await db.subscription_requests.find_one({"id": req_id})
    if not req:
        return JSONResponse({"error": "الطلب غير موجود."}, status_code=404)
    if req.get("status") != "pending":
        return JSONResponse({"error": f"الطلب في حالة {req.get('status')} — لا يمكن الرفض."}, status_code=400)
    # Atomic claim — only ONE admin can transition pending → rejected.
    upd = await db.subscription_requests.update_one(
        {"id": req_id, "status": "pending"},
        {"$set": {
            "status": "rejected",
            "admin_id": uid(admin),
            "admin_notes": (body.notes or "").strip()[:500],
            "rejected_at": now().isoformat(),
            "updated_at": now().isoformat(),
        }},
    )
    if upd.matched_count == 0:
        return JSONResponse({"error": "الطلب لم يعد قيد الانتظار — قد يكون مشرف آخر عالجه للتو."}, status_code=409)
    await _audit(uid(admin), "admin.subscription.reject", {"request_id": req_id, "user_id": req.get("user_id"), "reason": body.notes})
    return {"ok": True}


# ---- Admin: plan management ----
class PlanIn(BaseModel):
    code: str
    name: str
    price_usd: float = Field(..., ge=0)
    credits: int = Field(..., ge=0)
    duration_days: int = Field(default=30, ge=1)
    features_ar: Optional[List[str]] = None
    is_active: bool = True
    order: int = 99


@api_router.get("/admin/plans")
async def admin_list_plans(_: dict = Depends(get_admin_user)):
    items = await db.subscription_plans.find({}, {"_id": 0}).sort("order", 1).to_list(100)
    return [_plan_public(p) for p in items]


@api_router.post("/admin/plans")
async def admin_create_plan(body: PlanIn, admin: dict = Depends(get_admin_user)):
    existing = await db.subscription_plans.find_one({"code": body.code})
    if existing:
        return JSONResponse({"error": "كود الباقة موجود بالفعل."}, status_code=409)
    doc = {"id": body.code, **body.dict(), "created_at": now().isoformat()}
    await db.subscription_plans.insert_one(dict(doc))
    await _audit(uid(admin), "admin.plan.create", {"code": body.code})
    return _plan_public(doc)


@api_router.patch("/admin/plans/{code}")
async def admin_update_plan(code: str, body: PlanIn, admin: dict = Depends(get_admin_user)):
    updates = {k: v for k, v in body.dict().items() if v is not None and k != "code"}
    res = await db.subscription_plans.update_one({"code": code}, {"$set": updates})
    if res.matched_count == 0:
        return JSONResponse({"error": "الباقة غير موجودة."}, status_code=404)
    await _audit(uid(admin), "admin.plan.update", {"code": code, "fields": list(updates.keys())})
    doc = await db.subscription_plans.find_one({"code": code}, {"_id": 0})
    return _plan_public(doc)


@api_router.delete("/admin/plans/{code}")
async def admin_delete_plan(code: str, admin: dict = Depends(get_admin_user)):
    await db.subscription_plans.delete_one({"code": code})
    await _audit(uid(admin), "admin.plan.delete", {"code": code})
    return {"ok": True}


# ---- Admin: payment settings ----
class PaymentSettingsIn(BaseModel):
    company_name: Optional[str] = None
    whatsapp: Optional[str] = None
    instructions_ar: Optional[str] = None
    transfer_details_ar: Optional[str] = None
    contact_phone: Optional[str] = None


@api_router.get("/admin/payment-settings")
async def admin_get_payment_settings(_: dict = Depends(get_admin_user)):
    s = await db.payment_settings.find_one({"id": "global"}, {"_id": 0}) or {"id": "global", **DEFAULT_PAYMENT_SETTINGS}
    return s


@api_router.patch("/admin/payment-settings")
async def admin_update_payment_settings(body: PaymentSettingsIn, admin: dict = Depends(get_admin_user)):
    updates = {k: v for k, v in body.dict().items() if v is not None}
    updates["updated_at"] = now().isoformat()
    await db.payment_settings.update_one({"id": "global"}, {"$set": updates}, upsert=True)
    await _audit(uid(admin), "admin.payment_settings.update", {"fields": list(updates.keys())})
    return await admin_get_payment_settings(admin)


@api_router.get("/admin/stats")
async def admin_stats(_: dict = Depends(get_admin_user)):
    total_users = await db.users.count_documents({})
    active_users = await db.users.count_documents({"is_active": {"$ne": False}})
    admins = await db.users.count_documents({"role": "admin"})
    conversations = await db.conversations.count_documents({})
    messages = await db.messages.count_documents({})
    images = await db.images.count_documents({})
    videos = await db.videos.count_documents({})
    apps = await db.app_projects.count_documents({})
    total_credits = 0
    async for u in db.users.find({}, {"credits": 1, "_id": 0}):
        total_credits += int(u.get("credits", 0) or 0)
    return {
        "users": total_users,
        "active_users": active_users,
        "admins": admins,
        "conversations": conversations,
        "messages": messages,
        "images": images,
        "videos": videos,
        "apps": apps,
        "total_credits": total_credits,
    }


@api_router.get("/admin/users")
async def admin_list_users(search: str = "", limit: int = 100, admin: dict = Depends(get_admin_user)):
    query: dict = {}
    s = (search or "").strip()
    if s:
        query["$or"] = [
            {"email": {"$regex": re.escape(s), "$options": "i"}},
            {"name": {"$regex": re.escape(s), "$options": "i"}},
        ]
    limit = max(1, min(500, limit))
    users = await db.users.find(query).sort("created_at", -1).to_list(limit)
    return [_user_public(u) for u in users]


@api_router.get("/admin/users/{user_id}")
async def admin_get_user(user_id: str, admin: dict = Depends(get_admin_user)):
    try:
        u = await db.users.find_one({"_id": ObjectId(user_id)})
    except Exception:
        u = None
    if not u:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    return _user_public(u)


@api_router.patch("/admin/users/{user_id}/credits")
async def admin_set_credits(user_id: str, body: AdminSetCreditsIn, admin: dict = Depends(get_admin_user)):
    try:
        res = await db.users.update_one({"_id": ObjectId(user_id)}, {"$set": {"credits": int(body.credits)}})
    except Exception:
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    if res.matched_count == 0:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    await _audit(uid(admin), "admin.set_credits", {"target": user_id, "credits": int(body.credits)})
    return {"ok": True, "credits": int(body.credits)}


@api_router.patch("/admin/users/{user_id}/role")
async def admin_set_role(user_id: str, body: AdminSetRoleIn, admin: dict = Depends(get_admin_user)):
    if str(admin["_id"]) == user_id and body.role != "admin":
        return JSONResponse({"error": "لا يمكنك إزالة دور المشرف عن نفسك."}, status_code=400)
    try:
        res = await db.users.update_one({"_id": ObjectId(user_id)}, {"$set": {"role": body.role}})
    except Exception:
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    if res.matched_count == 0:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    await _audit(uid(admin), "admin.set_role", {"target": user_id, "role": body.role})
    return {"ok": True, "role": body.role}


@api_router.patch("/admin/users/{user_id}/active")
async def admin_set_active(user_id: str, body: AdminSetActiveIn, admin: dict = Depends(get_admin_user)):
    if str(admin["_id"]) == user_id and not body.is_active:
        return JSONResponse({"error": "لا يمكنك إيقاف حسابك."}, status_code=400)
    try:
        res = await db.users.update_one({"_id": ObjectId(user_id)}, {"$set": {"is_active": bool(body.is_active)}})
    except Exception:
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    if res.matched_count == 0:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    await _audit(uid(admin), "admin.set_active", {"target": user_id, "is_active": bool(body.is_active)})
    return {"ok": True, "is_active": bool(body.is_active)}


@api_router.delete("/admin/users/{user_id}")
async def admin_delete_user(user_id: str, admin: dict = Depends(get_admin_user)):
    if str(admin["_id"]) == user_id:
        return JSONResponse({"error": "لا يمكنك حذف حسابك."}, status_code=400)
    try:
        oid = ObjectId(user_id)
    except Exception:
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    target = await db.users.find_one({"_id": oid})
    if not target:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    owner = user_id
    await db.messages.delete_many({"owner_id": owner})
    await db.conversations.delete_many({"owner_id": owner})
    await db.images.delete_many({"owner_id": owner})
    await db.videos.delete_many({"owner_id": owner})
    await db.app_versions.delete_many({"owner_id": owner})
    await db.app_projects.delete_many({"owner_id": owner})
    await db.users.delete_one({"_id": oid})
    await _audit(uid(admin), "admin.delete_user", {"target": user_id, "email": target.get("email")})
    return {"ok": True}


@api_router.get("/admin/finance")
async def admin_finance(_: dict = Depends(get_admin_user)):
    """WaveSpeed cost breakdown + rough margin from real deductions."""
    total_image_usd = 0.0
    total_video_usd = 0.0
    total_sample_usd = 0.0
    async for i in db.images.find({}, {"cost": 1, "_id": 0}):
        total_image_usd += int(i.get("cost", 0) or 0) / wavespeed.USD_TO_CREDITS
    async for v in db.videos.find({}, {"cost": 1, "_id": 0}):
        total_video_usd += int(v.get("cost", 0) or 0) / wavespeed.USD_TO_CREDITS
    async for t in db.credit_transactions.find({"reason": "voice_sample"}, {"amount": 1, "_id": 0}):
        total_sample_usd += abs(int(t.get("amount", 0) or 0)) / wavespeed.USD_TO_CREDITS
    credits_deducted = 0
    async for row in db.credit_transactions.find({"amount": {"$lt": 0}}, {"amount": 1, "_id": 0}):
        credits_deducted += abs(int(row.get("amount", 0) or 0))
    total_wavespeed_usd = round(total_image_usd + total_video_usd + total_sample_usd, 4)
    return {
        "wavespeed_cost_usd": total_wavespeed_usd,
        "wavespeed_breakdown_usd": {
            "images": round(total_image_usd, 4),
            "videos": round(total_video_usd, 4),
            "voice_samples": round(total_sample_usd, 4),
        },
        "credits_deducted_total": credits_deducted,
        "credits_deducted_usd_equivalent": round(credits_deducted / wavespeed.USD_TO_CREDITS, 4),
        "note": "credits_deducted ≈ real WaveSpeed cost at 1 credit = $0.001 pass-through. Adjust once you set a sell price.",
    }



@api_router.get("/admin/logs")
async def admin_logs(limit: int = 200, _: dict = Depends(get_admin_user)):
    limit = max(1, min(1000, limit))
    logs = await db.audit_logs.find({}).sort("created_at", -1).to_list(limit)
    return [{"id": l["id"], "user_id": l.get("user_id"), "action": l.get("action"), "meta": l.get("meta", {}), "created_at": l.get("created_at")} for l in logs]


@api_router.get("/admin/content/images")
async def admin_list_images(limit: int = 100, _: dict = Depends(get_admin_user)):
    limit = max(1, min(500, limit))
    items = await db.images.find({}).sort("created_at", -1).to_list(limit)
    return [{"id": i["id"], "owner_id": i.get("owner_id"), "prompt": i.get("prompt"), "url": f"/api/files/{i['storage_path']}", "created_at": i.get("created_at")} for i in items]


@api_router.get("/admin/content/videos")
async def admin_list_videos(limit: int = 100, _: dict = Depends(get_admin_user)):
    limit = max(1, min(500, limit))
    items = await db.videos.find({"storage_path": {"$exists": True}}).sort("created_at", -1).to_list(limit)
    return [{"id": v["job_id"], "owner_id": v.get("owner_id"), "prompt": v.get("prompt"), "url": f"/api/files/{v['storage_path']}", "created_at": v.get("created_at")} for v in items]


@api_router.get("/admin/settings")
async def admin_get_settings(_: dict = Depends(get_admin_user)):
    return await _get_settings()


class AdminSettingsIn(BaseModel):
    default_video_resolution: Optional[str] = None
    default_voice_key: Optional[str] = None
    default_speaking_rate: Optional[float] = None
    audio_enabled_default: Optional[bool] = None
    enabled_durations: Optional[List[int]] = None
    max_video_seconds: Optional[int] = None
    t2i_model: Optional[str] = None
    t2v_model: Optional[str] = None
    i2v_model: Optional[str] = None
    tts_model: Optional[str] = None
    signup_bonus_credits: Optional[int] = None


@api_router.patch("/admin/settings")
async def admin_update_settings(body: AdminSettingsIn, admin: dict = Depends(get_admin_user)):
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        return await _get_settings()
    # basic validation
    if "default_video_resolution" in updates and updates["default_video_resolution"] not in ("720p", "1080p"):
        return JSONResponse({"error": "الدقة يجب أن تكون 720p أو 1080p."}, status_code=400)
    if "default_voice_key" in updates and updates["default_voice_key"] not in wavespeed.AR_VOICES:
        return JSONResponse({"error": "صوت غير مدعوم."}, status_code=400)
    if "enabled_durations" in updates:
        updates["enabled_durations"] = sorted({int(x) for x in updates["enabled_durations"] if 1 <= int(x) <= 60})
    if "max_video_seconds" in updates:
        updates["max_video_seconds"] = max(4, min(60, int(updates["max_video_seconds"])))
    updates["updated_at"] = now().isoformat()
    await db.app_settings.update_one({"id": "global"}, {"$set": updates}, upsert=True)
    await _audit(uid(admin), "admin.update_settings", {"fields": list(updates.keys())})
    return await _get_settings()


@api_router.get("/admin/generations")
async def admin_list_generations(limit: int = 100, _: dict = Depends(get_admin_user)):
    """Unified feed of every AI generation with WaveSpeed audit info."""
    limit = max(1, min(300, limit))
    settings = await _get_settings()
    images = await db.images.find({}).sort("created_at", -1).to_list(limit)
    jobs = await db.media_jobs.find({}).sort("created_at", -1).to_list(limit)
    apps = await db.app_projects.find({}).sort("created_at", -1).to_list(limit)
    out = []
    for i in images:
        cost = int(i.get("cost", 0) or 0)
        out.append({
            "type": "image",
            "id": i["id"],
            "owner_id": i.get("owner_id"),
            "prompt": i.get("prompt"),
            "status": "completed" if not i.get("uploaded") else "uploaded",
            "cost_credits": cost,
            "cost_usd": round(cost / wavespeed.USD_TO_CREDITS, 4),
            "model": i.get("model") or settings.get("t2i_model") or wavespeed.MODEL_T2I,
            "prediction_ids": [i.get("prediction_id")] if i.get("prediction_id") else [],
            "url": f"/api/files/{i['storage_path']}" if i.get("storage_path") else None,
            "created_at": i.get("created_at"),
        })
    for j in jobs:
        cost = int(j.get("cost", 0) or 0)
        chunk_ids = j.get("chunk_prediction_ids") or []
        tts_id = j.get("tts_prediction_id")
        model = wavespeed.MODEL_I2V if j.get("mode") == "image_to_video" else (settings.get("t2v_model") or wavespeed.MODEL_T2V)
        out.append({
            "type": "video",
            "id": j.get("id"),
            "owner_id": j.get("owner_id"),
            "prompt": j.get("prompt"),
            "status": j.get("status"),
            "step": j.get("step"),
            "cost_credits": cost,
            "cost_usd": round(cost / wavespeed.USD_TO_CREDITS, 4),
            "model": model,
            "tts_model": settings.get("tts_model") if tts_id else None,
            "duration_seconds": j.get("duration_seconds"),
            "resolution": j.get("resolution"),
            "chunks": len(chunk_ids) if chunk_ids else None,
            "prediction_ids": chunk_ids + ([tts_id] if tts_id else []),
            "url": j.get("url"),
            "error": j.get("error"),
            "created_at": j.get("created_at"),
        })
    for a in apps:
        out.append({
            "type": "app",
            "id": a.get("id"),
            "owner_id": a.get("owner_id"),
            "prompt": (a.get("idea") or "")[:200],
            "status": "completed",
            "cost_credits": 0,
            "cost_usd": 0.0,
            "model": "gpt-5.4",
            "prediction_ids": [],
            "created_at": a.get("created_at"),
        })
    out.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return out[:limit]


class AdminAddCreditsIn(BaseModel):
    amount: int = Field(..., ge=-1_000_000, le=1_000_000)
    reason: str = ""


@api_router.post("/admin/users/{user_id}/credits/add")
async def admin_add_credits(user_id: str, body: AdminAddCreditsIn, admin: dict = Depends(get_admin_user)):
    """Positive amount adds credits, negative removes them. Idempotent + audited."""
    try:
        oid = ObjectId(user_id)
    except Exception:
        return JSONResponse({"error": "معرّف غير صالح."}, status_code=400)
    target = await db.users.find_one({"_id": oid})
    if not target:
        return JSONResponse({"error": "المستخدم غير موجود."}, status_code=404)
    new_balance = max(0, int(target.get("credits", 0) or 0) + int(body.amount))
    await db.users.update_one({"_id": oid}, {"$set": {"credits": new_balance}})
    await db.credit_transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "amount": int(body.amount),
        "reason": (body.reason or "admin_manual").strip()[:200],
        "meta": {"admin_id": uid(admin)},
        "created_at": now().isoformat(),
    })
    await _audit(uid(admin), "admin.add_credits", {"target": user_id, "delta": int(body.amount), "balance": new_balance})
    return {"ok": True, "credits": new_balance}


@api_router.get("/admin/credits/transactions")
async def admin_credit_transactions(user_id: Optional[str] = None, limit: int = 100, _: dict = Depends(get_admin_user)):
    limit = max(1, min(500, limit))
    q: dict = {}
    if user_id:
        q["user_id"] = user_id
    items = await db.credit_transactions.find(q, {"_id": 0}).sort("created_at", -1).to_list(limit)
    return items


app.include_router(api_router)

app.add_middleware(CORSMiddleware, allow_credentials=True, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
async def _startup():
    try:
        await db.users.create_index("email", unique=True)
        await db.revoked_tokens.create_index("expires_at", expireAfterSeconds=0)
        await db.audit_logs.create_index("created_at")
        await db.conversations.create_index([("owner_id", 1), ("updated_at", -1)])
        await db.messages.create_index([("conversation_id", 1), ("created_at", 1)])
        await db.images.create_index([("owner_id", 1), ("created_at", -1)])
        await db.videos.create_index([("owner_id", 1), ("created_at", -1)])
        await db.videos.create_index("job_id")
        await db.rate_events.create_index("expires_at", expireAfterSeconds=0)
        await db.prompts.create_index([("owner_id", 1), ("updated_at", -1)])
        await db.credit_transactions.create_index([("user_id", 1), ("created_at", -1)])
    except Exception as e:  # noqa: BLE001
        logger.warning("index setup: %s", e)
    # Seed initial admin
    try:
        admin_email = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
        admin_password = os.environ.get("ADMIN_PASSWORD") or ""
        if admin_email and admin_password:
            existing = await db.users.find_one({"email": admin_email})
            if not existing:
                doc = {
                    "email": admin_email,
                    "name": "Admin",
                    "password_hash": _hash_password(admin_password),
                    "plan": "pro",
                    "role": "admin",
                    "credits": 1_000_000,
                    "is_active": True,
                    "created_at": now().isoformat(),
                }
                await db.users.insert_one(doc)
                logger.info("initial admin seeded: %s", admin_email)
            else:
                # Ensure role/active/credits on the seeded admin without touching password
                updates = {}
                if existing.get("role") != "admin":
                    updates["role"] = "admin"
                if not existing.get("is_active", True):
                    updates["is_active"] = True
                if int(existing.get("credits", 0)) < 1_000_000:
                    updates["credits"] = 1_000_000
                if updates:
                    await db.users.update_one({"_id": existing["_id"]}, {"$set": updates})
                    logger.info("admin ensured: %s (%s)", admin_email, updates)
    except Exception as e:  # noqa: BLE001
        logger.warning("admin seed: %s", e)
    # Seed default subscription plans if collection empty
    try:
        if await db.subscription_plans.count_documents({}) == 0:
            for p in DEFAULT_PLANS:
                await db.subscription_plans.insert_one({"id": p["code"], **p, "created_at": now().isoformat()})
        # Seed default payment settings
        if not await db.payment_settings.find_one({"id": "global"}):
            await db.payment_settings.insert_one({"id": "global", **DEFAULT_PAYMENT_SETTINGS, "updated_at": now().isoformat()})
    except Exception as e:  # noqa: BLE001
        logger.warning("subscription seed: %s", e)

    try:
        await run_in_threadpool(_init_storage)
        logger.info("object storage initialised")
    except Exception as e:  # noqa: BLE001
        logger.warning("object storage init deferred: %s", e)


@app.on_event("shutdown")
async def _shutdown():
    client.close()
