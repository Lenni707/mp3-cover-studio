from __future__ import annotations

import io
import os
import re
import zipfile
from pathlib import Path
from typing import List, Optional
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.mp3_service import (
    MP3ProcessingError,
    embed_cover_in_mp3,
    inspect_mp3_bytes,
    process_cover_image,
    remove_cover_from_mp3,
    render_cover_preview,
)

MAX_MP3_SIZE_MB = int(os.getenv("MAX_MP3_SIZE_MB", "100"))
MAX_COVER_SIZE_MB = int(os.getenv("MAX_COVER_SIZE_MB", "50"))
MAX_BATCH_FILES = int(os.getenv("MAX_BATCH_FILES", "50"))

MAX_MP3_BYTES = MAX_MP3_SIZE_MB * 1024 * 1024
MAX_COVER_BYTES = MAX_COVER_SIZE_MB * 1024 * 1024

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(
    title="MP3 Cover Studio",
    description="Local containerized web app for embedding and managing MP3 album cover art.",
    version="1.0.0",
)


def _sanitize_filename(name: str, default: str = "track.mp3") -> str:
    base = Path(name or default).name
    cleaned = re.sub(r"[\r\n\"\\/:*?<>|]+", "_", base).strip()
    if not cleaned:
        cleaned = default
    if not cleaned.lower().endswith(".mp3"):
        cleaned = f"{cleaned}.mp3"
    return cleaned


def _content_disposition(filename: str) -> str:
    ascii_fallback = re.sub(r"[^\x20-\x7E]", "_", filename).replace('"', "_")
    utf8_encoded = quote(filename)
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{utf8_encoded}"


async def _read_limited(upload: UploadFile, max_bytes: int, label: str) -> bytes:
    data = await upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"{label} exceeds maximum allowed size of {max_bytes // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(status_code=400, detail=f"{label} is empty.")
    return data


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok", "service": "mp3-cover-studio"}


@app.post("/api/inspect")
async def inspect_mp3(file: UploadFile = File(...)) -> JSONResponse:
    mp3_bytes = await _read_limited(file, MAX_MP3_BYTES, "MP3 file")
    filename = _sanitize_filename(file.filename or "track.mp3")
    try:
        info = inspect_mp3_bytes(mp3_bytes, filename)
    except MP3ProcessingError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return JSONResponse(content=info)


@app.post("/api/preview-cover")
async def preview_cover(file: UploadFile = File(...)) -> JSONResponse:
    image_bytes = await _read_limited(file, MAX_COVER_BYTES, "Cover image")
    try:
        preview = render_cover_preview(image_bytes)
    except MP3ProcessingError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return JSONResponse(content=preview)


@app.post("/api/embed")
async def embed_cover(
    mp3_files: List[UploadFile] = File(...),
    cover_file: UploadFile = File(...),
    crop_square: bool = Form(True),
    crop_zoom: float = Form(1.0),
    crop_offset_x: float = Form(0.0),
    crop_offset_y: float = Form(0.0),
    max_size: int = Form(1000),
    output_format: str = Form("jpeg"),
    title: Optional[str] = Form(None),
    artist: Optional[str] = Form(None),
    album: Optional[str] = Form(None),
    year: Optional[str] = Form(None),
) -> StreamingResponse:
    if not mp3_files:
        raise HTTPException(status_code=400, detail="At least one MP3 file is required.")
    if len(mp3_files) > MAX_BATCH_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {MAX_BATCH_FILES} MP3 files can be processed in a single batch.",
        )
    if max_size < 0 or max_size > 4000:
        raise HTTPException(
            status_code=400,
            detail="max_size must be between 0 (original) and 4000 pixels.",
        )

    cover_bytes = await _read_limited(cover_file, MAX_COVER_BYTES, "Cover image")
    try:
        processed_cover = process_cover_image(
            cover_bytes,
            crop_square=crop_square,
            max_size=max_size if max_size > 0 else None,
            output_format=output_format,
            crop_zoom=crop_zoom,
            crop_offset_x=crop_offset_x,
            crop_offset_y=crop_offset_y,
        )
    except MP3ProcessingError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Single-file mode: return MP3 directly
    if len(mp3_files) == 1:
        upload = mp3_files[0]
        filename = _sanitize_filename(upload.filename or "track.mp3")
        mp3_bytes = await _read_limited(upload, MAX_MP3_BYTES, filename)
        try:
            updated = embed_cover_in_mp3(
                mp3_bytes=mp3_bytes,
                filename=filename,
                cover=processed_cover,
                title=title,
                artist=artist,
                album=album,
                year=year,
            )
        except MP3ProcessingError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        return StreamingResponse(
            io.BytesIO(updated),
            media_type="audio/mpeg",
            headers={
                "Content-Disposition": _content_disposition(filename),
                "X-Cover-Dimensions": f"{processed_cover.width}x{processed_cover.height}",
            },
        )

    # Batch mode: return a ZIP archive with all updated MP3s
    zip_buffer = io.BytesIO()
    seen_names: dict[str, int] = {}
    with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_STORED) as zf:
        for upload in mp3_files:
            filename = _sanitize_filename(upload.filename or "track.mp3")
            mp3_bytes = await _read_limited(upload, MAX_MP3_BYTES, filename)
            try:
                updated = embed_cover_in_mp3(
                    mp3_bytes=mp3_bytes,
                    filename=filename,
                    cover=processed_cover,
                    # In batch mode, only apply album/artist/year if specified; skip per-track title
                    title=None,
                    artist=artist,
                    album=album,
                    year=year,
                )
            except MP3ProcessingError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

            # Deduplicate filenames inside the zip
            count = seen_names.get(filename, 0)
            seen_names[filename] = count + 1
            if count > 0:
                stem = filename[:-4]
                arcname = f"{stem}_{count}.mp3"
            else:
                arcname = filename

            zf.writestr(arcname, updated)

    zip_buffer.seek(0)
    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={
            "Content-Disposition": _content_disposition("mp3-covers-batch.zip"),
            "X-Cover-Dimensions": f"{processed_cover.width}x{processed_cover.height}",
            "X-File-Count": str(len(mp3_files)),
        },
    )


@app.post("/api/remove-cover")
async def remove_cover(file: UploadFile = File(...)) -> StreamingResponse:
    mp3_bytes = await _read_limited(file, MAX_MP3_BYTES, "MP3 file")
    filename = _sanitize_filename(file.filename or "track.mp3")
    try:
        cleaned = remove_cover_from_mp3(mp3_bytes, filename)
    except MP3ProcessingError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return StreamingResponse(
        io.BytesIO(cleaned),
        media_type="audio/mpeg",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
async def index() -> FileResponse:
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend not found.")
    return FileResponse(str(index_path))
