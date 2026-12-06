from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient
from PIL import Image

from backend.main import app

client = TestClient(app)


def _make_minimal_mp3() -> bytes:
    """Create a minimal valid MPEG-1 Layer III (128 kbps, 44.1 kHz) byte stream."""
    # Header: 0xFF 0xFB (MPEG1 Layer3, no CRC), 0x90 (128kbps, 44100Hz, no padding), 0x00
    # Frame size = int(144 * 128000 / 44100) = 417 bytes
    frame = b"\xff\xfb\x90\x00" + (b"\x00" * 413)
    return frame * 4


def _make_image_bytes(width: int = 800, height: int = 500, fmt: str = "PNG") -> bytes:
    img = Image.new("RGB", (width, height), color=(240, 140, 40))
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def test_health() -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_index_serves_html() -> None:
    res = client.get("/")
    assert res.status_code == 200
    assert "MP3 Cover Studio" in res.text


def test_inspect_plain_mp3() -> None:
    mp3_data = _make_minimal_mp3()
    res = client.post(
        "/api/inspect",
        files={"file": ("song.mp3", mp3_data, "audio/mpeg")},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["filename"] == "song.mp3"
    assert payload["has_cover"] is False
    assert payload["bitrate_kbps"] == 128


def test_embed_single_mp3_and_re_inspect() -> None:
    mp3_data = _make_minimal_mp3()
    cover_data = _make_image_bytes(1200, 800, "PNG")

    res = client.post(
        "/api/embed",
        files=[
            ("mp3_files", ("my track.mp3", mp3_data, "audio/mpeg")),
            ("cover_file", ("art.png", cover_data, "image/png")),
        ],
        data={
            "crop_square": "true",
            "max_size": "600",
            "output_format": "jpeg",
            "title": "Neon Lights",
            "artist": "Orb Artist",
            "album": "Local Nights",
            "year": "2026",
        },
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/mpeg"
    assert res.headers["x-cover-dimensions"] == "600x600"

    updated_mp3 = res.content
    inspect_res = client.post(
        "/api/inspect",
        files={"file": ("my track.mp3", updated_mp3, "audio/mpeg")},
    )
    assert inspect_res.status_code == 200
    info = inspect_res.json()
    assert info["has_cover"] is True
    assert info["cover"]["width"] == 600
    assert info["cover"]["height"] == 600
    assert info["cover"]["mime"] == "image/jpeg"
    assert info["tags"]["title"] == "Neon Lights"
    assert info["tags"]["artist"] == "Orb Artist"
    assert info["tags"]["album"] == "Local Nights"
    assert info["tags"]["year"] == "2026"

    # Strip cover and verify it's gone
    strip_res = client.post(
        "/api/remove-cover",
        files={"file": ("my track.mp3", updated_mp3, "audio/mpeg")},
    )
    assert strip_res.status_code == 200
    after_strip = client.post(
        "/api/inspect",
        files={"file": ("my track.mp3", strip_res.content, "audio/mpeg")},
    )
    assert after_strip.status_code == 200
    assert after_strip.json()["has_cover"] is False


def test_embed_batch_returns_zip() -> None:
    mp3_data = _make_minimal_mp3()
    cover_data = _make_image_bytes(500, 500, "JPEG")

    res = client.post(
        "/api/embed",
        files=[
            ("mp3_files", ("track1.mp3", mp3_data, "audio/mpeg")),
            ("mp3_files", ("track2.mp3", mp3_data, "audio/mpeg")),
        ]
        + [("cover_file", ("cover.jpg", cover_data, "image/jpeg"))],
        data={"crop_square": "false", "max_size": "1000", "output_format": "jpeg"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"

    with zipfile.ZipFile(io.BytesIO(res.content)) as zf:
        names = sorted(zf.namelist())
        assert names == ["track1.mp3", "track2.mp3"]
        for name in names:
            check = client.post(
                "/api/inspect",
                files={"file": (name, zf.read(name), "audio/mpeg")},
            )
            assert check.status_code == 200
            assert check.json()["has_cover"] is True


def test_invalid_mp3_rejected() -> None:
    res = client.post(
        "/api/inspect",
        files={"file": ("not-an-mp3.mp3", b"hello world", "audio/mpeg")},
    )
    assert res.status_code == 400
