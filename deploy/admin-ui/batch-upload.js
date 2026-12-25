/* 相册批量上传：一次选择多张照片/视频，逐个在浏览器内压缩、上传，
 * 成功后直接追加成相册条目，省去一张一张点上传的重复劳动。
 * 复用 media-upload.js 暴露的 window.LGMediaCompression 压缩实现，
 * 保证单张上传与批量上传的压缩率、目录规则完全一致。 */
(function () {
  'use strict';

  var MAX_BYTES = 100 * 1024 * 1024;
  var DEFAULT_QUALITY = (window.LGMediaCompression && window.LGMediaCompression.DEFAULT_QUALITY) || 0.6;
  var DEFAULT_VIDEO_QUALITY = (window.LGMediaCompression && window.LGMediaCompression.DEFAULT_VIDEO_QUALITY) || 0.6;
  var FOLDER = 'Love/XiangCe';
  var uploadSessions = Object.create(null);

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function todayString() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, '0');
    var day = String(now.getDate()).padStart(2, '0');
    return now.getFullYear() + '-' + month + '-' + day;
  }

  function humanSize(bytes) {
    if (!bytes) return '0 MB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  function mediaKind(file) {
    var type = String(file && file.type || '').toLowerCase();
    if (type.indexOf('image/') === 0 && type !== 'image/svg+xml') return 'image';
    if (type.indexOf('video/') === 0) return 'video';
    var name = String(file && file.name || '').toLowerCase();
    var ext = name.slice(name.lastIndexOf('.') + 1);
    if (/^(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/.test(ext)) return 'image';
    if (/^(mp4|m4v|mov|webm|ogv|avi|mkv|3gp)$/.test(ext)) return 'video';
    return '';
  }

  function compress(file, quality, onProgress) {
    var api = window.LGMediaCompression || {};
    if (mediaKind(file) === 'video' && typeof api.compressVideo === 'function') {
      return api.compressVideo(file, quality, { onProgress: onProgress }).then(function (result) {
        return result && result.file ? result.file : file;
      });
    }
    if (typeof api.imageAsWebp === 'function') {
      return api.imageAsWebp(file, quality).catch(function () { return file; });
    }
    return Promise.resolve(file);
  }

  function post(file, folder, onProgress) {
    var transport = window.LGMediaTransport;
    if (transport && typeof transport.upload === 'function') {
      return transport.upload(file, folder, { onProgress: onProgress });
    }
    return new Promise(function (resolve, reject) {
      var form = new FormData();
      form.append('file', file, file.name);
      form.append('folder', folder);
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');
      xhr.withCredentials = true;
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round(event.loaded / event.total * 100));
        }
      };
      xhr.onerror = function () { reject(new Error('网络连接中断，请重试。')); };
      xhr.onload = function () {
        var data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (_) { data = {}; }
        if (xhr.status < 200 || xhr.status >= 300) {
          var error = new Error(data.error || '上传失败（HTTP ' + xhr.status + '）');
          error.status = xhr.status;
          error.code = data.code;
          error.upstreamStatus = data.status;
          reject(error);
          return;
        }
        if (!data.data || !data.data.url) { reject(new Error('图床返回内容缺少文件地址。')); return; }
        resolve(data.data);
      };
      xhr.send(form);
    });
  }

  function createRow(name) {
    var row = el('li', 'batch-upload__row');
    var label = el('span', 'batch-upload__name', name);
    var bar = el('span', 'batch-upload__bar');
    var fill = el('span', 'batch-upload__fill');
    bar.appendChild(fill);
    var state = el('span', 'batch-upload__state', '等待中');
    row.appendChild(label); row.appendChild(bar); row.appendChild(state);
    row._fill = fill; row._state = state;
    return row;
  }

  function mount(host, options) {
    options = options || {};
    if (!host) return;
    var mountedPanel = host.querySelector('.batch-upload');
    if (mountedPanel) {
      if (typeof mountedPanel.updateAlbums === 'function') mountedPanel.updateAlbums(options.albums);
      return;
    }

    var albums = Array.isArray(options.albums) ? options.albums : [];
    var panel = el('section', 'batch-upload');
    var sessionId = String(options.sessionId || ('album:' + String(options.defaultAlbum || 'unassigned')));

    var head = el('div', 'batch-upload__head');
    head.appendChild(el('h2', null, '批量上传照片'));
    head.appendChild(el('p', 'batch-upload__hint', '一次选择多张照片或视频，会按当前压缩率逐张压缩后上传，并自动归入所选相册。图片和视频默认压缩率均为 60%；数值越小文件越小，数值越大画质越好。'));
    panel.appendChild(head);

    var controls = el('div', 'batch-upload__controls');

    var albumField = el('label', 'batch-upload__field');
    albumField.appendChild(el('span', 'batch-upload__label', '归入相册'));
    var albumValue = options.defaultAlbum ? String(options.defaultAlbum) : '';
    var albumDropdown = null;
    var albumValueHost = null;
    if (window.LGDropdown) {
      var valueHost = el('input', 'batch-upload__album-value');
      valueHost.type = 'hidden';
      valueHost.value = albumValue;
      albumValueHost = valueHost;
      albumField.appendChild(valueHost);
      albumDropdown = window.LGDropdown.create({
        value: albumValue,
        options: function () { return albumOptionList(); },
        placeholder: '（不归属任何相册）',
        ariaLabel: '归入相册',
        className: 'field-input batch-upload__album',
        onChange: function (value) { albumValue = value; valueHost.value = value; },
        optionActions: function (option) {
          if (!option.value) return [];
          return [{ label: '⋯', aria: '管理相册', onClick: function (chosen) { showAlbumMenu(chosen); } }];
        },
        footer: function (footerNode) {
          var createBtn = el('button', 'button button-small button-outline lg-dropdown__create', '+ 新建相册');
          createBtn.type = 'button';
          createBtn.addEventListener('click', function (event) { event.stopPropagation(); showCreateAlbum(footerNode); });
          var manageBtn = el('button', 'button button-small button-quiet lg-dropdown__manage', '管理相册…');
          manageBtn.type = 'button';
          manageBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            if (window.LGDropdown) window.LGDropdown.close();
            var switcher = window.LGAdminAlbums && window.LGAdminAlbums.switchToAlbums;
            if (typeof switcher === 'function') switcher();
          });
          footerNode.appendChild(createBtn);
          footerNode.appendChild(manageBtn);
        }
      });
      albumField.appendChild(albumDropdown.wrap);
    } else {
      // 兜底：LGDropdown 不可用时退回原生 select。
      var select = el('select', 'field-input batch-upload__album');
      var noneOption = el('option', null, '（不归属任何相册）');
      noneOption.value = '';
      select.appendChild(noneOption);
      albums.forEach(function (album, index) {
        var option = el('option', null, String(album.title || album.name || album.code || ('未命名相册 ' + (index + 1))));
        option.value = String(album.code || '');
        select.appendChild(option);
      });
      if (options.defaultAlbum) select.value = String(options.defaultAlbum);
      select.addEventListener('change', function () { albumValue = select.value; });
      albumField.appendChild(select);
    }
    controls.appendChild(albumField);

    function albumOptionList() {
      return [{ value: '', label: '（不归属任何相册）' }].concat(albums.map(function (album, index) {
        return { value: String(album.code || ''), label: String(album.title || album.name || album.code || ('未命名相册 ' + (index + 1))) };
      }));
    }

    function syncAlbums(next) {
      if (Array.isArray(next)) albums = next;
      if (albumDropdown) albumDropdown.refresh();
      else {
        var selectNode = albumField.querySelector('select.batch-upload__album');
        if (selectNode) {
          selectNode.textContent = '';
          albumOptionList().forEach(function (option) {
            var node = el('option', null, option.label);
            node.value = option.value;
            selectNode.appendChild(node);
          });
          selectNode.value = albumValue;
        }
      }
    }

    function showCreateAlbum(footerNode) {
      if (footerNode.querySelector('.lg-dropdown__create-form')) return;
      var form = el('div', 'lg-dropdown__create-form');
      var nameInput = el('input', 'field-input lg-dropdown__create-input');
      nameInput.type = 'text';
      nameInput.placeholder = '相册名称';
      nameInput.setAttribute('aria-label', '新相册名称');
      var dateInput = el('input', 'field-input lg-dropdown__create-input');
      dateInput.type = 'text';
      dateInput.placeholder = '日期（可选，YYYY-MM-DD）';
      dateInput.setAttribute('aria-label', '新相册日期（可选）');
      var confirmBtn = el('button', 'button button-small button-primary', '创建');
      confirmBtn.type = 'button';
      var cancelBtn = el('button', 'button button-small button-quiet', '取消');
      cancelBtn.type = 'button';
      var hint = el('span', 'lg-dropdown__create-hint', '');
      hint.setAttribute('role', 'status');
      form.appendChild(nameInput); form.appendChild(dateInput); form.appendChild(confirmBtn); form.appendChild(cancelBtn); form.appendChild(hint);
      footerNode.appendChild(form);
      nameInput.focus();

      function closeForm() { if (form.parentNode) form.parentNode.removeChild(form); }
      function submit() {
        var name = nameInput.value.trim();
        if (!name) { hint.textContent = '请先填写相册名称。'; nameInput.focus(); return; }
        var api = window.LGAdminAlbums || {};
        if (typeof api.createAlbum !== 'function') { hint.textContent = '相册管理模块尚未就绪。'; return; }
        var album = api.createAlbum({ title: name, date: dateInput.value.trim() });
        if (!album) { hint.textContent = '创建失败，请重试。'; return; }
        var created = Array.isArray(stateAlbums()) ? stateAlbums() : albums;
        syncAlbums(created);
        if (albumDropdown) albumDropdown.setValue(String(album.code || ''), true);
        albumValue = String(album.code || '');
        if (albumValueHost) albumValueHost.value = albumValue;
        closeForm();
        if (window.LGDropdown) window.LGDropdown.close();
        status.textContent = '已新建相册「' + name + '」并归入该相册。';
      }
      confirmBtn.addEventListener('click', function (event) { event.stopPropagation(); submit(); });
      cancelBtn.addEventListener('click', function (event) { event.stopPropagation(); closeForm(); });
      form.addEventListener('click', function (event) { event.stopPropagation(); });
      form.addEventListener('keydown', function (event) {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); submit(); }
        if (event.key === 'Escape') { event.preventDefault(); closeForm(); }
      });
    }

    function stateAlbums() {
      return window.LGAdminAlbums && typeof window.LGAdminAlbums.getAlbums === 'function'
        ? window.LGAdminAlbums.getAlbums() : albums;
    }

    function showAlbumMenu(option) {
      var api = window.LGAdminAlbums || {};
      var album = albums.filter(function (item) { return String(item.code || '') === option.value; })[0];
      if (!album) return;
      var photoCount = Array.isArray(api.getPhotos) ? api.getPhotos().filter(function (photo) { return String(photo.album_code || '') === option.value; }).length : 0;
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
      window.LGModal.prompt({
        title: '相册「' + option.label + '」',
        description: '选择要执行的操作。',
        fields: [{ name: 'action', label: '操作', type: 'select', options: [
          { value: 'rename', label: '重命名相册' },
          { value: 'delete', label: '删除相册' }
        ] }],
        confirmText: '继续'
      }).then(function (choice) {
        if (!choice) return;
        var finishDelete = function () {
          if (typeof api.deleteAlbum !== 'function') return;
          api.deleteAlbum(album);
          var next = stateAlbums();
          syncAlbums(next);
          if (albumValue === option.value) {
            albumValue = '';
            if (albumValueHost) albumValueHost.value = '';
            if (albumDropdown) albumDropdown.setValue('', true);
          }
        };
        if (choice.action === 'rename') {
          return window.LGModal.prompt({
            title: '重命名相册',
            fields: [{ name: 'name', label: '新的相册名称', value: String(album.title || album.name || '') }],
            confirmText: '保存',
            validate: function (values) { return String(values.name || '').trim() ? '' : '请输入相册名称。'; }
          }).then(function (values) {
            if (!values || typeof api.renameAlbum !== 'function') return;
            api.renameAlbum(album, String(values.name).trim());
            syncAlbums(stateAlbums());
          });
        }
        if (choice.action === 'delete') {
          var warn = '该相册下还有 ' + photoCount + ' 张照片，删除后这些照片会一并从内容列表移除（图床文件不会删除）。确认删除？';
          return window.LGModal.confirm({ title: '删除相册', description: warn, confirmText: '删除' }).then(function (ok) {
            if (ok) finishDelete();
          });
        }
      });
    }

    var qualityField = el('label', 'batch-upload__field');
    qualityField.appendChild(el('span', 'batch-upload__label', '压缩率'));
    var range = el('input', 'batch-upload__range');
    range.type = 'range'; range.min = '0.45'; range.max = '0.95'; range.step = '0.05'; range.value = String(DEFAULT_QUALITY);
    range.dataset.userAdjusted = '0';
    var output = el('output', 'batch-upload__output', Math.round(DEFAULT_QUALITY * 100) + '%');
    range.addEventListener('input', function () {
      range.dataset.userAdjusted = '1';
      output.textContent = Math.round(Number(range.value) * 100) + '%';
      if (typeof renderQueue === 'function') renderQueue();
    });
    qualityField.appendChild(range); qualityField.appendChild(output);
    controls.appendChild(qualityField);

    var concurrencyField = el('label', 'batch-upload__field');
    concurrencyField.appendChild(el('span', 'batch-upload__label', '并发数'));
    var concurrencyValue = '2';
    var concurrencyDropdown = window.LGDropdown && typeof window.LGDropdown.create === 'function'
      ? window.LGDropdown.create({
          value: '2', placeholder: '并发数', ariaLabel: '并发上传数', searchable: false,
          wrapClassName: 'batch-upload__dropdown',
          options: [{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }, { value: '4', label: '4' }, { value: '5', label: '5' }],
          onChange: function (value) { concurrencyValue = value || '2'; }
        })
      : null;
    if (concurrencyDropdown) {
      concurrencyField.appendChild(concurrencyDropdown.element.parentNode);
    } else {
      var concurrency = el('select', 'field-input batch-upload__concurrency');
      [1, 2, 3, 4, 5].forEach(function (value) { var option = el('option', null, String(value)); option.value = String(value); concurrency.appendChild(option); });
      concurrency.value = concurrencyValue;
      concurrency.addEventListener('change', function () { concurrencyValue = concurrency.value; });
      concurrencyField.appendChild(concurrency);
    }
    controls.appendChild(concurrencyField);

    var fileField = el('div', 'batch-upload__field batch-upload__field--files');
    fileField.appendChild(el('span', 'batch-upload__label', '选择文件'));
    var picker = el('input', 'batch-upload__picker');
    picker.type = 'file';
    picker.multiple = true;
    picker.accept = 'image/*,video/*';
    picker.setAttribute('aria-label', '选择多张照片或视频进行批量上传');
    fileField.appendChild(picker);
    controls.appendChild(fileField);

    panel.appendChild(controls);

    var actions = el('div', 'batch-upload__actions');
    var startButton = el('button', 'button button-primary', '开始批量上传');
    startButton.type = 'button';
    startButton.disabled = true;
    var retryButton = el('button', 'button button-outline', '仅重试失败项');
    retryButton.type = 'button'; retryButton.hidden = true;
    var status = el('p', 'batch-upload__status', '尚未选择文件。');
    actions.appendChild(startButton);
    actions.appendChild(retryButton);
    actions.appendChild(status);
    panel.appendChild(actions);

    var list = el('ul', 'batch-upload__list');
    panel.appendChild(list);

    var session = uploadSessions[sessionId] || (uploadSessions[sessionId] = { running: false, files: [], failedFiles: [] });
    if (!Array.isArray(session.files)) session.files = [];
    if (!Array.isArray(session.failedFiles)) session.failedFiles = [];

    function effectiveQuality(file) {
      if (range.dataset.userAdjusted === '1') return Number(range.value) || DEFAULT_QUALITY;
      var api = window.LGMediaCompression || {};
      if (typeof api.defaultQualityForFile === 'function') return api.defaultQualityForFile(file);
      return mediaKind(file) === 'video' ? DEFAULT_VIDEO_QUALITY : DEFAULT_QUALITY;
    }

    function renderQueue() {
      list.replaceChildren();
      session.files.forEach(function (file, index) {
        var row = createRow(file.name + ' · ' + humanSize(file.size));
        if (session.failedFiles.indexOf(file) >= 0) { row.classList.add('is-failed'); row._state.textContent = '上次失败，可重试'; }
        var remove = el('button', 'button button-small button-quiet batch-upload__remove', '移除');
        remove.type = 'button';
        remove.setAttribute('aria-label', '移除 ' + file.name);
        remove.dataset.queueIndex = String(index);
        row.appendChild(remove);
        list.appendChild(row);
      });
      startButton.disabled = session.running || session.files.length === 0;
      picker.disabled = session.running;
      retryButton.hidden = session.running || session.failedFiles.length === 0;
      retryButton.disabled = session.running || session.failedFiles.length === 0;
      if (session.files.length) {
        var onlyVideos = session.files.every(function (file) { return mediaKind(file) === 'video'; });
        var onlyImages = session.files.every(function (file) { return mediaKind(file) === 'image'; });
        if (range.dataset.userAdjusted !== '1' && !session.running) {
          var displayQuality = onlyVideos ? DEFAULT_VIDEO_QUALITY : DEFAULT_QUALITY;
          range.value = String(displayQuality);
          output.textContent = Math.round(displayQuality * 100) + '%';
        }
        if (range.dataset.userAdjusted === '1') status.textContent = '已选择 ' + session.files.length + ' 个文件，压缩率 ' + Math.round(Number(range.value) * 100) + '%。';
            else if (onlyVideos) status.textContent = '已选择 ' + session.files.length + ' 个视频，默认压缩率 60%。';
        else if (onlyImages) status.textContent = '已选择 ' + session.files.length + ' 个图片，默认压缩率 60%。';
            else status.textContent = '已选择 ' + session.files.length + ' 个文件，图片和视频默认压缩率均为 60%。';
      } else {
            status.textContent = '尚未选择文件。默认：图片和视频均为 60%。';
      }
    }

    function readPickerFiles() {
      session.files = Array.prototype.slice.call(picker.files || []).filter(function (file) {
        return file.size >= 1 && file.size <= MAX_BYTES && !!mediaKind(file);
      });
      session.failedFiles = [];
      renderQueue();
    }

    list.addEventListener('click', function (event) {
      var remove = event.target.closest('.batch-upload__remove');
      if (!remove || session.running) return;
      var removedFile = session.files.splice(Number(remove.dataset.queueIndex), 1)[0];
      session.failedFiles = session.failedFiles.filter(function (file) { return file !== removedFile; });
      picker.value = '';
      renderQueue();
    });
    panel.addEventListener('change', function (event) {
      if (event.target === picker) readPickerFiles();
    });
    panel.addEventListener('input', function (event) {
      if (event.target === picker) readPickerFiles();
    });
    renderQueue();
    function startUpload(onlyFailed) {
      if (session.running || !session.files.length) return;
      var candidates = onlyFailed ? session.files.filter(function (file) { return session.failedFiles.indexOf(file) >= 0; }) : session.files.slice();
      if (!candidates.length) return;
      session.running = true;
      session.failedFiles = [];
      startButton.disabled = true;
      picker.disabled = true;
      var files = candidates;
      var folder = FOLDER;
      var added = [];
      var completedTotal = 0;
      var totalFiles = session.files.length;
      var failures = [];
      var completed = 0;
      var rows = Array.prototype.slice.call(list.children);
      status.textContent = '正在上传 0 / ' + files.length + '…';

      function process(index) {
        var file = files[index];
        var row = rows[session.files.indexOf(file)];
        var kind = mediaKind(file);
        var quality = effectiveQuality(file);
        var compression = window.LGMediaCompression || {};
        // 视频：压缩的同时从原文件提取真实时长与首帧封面，上传后一并写入照片记录。
        // 之前批量上传只存了视频地址，没有封面和时长，后台/前台只能显示黑块。
        var metadataTask = kind === 'video' && typeof compression.extractVideoMetadata === 'function'
          ? compression.extractVideoMetadata(file).catch(function () { return null; })
          : Promise.resolve(null);
        if (row) row._state.textContent = '压缩中…';
        return Promise.resolve().then(function () {
          return compress(file, quality, function (percent) {
            if (row) { row._fill.style.width = percent + '%'; row._state.textContent = '压缩 ' + percent + '%'; }
          });
        }).then(function (prepared) {
          if (row) row._state.textContent = '上传中…';
          var isStillImage = mediaKind(prepared) === 'image' && typeof compression.imageThumbnail === 'function';
          var thumbTask = isStillImage
            ? compression.imageThumbnail(prepared).catch(function () { return null; })
            : Promise.resolve(null);
          return post(prepared, folder, function (percent) {
            if (row) { row._fill.style.width = percent + '%'; row._state.textContent = '上传 ' + percent + '%'; }
          }).then(function (result) {
            var isVideo = String(result.type || prepared.type || '').indexOf('video/') === 0 || kind === 'video';
            return metadataTask.then(function (metadata) {
              var coverTask = isVideo && metadata && metadata.poster
                ? post(new File([metadata.poster], 'video-cover-' + Date.now() + '-' + index + '.jpg', { type: 'image/jpeg' }), folder)
                    .then(function (poster) { return poster && poster.url ? poster.url : ''; })
                    .catch(function () { return ''; })
                : Promise.resolve('');
              return coverTask.then(function (cover) {
                var duration = isVideo && metadata && metadata.duration && typeof compression.formatVideoDuration === 'function'
                  ? compression.formatVideoDuration(metadata.duration)
                  : '';
                return thumbTask.then(function (thumbFile) {
                  if (!thumbFile || isVideo) return '';
                  return post(thumbFile, folder).then(function (thumbResult) {
                    return thumbResult && thumbResult.url ? thumbResult.url : '';
                  }).catch(function () { return ''; });
                }).then(function (thumbUrl) {
                  var item = {
                    album_code: String(albumValue || ''), photo_url: result.url,
                    photo_thumb: isVideo ? (cover || result.url) : (thumbUrl || result.url),
                    VideoCover: cover, video_cover: cover, video_duration: duration, duration: duration,
                    photo_text: '', photo_date: todayString(), photo_location: '', photo_lng: 0, photo_lat: 0,
                    isVideo: isVideo
                  };
                  added.push(item);
                  if (row) { row._fill.style.width = '100%'; row._state.textContent = '完成'; row.classList.add('is-done'); }
                });
              });
            });
          });
        }).catch(function (error) {
          var message = (error && error.message) || '上传失败';
          if (error && error.upstreamStatus) message += '（图床 ' + error.upstreamStatus + '）';
          failures.push(file.name + '：' + message);
          session.failedFiles.push(file);
          if (row) { row.classList.add('is-failed'); row._state.textContent = message; }
        }).then(function () {
          completed += 1;
          completedTotal += 1;
          status.textContent = '正在上传 ' + completedTotal + ' / ' + totalFiles + '（本次 ' + completed + ' / ' + files.length + '）…';
        });
      }

      var next = 0;
      function worker() {
        var index = next++;
        if (index >= files.length) return Promise.resolve();
        return process(index).then(worker);
      }
      var workerCount = Math.min(Number(concurrencyValue) || 2, files.length);
      Promise.all(Array.from({ length: workerCount }, worker)).then(function () {
        session.running = false;
        picker.disabled = false;
        picker.value = '';
        startButton.disabled = true;
        session.files = session.failedFiles.slice();
        var successCount = added.length;
        if (added.length && typeof options.setDirty === 'function') options.setDirty(true);
        if (added.length && typeof options.onAdded === 'function') options.onAdded(added);
        renderQueue();
        var summary = '已加入 ' + successCount + ' 张照片，别忘了点右上角「保存更改」，否则刷新后会丢失。';
        if (failures.length) summary += ' 失败 ' + failures.length + ' 个：' + failures.join('；');
        status.textContent = summary;
      }, function (error) {
        session.running = false;
        picker.disabled = false;
        status.textContent = '批量上传异常：' + ((error && error.message) || '未知错误');
      });
    }
    startButton.addEventListener('click', function () { startUpload(false); });
    retryButton.addEventListener('click', function () { startUpload(true); });

    panel.updateAlbums = function (next) {
      syncAlbums(next);
      var selectedExists = albums.some(function (album) { return String(album.code || '') === String(albumValue || ''); });
      if (albumValue && !selectedExists) {
        albumValue = '';
        if (albumValueHost) albumValueHost.value = '';
        if (albumDropdown) albumDropdown.setValue('', true);
        else {
          var selectNode = albumField.querySelector('select.batch-upload__album');
          if (selectNode) selectNode.value = '';
        }
      }
    };
    host.appendChild(panel);
  }

  window.LGBatchUpload = { mount: mount, todayString: todayString };
})();
