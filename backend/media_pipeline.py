"""
Media generation pipeline built on top of the WaveSpeedAI client.

Responsibilities:
- Text-to-Image (single call)
- Text-to-Video / Image-to-Video with automatic chunking (4–60s)
- Optional Arabic voice-over via WaveSpeed Inworld TTS, merged onto the final
  video with ffmpeg
- All final artifacts are stored in Emergent Object Storage via caller helpers

The pipeline is intentionally functional and stateless — job persistence is the
responsibility of server.py which owns the Mongo collections.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Awaitable, Callable, Optional

import wavespeed  # local module

FFMPEG = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"


class PipelineError(RuntimeError):
    pass


def _run_ffmpeg(args: list[str]) -> None:
    """Blocking ffmpeg call — always invoke via run_in_threadpool from async."""
    proc = subprocess.run([FFMPEG, "-y", *args], check=False, capture_output=True)
    if proc.returncode != 0:
        raise PipelineError(f"ffmpeg failed: {proc.stderr.decode(errors='ignore')[:600]}")


def ffmpeg_concat_mp4(input_paths: list[str], out_path: str) -> None:
    """Concatenate mp4 chunks with the concat demuxer (stream copy, no re-encode)."""
    if len(input_paths) == 1:
        # simple copy
        with open(input_paths[0], "rb") as src, open(out_path, "wb") as dst:
            dst.write(src.read())
        return
    tmpdir = tempfile.mkdtemp(prefix="cat_")
    list_file = os.path.join(tmpdir, "list.txt")
    try:
        with open(list_file, "w", encoding="utf-8") as f:
            for p in input_paths:
                # concat demuxer requires escaped single quotes
                safe = p.replace("'", "'\\''")
                f.write(f"file '{safe}'\n")
        # Re-encode to be safe (mixed keyframes / different encoders across chunks).
        _run_ffmpeg([
            "-f", "concat", "-safe", "0", "-i", list_file,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "22",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart",
            out_path,
        ])
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def ffmpeg_replace_audio(video_path: str, audio_path: str, out_path: str) -> None:
    """Replace the video's audio track with `audio_path`, ending at whichever is shorter."""
    _run_ffmpeg([
        "-i", video_path, "-i", audio_path,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
        "-shortest",
        "-movflags", "+faststart",
        out_path,
    ])


# ---------------------------------------------------------------------------
# Pipeline entry points
# ---------------------------------------------------------------------------
async def generate_image_bytes(prompt: str, aspect_ratio: str = "1:1") -> tuple[bytes, str]:
    """Generate a single image via WaveSpeedAI and return (bytes, mime)."""
    url = await wavespeed.generate_image(prompt, aspect_ratio=aspect_ratio)
    data = await wavespeed.download_bytes(url)
    mime = "image/png"
    if url.endswith(".jpg") or url.endswith(".jpeg"):
        mime = "image/jpeg"
    elif url.endswith(".webp"):
        mime = "image/webp"
    return data, mime


async def generate_video_bytes(
    prompt: str,
    duration_seconds: int,
    resolution: str = "720p",
    aspect_ratio: str = "9:16",
    reference_image_url: Optional[str] = None,
    voice_over: Optional[dict] = None,
    on_step: Optional[Callable[[str, dict], Awaitable[None]]] = None,
) -> bytes:
    """
    Generate a video 4–60s. Chunks internally if > 20s.
    Optionally adds Arabic voice-over via WaveSpeed Inworld TTS.

    Parameters
    ----------
    prompt: main video prompt
    duration_seconds: 4–60
    resolution: "720p" | "1080p"
    aspect_ratio: "9:16" | "16:9" | "1:1"
    reference_image_url: publicly reachable https URL (I2V mode).
                         When set, ONLY the first chunk uses image-to-video; subsequent
                         chunks fall back to text-to-video with the same prompt.
    voice_over: dict {text:str, voice_key:str, speaking_rate:float} or None to skip audio
    on_step: async callback (step_name, extra) invoked as the pipeline progresses
    """
    async def _emit(step: str, extra: Optional[dict] = None):
        if on_step:
            try:
                await on_step(step, extra or {})
            except Exception:  # noqa: BLE001
                pass

    chunks = wavespeed.plan_video_chunks(duration_seconds)
    await _emit("planning", {"chunks": chunks, "total": duration_seconds})

    # 1) Generate each chunk concurrently
    async def _gen_chunk(idx: int, secs: int) -> str:
        if idx == 0 and reference_image_url:
            return await wavespeed.generate_video_image(reference_image_url, prompt, secs, resolution=resolution)
        return await wavespeed.generate_video_text(prompt, secs, resolution=resolution, aspect_ratio=aspect_ratio)

    await _emit("generating_video", {"chunks": chunks})
    urls: list[str] = await asyncio.gather(*[_gen_chunk(i, s) for i, s in enumerate(chunks)])

    # 2) Download all chunk MP4s to temp dir
    tmpdir = Path(tempfile.mkdtemp(prefix="video_"))
    try:
        chunk_paths: list[str] = []
        await _emit("downloading_video", {"count": len(urls)})

        async def _dl(i: int, u: str) -> str:
            data = await wavespeed.download_bytes(u)
            p = tmpdir / f"chunk_{i:02d}.mp4"
            p.write_bytes(data)
            return str(p)

        chunk_paths = await asyncio.gather(*[_dl(i, u) for i, u in enumerate(urls)])

        # 3) Concat all chunks
        merged_path = str(tmpdir / "merged.mp4")
        await _emit("merging_video", {})
        await asyncio.get_running_loop().run_in_executor(None, ffmpeg_concat_mp4, chunk_paths, merged_path)

        final_path = merged_path
        # 4) Optional Arabic voice-over
        if voice_over and voice_over.get("text"):
            await _emit("generating_voiceover", {})
            tts_url = await wavespeed.generate_tts_arabic(
                voice_over["text"],
                voice_key=voice_over.get("voice_key", "female_nour"),
                speaking_rate=float(voice_over.get("speaking_rate", 1.0)),
            )
            tts_bytes = await wavespeed.download_bytes(tts_url)
            audio_ext = "wav" if tts_url.lower().endswith(".wav") else "mp3"
            audio_path = str(tmpdir / f"voice.{audio_ext}")
            Path(audio_path).write_bytes(tts_bytes)

            with_audio = str(tmpdir / "final.mp4")
            await _emit("merging_audio", {})
            await asyncio.get_running_loop().run_in_executor(None, ffmpeg_replace_audio, merged_path, audio_path, with_audio)
            final_path = with_audio

        with open(final_path, "rb") as f:
            data = f.read()
        await _emit("done", {"bytes": len(data)})
        return data
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
