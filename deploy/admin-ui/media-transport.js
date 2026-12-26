/* 媒体上传传输层：登录态同源上传，ImgBed 上传 Token 只保留在主站 Worker Secret。
 * 图片和视频都走一次 multipart 请求，由 Worker 服务端转发到你配置的 ImgBed /upload；
 * 浏览器只接收最终文件地址，不接触图床 Token。 */
(function () {
  'use strict';

  var MAX_BYTES = 100 * 1024 * 1024;
  var BASE = '/api/media/upload';
  var VIDEO_TYPES = {
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
    ogv: 'video/ogg', avi: 'video/x-msvideo', mkv: 'video/x-matroska', '3gp': 'video/3gpp'
  };

  function videoType(file) {
    var declared = String(file && file.type || '').split(';')[0].trim().toLowerCase();
    if (declared.indexOf('video/') === 0) return declared;
    if (declared && declared !== 'application/octet-stream' && declared !== 'binary/octet-stream') return '';
    var name = String(file && file.name || '').toLowerCase();
    var dot = name.lastIndexOf('.');
    return dot >= 0 ? (VIDEO_TYPES[name.slice(dot + 1)] || '') : '';
  }

  function withDetectedType(file) {
    var type = videoType(file);
    if (!type || type === file.type) return file;
    try {
      return new File([file], file.name, { type: type, lastModified: Number(file.lastModified) || Date.now() });
    } catch (_) { return file; }
  }

  function needsChunkedUpload() {
    // The Worker accepts up to 100 MiB and handles storage-side multipart itself.
    return false;
  }

  async function digestHex(file) {
    try {
      if (!window.crypto || !window.crypto.subtle || typeof file.arrayBuffer !== 'function') return '';
      var digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      var hex = '';
      for (var i = 0; i < digest.length; i++) hex += digest[i].toString(16).padStart(2, '0');
      return hex;
    } catch (_) { return ''; }
  }

  function parseBody(text) {
    try {
      var value = JSON.parse(text || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch (_) { return {}; }
  }

  function invalidResponse(message) {
    var error = new Error(message || '图床返回内容缺少文件地址。');
    error.status = 0;
    error.code = 'invalid-response';
    return error;
  }

  function isMediaUrl(value) {
    try {
      var url = new URL(value);
      if (url.protocol === 'https:') return true;
      return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    } catch (_) { return false; }
  }

  function basicUpload(file, folder, options, sha256) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', BASE);
      xhr.withCredentials = true;
      if (sha256) xhr.setRequestHeader('X-File-SHA256', sha256);
      var form = new FormData();
      form.append('file', file, file.name);
      form.append('folder', folder || '');
      if (xhr.upload) {
        xhr.upload.onprogress = function (event) {
          if (typeof options.onProgress === 'function' && event.lengthComputable) {
            options.onProgress(Math.min(100, Math.round(event.loaded / event.total * 100)));
          }
        };
      }
      xhr.onerror = function () {
        var error = new Error('网络连接中断，请重试。');
        error.status = 0;
        error.code = 'network';
        reject(error);
      };
      xhr.onabort = function () {
        var error = new Error('上传已中断，请重试。');
        error.status = 0;
        error.code = 'network';
        reject(error);
      };
      xhr.onload = function () {
        var data = parseBody(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300) {
          var error = new Error(data.error || ('上传失败（HTTP ' + xhr.status + '）'));
          error.status = xhr.status;
          error.code = data.code || 'http';
          error.upstreamStatus = data.status;
          reject(error);
          return;
        }
        if (!data.data || !isMediaUrl(data.data.url)) { reject(invalidResponse()); return; }
        resolve(data.data);
      };
      xhr.send(form);
    });
  }

  /** 上传一个 File 并返回 { url, pathname, name, type }；失败时抛出带 status/code 的 Error。 */
  async function upload(file, folder, options) {
    options = options || {};
    if (!file || !Number(file.size)) return Promise.reject(new Error('文件为空，无法上传。'));
    if (file.size > MAX_BYTES) {
      var error = new Error('文件超过 100 MiB 上传限制，请先压缩或裁剪。');
      error.code = 'invalid-size';
      error.status = 413;
      return Promise.reject(error);
    }
    var detected = withDetectedType(file);
    var sha256 = await digestHex(detected);
    return basicUpload(detected, folder, options, sha256);
  }

  window.LGMediaTransport = {
    upload: upload,
    needsChunkedUpload: needsChunkedUpload,
    MAX_BYTES: MAX_BYTES
  };
})();
