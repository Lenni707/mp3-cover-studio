from __future__ import annotations

import base64
import io
import os
import tempfile
from dataclasses import dataclass
from typing import Optional

from mutagen.id3 import APIC, ID3, ID3NoHeaderError, TALB, TDRC, TIT2, TPE1
from mutagen.mp3 import MP3, HeaderNotFoundError
from PIL import Image, ImageOps, UnidentifiedImageError


MAX_COVER_PIXELS = 40_000_000  # Prevent decompression bombs
Image.MAX_IMAGE_PIXELS = MAX_COVER_PIXELS

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "GIF", "BMP"}


class MP3ProcessingError(ValueError):
    """Raised when an uploaded MP3 or image cannot be processed."""


@dataclass
class ProcessedCover:
    data: bytes
    mime: str
    width: int
    height: int


def _safe_text_tag(tags: Optional[ID3], frame_id: str) -> str:
    if not tags or frame_id not in tags:
        return ""
    frame = tags.get(frame_id)
    if not frame or not getattr(frame, "text", None):
        return ""
    return str(frame.text[0])


def inspect_mp3_bytes(mp3_bytes: bytes, filename: str) -> dict:
    """Inspect MP3 metadata, audio info, and any existing embedded cover art."""
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=True) as tmp:
        tmp.write(mp3_bytes)
        tmp.flush()

        try:
            audio = MP3(tmp.name)
        except HeaderNotFoundError as exc:
            raise MP3ProcessingError(
                f"'{filename}' does not appear to be a valid MP3 file."
            ) from exc
        except Exception as exc:
            raise MP3ProcessingError(
                f"Could not read MP3 '{filename}': {exc}"
            ) from exc

        try:
            tags = ID3(tmp.name)
        except ID3NoHeaderError:
            tags = None

        cover_info = None
        if tags:
            apic_frames = tags.getall("APIC")
            # Prefer front cover (type == 3), fallback to first APIC frame
            chosen = next((f for f in apic_frames if f.type == 3), None)
            if chosen is None and apic_frames:
                chosen = apic_frames[0]

            if chosen and chosen.data:
                mime = chosen.mime or "image/jpeg"
                width = None
                height = None
                try:
                    with Image.open(io.BytesIO(chosen.data)) as img:
                        width, height = img.size
                        if not chosen.mime and img.format:
                            mime = f"image/{img.format.lower()}"
                except Exception:
                    pass

                encoded = base64.b64encode(chosen.data).decode("ascii")
                cover_info = {
                    "data_url": f"data:{mime};base64,{encoded}",
                    "mime": mime,
                    "size_bytes": len(chosen.data),
                    "width": width,
                    "height": height,
                }

        duration_seconds = round(float(getattr(audio.info, "length", 0.0)), 2)
        bitrate_kbps = int(getattr(audio.info, "bitrate", 0) // 1000)

        return {
            "filename": filename,
            "size_bytes": len(mp3_bytes),
            "duration_seconds": duration_seconds,
            "bitrate_kbps": bitrate_kbps,
            "tags": {
                "title": _safe_text_tag(tags, "TIT2"),
                "artist": _safe_text_tag(tags, "TPE1"),
                "album": _safe_text_tag(tags, "TALB"),
                "year": _safe_text_tag(tags, "TDRC"),
            },
            "has_cover": cover_info is not None,
            "cover": cover_info,
        }


def process_cover_image(
    image_bytes: bytes,
    crop_square: bool = True,
    max_size: Optional[int] = 1000,
    output_format: str = "jpeg",
) -> ProcessedCover:
    """Validate, orient, optionally center-crop/resize, and encode cover artwork."""
    fmt = output_format.lower().strip()
    if fmt not in {"jpeg", "jpg", "png"}:
        raise MP3ProcessingError("Output format must be 'jpeg' or 'png'.")
    pil_format = "PNG" if fmt == "png" else "JPEG"
    mime = "image/png" if pil_format == "PNG" else "image/jpeg"

    try:
        with Image.open(io.BytesIO(image_bytes)) as raw_img:
            if raw_img.format and raw_img.format.upper() not in ALLOWED_IMAGE_FORMATS:
                raise MP3ProcessingError(
                    f"Unsupported image format '{raw_img.format}'. Use JPG, PNG, WebP, GIF, or BMP."
                )
            img = ImageOps.exif_transpose(raw_img)

            if pil_format == "JPEG":
                if img.mode in ("RGBA", "LA", "P"):
                    background = Image.new("RGB", img.size, (0, 0, 0))
                    rgba = img.convert("RGBA")
                    background.paste(rgba, mask=rgba.split()[3])
                    img = background
                elif img.mode != "RGB":
                    img = img.convert("RGB")
            else:
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA")

            if crop_square:
                w, h = img.size
                side = min(w, h)
                left = (w - side) // 2
                top = (h - side) // 2
                img = img.crop((left, top, left + side, top + side))

            if max_size and max_size > 0:
                max_dim = max(img.size)
                if max_dim > max_size:
                    img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)

            out = io.BytesIO()
            if pil_format == "JPEG":
                img.save(out, format="JPEG", quality=92, optimize=True)
            else:
                img.save(out, format="PNG", optimize=True)

            width, height = img.size
            return ProcessedCover(
                data=out.getvalue(),
                mime=mime,
                width=width,
                height=height,
            )
    except MP3ProcessingError:
        raise
    except (UnidentifiedImageError, OSError) as exc:
        raise MP3ProcessingError(
            "Uploaded cover file is not a valid image."
        ) from exc


