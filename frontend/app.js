(() => {
  const state = {
    tracks: [],
    coverFile: null,
    coverPreviewUrl: null,
    coverIsObjectUrl: false,
    coverWidth: 0,
    coverHeight: 0,
    cropZoom: 1.0,
    cropOffsetX: 0.0,
    cropOffsetY: 0.0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginOffsetX: 0,
    dragOriginOffsetY: 0,
    busy: false,
  };

  const els = {
    mp3Dropzone: document.getElementById("mp3Dropzone"),
    mp3Input: document.getElementById("mp3Input"),
    trackList: document.getElementById("trackList"),
    clearMp3Btn: document.getElementById("clearMp3Btn"),
    existingCoverBar: document.getElementById("existingCoverBar"),
    existingCoverThumb: document.getElementById("existingCoverThumb"),
    existingCoverInfo: document.getElementById("existingCoverInfo"),
    downloadExistingCoverBtn: document.getElementById("downloadExistingCoverBtn"),
    removeCoverBtn: document.getElementById("removeCoverBtn"),
    tagsSection: document.getElementById("tagsSection"),
    tagsModeHint: document.getElementById("tagsModeHint"),
    titleFieldWrap: document.getElementById("titleFieldWrap"),
    tagTitle: document.getElementById("tagTitle"),
    tagArtist: document.getElementById("tagArtist"),
    tagAlbum: document.getElementById("tagAlbum"),
    tagYear: document.getElementById("tagYear"),

    coverInput: document.getElementById("coverInput"),
    coverDropzone: document.getElementById("coverDropzone"),
    cropperWrap: document.getElementById("cropperWrap"),
    cropViewport: document.getElementById("cropViewport"),
    coverPreview: document.getElementById("coverPreview"),
    cropControls: document.getElementById("cropControls"),
    zoomSlider: document.getElementById("zoomSlider"),
    zoomValue: document.getElementById("zoomValue"),
    fitBtn: document.getElementById("fitBtn"),
    fillBtn: document.getElementById("fillBtn"),
    resetCropBtn: document.getElementById("resetCropBtn"),
    coverMeta: document.getElementById("coverMeta"),
    replaceCoverBtn: document.getElementById("replaceCoverBtn"),
    clearCoverBtn: document.getElementById("clearCoverBtn"),

    cropSquare: document.getElementById("cropSquare"),
    maxSize: document.getElementById("maxSize"),
    outputFormat: document.getElementById("outputFormat"),
    embedBtn: document.getElementById("embedBtn"),
    embedBtnLabel: document.getElementById("embedBtnLabel"),
    toast: document.getElementById("toast"),
  };

  const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;

  let toastTimer = null;
  function showToast(message, type = "info") {
    els.toast.textContent = message;
    els.toast.className = `toast ${type}`;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 3800);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDuration(seconds) {
    if (!seconds || seconds <= 0) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function parseFilenameFromHeader(header, fallback) {
    if (!header) return fallback;
    const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match && utf8Match[1]) {
      try {
        return decodeURIComponent(utf8Match[1]);
      } catch (_) {}
    }
    const asciiMatch = header.match(/filename="([^"]+)"/i);
    if (asciiMatch && asciiMatch[1]) return asciiMatch[1];
    return fallback;
  }

  async function inspectTrack(track) {
    const form = new FormData();
    form.append("file", track.file);
    try {
      const res = await fetch("/api/inspect", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to inspect MP3.");
      }
      track.info = await res.json();
    } catch (err) {
      track.error = err.message;
      showToast(err.message, "error");
    }
    renderTracks();
  }

  function addMp3Files(fileList) {
    const incoming = Array.from(fileList || []).filter(
      (f) => f.name.toLowerCase().endsWith(".mp3") || f.type === "audio/mpeg"
    );
    if (!incoming.length) {
      showToast("Please choose valid .mp3 files.", "error");
      return;
    }

    for (const file of incoming) {
      if (state.tracks.length >= 50) {
        showToast("Maximum 50 MP3 files per batch.", "error");
        break;
      }
      const track = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        info: null,
        error: null,
      };
      state.tracks.push(track);
      inspectTrack(track);
    }

    renderTracks();
  }

  function renderTracks() {
    const count = state.tracks.length;
    els.clearMp3Btn.classList.toggle("hidden", count === 0);
    els.trackList.classList.toggle("hidden", count === 0);
    els.tagsSection.classList.toggle("hidden", count === 0);

    els.trackList.innerHTML = "";
    for (const track of state.tracks) {
      const item = document.createElement("div");
      item.className = "track-item";

      let thumbEl;
      if (track.info && track.info.has_cover && track.info.cover) {
        thumbEl = document.createElement("img");
        thumbEl.className = "track-thumb";
        thumbEl.src = track.info.cover.data_url;
        thumbEl.alt = "Track cover";
      } else {
        thumbEl = document.createElement("div");
        thumbEl.className = "track-thumb";
        thumbEl.textContent = track.info ? "None" : "...";
      }

      const infoEl = document.createElement("div");
      infoEl.className = "track-info";

      const nameEl = document.createElement("div");
      nameEl.className = "track-name";
      nameEl.textContent = track.file.name;

      const subEl = document.createElement("div");
      subEl.className = "track-sub";
      if (track.error) {
        subEl.textContent = track.error;
      } else if (track.info) {
        const parts = [
          formatBytes(track.info.size_bytes),
          formatDuration(track.info.duration_seconds),
          `${track.info.bitrate_kbps} kbps`,
        ];
        if (track.info.tags.artist || track.info.tags.title) {
          parts.push(
            [track.info.tags.artist, track.info.tags.title].filter(Boolean).join(" — ")
          );
        }
        subEl.textContent = parts.join(" · ");
      } else {
        subEl.textContent = `${formatBytes(track.file.size)} · Reading...`;
      }

      infoEl.appendChild(nameEl);
      infoEl.appendChild(subEl);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "icon-remove";
      removeBtn.title = "Remove track";
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => {
        state.tracks = state.tracks.filter((t) => t.id !== track.id);
        renderTracks();
      });

      item.appendChild(thumbEl);
      item.appendChild(infoEl);
      item.appendChild(removeBtn);
      els.trackList.appendChild(item);
    }

    if (count === 1) {
      const single = state.tracks[0];
      els.tagsModeHint.textContent = "1 file";
      els.titleFieldWrap.classList.remove("hidden");

      if (single.info && !single._tagsPopulated) {
        els.tagTitle.value = single.info.tags.title || "";
        els.tagArtist.value = single.info.tags.artist || "";
        els.tagAlbum.value = single.info.tags.album || "";
        els.tagYear.value = single.info.tags.year || "";
        single._tagsPopulated = true;
      }

      if (single.info && single.info.has_cover && single.info.cover) {
        els.existingCoverBar.classList.remove("hidden");
        els.existingCoverThumb.src = single.info.cover.data_url;
        const dims =
          single.info.cover.width && single.info.cover.height
            ? `${single.info.cover.width}×${single.info.cover.height}`
            : "Embedded";
        els.existingCoverInfo.textContent = `${dims} · ${formatBytes(single.info.cover.size_bytes)}`;
      } else {
        els.existingCoverBar.classList.add("hidden");
      }
    } else {
      els.existingCoverBar.classList.add("hidden");
      if (count > 1) {
        els.tagsModeHint.textContent = `${count} files`;
        els.titleFieldWrap.classList.add("hidden");
        els.tagTitle.value = "";
      } else {
        els.tagTitle.value = "";
        els.tagArtist.value = "";
        els.tagAlbum.value = "";
        els.tagYear.value = "";
      }
    }

    updateActionButton();
  }

  function isLikelyTiff(file) {
    return /\.tiff?$/i.test(file.name) || file.type === "image/tiff";
  }

  function revokeCoverUrl() {
    if (state.coverPreviewUrl && state.coverIsObjectUrl) {
      URL.revokeObjectURL(state.coverPreviewUrl);
    }
    state.coverPreviewUrl = null;
    state.coverIsObjectUrl = false;
  }

  function updateCropTransform() {
    const isSquare = els.cropSquare.checked;
    els.cropViewport.classList.toggle("static-mode", !isSquare);
    els.cropControls.classList.toggle("hidden", !isSquare);

    if (!isSquare || !state.coverWidth || !state.coverHeight) {
      els.coverPreview.style.width = "";
      els.coverPreview.style.height = "";
      els.coverPreview.style.left = "";
      els.coverPreview.style.top = "";
      return;
    }

    const minSide = Math.min(state.coverWidth, state.coverHeight);
    const drawWPct = (state.coverWidth / minSide) * state.cropZoom * 100;
    const drawHPct = (state.coverHeight / minSide) * state.cropZoom * 100;
    const leftPct = 50 + state.cropOffsetX * 100 - drawWPct / 2;
    const topPct = 50 + state.cropOffsetY * 100 - drawHPct / 2;

    els.coverPreview.style.width = `${drawWPct}%`;
    els.coverPreview.style.height = `${drawHPct}%`;
    els.coverPreview.style.left = `${leftPct}%`;
    els.coverPreview.style.top = `${topPct}%`;

    els.zoomSlider.value = String(state.cropZoom);
    els.zoomValue.textContent = `${Math.round(state.cropZoom * 100)}%`;
  }

  function clampOffsets() {
    if (!state.coverWidth || !state.coverHeight) return;
    const minSide = Math.min(state.coverWidth, state.coverHeight);
    const drawW = (state.coverWidth / minSide) * state.cropZoom;
    const drawH = (state.coverHeight / minSide) * state.cropZoom;

    // Allow panning freely across the image while keeping at least some overlap
    const maxX = Math.max(0.5, (drawW + 0.5) / 2);
    const maxY = Math.max(0.5, (drawH + 0.5) / 2);
    state.cropOffsetX = Math.max(-maxX, Math.min(maxX, state.cropOffsetX));
    state.cropOffsetY = Math.max(-maxY, Math.min(maxY, state.cropOffsetY));
  }

  function applyLoadedCover(file, previewUrl, isObjectUrl, width, height) {
    revokeCoverUrl();
    state.coverFile = file;
    state.coverPreviewUrl = previewUrl;
    state.coverIsObjectUrl = isObjectUrl;
    state.coverWidth = width;
    state.coverHeight = height;
    state.cropZoom = 1.0;
    state.cropOffsetX = 0.0;
    state.cropOffsetY = 0.0;

    els.coverPreview.src = previewUrl;
    els.coverDropzone.classList.add("hidden");
    els.cropperWrap.classList.remove("hidden");
    els.replaceCoverBtn.classList.remove("hidden");
    els.clearCoverBtn.classList.remove("hidden");
    els.coverMeta.textContent = `${file.name} · ${width}×${height} px · ${formatBytes(file.size)}`;

    updateCropTransform();
    updateActionButton();
  }

  async function loadCoverViaBackendPreview(file) {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/preview-cover", { method: "POST", body: form });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Could not read cover image.");
    }
    const data = await res.json();
    applyLoadedCover(file, data.data_url, false, data.width, data.height);
  }

  async function setCoverFile(file) {
    if (!file || (!file.type.startsWith("image/") && !IMAGE_EXT_RE.test(file.name))) {
      showToast("Use JPG, PNG, WebP, TIFF, GIF, or BMP.", "error");
      return;
    }

    if (isLikelyTiff(file)) {
      try {
        showToast("Converting TIFF preview...");
        await loadCoverViaBackendPreview(file);
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const probe = new Image();
    probe.onload = () => {
      applyLoadedCover(file, objectUrl, true, probe.naturalWidth, probe.naturalHeight);
    };
    probe.onerror = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        await loadCoverViaBackendPreview(file);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
    probe.src = objectUrl;
  }

  function clearCover() {
    revokeCoverUrl();
    state.coverFile = null;
    state.coverWidth = 0;
    state.coverHeight = 0;
    state.cropZoom = 1.0;
    state.cropOffsetX = 0.0;
    state.cropOffsetY = 0.0;

    els.coverInput.value = "";
    els.coverPreview.src = "";
    els.cropperWrap.classList.add("hidden");
    els.coverDropzone.classList.remove("hidden");
    els.replaceCoverBtn.classList.add("hidden");
    els.clearCoverBtn.classList.add("hidden");
    els.coverMeta.textContent = "";
    updateActionButton();
  }

  function updateActionButton() {
    const validTracks = state.tracks.filter((t) => !t.error);
    const ready = !state.busy && validTracks.length > 0 && Boolean(state.coverFile);
    els.embedBtn.disabled = !ready;

    if (state.busy) {
      els.embedBtnLabel.textContent = "Processing...";
    } else if (validTracks.length > 1) {
      els.embedBtnLabel.textContent = `Embed & Download ZIP (${validTracks.length} files)`;
    } else {
      els.embedBtnLabel.textContent = "Embed & Download MP3";
    }
  }

  function wireDropzone(zoneEl, inputEl, onFiles) {
    zoneEl.addEventListener("click", () => inputEl.click());
    zoneEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        inputEl.click();
      }
    });
    inputEl.addEventListener("change", () => {
      if (inputEl.files && inputEl.files.length) {
        onFiles(inputEl.files);
        inputEl.value = "";
      }
    });
    ["dragenter", "dragover"].forEach((evt) => {
      zoneEl.addEventListener(evt, (e) => {
        e.preventDefault();
        zoneEl.classList.add("drag-over");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      zoneEl.addEventListener(evt, (e) => {
        e.preventDefault();
        zoneEl.classList.remove("drag-over");
      });
    });
    zoneEl.addEventListener("drop", (e) => {
      if (e.dataTransfer && e.dataTransfer.files.length) {
        onFiles(e.dataTransfer.files);
      }
    });
  }

  wireDropzone(els.mp3Dropzone, els.mp3Input, addMp3Files);
  wireDropzone(els.coverDropzone, els.coverInput, (files) => setCoverFile(files[0]));

  // Also allow dropping a replacement image directly onto the crop viewport
  ["dragenter", "dragover"].forEach((evt) => {
    els.cropViewport.addEventListener(evt, (e) => e.preventDefault());
  });
  els.cropViewport.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files.length) {
      setCoverFile(e.dataTransfer.files[0]);
    }
  });

  // Pointer drag to move image inside square cropper
  els.cropViewport.addEventListener("pointerdown", (e) => {
    if (!els.cropSquare.checked || !state.coverFile) return;
    state.dragging = true;
    state.dragStartX = e.clientX;
    state.dragStartY = e.clientY;
    state.dragOriginOffsetX = state.cropOffsetX;
    state.dragOriginOffsetY = state.cropOffsetY;
    els.cropViewport.classList.add("dragging");
    els.cropViewport.setPointerCapture(e.pointerId);
  });

  els.cropViewport.addEventListener("pointermove", (e) => {
    if (!state.dragging) return;
    const rect = els.cropViewport.getBoundingClientRect();
    if (!rect.width) return;
    const dx = (e.clientX - state.dragStartX) / rect.width;
    const dy = (e.clientY - state.dragStartY) / rect.height;
    state.cropOffsetX = state.dragOriginOffsetX + dx;
    state.cropOffsetY = state.dragOriginOffsetY + dy;
    clampOffsets();
    updateCropTransform();
  });

  function endDrag(e) {
    if (!state.dragging) return;
    state.dragging = false;
    els.cropViewport.classList.remove("dragging");
    if (e && els.cropViewport.hasPointerCapture(e.pointerId)) {
      els.cropViewport.releasePointerCapture(e.pointerId);
    }
  }

  els.cropViewport.addEventListener("pointerup", endDrag);
  els.cropViewport.addEventListener("pointercancel", endDrag);

  // Scroll wheel to zoom inside crop viewport
  els.cropViewport.addEventListener(
    "wheel",
    (e) => {
      if (!els.cropSquare.checked || !state.coverFile) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.0015;
      state.cropZoom = Math.max(0.25, Math.min(3.0, state.cropZoom + delta));
      clampOffsets();
      updateCropTransform();
    },
    { passive: false }
  );

  els.zoomSlider.addEventListener("input", () => {
    state.cropZoom = parseFloat(els.zoomSlider.value) || 1.0;
    clampOffsets();
    updateCropTransform();
  });

  els.fitBtn.addEventListener("click", () => {
    if (!state.coverWidth || !state.coverHeight) return;
    const fitZoom = Math.min(state.coverWidth, state.coverHeight) / Math.max(state.coverWidth, state.coverHeight);
    state.cropZoom = Math.max(0.25, Number(fitZoom.toFixed(2)));
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    updateCropTransform();
  });

  els.fillBtn.addEventListener("click", () => {
    state.cropZoom = 1.0;
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    updateCropTransform();
  });

  els.resetCropBtn.addEventListener("click", () => {
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    updateCropTransform();
  });

  els.replaceCoverBtn.addEventListener("click", () => els.coverInput.click());
  els.clearCoverBtn.addEventListener("click", clearCover);
  els.cropSquare.addEventListener("change", updateCropTransform);

  // Clipboard paste
  window.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          setCoverFile(file);
          showToast("Image pasted.");
        }
        break;
      }
    }
  });

  els.clearMp3Btn.addEventListener("click", () => {
    state.tracks = [];
    renderTracks();
  });

  els.downloadExistingCoverBtn.addEventListener("click", () => {
    const single = state.tracks[0];
    if (!single || !single.info || !single.info.cover) return;
    const ext = single.info.cover.mime === "image/png" ? "png" : "jpg";
    const a = document.createElement("a");
    a.href = single.info.cover.data_url;
    a.download = `${single.file.name.replace(/\.mp3$/i, "")}-cover.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  els.removeCoverBtn.addEventListener("click", async () => {
    const single = state.tracks[0];
    if (!single || state.busy) return;
    state.busy = true;
    updateActionButton();
    try {
      const form = new FormData();
      form.append("file", single.file);
      const res = await fetch("/api/remove-cover", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Could not remove cover.");
      }
      const blob = await res.blob();
      const filename = parseFilenameFromHeader(
        res.headers.get("Content-Disposition"),
        single.file.name
      );
      triggerDownload(blob, filename);
      showToast("Cover removed.");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      state.busy = false;
      updateActionButton();
    }
  });

  els.embedBtn.addEventListener("click", async () => {
    const validTracks = state.tracks.filter((t) => !t.error);
    if (!validTracks.length || !state.coverFile || state.busy) return;

    state.busy = true;
    updateActionButton();

    try {
      const form = new FormData();
      for (const track of validTracks) {
        form.append("mp3_files", track.file);
      }
      form.append("cover_file", state.coverFile);
      form.append("crop_square", String(els.cropSquare.checked));
      form.append("crop_zoom", String(state.cropZoom));
      form.append("crop_offset_x", String(state.cropOffsetX));
      form.append("crop_offset_y", String(state.cropOffsetY));
      form.append("max_size", els.maxSize.value);
      form.append("output_format", els.outputFormat.value);

      if (validTracks.length === 1 && els.tagTitle.value.trim()) {
        form.append("title", els.tagTitle.value.trim());
      }
      if (els.tagArtist.value.trim()) {
        form.append("artist", els.tagArtist.value.trim());
      }
      if (els.tagAlbum.value.trim()) {
        form.append("album", els.tagAlbum.value.trim());
      }
      if (els.tagYear.value.trim()) {
        form.append("year", els.tagYear.value.trim());
      }

      const res = await fetch("/api/embed", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to embed cover.");
      }

      const blob = await res.blob();
      const fallbackName =
        validTracks.length === 1 ? validTracks[0].file.name : "mp3-covers-batch.zip";
      const filename = parseFilenameFromHeader(
        res.headers.get("Content-Disposition"),
        fallbackName
      );
      triggerDownload(blob, filename);

      const dims = res.headers.get("X-Cover-Dimensions");
      showToast(dims ? `Saved (${dims}).` : "Saved.");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      state.busy = false;
      updateActionButton();
    }
  });
})();
