(function () {
  'use strict';

  var folders = {
    albums: 'Love/XiangCe', photos: 'Love/XiangCe',
    articles: 'Love/QingDan', timeline: 'Love/QingDan', loveDays: 'Love/QingDan',
    moments: 'Love/DianDi', events: 'Love/GuiJi',
    location: 'Love/TouXiang'
  };
  var MAX_BYTES = 100 * 1024 * 1024;
  var MIN_QUALITY = 0.45;
  var MAX_QUALITY = 0.95;
  // 全站图片与视频统一默认 60%，在保持原分辨率、帧率与音轨的前提下降码率。
  var DEFAULT_QUALITY = 0.6;
  var DEFAULT_VIDEO_QUALITY = 0.6;
  var liveUpload = null;

  // ---------------------------------------------------------------- video codec
  // Browser-side video compression: decode through a <video> element, re-encode
  // with MediaRecorder at a quality-derived bitrate. Every failure degrades to
  // "upload the original file" so an exotic codec can never block publishing.
  var VIDEO_MAX_DURATION_SECONDS = 600;
  var VIDEO_METADATA_TIMEOUT_MS = 30000;
  var VIDEO_ENCODE_TIMEOUT_PAD_MS = 45000;

  function videoCompressionSupport(env) {
    env = env || (typeof window !== 'undefined' ? window : globalThis);
    var doc = env && env.document;
    var video = doc && typeof doc.createElement === 'function' ? doc.createElement('video') : null;
    var MediaRecorderImpl = env && env.MediaRecorder;
    return Boolean(video && MediaRecorderImpl && typeof video.captureStream === 'function' && typeof video.play === 'function');
  }

  function chooseVideoMimeType(recorder) {
    // 优先 mp4(H.264/AAC)：MediaRecorder 直出的 mp4 自带 moov 时长表，浏览器能算出
    // duration、seekable 是 [0, 真实时长]，进度条天然可拖。WebM 直出没有 EBML
    // Duration（duration=Infinity、seekable=[0,null]），拖不动，只能当兜底。
    var candidates = [
      // 同码率下 High/Main Profile 比 Baseline 压缩效率更高，优先选择以保住画质。
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.640028',
      'video/mp4;codecs=avc1.4D401F',
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    if (!recorder || typeof recorder.isTypeSupported !== 'function') return '';
    for (var index = 0; index < candidates.length; index += 1) {
      if (recorder.isTypeSupported(candidates[index])) return candidates[index];
    }
    return '';
  }

  /** 从 MediaRecorder 的 mimeType 推断产物扩展名与 MIME。 */
  function containerOf(mimeType) {
    var value = String(mimeType || '').toLowerCase();
    if (value.indexOf('mp4') >= 0) return { ext: '.mp4', type: 'video/mp4' };
    if (value.indexOf('matroska') >= 0) return { ext: '.mkv', type: 'video/x-matroska' };
    return { ext: '.webm', type: 'video/webm' };
  }

  function normalizeQuality(quality, fallback) {
    var value = Number(quality);
    if (!Number.isFinite(value)) value = fallback == null ? DEFAULT_QUALITY : fallback;
    return Math.min(MAX_QUALITY, Math.max(MIN_QUALITY, value));
  }

  function defaultQualityForFile(file) {
    var type = String(file && file.type || '').toLowerCase();
    var name = String(file && file.name || '').toLowerCase();
    var isVideo = type.indexOf('video/') === 0 || /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i.test(name);
    return isVideo ? DEFAULT_VIDEO_QUALITY : DEFAULT_QUALITY;
  }

  // 目标码率跟随源视频的分辨率与帧率：每像素每帧的位数随「压缩率」线性变化
  // （0.45 → 0.06 bpp，0.50 → 0.076 bpp，0.60 → 0.108 bpp，0.70 → 0.14 bpp，0.95 → 0.22 bpp）。
  // 1080p30@50% ≈ 4.7 Mbps、@60% ≈ 6.7 Mbps、@70% ≈ 8.7 Mbps；720p30@50% ≈ 2.1 Mbps；
  // 4K 封顶 24 Mbps；分辨率、帧率不降低，音轨保持 128 kbps。
  // 源文件平均码率若本来就不高于目标码率，直接在 compressVideo 里保留原文件。
  function videoBitrate(quality, info) {
    var normalized = normalizeQuality(quality, DEFAULT_VIDEO_QUALITY);
    info = info || {};
    var width = Number(info.width) > 0 ? Number(info.width) : 1920;
    var height = Number(info.height) > 0 ? Number(info.height) : 1080;
    var fps = Number(info.fps) > 0 ? Math.min(60, Math.max(15, Number(info.fps))) : 30;
    var bitsPerPixel = 0.06 + ((normalized - 0.45) / 0.5) * 0.16;
    var bits = width * height * fps * bitsPerPixel;
    bits = Math.min(24000000, Math.max(900000, bits));
    return Math.round(bits);
  }

  function compressionResult(file, compressed, reason, inputBytes, mimeType) {
    return {
      file: file,
      compressed: Boolean(compressed),
      reason: reason || '',
      inputBytes: inputBytes == null ? file.size : inputBytes,
      outputBytes: file.size,
      mimeType: mimeType || file.type || ''
    };
  }

  function waitForMetadata(video) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = window.setTimeout(function () { finish(new Error('metadata-timeout')); }, VIDEO_METADATA_TIMEOUT_MS);
      function finish(error) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
        if (error) reject(error); else resolve();
      }
      function onLoaded() { finish(null); }
      function onError() { finish(new Error('decode-failed')); }
      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('error', onError);
    });
  }

  function blobFile(blob, name, mimeType) {
    var base = (name || 'video').replace(/\.[^.\/\\]+$/, '');
    var box = containerOf(mimeType || blob.type);
    return new File([blob], base + box.ext, { type: box.type || blob.type || 'video/mp4', lastModified: Date.now() });
  }

  // ------------------------------------------------------- webm duration patch
  // MediaRecorder 直出的 WebM 不写 EBML 的 Duration(0x4489)：浏览器据此算不出总时长，
  // duration 恒为 Infinity，进度条比例是 NaN，拖动与 seek 全部失效（seekable 只有 [0,null]）。
  // 这里在字节层补一个 Duration，让上传后的视频能被正常拖动。
  function readEbmlVint(bytes, offset, stripMarker) {
    var first = bytes[offset];
    if (first === undefined || first === 0) return null;
    var length = 1;
    for (var i = 0; i < 8; i += 1) { if (first & (0x80 >> i)) { length = i + 1; break; } }
    var value = stripMarker ? (first & (0xFF >> length)) : first;
    var unknown = stripMarker && (first & (0xFF >> length)) === (0xFF >> length);
    for (var j = 1; j < length; j += 1) {
      var next = bytes[offset + j];
      if (next === undefined) return null;
      value = value * 256 + next;
      if (next !== 0xFF) unknown = false;
    }
    return { length: length, value: value, unknown: unknown };
  }

  function encodeEbmlSize(value, minLength) {
    var length = 1;
    while (length < 8 && value >= Math.pow(2, 7 * length) - 1) length += 1;
    if (minLength && length < minLength) length = minLength;
    var out = new Uint8Array(length);
    var rest = value;
    for (var i = length - 1; i >= 0; i -= 1) { out[i] = rest & 0xFF; rest = Math.floor(rest / 256); }
    out[0] |= 0x80 >> (length - 1);
    return out;
  }

  /** 在 EBML 的 Info 段里写入 Duration（毫秒）。已有就覆写，没有就插入。失败返回 null。 */
  function patchWebmDurationBytes(bytes, durationMs) {
    var infoStart = -1, sizeStart = -1, sizeLen = 0, dataStart = -1, dataEnd = -1;
    var offset = 0, guard = 0;
    while (offset < bytes.length - 4 && guard < 200000) {
      guard += 1;
      var id = readEbmlVint(bytes, offset, false);
      if (!id) break;
      var idEnd = offset + id.length;
      var size = readEbmlVint(bytes, idEnd, true);
      if (!size) break;
      var ds = idEnd + size.length;
      if (id.value === 0x1549A966) { infoStart = offset; sizeStart = idEnd; sizeLen = size.length; dataStart = ds; dataEnd = ds + size.value; break; }
      if (size.unknown) { offset = ds; continue; }
      offset = ds + size.value;
    }
    if (infoStart < 0 || dataEnd > bytes.length) return null;

    var existing = -1, existingSizeLen = 0, existingSizeVal = 0;
    var cursor = dataStart;
    while (cursor < dataEnd) {
      var cid = readEbmlVint(bytes, cursor, false); if (!cid) break;
      var csz = readEbmlVint(bytes, cursor + cid.length, true); if (!csz) break;
      if (cid.value === 0x4489) { existing = cursor; existingSizeLen = csz.length; existingSizeVal = csz.value; break; }
      cursor = cursor + cid.length + csz.length + csz.value;
    }

    if (existing >= 0) {
      // 已有 Duration：按原宽度覆写，元素总长度不变，无需重排后续字节。
      if (existingSizeVal !== 8 && existingSizeVal !== 4) return null;
      var out = new Uint8Array(bytes);
      var view = new DataView(out.buffer);
      if (existingSizeVal === 8) view.setFloat64(existing + 2 + existingSizeLen, durationMs, false);
      else view.setFloat32(existing + 2 + existingSizeLen, durationMs, false);
      return out;
    }

    var element = new Uint8Array(11);
    element[0] = 0x44; element[1] = 0x89; element[2] = 0x88;
    new DataView(element.buffer).setFloat64(3, durationMs, false);
    var newSize = encodeEbmlSize((dataEnd - dataStart) + element.length, sizeLen);
    var merged = new Uint8Array(bytes.length + newSize.length + element.length - sizeLen);
    var at = 0;
    merged.set(bytes.subarray(0, sizeStart), at); at += sizeStart;
    merged.set(newSize, at); at += newSize.length;
    merged.set(element, at); at += element.length;
    merged.set(bytes.subarray(dataStart), at);
    return merged;
  }

  /** 给 webm 文件补写 Duration；任何异常都原样返回，绝不阻断上传。 */
  function patchWebmDuration(file, seconds) {
    if (!file || !file.size) return Promise.resolve(file);
    var isWebm = /webm/i.test(file.type || '') || /\.webm$/i.test(file.name || '');
    if (!isWebm) return Promise.resolve(file);
    var durationMs = Math.round(Number(seconds) * 1000);
    if (!Number.isFinite(durationMs) || durationMs <= 0) return Promise.resolve(file);
    return file.arrayBuffer().then(function (buffer) {
      var patched = patchWebmDurationBytes(new Uint8Array(buffer), durationMs);
      if (!patched) return file;
      return new File([patched], file.name || 'video.webm', {
        type: file.type || 'video/webm',
        lastModified: file.lastModified || Date.now()
      });
    }).catch(function () { return file; });
  }

  /**
   * 取一个有限时长。无 Duration 的 WebM 上 video.duration 是 Infinity，
   * 标准解法是把它 seek 到极大值，浏览器扫到结尾后就会算出真实时长。
   */
  function ensureFiniteDuration(video) {
    if (Number.isFinite(video.duration) && video.duration > 0) return Promise.resolve(video.duration);
    return new Promise(function (resolve) {
      var settled = false;
      var timer = window.setTimeout(function () { done(null); }, 6000);
      function done(value) {
        if (settled) return;
        settled = true; window.clearTimeout(timer);
        video.removeEventListener('timeupdate', onTime);
        video.removeEventListener('durationchange', onTime);
        // 探测时把播放头推到了末尾，复位回开头，否则后面的封面取帧会落在黑场。
        if (value) { try { video.currentTime = 0; } catch (_) {} }
        resolve(value);
      }
      function onTime() { if (Number.isFinite(video.duration) && video.duration > 0) done(video.duration); }
      video.addEventListener('timeupdate', onTime);
      video.addEventListener('durationchange', onTime);
      try { video.currentTime = 1e101; } catch (_) { done(null); }
    });
  }

  function compressVideo(file, quality, options) {
    options = options || {};
    var onProgress = typeof options.onProgress === 'function' ? options.onProgress : function () {};
    if (!videoCompressionSupport()) {
      return Promise.resolve(compressionResult(file, false, 'unsupported'));
    }
    var mediaRecorder = window.MediaRecorder;
    var mimeType = chooseVideoMimeType(mediaRecorder);
    if (!mimeType) return Promise.resolve(compressionResult(file, false, 'unsupported-codec'));

    var objectUrl = URL.createObjectURL(file);
    var video = document.createElement('video');
    video.preload = 'auto';
    video.playsInline = true;
    video.muted = false;
    // Once routed through MediaElementSource the audio only reaches the recorder,
    // so keep the element volume at 1: a zero volume also silences the captured
    // graph and produced videos without sound.
    video.volume = 1;
    video.src = objectUrl;

    var stream = null;
    var audioContext = null;
    var recorder = null;
    var chunks = [];
    var finished = false;

    function cleanup() {
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
      try { if (stream) stream.getTracks().forEach(function (track) { track.stop(); }); } catch (_) {}
      try { if (audioContext) audioContext.close(); } catch (_) {}
      try { video.pause(); } catch (_) {}
      try { video.removeAttribute('src'); video.load(); } catch (_) {}
      URL.revokeObjectURL(objectUrl);
    }

    return waitForMetadata(video).then(function () {
      // 没有 Duration 的 WebM 上 video.duration 是 Infinity；先探出真实时长再决定能不能压。
      return ensureFiniteDuration(video);
    }).then(function (probed) {
      var duration = Number(probed);
      if (!Number.isFinite(duration) || duration <= 0) {
        cleanup();
        return compressionResult(file, false, 'invalid-duration');
      }
      if (duration > VIDEO_MAX_DURATION_SECONDS) {
        cleanup();
        return compressionResult(file, false, 'duration-limit');
      }
      // 目标码率按源视频真实分辨率推导；源片平均码率若已低于目标，说明原片本就很省，
      // 再编码只会掉画质，直接上传原文件。
      var sourceBitsPerSecond = (file.size * 8) / duration;
      var targetBitsPerSecond = videoBitrate(quality, {
        width: video.videoWidth,
        height: video.videoHeight,
        fps: 30
      });
      if (sourceBitsPerSecond > 0 && targetBitsPerSecond >= sourceBitsPerSecond) {
        cleanup();
        return compressionResult(file, false, 'already-efficient');
      }
      var capture = video.captureStream ? video.captureStream() : null;
      if (!capture || !capture.getVideoTracks().length) {
        cleanup();
        return compressionResult(file, false, 'video-track-missing');
      }
      var tracks = capture.getVideoTracks().slice();
      var nativeAudio = capture.getAudioTracks();
      var capturedAudio = false;
      try {
        var AudioContextImpl = window.AudioContext || window.webkitAudioContext;
        if (AudioContextImpl && nativeAudio.length) {
          audioContext = new AudioContextImpl();
          var destination = audioContext.createMediaStreamDestination();
          var source = audioContext.createMediaElementSource(video);
          source.connect(destination);
          destination.stream.getAudioTracks().forEach(function (track) { tracks.push(track); });
          capturedAudio = true;
          if (audioContext.state === 'suspended' && typeof audioContext.resume === 'function') {
            audioContext.resume().catch(function () {});
          }
        }
      } catch (_) { /* fall through to the element's own audio tracks */ }
      if (!capturedAudio) {
        // No WebAudio graph: keep the element's audio track so the output still
        // has sound, at the cost of it being audible while encoding.
        nativeAudio.forEach(function (track) { tracks.push(track); });
      }

      stream = new MediaStream(tracks);
      try {
        recorder = new mediaRecorder(stream, {
          mimeType: mimeType,
          videoBitsPerSecond: targetBitsPerSecond,
          audioBitsPerSecond: 128000
        });
      } catch (_) {
        cleanup();
        return compressionResult(file, false, 'encode-failed');
      }

      return new Promise(function (resolve) {
        var timeout = window.setTimeout(function () {
          if (finished) return;
          finished = true;
          cleanup();
          resolve(compressionResult(file, false, 'timeout'));
        }, Math.round(duration * 1000) + VIDEO_ENCODE_TIMEOUT_PAD_MS);

        recorder.ondataavailable = function (event) { if (event.data && event.data.size) chunks.push(event.data); };
        recorder.onerror = function () {
          if (finished) return;
          finished = true;
          window.clearTimeout(timeout);
          cleanup();
          resolve(compressionResult(file, false, 'encode-failed'));
        };
        recorder.onstop = function () {
          if (finished) return;
          finished = true;
          window.clearTimeout(timeout);
          cleanup();
          var output = chunks.length ? new Blob(chunks, { type: mimeType.split(';')[0] }) : null;
          if (!output || !output.size) return resolve(compressionResult(file, false, 'encode-failed'));
          if (output.size >= file.size) return resolve(compressionResult(file, false, 'not-smaller'));
          resolve(compressionResult(blobFile(output, file.name, mimeType), true, '', file.size, output.type || mimeType));
        };
        video.addEventListener('timeupdate', function () {
          if (!video.duration) return;
          onProgress(Math.max(0, Math.min(99, Math.round(video.currentTime / video.duration * 100))));
        });
        video.addEventListener('ended', function () {
          onProgress(100);
          try { if (recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
        });
        try {
          recorder.start(1000);
        } catch (_) {
          window.clearTimeout(timeout);
          finished = true;
          cleanup();
          return resolve(compressionResult(file, false, 'encode-failed'));
        }
        var playResult = video.play();
        if (playResult && typeof playResult.catch === 'function') {
          playResult.catch(function () {
            if (finished) return;
            // Autoplay policy can block a fresh element even from a click handler;
            // retry muted so the user still gets a compressed (silent) video instead
            // of falling back to the untouched original.
            video.muted = true;
            var retry = video.play();
            if (retry && typeof retry.catch === 'function') {
              retry.catch(function () {
                if (finished) return;
                finished = true;
                window.clearTimeout(timeout);
                cleanup();
                resolve(compressionResult(file, false, 'decode-failed'));
              });
            }
          });
        }
      });
    }).catch(function (error) {
      cleanup();
      var reason = error && error.message === 'metadata-timeout' ? 'metadata-timeout' : 'decode-failed';
      return compressionResult(file, false, reason);
    });
  }

  // ---------------------------------------------------------------------- utils
  function folderFor(input, relatedField) {
    var row = input.closest('.field-row') || (relatedField && relatedField.closest('.field-row'));
    var path;
    try { path = JSON.parse((row && row.dataset.path) || input.dataset.path || input.dataset.mediaPath || '[]'); } catch (_) { path = []; }
    return folders[path[0]] || 'Love/XiangCe';
  }

  function installStyles() {
    if (document.getElementById('mediaUploadStyles')) return;
    var style = document.createElement('style'); style.id = 'mediaUploadStyles';
    style.textContent = [
      '.media-upload-card{display:flex;flex-direction:column;gap:.55rem;margin:.6rem 0;padding:.85rem 1rem;border:1px solid var(--line,#e9e9eb);border-radius:14px;background:#fff;box-shadow:0 1px 2px rgba(41,44,52,.04)}',
      '.media-upload-card__head{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap}',
      '.media-upload-card__title{font-size:.82rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--accent,#cc785f)}',
      '.media-upload-quality{display:flex;align-items:center;gap:.7rem;flex-wrap:wrap;font-size:.85rem;color:var(--ink,#292c34)}',
      '.media-upload-quality label{display:flex;align-items:center;gap:.6rem;flex:1 1 240px;min-width:0;font-weight:600}',
      '.media-upload-quality input[type=range]{flex:1 1 auto;min-width:120px;accent-color:var(--accent,#cc785f);height:1.6rem}',
      '.media-upload-quality output{min-width:3.4rem;text-align:right;font-variant-numeric:tabular-nums;color:var(--accent-dark,#ad6049);font-weight:700}',
      '.media-folder-hint{color:#687386;font-size:.8rem}',
      '.media-upload-status{display:none;position:relative;overflow:hidden;padding:.65rem .9rem;border-radius:12px;background:var(--accent-pale,#fbf0ec);color:var(--accent-dark,#ad6049);font-size:.86rem}',
      '.media-upload-status.is-visible{display:block}',
      '.media-upload-status[data-phase]{padding-bottom:1.15rem}',
      '.media-upload-status[data-phase]::after{content:"";position:absolute;left:0;right:auto;bottom:0;height:4px;width:var(--upload-progress,0%);background:linear-gradient(90deg,var(--accent,#cc785f),var(--accent-dark,#ad6049));transition:width .2s ease}',
      '.media-upload-status.message-error{background:#fff0f0;color:#923333}',
      '.media-upload-status.message-error::after{background:#c75c5c}',
      '.media-upload-status.message-success{background:#eff7f1;color:#2f6d4f}',
      '.media-upload-status.message-success::after{background:var(--green,#4e9076)}',
      '.media-upload-preview{display:flex;align-items:flex-end;gap:.7rem;flex-wrap:wrap;margin-top:.5rem}',
      '.media-upload-thumbnail{display:block;max-width:220px;max-height:150px;object-fit:contain;border-radius:10px;background:#f4f4f5}',
      '.media-upload-preview a{font-size:.82rem;color:var(--accent-dark,#ad6049)}',
      '@media(max-width:600px){.media-upload-card{padding:.75rem}.media-upload-quality label{flex:1 1 100%}.media-upload-quality output{min-width:2.8rem}.media-upload-thumbnail{max-width:100%}}',
      '@media(prefers-reduced-motion:reduce){.media-upload-status[data-phase]::after{transition:none}}'
    ].join('');
    document.head.appendChild(style);
  }

  function uploadErrorMessage(status, code, upstreamStatus) {
    var messages = {
      400: '上传请求不完整，请重新选择文件后重试。',
      401: '管理员登录已过期，请重新登录后重试。',
      403: '上传请求来源未通过验证，请刷新管理页后重试。',
      413: '文件超过 100 MiB 上传上限。',
      415: '文件类型不受支持，请选择常见图片或视频格式。',
      502: code === 'upstream_auth'
        ? (upstreamStatus === 401
            ? '图床鉴权失败（HTTP 401）：服务端令牌无效或已过期，请维护者重新生成 Token。'
            : '图床拒绝请求（HTTP 403）：可能是 Bot 防护挑战或令牌缺少 upload 权限，已自动重试；若仍失败请联系维护者。')
        : 'ImgBed 图片服务暂时不可用，请稍后重试。',
      503: '媒体上传服务尚未配置，请联系站点维护者。'
    };
    if (status && messages[status]) return messages[status];
    if (code === 'network') return '网络中断或跨域响应被浏览器拦截，上传未完成；请检查网络后重试。';
    if (code === 'invalid-response') return '上传服务返回格式异常，文件可能未保存；请勿重复覆盖并联系维护者。';
    return '上传失败（HTTP ' + (status || '未知') + '），请稍后重试；敏感服务响应已隐藏。';
  }

  function statusHost(input) {
    var row = input.closest('.field-row') || input.parentElement;
    var card = row && row.querySelector('.media-upload-card');
    if (card) return card;
    var editor = document.getElementById('editor');
    return (editor && editor.parentNode) || document.body;
  }

  function showStatus(text, percent, failed, phase) {
    var input = liveUploadInput;
    var host = input ? statusHost(input) : (document.getElementById('editor') && document.getElementById('editor').parentNode) || document.body;
    var status = document.getElementById('mediaUploadStatus');
    if (!status) {
      status = document.createElement('div'); status.id = 'mediaUploadStatus';
      status.className = 'media-upload-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    }
    if (status.parentNode !== host) host.appendChild(status);
    status.classList.add('is-visible');
    status.textContent = text;
    status.classList.toggle('message-error', !!failed);
    status.classList.toggle('message-success', !failed && percent === 100);
    status.dataset.progress = String(Math.max(0, Math.min(100, percent || 0)));
    if (phase) status.dataset.phase = phase; else delete status.dataset.phase;
    status.style.setProperty('--upload-progress', status.dataset.progress + '%');
    status.setAttribute('aria-valuenow', status.dataset.progress);
    // Keep the shared status element unique across the mounted sections.
    document.querySelectorAll('#mediaUploadStatus').forEach(function (node) { if (node !== status) node.remove(); });
  }

  // 站内所有上传入口（正文插图、媒体字段、相册、批量上传）都走这里：
  // 浏览器能编码 WebP 就统一转 WebP，不能编码时回退 JPG；PNG 只在原图更小时保留。
  // 动图（GIF）与 SVG 直接保留原文件，避免把动画压成静态图。
  var CONVERTIBLE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/avif', 'image/tiff', 'image/x-icon', 'image/vnd.microsoft.icon'];
  var TARGET_IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];
  var ANIMATED_IMAGE_TYPES = ['image/gif'];
  var webpSupport = null;
  function detectWebpSupport() {
    if (webpSupport !== null) return Promise.resolve(webpSupport);
    return new Promise(function (resolve) {
      var canvas = document.createElement('canvas');
      canvas.width = 1; canvas.height = 1;
      if (typeof canvas.toBlob !== 'function') { webpSupport = false; resolve(false); return; }
      try {
        canvas.toBlob(function (blob) {
          webpSupport = !!blob && blob.type === 'image/webp';
          resolve(webpSupport);
        }, 'image/webp', 0.8);
      } catch (_) { webpSupport = false; resolve(false); }
    });
  }
  function imageAsWebp(file, quality) {
    quality = normalizeQuality(quality);
    return new Promise(function (resolve) {
      var type = String(file.type || '');
      if (type.indexOf('image/') !== 0) return resolve(file);
      if (type === 'image/svg+xml' || ANIMATED_IMAGE_TYPES.indexOf(type) >= 0) return resolve(file);
      if (CONVERTIBLE_IMAGE_TYPES.indexOf(type) < 0) return resolve(file);
      if (typeof createImageBitmap !== 'function') return resolve(file);
      createImageBitmap(file).then(function (bitmap) {
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) { bitmap.close(); resolve(file); return; }
        var canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        var context = canvas.getContext('2d');
        if (!context) { bitmap.close(); resolve(file); return; }
        detectWebpSupport().then(function (canWebp) {
          var target = canWebp ? 'image/webp' : 'image/jpeg';
          var extension = canWebp ? '.webp' : '.jpg';
          if (!canWebp) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height); }
          context.drawImage(bitmap, 0, 0); bitmap.close();
          canvas.toBlob(function (blob) {
            if (!blob || (blob.type && blob.type !== target)) { resolve(file); return; }
            // 原图已经是目标格式且转换后更大时保留原图，避免无谓的体积膨胀。
            if (TARGET_IMAGE_TYPES.indexOf(type) >= 0 && blob.size >= file.size) { resolve(file); return; }
            var base = file.name.substring(0, file.name.lastIndexOf('.')) || 'image';
            resolve(new File([blob], base + extension, { type: target, lastModified: Date.now() }));
          }, target, quality);
        });
      }).catch(function () { resolve(file); });
    });
  }
  var convertImage = imageAsWebp;

  // 相册宫格只显示 720px 以内的轻量预览，点开大图时才加载原图。
  // 上传时与压缩后的原图分开生成；失败返回 null，调用方回退原图地址，不阻塞发布。
  var THUMBNAIL_MAX_WIDTH = 720;
  var THUMBNAIL_MAX_HEIGHT = 1080;
  var THUMBNAIL_QUALITY = 0.72;
  function imageThumbnail(file) {
    return new Promise(function (resolve) {
      var type = String(file && file.type || '');
      if (type.indexOf('image/') !== 0 || type === 'image/svg+xml' || type === 'image/gif') return resolve(null);
      if (typeof createImageBitmap !== 'function' || typeof document.createElement !== 'function') return resolve(null);
      createImageBitmap(file).then(function (bitmap) {
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) { bitmap.close(); resolve(null); return; }
        var scale = Math.min(1, THUMBNAIL_MAX_WIDTH / bitmap.width, THUMBNAIL_MAX_HEIGHT / bitmap.height);
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        var context = canvas.getContext('2d');
        if (!context) { bitmap.close(); resolve(null); return; }
        detectWebpSupport().then(function (canWebp) {
          var target = canWebp ? 'image/webp' : 'image/jpeg';
          var extension = canWebp ? '-thumb.webp' : '-thumb.jpg';
          if (!canWebp) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height); }
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = 'high';
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
          canvas.toBlob(function (blob) {
            if (!blob || blob.size < 1 || (blob.type && blob.type !== target)) { resolve(null); return; }
            var base = String(file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
            resolve(new File([blob], base + extension, { type: target, lastModified: Date.now() }));
          }, target, THUMBNAIL_QUALITY);
        });
      }).catch(function () { resolve(null); });
    });
  }

  function updatePreview(input, url, type, relatedField) {
    var shell = input.closest('.media-picker-shell');
    var row = (shell && shell.closest('.field-row')) || input.closest('.field-row') || (relatedField && relatedField.closest('.field-row'));
    if (!row) return;
    var preview = row.querySelector('.media-upload-preview');
    if (!preview) { preview = document.createElement('div'); preview.className = 'media-upload-preview'; row.appendChild(preview); }
    preview.textContent = '';
    var link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = '打开已上传媒体';
    if (type && type.indexOf('image/') === 0) {
      var image = document.createElement('img'); image.src = url; image.alt = '已上传图片预览'; image.loading = 'lazy'; image.className = 'media-upload-thumbnail'; preview.appendChild(image);
    } else if (type && type.indexOf('video/') === 0) {
      var video = document.createElement('video'); video.src = url; video.controls = true; video.preload = 'metadata'; video.className = 'media-upload-thumbnail'; preview.appendChild(video);
    }
    preview.appendChild(link);
  }

  function markPhotoVideo(target, resultType) {
    if (!target || !target.dataset || !target.dataset.path) return;
    var path;
    try { path = JSON.parse(target.dataset.path); } catch (_) { return; }
    if (!Array.isArray(path) || path[0] !== 'photos' || path[path.length - 1] !== 'photo_url') return;
    var isVideo = String(resultType || '').indexOf('video/') === 0;
    var flagPath = JSON.stringify(path.slice(0, -1).concat(['isVideo']));
    Array.prototype.forEach.call(document.querySelectorAll('.field-row'), function (row) {
      if (row.dataset.path !== flagPath) return;
      var checkbox = row.querySelector('input[type="checkbox"]');
      if (checkbox) {
        checkbox.checked = isVideo;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  var liveUploadInput = null;

  function videoReasonText(reason) {
    var reasons = {
      unsupported: '当前浏览器不支持在本地转码，已改为上传原视频',
      'unsupported-codec': '当前浏览器不支持视频录制，已改为上传原视频',
      'invalid-duration': '无法读取视频时长，已改为上传原视频',
      'duration-limit': '视频超过 10 分钟，已改为上传原视频',
      'video-track-missing': '无法读取视频画面，已改为上传原视频',
      'metadata-timeout': '读取视频信息超时，已改为上传原视频',
      'decode-failed': '浏览器无法解码该视频，已改为上传原视频',
      'encode-failed': '本地转码失败，已改为上传原视频',
      'not-smaller': '压缩后体积没有变小，已改为上传原视频',
      'already-efficient': '原视频码率已经很省，直接上传原文件',
      timeout: '本地转码超时，已改为上传原视频'
    };
    return reasons[reason] || '已改为上传原视频';
  }

  function formatVideoDuration(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var two = function (n) { return String(n).padStart(2, '0'); };
    return (h ? two(h) + ':' : '') + two(m) + ':' + two(s);
  }

  function extractVideoMetadata(file) {
    return new Promise(function (resolve) {
      var video = document.createElement('video');
      var objectUrl = URL.createObjectURL(file);
      var settled = false;
      var duration = 0;
      var drawn = false;
      var timer = window.setTimeout(function () { finish(duration ? { duration: duration, poster: null } : null); }, 15000);
      function finish(value) {
        if (settled) return;
        settled = true; window.clearTimeout(timer);
        video.removeAttribute('src'); video.load();
        URL.revokeObjectURL(objectUrl); video.remove(); resolve(value);
      }
      function capture() {
        if (settled || drawn || !duration || !video.videoWidth || !video.videoHeight) return;
        drawn = true;
        var maxSide = Math.max(video.videoWidth, video.videoHeight);
        var scale = Math.min(1, 1280 / maxSide);
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        try {
          var context = canvas.getContext('2d');
          if (!context) { finish({ duration: duration, poster: null }); return; }
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(function (blob) {
            finish({ duration: duration, poster: blob && blob.size ? blob : null });
          }, 'image/jpeg', 0.82);
        } catch (_) { finish({ duration: duration, poster: null }); }
      }
      video.preload = 'auto'; video.muted = true; video.playsInline = true;
      video.onloadedmetadata = function () {
        // WebM 可能是 Infinity：先让浏览器扫到结尾拿到真实时长，再定位取封面。
        ensureFiniteDuration(video).then(function (seconds) {
          duration = Number(seconds);
          if (!Number.isFinite(duration) || duration <= 0) { finish(null); return; }
          try {
            // 避开开头黑场，取一个靠前但已有画面的时间点生成等比封面。
            video.currentTime = Math.min(1.2, Math.max(0.01, duration * 0.1), duration * 0.5);
          } catch (_) { if (video.readyState >= 2) capture(); }
        });
      };
      video.onseeked = capture;
      video.onloadeddata = function () { if (video.currentTime > 0) capture(); };
      video.onerror = function () { finish(null); };
      video.src = objectUrl;
    });
  }

  function isVideoFileUrl(url) {
    return /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)(?:[?#]|$)/i.test(String(url || '').trim());
  }

  /**
   * 从已上传/外部视频地址自动获取时长与首帧封面。
   * 图床允许跨域读取，但带自定义 Range 的 video 在部分浏览器会拿不到元数据，
   * 因此先取回 Blob（与本地文件的处理路径完全一致），再生成封面。
   */
  function extractVideoMetadataFromUrl(url) {
    var source = String(url || '').trim();
    if (!source) return Promise.resolve(null);
    return fetch(source, { mode: 'cors', credentials: 'omit' }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.blob();
    }).then(function (blob) {
      if (!blob.size) throw new Error('empty video');
      var type = blob.type || 'video/mp4';
      var ext = (type.split('/')[1] || 'mp4').split(';')[0] || 'mp4';
      return extractVideoMetadata(new File([blob], 'video.' + ext, { type: type }));
    }).catch(function () { return null; });
  }

  function uploadPosterBlob(blob, folder) {
    var transport = window.LGMediaTransport;
    if (!transport || typeof transport.upload !== 'function') return Promise.reject(new Error('upload unavailable'));
    var posterFile = new File([blob], 'video-cover-' + Date.now() + '.jpg', { type: 'image/jpeg' });
    return transport.upload(posterFile, folder || 'Love/QingDan', {});
  }

  /**
   * 保存前补齐时间轴视频的封面与时长：
   * 无论是后台新上传、粘贴了已有视频地址，还是旧数据漏了字段，都按视频本身自动生成。
   */
  function enrichTimelineVideos(content) {
    var rows = content && Array.isArray(content.timeline) ? content.timeline : [];
    var videos = rows.filter(function (row) { return row && row.type === 'video' && row.mediaUrl; });
    return videos.reduce(function (chain, row) {
      return chain.then(function () {
        var durationText = String(row.duration == null ? '' : row.duration).trim();
        var hasDuration = /^\d+:\d{2}/.test(durationText) || Number(durationText) > 0;
        var missingCover = !row.thumbUrl || isVideoFileUrl(row.thumbUrl);
        if (hasDuration && !missingCover) return;
        return extractVideoMetadataFromUrl(row.mediaUrl).then(function (meta) {
          if (!meta) return;
          if (!hasDuration && Number.isFinite(Number(meta.duration)) && Number(meta.duration) > 0) {
            row.duration = formatVideoDuration(meta.duration);
          }
          if (missingCover && meta.poster) {
            return uploadPosterBlob(meta.poster, 'Love/QingDan').then(function (cover) {
              if (cover && cover.url) row.thumbUrl = cover.url;
            });
          }
        }).catch(function () {});
      });
    }, Promise.resolve()).then(function () { return videos.length; });
  }

  function upload(input, file, quality, replaceTarget) {
    if (liveUpload) { showStatus('已有上传任务进行中，请稍候。', 0, true); if (input.classList.contains('media-picker')) { input.disabled = false; input.value = ''; } return; }
    if (file.size < 1 || file.size > MAX_BYTES) { showStatus('文件为空或超过 100 MiB 上传限制。', 0, true); if (input.classList.contains('media-picker')) { input.disabled = false; input.value = ''; } return; }
    var video = file.type.indexOf('video/') === 0;
    var metadataPromise = video ? extractVideoMetadata(file) : Promise.resolve(null);
    var before = file.size;
    liveUpload = true; liveUploadInput = input;
    showStatus(video ? '正在压缩视频…' : '正在压缩图片…', 0, false, 'compress');
    var prepare;
    if (video) {
      prepare = compressVideo(file, quality, {
        onProgress: function (percent) {
          showStatus('正在压缩视频 ' + percent + '%（' + Math.round(before / 1048576 * 10) / 10 + ' MB）', percent, false, 'compress');
        }
      }).then(function (result) {
        if (result.compressed) {
          showStatus('视频已压缩：' + (before / 1048576).toFixed(1) + ' MB → ' + (result.outputBytes / 1048576).toFixed(1) + ' MB，准备上传…', 100, false, 'compress');
        } else {
          showStatus(videoReasonText(result.reason) + '，准备上传…', 100, false, 'compress');
        }
        // MediaRecorder 直出的 WebM 没有 Duration，浏览器算不出总时长、进度条无法拖动。
        // 用原始文件测出的真实时长把 Duration 写回字节里，再交给上传。
        return metadataPromise.then(function (meta) {
          var seconds = meta && meta.duration;
          if (!seconds) return result;
          return patchWebmDuration(result.file, seconds).then(function (patched) {
            if (patched === result.file) return result;
            return {
              file: patched,
              compressed: result.compressed,
              reason: result.reason,
              inputBytes: result.inputBytes,
              outputBytes: patched.size,
              mimeType: patched.type || result.mimeType
            };
          });
        });
      });
    } else {
      prepare = imageAsWebp(file, quality).then(function (optimized) { return { file: optimized, compressed: optimized !== file, reason: '' }; });
    }
    prepare.then(function (prepared) {
      var optimized = prepared.file;
      var ratio = before ? Math.round(optimized.size / before * 100) : 100;
      var verb = video ? '视频' : '图片';
      var folder = folderFor(input, replaceTarget);
      function reportUpload(pct) {
        var detail = video
          ? (prepared.compressed ? '视频压缩后上传（为原始的 ' + ratio + '%）' : '视频原始文件上传')
          : (prepared.compressed ? '图片压缩后上传（为原始的 ' + ratio + '%）' : '图片保持原图上传');
        showStatus(detail + '：' + pct + '%', pct, false, 'upload');
      }
      var transport = window.LGMediaTransport;
      var uploadPromise;
      if (transport && typeof transport.upload === 'function') {
        uploadPromise = transport.upload(optimized, folder, { onProgress: reportUpload });
      } else {
        var form = new FormData(); form.append('file', optimized, optimized.name); form.append('folder', folder);
        uploadPromise = new Promise(function (resolve, reject) {
          var xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/media/upload'); xhr.withCredentials = true;
          xhr.upload.onprogress = function (event) {
            if (!event.lengthComputable) { showStatus('正在上传' + verb + '…', 0, false, 'upload'); return; }
            reportUpload(Math.round(event.loaded / event.total * 100));
          };
          xhr.onerror = function () { reject({ code: 'network', status: xhr.status || 0 }); };
          xhr.onload = function () {
            var data = {}; try { data = JSON.parse(xhr.responseText || '{}'); } catch (_) {}
            if (xhr.status < 200 || xhr.status >= 300) return reject({ code: data.code || 'http', status: xhr.status || 0, upstreamStatus: data.status });
            if (!data.data || !data.data.url) return reject({ code: 'invalid-response', status: xhr.status || 0 });
            resolve(data.data);
          };
          xhr.send(form);
        });
      }
      return uploadPromise.then(function (result) {
        // 无论走 transport 还是 XHR，都在这里统一回填地址、元数据与预览。
        var metaTask = video ? metadataPromise : Promise.resolve(null);
        return metaTask.then(function (meta) {
          if (!meta) return;
          var path = input.classList.contains('media-picker') && input.closest('.field-row');
          if (!path) return;
          var details = path.parentElement;
          var fields = details ? details.querySelectorAll('.field-row') : [];
          var parsed = [];
          try { parsed = JSON.parse(path.dataset.path || '[]'); } catch (_) {}
          if (!parsed.length || parsed[0] !== 'timeline') return;
          var prefix = JSON.stringify(parsed.slice(0, -1)).slice(0, -1);
          Array.prototype.forEach.call(fields, function (field) {
            var fieldPath = field.dataset.path || '';
            if (fieldPath.indexOf(prefix) !== 0) return;
            var target = field.querySelector('.field-input:not([type="file"])');
            if (!target) return;
            if (fieldPath.indexOf('"duration"') >= 0) {
              target.value = formatVideoDuration(meta.duration); target.dispatchEvent(new Event('input', { bubbles: true }));
            }
          });
          if (!meta.poster) return;
          var posterFile = new File([meta.poster], 'video-cover.jpg', { type: 'image/jpeg' });
          if (transport && typeof transport.upload === 'function') {
            return transport.upload(posterFile, folder, {}).then(function (cover) {
              Array.prototype.forEach.call(fields, function (field) {
                if ((field.dataset.path || '').indexOf('"thumbUrl"') < 0) return;
                var target = field.querySelector('.field-input:not([type="file"])');
                if (target) { target.value = cover.url; target.dispatchEvent(new Event('input', { bubbles: true })); }
              });
            }).catch(function () {
              showStatus('视频已上传，但封面保存失败，请重新上传封面。', 0, true, '');
            });
          }
        }).then(function () {
        if (replaceTarget && replaceTarget.dataset.visualEnhanced === 'true' && !replaceTarget.dispatchEvent(new CustomEvent('admin:insert-media', { cancelable: true, detail: result }))) {
          // The visual editor inserted the media into its current selection.
        } else if (replaceTarget && typeof replaceTarget.setRangeText === 'function') {
          var safe = String(result.url).replace(/["<>]/g, '');
          var markup = result.type && result.type.indexOf('video/') === 0 ? '<video controls src="' + safe + '"></video>' : '<img src="' + safe + '" alt="">';
          var row = replaceTarget.closest('.field-row');
          var savedRange = row && row._savedRange;
          var start = savedRange ? Math.max(0, Math.min(savedRange.start, replaceTarget.value.length)) : replaceTarget.selectionStart;
          var end = savedRange ? Math.max(start, Math.min(savedRange.end, replaceTarget.value.length)) : replaceTarget.selectionEnd;
          replaceTarget.setRangeText(markup, start, end, 'end');
          replaceTarget.focus();
          if (row) row._savedRange = { start: replaceTarget.selectionStart, end: replaceTarget.selectionEnd };
          replaceTarget.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (input.classList.contains('media-picker')) {
          var row = input.closest('.field-row');
          var target = row && row.querySelector('.field-input:not([type="file"])');
          if (target) {
            target.value = result.url;
            target.dispatchEvent(new Event('input', { bubbles: true }));
            markPhotoVideo(target, result.type || optimized.type || file.type);
          }
        }
        updatePreview(input, result.url, result.type || optimized.type || file.type, replaceTarget);
        showStatus('上传完成：' + result.name + '（' + folderFor(input, replaceTarget) + '）', 100, false, '');
        });
      });
    }).catch(function (error) {
      showStatus(uploadErrorMessage(error && error.status, error && error.code, error && error.upstreamStatus), 0, true, '');
    }).then(function () { liveUpload = false; liveUploadInput = null; if (input.classList.contains('media-picker')) { input.disabled = false; input.value = ''; } });
  }

  function buildCard(input) {
    var card = document.createElement('div'); card.className = 'media-upload-card';
    var head = document.createElement('div'); head.className = 'media-upload-card__head';
    var title = document.createElement('span'); title.className = 'media-upload-card__title'; title.textContent = '本地压缩上传';
    head.appendChild(title);
    card.appendChild(head);

    var qualityRow = document.createElement('div'); qualityRow.className = 'media-upload-quality';
    var label = document.createElement('label');
    var labelText = document.createElement('span'); labelText.textContent = '压缩率';
    var initialQuality = input.accept === 'video/*' ? DEFAULT_VIDEO_QUALITY : DEFAULT_QUALITY;
    var range = document.createElement('input'); range.type = 'range'; range.min = String(MIN_QUALITY); range.max = String(MAX_QUALITY); range.step = '0.05'; range.value = String(initialQuality);
    range.dataset.userAdjusted = '0';
    range.setAttribute('aria-label', '图片与视频压缩质量');
    var output = document.createElement('output'); output.textContent = Math.round(initialQuality * 100) + '%';
    range.addEventListener('input', function () { range.dataset.userAdjusted = '1'; output.textContent = Math.round(Number(range.value) * 100) + '%'; });
    label.appendChild(labelText); label.appendChild(range);
    qualityRow.appendChild(label); qualityRow.appendChild(output); card.appendChild(qualityRow);

    var note = document.createElement('span'); note.className = 'media-folder-hint';
    note.textContent = (input.accept === 'video/*' ? '视频默认 60%' : '图片和视频默认压缩率均为 60%') + '，数值越小文件越小，数值越大画质越好。图片统一转为 WebP（浏览器不支持时回退 JPG），动图与 SVG 保留原文件；视频保持原分辨率、帧率与音轨，在浏览器内重新编码为 MP4（浏览器不支持时回退 WebM），码率按分辨率与帧率自适应。';
    card.appendChild(note);
    return card;
  }

  function decorate(input) {
    if (input.dataset.mediaEnhanced) return;
    var fieldRow = input.closest('.field-row');
    var fieldPath = [];
    try { fieldPath = JSON.parse((fieldRow && fieldRow.dataset.path) || '[]'); } catch (_) {}
    var fieldKey = fieldPath[fieldPath.length - 1];
    // 时间轴的视频源和封面是两种不同的媒体，不能把视频文件塞进封面图片框。
    input.accept = fieldKey === 'mediaUrl' ? 'video/*' : (fieldKey === 'thumbUrl' || fieldKey === 'thumb' ? 'image/*' : 'image/*,video/*');
    input.dataset.mediaEnhanced = 'true';
    var row = input.closest('.field-row') || (input.classList.contains('media-picker-shell') ? input.parentElement : null);
    if (!row) return;
    // The body editor keeps its picker inside a hidden shell; the card belongs to
    // the visible field row so the quality control is always reachable.
    var host = row.classList.contains('media-picker-shell') ? (row.closest('.field-row') || row) : row;
    if (host.querySelector('.media-upload-card')) return;
    host.appendChild(buildCard(input));
    // 打开已有时间轴视频时也直接显示可播放预览；有独立封面时优先显示封面。
    if (fieldKey === 'mediaUrl') {
      var urlTarget = row.querySelector('.field-input:not([type="file"])');
      if (urlTarget && urlTarget.value) {
        var mediaPath = [];
        try { mediaPath = JSON.parse(row.dataset.path || '[]'); } catch (_) {}
        var coverPath = JSON.stringify(mediaPath.slice(0, -1).concat(['thumbUrl']));
        var coverRow = null;
        Array.prototype.forEach.call(document.querySelectorAll('.field-row'), function (candidate) {
          if (candidate.dataset.path === coverPath) coverRow = candidate;
        });
        var coverTarget = coverRow && coverRow.querySelector('.field-input:not([type="file"])');
        if (coverTarget && coverTarget.value) updatePreview(input, coverTarget.value, 'image/*', null);
        else updatePreview(input, urlTarget.value, 'video/mp4', null);
      }
    }
  }

  function onChange(event) {
    var input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    if (input.classList.contains('batch-upload__picker')) return; // batch upload owns its own change handler
    var file = input.files && input.files[0]; if (!file) return;
    if (!(file.type.startsWith('image/') && file.type !== 'image/svg+xml') && !file.type.startsWith('video/')) { showStatus('仅支持栅格图片和视频文件。', 0, true); return; }
    var pickerPath = [];
    try { pickerPath = JSON.parse((input.closest('.field-row') && input.closest('.field-row').dataset.path) || '[]'); } catch (_) {}
    var pickerKey = pickerPath[pickerPath.length - 1];
    if (pickerKey === 'mediaUrl' && !file.type.startsWith('video/')) { showStatus('视频地址只能上传视频文件。', 0, true); input.value = ''; return; }
    if ((pickerKey === 'thumbUrl' || pickerKey === 'thumb') && !file.type.startsWith('image/')) { showStatus('视频封面只能上传图片文件。', 0, true); input.value = ''; return; }
    event.preventDefault(); event.stopImmediatePropagation();
    var shell = input.closest('.media-picker-shell');
    var row = input.closest('.field-row');
    var host = (shell && shell.closest('.field-row')) || row || input.parentElement;
    var controls = host && host.querySelector('.media-upload-card input[type="range"]');
    var replaceTarget = input.dataset.insertIntoBody === 'true' ? row && row.querySelector('textarea.rich-editor') : null;
    if (input.classList.contains('media-picker')) input.disabled = true;
    var fileDefault = defaultQualityForFile(file);
    if (controls && controls.dataset.userAdjusted !== '1') {
      controls.value = String(fileDefault);
      var card = controls.closest('.media-upload-card');
      var output = card && card.querySelector('.media-upload-quality output');
      if (output) output.textContent = Math.round(fileDefault * 100) + '%';
    }
    upload(input, file, controls ? Number(controls.value) : fileDefault, replaceTarget);
  }

  var observer = new MutationObserver(function (records) {
    records.forEach(function (record) { record.addedNodes.forEach(function (node) {
      if (!(node instanceof Element)) return;
      if (node.matches('input[type="file"]')) decorate(node);
      node.querySelectorAll && node.querySelectorAll('input[type="file"]').forEach(decorate);
    }); });
  });
  installStyles();
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('change', onChange, true);
  document.querySelectorAll('input[type="file"]').forEach(decorate);

  window.LGMediaCompression = {
    DEFAULT_QUALITY: DEFAULT_QUALITY,
    DEFAULT_VIDEO_QUALITY: DEFAULT_VIDEO_QUALITY,
    defaultQualityForFile: defaultQualityForFile,
    videoCompressionSupport: videoCompressionSupport,
    chooseVideoMimeType: chooseVideoMimeType,
    containerOf: containerOf,
    patchWebmDuration: patchWebmDuration,
    ensureFiniteDuration: ensureFiniteDuration,
    normalizeQuality: normalizeQuality,
    videoBitrate: videoBitrate,
    compressVideo: compressVideo,
    extractVideoMetadata: extractVideoMetadata,
    extractVideoMetadataFromUrl: extractVideoMetadataFromUrl,
    enrichTimelineVideos: enrichTimelineVideos,
    formatVideoDuration: formatVideoDuration,
    imageAsWebp: imageAsWebp,
    imageThumbnail: imageThumbnail,
    convertImage: convertImage
  };
})();