def embed_cover_in_mp3(
    mp3_bytes: bytes,
    filename: str,
    cover: ProcessedCover,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    album: Optional[str] = None,
    year: Optional[str] = None,
) -> bytes:
    """Embed cover art (and optional ID3v2.3 tags) into MP3 bytes and return updated bytes."""
    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".mp3")
    try:
        with os.fdopen(tmp_fd, "wb") as f:
            f.write(mp3_bytes)

        # Verify valid MP3 header first
        try:
            MP3(tmp_path)
        except HeaderNotFoundError as exc:
            raise MP3ProcessingError(
                f"'{filename}' does not appear to be a valid MP3 file."
            ) from exc

        try:
            tags = ID3(tmp_path)
        except ID3NoHeaderError:
            tags = ID3()

        # Remove existing APIC frames so players display the new cover cleanly
        tags.delall("APIC")
        tags.add(
            APIC(
                encoding=3,  # UTF-8
                mime=cover.mime,
                type=3,  # Front cover
                desc="Cover",
                data=cover.data,
            )
        )

        # Apply optional metadata overrides only when provided (non-None)
        if title is not None and title.strip() != "":
            tags.setall("TIT2", [TIT2(encoding=3, text=title.strip())])
        if artist is not None and artist.strip() != "":
            tags.setall("TPE1", [TPE1(encoding=3, text=artist.strip())])
        if album is not None and album.strip() != "":
            tags.setall("TALB", [TALB(encoding=3, text=album.strip())])
        if year is not None and year.strip() != "":
            tags.setall("TDRC", [TDRC(encoding=3, text=year.strip())])

        # Save as ID3v2.3 for universal compatibility (macOS Finder, Apple Music, Windows, car audio)
        tags.save(tmp_path, v2_version=3)

        with open(tmp_path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def remove_cover_from_mp3(mp3_bytes: bytes, filename: str) -> bytes:
    """Strip all embedded APIC cover frames from an MP3 file."""
    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".mp3")
    try:
        with os.fdopen(tmp_fd, "wb") as f:
            f.write(mp3_bytes)

        try:
            MP3(tmp_path)
        except HeaderNotFoundError as exc:
            raise MP3ProcessingError(
                f"'{filename}' does not appear to be a valid MP3 file."
            ) from exc

        try:
            tags = ID3(tmp_path)
            tags.delall("APIC")
            tags.save(tmp_path, v2_version=3)
        except ID3NoHeaderError:
            pass

        with open(tmp_path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
