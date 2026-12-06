(() => {
  const state = {
    tracks: [], // { id, file, buffer, info, coverUrl, error }
    coverFile: null,
    coverFromTrack: false,
    coverModified: false,
    coverSource: null, // HTMLImageElement or HTMLCanvasElement used for rendering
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
    quickSaveBtn: document.getElementById("quickSaveBtn"),
    quickSaveBtnLabel: document.getElementById("quickSaveBtnLabel"),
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

  function revokeTrackUrls(tracks) {
    for (const t of tracks) {
      if (t.coverUrl) {
        URL.revokeObjectURL(t.coverUrl);
        t.coverUrl = null;
      }
    }
  }

  async function inspectTrack(track) {
    try {
      const buffer = await track.file.arrayBuffer();
      track.buffer = buffer;
      const info = window.MP3ID3.inspectMp3(buffer, track.file.name);
      track.info = info;

      if (info.hasCover && info.cover && info.cover.bytes) {
        const blob = new Blob([info.cover.bytes], { type: info.cover.mime || "image/jpeg" });
        track.coverUrl = URL.createObjectURL(blob);

        // Read existing cover dimensions asynchronously
        const img = new Image();
        img.onload = () => {
          info.cover.width = img.naturalWidth;
          info.cover.height = img.naturalHeight;
          renderTracks();
        };
        img.src = track.coverUrl;
      }
    } catch (err) {
      track.error = err.message || "Could not read MP3 file.";
      showToast(track.error, "error");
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
        buffer: null,
        info: null,
        coverUrl: null,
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
      if (track.coverUrl) {
        thumbEl = document.createElement("img");
        thumbEl.className = "track-thumb";
        thumbEl.src = track.coverUrl;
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
        const parts = [formatBytes(track.info.sizeBytes)];
        if (track.info.durationSeconds > 0) {
          parts.push(formatDuration(track.info.durationSeconds));
        }
        if (track.info.bitrateKbps > 0) {
          parts.push(`${track.info.bitrateKbps} kbps`);
        }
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
        revokeTrackUrls([track]);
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

      if (single.info && single.info.hasCover && single.coverUrl) {
        els.existingCoverBar.classList.remove("hidden");
        els.existingCoverThumb.src = single.coverUrl;
        const dims =
          single.info.cover.width && single.info.cover.height
            ? `${single.info.cover.width}×${single.info.cover.height}`
            : "Embedded";
        els.existingCoverInfo.textContent = `${dims} · ${formatBytes(single.info.cover.sizeBytes)}`;

        // Automatically show the MP3's existing cover in the editor unless the user picked a custom one
        if (!state.coverFile && (!state.coverFromTrack || state.coverPreviewUrl !== single.coverUrl)) {
          loadCoverFromTrack(single);
        }
      } else {
        els.existingCoverBar.classList.add("hidden");
        if (state.coverFromTrack) {
          clearCover();
        }
      }
    } else {
      els.existingCoverBar.classList.add("hidden");
      if (state.coverFromTrack) {
        clearCover();
      }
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

    const maxX = Math.max(0.5, (drawW + 0.5) / 2);
    const maxY = Math.max(0.5, (drawH + 0.5) / 2);
    state.cropOffsetX = Math.max(-maxX, Math.min(maxX, state.cropOffsetX));
    state.cropOffsetY = Math.max(-maxY, Math.min(maxY, state.cropOffsetY));
  }

  function applyLoadedCover(file, sourceEl, previewUrl, isObjectUrl, width, height, fromTrack = false) {
    revokeCoverUrl();
    state.coverFile = fromTrack ? null : file;
    state.coverFromTrack = fromTrack;
    state.coverModified = !fromTrack;
    state.coverSource = sourceEl;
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
    if (fromTrack) {
      els.coverMeta.textContent = `Embedded cover · ${width}×${height} px · ${formatBytes(file.sizeBytes)}`;
    } else {
      els.coverMeta.textContent = `${file.name} · ${width}×${height} px · ${formatBytes(file.size)}`;
    }

    updateCropTransform();
    updateActionButton();
  }

  function loadCoverFromTrack(track) {
    if (!track || !track.coverUrl || !track.info || !track.info.cover) return;
    const img = new Image();
    img.onload = () => {
      // Make sure user didn't upload a custom cover while image was loading
      if (state.coverFile) return;
      applyLoadedCover(
        track.info.cover,
        img,
        track.coverUrl,
        false,
        img.naturalWidth,
        img.naturalHeight,
        true
      );
    };
    img.src = track.coverUrl;
  }

  async function decodeTiffFile(file) {
    if (typeof window.UTIF === "undefined") {
      throw new Error("TIFF decoder failed to load. Check your internet connection.");
    }
    const buf = await file.arrayBuffer();
    const ifds = window.UTIF.decode(buf);
    if (!ifds || !ifds.length) {
      throw new Error("Could not decode TIFF image.");
    }
    window.UTIF.decodeImage(buf, ifds[0]);
    const rgba = window.UTIF.toRGBA8(ifds[0]);
    const width = ifds[0].width;
    const height = ifds[0].height;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imgData, 0, 0);

    const previewBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const previewUrl = URL.createObjectURL(previewBlob);
    applyLoadedCover(file, canvas, previewUrl, true, width, height);
  }

  async function setCoverFile(file) {
    if (!file || (!file.type.startsWith("image/") && !IMAGE_EXT_RE.test(file.name))) {
      showToast("Use JPG, PNG, WebP, TIFF, GIF, or BMP.", "error");
      return;
    }

    if (isLikelyTiff(file)) {
      try {
        showToast("Decoding TIFF...");
        await decodeTiffFile(file);
      } catch (err) {
        showToast(err.message || "Could not decode TIFF file.", "error");
      }
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      applyLoadedCover(file, img, objectUrl, true, img.naturalWidth, img.naturalHeight);
    };
    img.onerror = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        await decodeTiffFile(file);
      } catch (_) {
        showToast("Could not decode image file.", "error");
      }
    };
    img.src = objectUrl;
  }

  function clearCover() {
    revokeCoverUrl();
    state.coverFile = null;
    state.coverFromTrack = false;
    state.coverModified = false;
    state.coverSource = null;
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

  async function renderProcessedCover() {
    const w = state.coverWidth;
    const h = state.coverHeight;
    const maxSize = parseInt(els.maxSize.value, 10) || 0;
    const format = els.outputFormat.value === "png" ? "image/png" : "image/jpeg";
    const cropSquare = els.cropSquare.checked;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (cropSquare) {
      const minSide = Math.min(w, h);
      let outSide = minSide;
      if (maxSize > 0) outSide = Math.min(outSide, maxSize);
      outSide = Math.max(1, Math.round(outSide));

      canvas.width = outSide;
      canvas.height = outSide;

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, outSide, outSide);

      const drawW = outSide * (w / minSide) * state.cropZoom;
      const drawH = outSide * (h / minSide) * state.cropZoom;
      const left = outSide / 2 + state.cropOffsetX * outSide - drawW / 2;
      const top = outSide / 2 + state.cropOffsetY * outSide - drawH / 2;

      ctx.drawImage(state.coverSource, left, top, drawW, drawH);
    } else {
      let outW = w;
      let outH = h;
      if (maxSize > 0 && Math.max(w, h) > maxSize) {
        const ratio = maxSize / Math.max(w, h);
        outW = Math.max(1, Math.round(w * ratio));
        outH = Math.max(1, Math.round(h * ratio));
      }
      canvas.width = outW;
      canvas.height = outH;
      if (format === "image/jpeg") {
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, outW, outH);
      }
      ctx.drawImage(state.coverSource, 0, 0, outW, outH);
    }

    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, format, format === "image/jpeg" ? 0.92 : undefined)
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      bytes,
      mime: format,
      width: canvas.width,
      height: canvas.height,
    };
  }

  function updateActionButton() {
    const validTracks = state.tracks.filter((t) => !t.error && t.buffer);
    const willWriteCover = Boolean(state.coverSource) && (!state.coverFromTrack || state.coverModified);
    const ready = !state.busy && validTracks.length > 0;
    els.embedBtn.disabled = !ready;
    els.quickSaveBtn.disabled = !ready;

    let label;
    if (state.busy) {
      label = "Processing...";
    } else if (validTracks.length > 1) {
      label = willWriteCover
        ? `Save & Download ZIP (${validTracks.length} files)`
        : `Save Tags & Download ZIP (${validTracks.length} files)`;
    } else {
      label = "Save & Download MP3";
    }
    els.embedBtnLabel.textContent = label;
    els.quickSaveBtnLabel.textContent = label;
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

  ["dragenter", "dragover"].forEach((evt) => {
    els.cropViewport.addEventListener(evt, (e) => e.preventDefault());
  });
  els.cropViewport.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files.length) {
      setCoverFile(e.dataTransfer.files[0]);
    }
  });

  els.cropViewport.addEventListener("pointerdown", (e) => {
    if (!els.cropSquare.checked || !state.coverSource) return;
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
    state.coverModified = true;
    clampOffsets();
    updateCropTransform();
    updateActionButton();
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

  els.cropViewport.addEventListener(
    "wheel",
    (e) => {
      if (!els.cropSquare.checked || !state.coverSource) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.0015;
      state.cropZoom = Math.max(0.25, Math.min(3.0, state.cropZoom + delta));
      state.coverModified = true;
      clampOffsets();
      updateCropTransform();
      updateActionButton();
    },
    { passive: false }
  );

  els.zoomSlider.addEventListener("input", () => {
    state.cropZoom = parseFloat(els.zoomSlider.value) || 1.0;
    state.coverModified = true;
    clampOffsets();
    updateCropTransform();
    updateActionButton();
  });

  els.fitBtn.addEventListener("click", () => {
    if (!state.coverWidth || !state.coverHeight) return;
    const fitZoom =
      Math.min(state.coverWidth, state.coverHeight) /
      Math.max(state.coverWidth, state.coverHeight);
    state.cropZoom = Math.max(0.25, Number(fitZoom.toFixed(2)));
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    state.coverModified = true;
    updateCropTransform();
    updateActionButton();
  });

  els.fillBtn.addEventListener("click", () => {
    state.cropZoom = 1.0;
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    state.coverModified = true;
    updateCropTransform();
    updateActionButton();
  });

  els.resetCropBtn.addEventListener("click", () => {
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    state.coverModified = true;
    updateCropTransform();
    updateActionButton();
  });

  els.replaceCoverBtn.addEventListener("click", () => els.coverInput.click());
  els.clearCoverBtn.addEventListener("click", clearCover);
  els.cropSquare.addEventListener("change", () => {
    if (state.coverSource) state.coverModified = true;
    updateCropTransform();
    updateActionButton();
  });
  els.maxSize.addEventListener("change", () => {
    if (state.coverSource) state.coverModified = true;
    updateActionButton();
  });
  els.outputFormat.addEventListener("change", () => {
    if (state.coverSource) state.coverModified = true;
    updateActionButton();
  });

  [els.tagTitle, els.tagArtist, els.tagAlbum, els.tagYear].forEach((input) => {
    input.addEventListener("input", updateActionButton);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveAndDownload();
      }
    });
  });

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
    revokeTrackUrls(state.tracks);
    state.tracks = [];
    renderTracks();
  });

  els.downloadExistingCoverBtn.addEventListener("click", () => {
    const single = state.tracks[0];
    if (!single || !single.info || !single.info.cover || !single.coverUrl) return;
    const ext = single.info.cover.mime === "image/png" ? "png" : "jpg";
    const a = document.createElement("a");
    a.href = single.coverUrl;
    a.download = `${single.file.name.replace(/\.mp3$/i, "")}-cover.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  els.removeCoverBtn.addEventListener("click", () => {
    const single = state.tracks[0];
    if (!single || !single.buffer || state.busy) return;
    try {
      const cleaned = window.MP3ID3.removeCover(single.buffer, single.file.name);
      triggerDownload(new Blob([cleaned], { type: "audio/mpeg" }), single.file.name);
      showToast("Cover removed.");
    } catch (err) {
      showToast(err.message || "Could not remove cover.", "error");
    }
  });

  async function saveAndDownload() {
    const validTracks = state.tracks.filter((t) => !t.error && t.buffer);
    const willWriteCover = Boolean(state.coverSource) && (!state.coverFromTrack || state.coverModified);
    if (!validTracks.length || state.busy) return;

    state.busy = true;
    updateActionButton();

    try {
      const cover = willWriteCover ? await renderProcessedCover() : null;
      const isSingle = validTracks.length === 1;

      const processTrack = (track, tags) =>
        cover
          ? window.MP3ID3.embedCover(track.buffer, track.file.name, cover.bytes, cover.mime, tags)
          : window.MP3ID3.updateTags(track.buffer, track.file.name, tags);

      if (isSingle) {
        const track = validTracks[0];
        // In single-track mode, empty string clears the tag; non-empty updates it
        const tags = {
          title: els.tagTitle.value.trim(),
          artist: els.tagArtist.value.trim(),
          album: els.tagAlbum.value.trim(),
          year: els.tagYear.value.trim(),
        };
        const updated = processTrack(track, tags);
        triggerDownload(new Blob([updated], { type: "audio/mpeg" }), track.file.name);
      } else {
        if (typeof window.JSZip === "undefined") {
          throw new Error("JSZip failed to load. Check your internet connection.");
        }
        const sharedTags = {
          artist: els.tagArtist.value.trim() || undefined,
          album: els.tagAlbum.value.trim() || undefined,
          year: els.tagYear.value.trim() || undefined,
        };
        const zip = new window.JSZip();
        const seen = new Map();
        for (const track of validTracks) {
          const updated = processTrack(track, sharedTags);
          const count = seen.get(track.file.name) || 0;
          seen.set(track.file.name, count + 1);
          const outName =
            count === 0
              ? track.file.name
              : track.file.name.replace(/\.mp3$/i, `_${count}.mp3`);
          zip.file(outName, updated, { compression: "STORE" });
        }
        const zipBlob = await zip.generateAsync({ type: "blob" });
        triggerDownload(zipBlob, "mp3-covers-batch.zip");
      }

      showToast(cover ? `Saved (${cover.width}×${cover.height}).` : "Saved.");
    } catch (err) {
      showToast(err.message || "Failed to save MP3.", "error");
    } finally {
      state.busy = false;
      updateActionButton();
    }
  }

  els.embedBtn.addEventListener("click", saveAndDownload);
  els.quickSaveBtn.addEventListener("click", saveAndDownload);
})();
