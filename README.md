# MP3 Cover Studio

A simple, client-side web app for adding, cropping, replacing, and removing album covers on MP3 files. Runs entirely in your browser — files never leave your device.

**Live site:** https://lenni707.github.io/mp3-cover-studio/

## Features

- **100% browser-based**: No backend, no uploads, instant processing.
- **Single & batch mode**: Drop one MP3 (downloads `.mp3`) or up to 50 MP3s at once (downloads `.zip`).
- **Image formats**: JPG, PNG, WebP, TIFF (`.tif`/`.tiff`), GIF, BMP, or paste directly from clipboard (`Cmd+V`).
- **Square cropper**: Drag to reposition, scroll or use the scale slider (`25%`–`300%`) to resize, with Fit / Fill / Center presets and `300`, `600`, `1000`, `1500`, or original output size.
- **ID3v2.3 compatibility**: Writes standard ID3v2.3 `APIC` front-cover frames and optional Title / Artist / Album / Year tags.
- **Inspect, extract & remove**: Preview and download existing embedded cover art, or strip it cleanly.
