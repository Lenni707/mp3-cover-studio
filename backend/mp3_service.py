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

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "GIF", "BMP", "TIFF"}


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


def _normalize_image_mode(img: Image.Image, target_format: str) -> Image.Image:
    """Convert any Pillow image mode (including 16-bit/CMYK/LA TIFFs) to RGB or RGBA."""
    if img.mode.startswith("I;16") or img.mode == "I":
        # Downscale 16-bit integer channels to 8-bit
        img = img.point(lambda p: p * (1.0 / 256.0)).convert("L")
    elif img.mode == "F":
        img = img.convert("L")

    if target_format == "JPEG":
        if img.mode in ("RGBA", "LA", "P"):
            rgba = img.convert("RGBA")
            background = Image.new("RGB", rgba.size, (0, 0, 0))
            background.paste(rgba, mask=rgba.split()[3])
            return background
        if img.mode != "RGB":
            return img.convert("RGB")
        return img

    # PNG
    if img.mode not in ("RGB", "RGBA"):
        return img.convert("RGBA")
    return img


def render_cover_preview(image_bytes: bytes, max_preview_size: int = 1000) -> dict:
    """Convert any supported image (including TIFF) into a browser-renderable preview."""
    try:
        with Image.open(io.BytesIO(image_bytes)) as raw_img:
            if raw_img.format and raw_img.format.upper() not in ALLOWED_IMAGE_FORMATS:
                raise MP3ProcessingError(
                    f"Unsupported image format '{raw_img.format}'. Use JPG, PNG, WebP, GIF, BMP, or TIFF."
                )
            img = ImageOps.exif_transpose(raw_img)
            orig_w, orig_h = img.size
            orig_format = raw_img.format or "UNKNOWN"

            preview = _normalize_image_mode(img, "PNG")
            if max(preview.size) > max_preview_size:
                preview.thumbnail((max_preview_size, max_preview_size), Image.Resampling.LANCZOS)

            out = io.BytesIO()
            if preview.mode == "RGBA":
                preview.save(out, format="PNG", optimize=True)
                mime = "image/png"
            else:
                preview.save(out, format="JPEG", quality=90, optimize=True)
                mime = "image/jpeg"

            encoded = base64.b64encode(out.getvalue()).decode("ascii")
            return {
                "data_url": f"data:{mime};base64,{encoded}",
                "width": orig_w,
                "height": orig_h,
                "format": orig_format,
            }
    except MP3ProcessingError:
        raise
    except (UnidentifiedImageError, OSError) as exc:
        raise MP3ProcessingError(
            "Uploaded cover file is not a valid image."
        ) from exc


def process_cover_image(
    image_bytes: bytes,
    crop_square: bool = True,
    max_size: Optional[int] = 1000,
    output_format: str = "jpeg",
    crop_zoom: float = 1.0,
    crop_offset_x: float = 0.0,
    crop_offset_y: float = 0.0,
) -> ProcessedCover:
    """Validate, orient, optionally crop/pan/zoom/resize, and encode cover artwork."""
    fmt = output_format.lower().strip()
    if fmt not in {"jpeg", "jpg", "png"}:
        raise MP3ProcessingError("Output format must be 'jpeg' or 'png'.")
    if crop_zoom < 0.1 or crop_zoom > 5.0:
        raise MP3ProcessingError("crop_zoom must be between 0.1 and 5.0.")
    if abs(crop_offset_x) > 5.0 or abs(crop_offset_y) > 5.0:
        raise MP3ProcessingError("Crop offset is out of range.")

    pil_format = "PNG" if fmt == "png" else "JPEG"
    mime = "image/png" if pil_format == "PNG" else "image/jpeg"

    try:
        with Image.open(io.BytesIO(image_bytes)) as raw_img:
            if raw_img.format and raw_img.format.upper() not in ALLOWED_IMAGE_FORMATS:
                raise MP3ProcessingError(
                    f"Unsupported image format '{raw_img.format}'. Use JPG, PNG, WebP, GIF, BMP, or TIFF."
                )
            img = ImageOps.exif_transpose(raw_img)
            img = _normalize_image_mode(img, pil_format)

            if crop_square:
                w, h = img.size
                min_side = min(w, h)
                out_side = min_side
                if max_size and max_size > 0:
                    out_side = min(out_side, max_size)
                out_side = max(1, int(out_side))

                draw_w = out_side * (w / min_side) * crop_zoom
                draw_h = out_side * (h / min_side) * crop_zoom
                left = (out_side / 2.0) + (crop_offset_x * out_side) - (draw_w / 2.0)
                top = (out_side / 2.0) + (crop_offset_y * out_side) - (draw_h / 2.0)

                canvas_mode = "RGBA" if pil_format == "PNG" and img.mode == "RGBA" else "RGB"
                bg_color = (0, 0, 0, 255) if canvas_mode == "RGBA" else (0, 0, 0)
                canvas = Image.new(canvas_mode, (out_side, out_side), bg_color)

                dst_x0 = max(0.0, left)
                dst_y0 = max(0.0, top)
                dst_x1 = min(float(out_side), left + draw_w)
                dst_y1 = min(float(out_side), top + draw_h)

                if dst_x1 > dst_x0 and dst_y1 > dst_y0:
                    src_x0 = max(0.0, (dst_x0 - left) * (w / draw_w))
                    src_y0 = max(0.0, (dst_y0 - top) * (h / draw_h))
                    src_x1 = min(float(w), (dst_x1 - left) * (w / draw_w))
                    src_y1 = min(float(h), (dst_y1 - top) * (h / draw_h))

                    region = img.crop((src_x0, src_y0, src_x1, src_y1))
                    target_w = max(1, round(dst_x1 - dst_x0))
                    target_h = max(1, round(dst_y1 - dst_y0))
                    region = region.resize((target_w, target_h), Image.Resampling.LANCZOS)

                    paste_x = round(dst_x0)
                    paste_y = round(dst_y0)
                    if region.mode == "RGBA" and canvas.mode == "RGBA":
                        canvas.paste(region, (paste_x, paste_y), mask=region.split()[3])
                    else:
                        canvas.paste(region, (paste_x, paste_y))

                img = canvas
            elif max_size and max_size > 0:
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
