# MP3 Cover Studio

A locally hosted, containerized web application (built for OrbStack / Docker) to embed, preview, extract, and remove album cover artwork on MP3 files.

## Features

- **Single & Batch Embedding**: Drag and drop one MP3 (downloads `.mp3`) or up to 50 MP3s at once (downloads `.zip`).
- **Smart Cover Processing**:
  - Supports JPG, PNG, WebP, TIFF, GIF, and BMP (or paste directly from clipboard with `Cmd+V`).
  - Interactive square cropper: drag to reposition and slide/scroll to resize (plus Fit / Fill / Center presets).
  - Configurable output resolution (`600px`, `1000px`, `1500px`, or original) and format (JPEG / PNG).
- **ID3v2.3 Compatibility**: Writes standard ID3v2.3 `APIC` front-cover frames so artwork renders cleanly in macOS Finder, Apple Music, Spotify local files, Windows, and car stereos.
- **Inspect, Extract & Strip**: View existing embedded cover art and track metadata, save existing covers as images, or strip cover art from an MP3.
- **Optional ID3 Tag Editing**: Update Title, Artist, Album, and Year while embedding covers.

## Quick Start (OrbStack / Docker)

```bash
docker compose up -d --build
```

Then open in your browser:
- **OrbStack domain**: `http://mp3-cover-studio.orb.local`
- **Localhost port**: `http://localhost:8090` (override with `HOST_PORT=xxxx docker compose up -d`)

To stop:

```bash
docker compose down
```

## Development & Tests

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt -r backend/requirements-dev.txt
pytest
```
