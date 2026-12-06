/* Pure JS ID3v2 reader & ID3v2.3 writer for MP3 cover art and basic tags. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.MP3ID3 = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
  const SAMPLE_RATES_V1 = [44100, 48000, 32000, 0];
  const SAMPLE_RATES_V2 = [22050, 24000, 16000, 0];
  const SAMPLE_RATES_V25 = [11025, 12000, 8000, 0];

  function readSynchsafe32(bytes, offset) {
    return (
      ((bytes[offset] & 0x7f) << 21) |
      ((bytes[offset + 1] & 0x7f) << 14) |
      ((bytes[offset + 2] & 0x7f) << 7) |
      (bytes[offset + 3] & 0x7f)
    );
  }

  function writeSynchsafe32(value) {
    return new Uint8Array([
      (value >> 21) & 0x7f,
      (value >> 14) & 0x7f,
      (value >> 7) & 0x7f,
      value & 0x7f,
    ]);
  }

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) >>> 0) +
      (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) +
      bytes[offset + 3]
    );
  }

  function writeUint32BE(value) {
    return new Uint8Array([
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    ]);
  }

  function asciiFromBytes(bytes, start, end) {
    let out = "";
    for (let i = start; i < end; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function asciiToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) & 0x7f;
    }
    return out;
  }

  function decodeText(bytes, encoding) {
    if (!bytes.length) return "";
    // Trim trailing null bytes
    let end = bytes.length;
    if (encoding === 1 || encoding === 2) {
      while (end >= 2 && bytes[end - 1] === 0 && bytes[end - 2] === 0) end -= 2;
    } else {
      while (end >= 1 && bytes[end - 1] === 0) end -= 1;
    }
    const slice = bytes.subarray(0, end);
    if (!slice.length) return "";

    try {
      if (encoding === 0) {
        return new TextDecoder("iso-8859-1").decode(slice);
      }
      if (encoding === 1) {
        if (slice.length >= 2 && slice[0] === 0xff && slice[1] === 0xfe) {
          return new TextDecoder("utf-16le").decode(slice.subarray(2));
        }
        if (slice.length >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
          return new TextDecoder("utf-16be").decode(slice.subarray(2));
        }
        return new TextDecoder("utf-16le").decode(slice);
      }
      if (encoding === 2) {
        return new TextDecoder("utf-16be").decode(slice);
      }
      return new TextDecoder("utf-8").decode(slice);
    } catch (_) {
      return asciiFromBytes(slice, 0, slice.length);
    }
  }

  function encodeUtf16LEWithBom(str) {
    const out = new Uint8Array(2 + str.length * 2);
    out[0] = 0xff;
    out[1] = 0xfe;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      out[2 + i * 2] = code & 0xff;
      out[2 + i * 2 + 1] = (code >> 8) & 0xff;
    }
    return out;
  }

  function findNullTerminator(bytes, start, isWide) {
    if (isWide) {
      for (let i = start; i + 1 < bytes.length; i += 2) {
        if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
      }
      return -1;
    }
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0) return i;
    }
    return -1;
  }

  function deunsync(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i++) {
      out.push(bytes[i]);
      if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
        i++;
      }
    }
    return new Uint8Array(out);
  }

  function findFirstMpegFrame(bytes, startOffset) {
    const limit = Math.min(bytes.length - 4, startOffset + 65536);
    for (let i = startOffset; i < limit; i++) {
      if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
        const versionBits = (bytes[i + 1] >> 3) & 0x03;
        const layerBits = (bytes[i + 1] >> 1) & 0x03;
        const bitrateIndex = (bytes[i + 2] >> 4) & 0x0f;
        const sampleIndex = (bytes[i + 2] >> 2) & 0x03;
        if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || sampleIndex === 3) {
          continue;
        }
        const bitrateKbps =
          versionBits === 3 ? BITRATES_V1_L3[bitrateIndex] : BITRATES_V2_L3[bitrateIndex];
        const sampleRate =
          versionBits === 3
            ? SAMPLE_RATES_V1[sampleIndex]
            : versionBits === 2
            ? SAMPLE_RATES_V2[sampleIndex]
            : SAMPLE_RATES_V25[sampleIndex];
        if (bitrateKbps > 0 && sampleRate > 0) {
          return { offset: i, bitrateKbps, sampleRate };
        }
      }
    }
    return null;
  }

  function parseId3Header(bytes) {
    if (
      bytes.length >= 10 &&
      bytes[0] === 0x49 && // 'I'
      bytes[1] === 0x44 && // 'D'
      bytes[2] === 0x33    // '3'
    ) {
      const major = bytes[3];
      const minor = bytes[4];
      const flags = bytes[5];
      const tagSize = readSynchsafe32(bytes, 6);
      const hasFooter = (flags & 0x10) !== 0;
      const totalSize = 10 + tagSize + (hasFooter ? 10 : 0);
      return {
        major,
        minor,
        flags,
        tagSize,
        totalSize: Math.min(bytes.length, totalSize),
        unsync: (flags & 0x80) !== 0,
        hasExtendedHeader: (flags & 0x40) !== 0,
      };
    }
    return null;
  }

  function parseFrames(bytes, header) {
    let body = bytes.subarray(10, Math.min(bytes.length, 10 + header.tagSize));
    if (header.unsync && header.major === 3) {
      body = deunsync(body);
    }

    let pos = 0;
    if (header.hasExtendedHeader && body.length >= 4) {
      const extSize =
        header.major === 4 ? readSynchsafe32(body, 0) : readUint32BE(body, 0) + 4;
      pos = Math.min(body.length, extSize);
    }

    const frames = [];
    if (header.major === 2) {
      while (pos + 6 <= body.length) {
        if (body[pos] === 0) break;
        const id = asciiFromBytes(body, pos, pos + 3);
        const size = (body[pos + 3] << 16) | (body[pos + 4] << 8) | body[pos + 5];
        pos += 6;
        if (size <= 0 || pos + size > body.length) break;
        frames.push({ id, flags: [0, 0], data: body.subarray(pos, pos + size), major: 2 });
        pos += size;
      }
      return frames;
    }

    while (pos + 10 <= body.length) {
      if (body[pos] === 0) break;
      const id = asciiFromBytes(body, pos, pos + 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const size =
        header.major === 4 ? readSynchsafe32(body, pos + 4) : readUint32BE(body, pos + 4);
      const flags = [body[pos + 8], body[pos + 9]];
      pos += 10;
      if (size <= 0 || pos + size > body.length) break;
      let data = body.subarray(pos, pos + size);
      if (header.major === 4 && (flags[1] & 0x02) !== 0) {
        data = deunsync(data);
      }
      frames.push({ id, flags, data, major: header.major });
      pos += size;
    }
    return frames;
  }

  function parseApicFrame(frame) {
    const data = frame.data;
    if (data.length < 4) return null;
    const encoding = data[0];
    if (frame.major === 2) {
      // PIC frame: 1 byte encoding, 3 bytes format (JPG/PNG), 1 byte type, desc\0, data
      const fmt = asciiFromBytes(data, 1, 4).toUpperCase();
      const mime = fmt === "PNG" ? "image/png" : "image/jpeg";
      const picType = data[4];
      const isWide = encoding === 1 || encoding === 2;
      const descEnd = findNullTerminator(data, 5, isWide);
      if (descEnd < 0) return null;
      const imgStart = descEnd + (isWide ? 2 : 1);
      return { mime, picType, data: data.subarray(imgStart) };
    }

    const mimeEnd = findNullTerminator(data, 1, false);
    if (mimeEnd < 0 || mimeEnd + 2 >= data.length) return null;
    const mime = asciiFromBytes(data, 1, mimeEnd) || "image/jpeg";
    const picType = data[mimeEnd + 1];
    const isWide = encoding === 1 || encoding === 2;
    const descEnd = findNullTerminator(data, mimeEnd + 2, isWide);
    if (descEnd < 0) return null;
    const imgStart = descEnd + (isWide ? 2 : 1);
    if (imgStart >= data.length) return null;
    return { mime, picType, data: data.subarray(imgStart) };
  }

  function inspectMp3(arrayBuffer, filename) {
    const bytes = new Uint8Array(arrayBuffer);
    const header = parseId3Header(bytes);
    const audioStart = header ? header.totalSize : 0;
    const mpeg = findFirstMpegFrame(bytes, audioStart);

    if (!header && !mpeg) {
      throw new Error(`'${filename}' does not appear to be a valid MP3 file.`);
    }

    const tags = { title: "", artist: "", album: "", year: "" };
    let cover = null;

    if (header) {
      const frames = parseFrames(bytes, header);
      const apics = [];
      for (const frame of frames) {
        if ((frame.id === "TIT2" || frame.id === "TT2") && frame.data.length > 1) {
          tags.title = decodeText(frame.data.subarray(1), frame.data[0]);
        } else if ((frame.id === "TPE1" || frame.id === "TP1") && frame.data.length > 1) {
          tags.artist = decodeText(frame.data.subarray(1), frame.data[0]);
        } else if ((frame.id === "TALB" || frame.id === "TAL") && frame.data.length > 1) {
          tags.album = decodeText(frame.data.subarray(1), frame.data[0]);
        } else if (
          (frame.id === "TYER" || frame.id === "TDRC" || frame.id === "TYE") &&
          frame.data.length > 1 &&
          !tags.year
        ) {
          tags.year = decodeText(frame.data.subarray(1), frame.data[0]);
        } else if (frame.id === "APIC" || frame.id === "PIC") {
          const parsed = parseApicFrame(frame);
          if (parsed && parsed.data.length > 0) apics.push(parsed);
        }
      }

      const chosen = apics.find((a) => a.picType === 3) || apics[0] || null;
      if (chosen) {
        cover = {
          mime: chosen.mime,
          bytes: chosen.data,
          sizeBytes: chosen.data.length,
        };
      }
    }

    const audioBytes = Math.max(0, bytes.length - audioStart);
    const bitrateKbps = mpeg ? mpeg.bitrateKbps : 0;
    const durationSeconds =
      bitrateKbps > 0 ? Math.round(((audioBytes * 8) / (bitrateKbps * 1000)) * 100) / 100 : 0;

    return {
      filename,
      sizeBytes: bytes.length,
      bitrateKbps,
      durationSeconds,
      tags,
      hasCover: cover !== null,
      cover,
    };
  }

  function buildFrameV23(id, payload) {
    const out = new Uint8Array(10 + payload.length);
    out.set(asciiToBytes(id), 0);
    out.set(writeUint32BE(payload.length), 4);
    out[8] = 0;
    out[9] = 0;
    out.set(payload, 10);
    return out;
  }

  function buildTextFrameV23(id, text) {
    const encoded = encodeUtf16LEWithBom(text);
    const payload = new Uint8Array(1 + encoded.length);
    payload[0] = 0x01; // UTF-16 with BOM (standard ID3v2.3)
    payload.set(encoded, 1);
    return buildFrameV23(id, payload);
  }

  function buildApicFrameV23(imageBytes, mime) {
    const mimeBytes = asciiToBytes(mime || "image/jpeg");
    // [encoding=0x00] [mime\0] [picType=0x03 front cover] [desc\0] [imageBytes]
    const payload = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1 + imageBytes.length);
    let pos = 0;
    payload[pos++] = 0x00; // ISO-8859-1
    payload.set(mimeBytes, pos);
    pos += mimeBytes.length;
    payload[pos++] = 0x00; // null terminator for MIME
    payload[pos++] = 0x03; // Front cover
    payload[pos++] = 0x00; // empty description + null terminator
    payload.set(imageBytes, pos);
    return buildFrameV23("APIC", payload);
  }

  function concatArrays(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  function rewriteMp3(arrayBuffer, filename, options) {
    const bytes = new Uint8Array(arrayBuffer);
    const header = parseId3Header(bytes);
    const audioStart = header ? header.totalSize : 0;
    const mpeg = findFirstMpegFrame(bytes, audioStart);

    if (!header && !mpeg) {
      throw new Error(`'${filename}' does not appear to be a valid MP3 file.`);
    }

    const audioPayload = bytes.subarray(audioStart);
    const overrides = (options && options.tags) || {};
    const keepExistingCover = Boolean(options && options.keepExistingCover);
    const skipIds = new Set(keepExistingCover ? [] : ["APIC", "PIC"]);
    if (overrides.title !== undefined) skipIds.add("TIT2");
    if (overrides.artist !== undefined) skipIds.add("TPE1");
    if (overrides.album !== undefined) skipIds.add("TALB");
    if (overrides.year !== undefined) {
      skipIds.add("TYER");
      skipIds.add("TDRC");
    }

    const outFrames = [];

    // Preserve existing non-overridden frames from ID3v2.3 / v2.4
    if (header && (header.major === 3 || header.major === 4)) {
      const existing = parseFrames(bytes, header);
      for (const frame of existing) {
        if (skipIds.has(frame.id)) continue;
        // Convert TDRC to TYER when down-converting v2.4 -> v2.3
        if (header.major === 4 && frame.id === "TDRC") {
          const yearStr = decodeText(frame.data.subarray(1), frame.data[0]).slice(0, 4);
          if (yearStr) outFrames.push(buildTextFrameV23("TYER", yearStr));
          continue;
        }
        // Re-encode UTF-8 (encoding 3) text frames from v2.4 into UTF-16 for strict v2.3
        if (
          header.major === 4 &&
          frame.id.startsWith("T") &&
          frame.id !== "TXXX" &&
          frame.data.length > 1 &&
          frame.data[0] === 3
        ) {
          const txt = decodeText(frame.data.subarray(1), 3);
          outFrames.push(buildTextFrameV23(frame.id, txt));
          continue;
        }
        outFrames.push(buildFrameV23(frame.id, frame.data));
      }
    }

    if (overrides.title) outFrames.push(buildTextFrameV23("TIT2", overrides.title));
    if (overrides.artist) outFrames.push(buildTextFrameV23("TPE1", overrides.artist));
    if (overrides.album) outFrames.push(buildTextFrameV23("TALB", overrides.album));
    if (overrides.year) outFrames.push(buildTextFrameV23("TYER", overrides.year));

    if (options && options.cover && options.cover.bytes) {
      outFrames.push(buildApicFrameV23(options.cover.bytes, options.cover.mime));
    }

    if (outFrames.length === 0) {
      return audioPayload.slice();
    }

    const framesBlob = concatArrays(outFrames);
    const id3Header = new Uint8Array(10);
    id3Header[0] = 0x49; // I
    id3Header[1] = 0x44; // D
    id3Header[2] = 0x33; // 3
    id3Header[3] = 0x03; // v2.3
    id3Header[4] = 0x00;
    id3Header[5] = 0x00;
    id3Header.set(writeSynchsafe32(framesBlob.length), 6);

    return concatArrays([id3Header, framesBlob, audioPayload]);
  }

  return {
    inspectMp3,
    embedCover: function (arrayBuffer, filename, coverBytes, coverMime, tags) {
      return rewriteMp3(arrayBuffer, filename, {
        cover: { bytes: coverBytes, mime: coverMime },
        keepExistingCover: false,
        tags: tags || {},
      });
    },
    updateTags: function (arrayBuffer, filename, tags) {
      return rewriteMp3(arrayBuffer, filename, {
        cover: null,
        keepExistingCover: true,
        tags: tags || {},
      });
    },
    removeCover: function (arrayBuffer, filename) {
      return rewriteMp3(arrayBuffer, filename, {
        cover: null,
        keepExistingCover: false,
        tags: {},
      });
    },
  };
});
