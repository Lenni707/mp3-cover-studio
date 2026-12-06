(() => {
  const state = {
    tracks: [], // { id, file, info: null | object }
    coverFile: null,
    coverObjectUrl: null,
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
    coverDropzone: document.getElementById("coverDropzone"),
    coverInput: document.getElementById("coverInput"),
    coverPlaceholder: document.getElementById("coverPlaceholder"),
    coverPreview: document.getElementById("coverPreview"),
    coverMeta: document.getElementById("coverMeta"),
    clearCoverBtn: document.getElementById("clearCoverBtn"),
    cropSquare: document.getElementById("cropSquare"),
    maxSize: document.getElementById("maxSize"),
    outputFormat: document.getElementById("outputFormat"),
    embedBtn: document.getElementById("embedBtn"),
    embedBtnLabel: document.getElementById("embedBtnLabel"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;
  function showToast(message, type = "info") {
    els.toast.textContent = message;
    els.toast.className = `toast ${type}`;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 4000);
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
    const incoming = Array.from(fileList || []).filter((f) =>
      f.name.toLowerCase().endsWith(".mp3") || f.type === "audio/mpeg"
    );
    if (!incoming.length) {
      showToast("Please select valid .mp3 files.", "error");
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
        thumbEl.textContent = track.info ? "No art" : "...";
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
        subEl.textContent = parts.join(" • ");
      } else {
        subEl.textContent = `${formatBytes(track.file.size)} • Inspecting...`;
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

    // Existing cover bar & tag fields
    if (count === 1) {
      const single = state.tracks[0];
      els.tagsModeHint.textContent = "Single track";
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
        els.existingCoverInfo.textContent = `${dims} • ${formatBytes(single.info.cover.size_bytes)}`;
      } else {
        els.existingCoverBar.classList.add("hidden");
      }
    } else {
      els.existingCoverBar.classList.add("hidden");
      if (count > 1) {
        els.tagsModeHint.textContent = `Batch (${count} tracks)`;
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

  function setCoverFile(file) {
    if (!file || !file.type.startsWith("image/")) {
      showToast("Please select a valid image file (JPG, PNG, WebP, GIF, BMP).", "error");
      return;
    }

    if (state.coverObjectUrl) {
      URL.revokeObjectURL(state.coverObjectUrl);
    }
    state.coverFile = file;
    state.coverObjectUrl = URL.createObjectURL(file);

    els.coverPreview.src = state.coverObjectUrl;
    els.coverPreview.classList.remove("hidden");
    els.coverPlaceholder.classList.add("hidden");
    els.clearCoverBtn.classList.remove("hidden");
    els.coverMeta.classList.remove("hidden");
    els.coverMeta.textContent = `${file.name} • ${formatBytes(file.size)}`;

    const img = new Image();
    img.onload = () => {
      els.coverMeta.textContent = `${file.name} • ${img.naturalWidth}×${img.naturalHeight} px • ${formatBytes(file.size)}`;
    };
    img.src = state.coverObjectUrl;

    updateCropPreview();
    updateActionButton();
  }

  function clearCover() {
    if (state.coverObjectUrl) {
      URL.revokeObjectURL(state.coverObjectUrl);
      state.coverObjectUrl = null;
    }
    state.coverFile = null;
    els.coverInput.value = "";
    els.coverPreview.src = "";
    els.coverPreview.classList.add("hidden");
    els.coverPlaceholder.classList.remove("hidden");
    els.clearCoverBtn.classList.add("hidden");
    els.coverMeta.classList.add("hidden");
    updateActionButton();
  }

  function updateCropPreview() {
    els.coverPreview.classList.toggle("contain", !els.cropSquare.checked);
  }

  function updateActionButton() {
    const validTracks = state.tracks.filter((t) => !t.error);
    const ready = !state.busy && validTracks.length > 0 && Boolean(state.coverFile);
    els.embedBtn.disabled = !ready;

    if (state.busy) {
      els.embedBtnLabel.textContent = "Embedding cover art...";
    } else if (validTracks.length > 1) {
      els.embedBtnLabel.textContent = `Embed Cover & Download ZIP (${validTracks.length} files)`;
    } else {
      els.embedBtnLabel.textContent = "Embed Cover & Download MP3";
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

  // Allow pasting an image from clipboard
  window.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          setCoverFile(file);
          showToast("Cover image pasted from clipboard.", "success");
        }
        break;
      }
    }
  });

  els.clearMp3Btn.addEventListener("click", () => {
    state.tracks = [];
    renderTracks();
  });

  els.clearCoverBtn.addEventListener("click", clearCover);
  els.cropSquare.addEventListener("change", updateCropPreview);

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
        throw new Error(err.detail || "Could not strip cover art.");
      }
      const blob = await res.blob();
      const filename = parseFilenameFromHeader(
        res.headers.get("Content-Disposition"),
        single.file.name
      );
      triggerDownload(blob, filename);
      showToast("Cover removed and cleaned MP3 downloaded.", "success");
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
        throw new Error(err.detail || "Failed to embed cover art.");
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
      const dimText = dims ? ` (${dims})` : "";
      showToast(`Cover embedded${dimText} — download started!`, "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      state.busy = false;
      updateActionButton();
    }
  });
})();
