/* 相册详情管理：在「相册」栏目的编辑器上方提供按相册分组的照片墙，
 * 支持展开相册查看 120×120 缩略图、添加照片、批量删除、设为封面、移动照片。
 * 与批量上传共用 window.LGAdminAlbums 暴露的 state 接口，压缩复用 LGMediaCompression。 */
(function () {
  'use strict';

  var PAGE_SIZE = 8;

  var FOLDER = 'Love/XiangCe';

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

  function albumCode(album) { return String((album && album.code) || ''); }
  function albumTitle(album) { return String((album && (album.title || album.name)) || ''); }
  // 作者字段兼容三种历史写法：字符串、{name,avatar} 对象、以及没写（返回空串让输入框留白）。
  function albumAuthor(album) {
    var raw = album && album.author;
    if (raw && typeof raw === 'object') return String(raw.name || '');
    return String(raw || '');
  }

  function locationText(album) {
    if (!album || typeof album !== 'object') return '未设置位置';
    var bits = [];
    var place = String(album.location || album.city || '');
    if (place) bits.push(place);
    var pair = album.coords;
    var lng = pair && Number(pair[0]), lat = pair && Number(pair[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) bits.push('经度 ' + lng.toFixed(6) + '，纬度 ' + lat.toFixed(6));
    return bits.length ? bits.join(' · ') : '未设置位置';
  }
  function setAlbumLocation(album, result) {
    if (!album || typeof album !== 'object') return;
    album.coords = [Number(result.lng), Number(result.lat)];
    album.city = String(result.city || result.address || result.name || '');
    album.location = String(result.name || result.address || '');
  }

  /* 兼容旧数据：精确 code → 相册标题/名称 → 数字字符串当 1-based 序号。 */
  function matchesAlbum(photo, album, index, albums) {
    if (!photo || typeof photo !== 'object') return false;
    var raw = String(photo.album_code == null ? '' : photo.album_code).trim();
    if (!raw) return false;
    var code = albumCode(album);
    if (code && raw === code) return true;
    var title = albumTitle(album);
    if (title && raw === title) return true;
    if (/^\d+$/.test(raw) && Number(raw) - 1 === index) {
      var exact = albums.filter(function (item) { return albumCode(item) === raw; });
      if (!exact.length) return true;
    }
    return false;
  }

  function photosForAlbum(album, index, albums, photos) {
    return photos.filter(function (photo) { return matchesAlbum(photo, album, index, albums); });
  }

  function nextPhotoId(photos) {
    var max = 0;
    photos.forEach(function (photo) {
      var id = Number(photo && photo.id);
      if (Number.isFinite(id) && id > max) max = id;
    });
    return max + 1;
  }

  var VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
  var IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
  function cleanPath(value) { return String(value || '').trim().split(/[?#]/)[0]; }
  function isVideoUrl(value) { return VIDEO_EXT.test(cleanPath(value)); }
  function isImageUrl(value) { return IMAGE_EXT.test(cleanPath(value)); }
  function isVideoPhoto(photo) {
    var flag = photo && (photo.isVideo ?? photo.is_video ?? photo.photo_type ?? photo.type);
    return flag === true || flag === 1 || flag === '1' || String(flag).toLowerCase() === 'video'
      || isVideoUrl(photo && (photo.photo_url || photo.video_url || photo.url || photo.photo_thumb));
  }
  function videoSource(photo) {
    if (!photo) return '';
    return photo.photo_url || photo.video_url || photo.url || (isVideoUrl(photo.photo_thumb) ? photo.photo_thumb : '');
  }
  function coverSource(photo) {
    if (!photo) return '';
    var candidates = [photo.VideoCover, photo.video_cover, photo.thumbUrl, photo.thumb, photo.photo_thumb];
    var still = candidates.find(function (url) { return url && isImageUrl(url); });
    if (still) return still;
    return candidates.find(function (url) { return url && !isVideoUrl(url); }) || '';
  }
  function fileIsVideo(file) {
    var type = String(file && file.type || '').toLowerCase();
    return type.indexOf('video/') === 0 || isVideoUrl(file && file.name);
  }
  function videoDuration(photo) {
    var raw = photo && (photo.video_duration ?? photo.duration ?? photo.photo_duration);
    if (raw == null || raw === '') return '';
    var seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      var api = window.LGMediaCompression || {};
      return typeof api.formatVideoDuration === 'function' ? api.formatVideoDuration(seconds) : String(raw);
    }
    return String(raw).trim();
  }

  function compress(file, quality) {
    var api = window.LGMediaCompression || {};
    if (fileIsVideo(file) && typeof api.compressVideo === 'function') {
      return api.compressVideo(file, quality, {}).then(function (result) {
        return result && result.file ? result.file : file;
      });
    }
    if (typeof api.imageAsWebp === 'function') return api.imageAsWebp(file, quality).catch(function () { return file; });
    return Promise.resolve(file);
  }

  function upload(file, folder) {
    var transport = window.LGMediaTransport;
    if (transport && typeof transport.upload === 'function') return transport.upload(file, folder);
    return new Promise(function (resolve, reject) {
      var form = new FormData();
      form.append('file', file, file.name);
      form.append('folder', folder);
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');
      xhr.withCredentials = true;
      xhr.onerror = function () { reject(new Error('网络连接中断，请重试。')); };
      xhr.onload = function () {
        var data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (_) { data = {}; }
        if (xhr.status < 200 || xhr.status >= 300) { reject(new Error(data.error || '上传失败（HTTP ' + xhr.status + '）')); return; }
        if (!data.data || !data.data.url) { reject(new Error('图床返回内容缺少文件地址。')); return; }
        resolve(data.data);
      };
      xhr.send(form);
    });
  }

  function mount(host, options) {
    options = options || {};
    if (!host || host.querySelector('.album-manager')) return;
    var api = window.LGAdminAlbums || {};
    var banner = el('div', 'album-manager');
    var head = el('div', 'album-manager__head');
    head.appendChild(el('h2', null, '相册照片管理'));
    head.appendChild(el('p', 'album-manager__hint', '点击相册展开照片墙；照片只从内容列表移除，不会删除图床上的文件。'));
    var newAlbum = el('button', 'button button-primary album-manager__new', '＋ 新建相册');
    newAlbum.type = 'button';
    newAlbum.addEventListener('click', function () {
      if (!window.LGModal || typeof api.createAlbum !== 'function') return;
      window.LGModal.prompt({
        title: '新建相册', description: '填写相册名称、拍摄日期，可选填位置关键词（用高德搜索确认坐标）。作者会自动取当前登录账号。',
        fields: [{ name: 'title', label: '相册名称', placeholder: '例如：春日旅行' },
                 { name: 'date', label: '拍摄日期', type: 'date', placeholder: 'YYYY-MM-DD（可留空）' },
                 { name: 'location', label: '位置关键词（可选）', placeholder: '例如：大理市洱海公园' }],
        confirmText: '创建相册',
        validate: function (values) { return String(values.title || '').trim() ? '' : '请先填写相册名称。'; }
      }).then(function (values) {
        if (!values) return;
        var album = api.createAlbum({ title: String(values.title).trim(), date: String(values.date || '').trim() });
        if (!album) { setStatus(null, '创建失败，请重试。'); rerender(); return; }
        var keyword = String(values.location || '').trim();
        var located = keyword.length >= 2 ? searchPlaceAndSet(keyword, album, null) : Promise.resolve(false);
        return located.then(function () {
          setStatus(null, '已新建相册「' + (album.title || '') + '」，记得保存更改。');
          rerender();
        });
      }).catch(function (error) {
        setStatus(null, '位置搜索失败：' + ((error && error.message) || '未知错误'));
        rerender();
      });
    });
    head.appendChild(newAlbum);
    banner.appendChild(head);

    var pager = el('div', 'album-manager__pager');
    pager.setAttribute('aria-label', '相册分页');
    banner.appendChild(pager);

    var list = el('div', 'album-manager__list');
    banner.appendChild(list);
    var allView = el('section', 'album-manager__all');
    var allHead = el('div', 'album-manager__all-head');
    allHead.appendChild(el('h3', null, '全部照片'));
    var filterHost = el('div', 'album-manager__filter');
    var filterOptionsData = [{ value: '', label: '所有相册' }];
    var filterDropdown = window.LGDropdown && window.LGDropdown.create({
      value: '', placeholder: '所有相册', ariaLabel: '按相册筛选照片', searchable: true,
      options: function () { return filterOptionsData; },
      onChange: function () { renderAllPhotos(albums(), photos()); }
    });
    if (filterDropdown) filterHost.appendChild(filterDropdown.element.parentNode);
    else {
      var nativeFilter = el('select', 'album-manager__filter-select');
      nativeFilter.setAttribute('aria-label', '按相册筛选照片');
      filterHost.appendChild(nativeFilter);
    }
    var searchWrap = el('div', 'album-manager__search-wrap');
    var search = el('input', 'album-manager__search');
    search.type = 'search';
    search.placeholder = '搜索照片说明或日期（例如 2026-12-06）';
    search.setAttribute('aria-label', search.placeholder);
    var clearSearch = el('button', 'album-manager__search-clear', '×');
    clearSearch.type = 'button';
    clearSearch.setAttribute('aria-label', '清空照片搜索');
    clearSearch.hidden = true;
    searchWrap.appendChild(search); searchWrap.appendChild(clearSearch);
    allHead.appendChild(filterHost);
    allHead.appendChild(searchWrap);
    allView.appendChild(allHead);
    var allToolbar = el('div', 'album-manager__toolbar');
    var allDelete = el('button', 'button button-small button-remove', '批量删除');
    allDelete.type = 'button';
    var allMove = el('button', 'button button-small button-outline', '移入相册');
    allMove.type = 'button';
    var allCover = el('button', 'button button-small button-outline', '设为封面');
    allCover.type = 'button';
    allToolbar.appendChild(allDelete);
    allToolbar.appendChild(allMove);
    allToolbar.appendChild(allCover);
    allView.appendChild(allToolbar);
    var allStatus = el('p', 'album-manager__status', '');
    allStatus.setAttribute('role', 'status');
    allView.appendChild(allStatus);
    var allGrid = el('div', 'album-manager__grid');
    allView.appendChild(allGrid);
    banner.appendChild(allView);
    host.appendChild(banner);

    function albums() { return typeof api.getAlbums === 'function' ? api.getAlbums() : (options.albums || []); }
    function photos() { return typeof api.getPhotos === 'function' ? api.getPhotos() : (options.photos || []); }
    function dirty() { if (typeof options.setDirty === 'function') options.setDirty(true); }
    // 就地重绘：不再触发 app.js 的整节重建，避免「设为封面后跳回顶部、筛选重置为所有相册」。
    function rerender() { render(); }
    var uploadHosts = Object.create(null);
    var searchTimer = null;
    var page = 0;

    if (!filterDropdown) nativeFilter.addEventListener('change', function () { renderAllPhotos(albums(), photos()); });
    search.addEventListener('input', function () {
      clearSearch.hidden = !search.value;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { renderAllPhotos(albums(), photos()); }, 200);
    });
    clearSearch.addEventListener('click', function () {
      search.value = ''; clearSearch.hidden = true; window.clearTimeout(searchTimer); renderAllPhotos(albums(), photos()); search.focus();
    });
    allDelete.addEventListener('click', function () { batchDeleteAll(); });
    allMove.addEventListener('click', function () { moveAllSelected(); });
    allCover.addEventListener('click', function () { setCoverAll(); });

    function renderPager(total, totalPages) {
      pager.replaceChildren();
      var info = el('span', 'album-manager__pager-info', '共 ' + total + ' 个相册 · 第 ' + (page + 1) + ' / ' + totalPages + ' 页 · 每页 ' + PAGE_SIZE + ' 个');
      pager.appendChild(info);
      if (totalPages <= 1) return;
      var nav = el('div', 'album-manager__pager-nav');
      [['« 首页', 0], ['‹ 上一页', Math.max(0, page - 1)], ['下一页 ›', Math.min(totalPages - 1, page + 1)], ['末页 »', totalPages - 1]].forEach(function (entry) {
        var target = entry[1];
        var button = options.makeButton
          ? options.makeButton(entry[0], 'button button-small button-outline', function () { page = target; render(); })
          : el('button', 'button button-small button-outline', entry[0]);
        if (!options.makeButton) button.addEventListener('click', function () { page = target; render(); });
        button.disabled = target === page;
        nav.appendChild(button);
      });
      pager.appendChild(nav);
    }

    function render() {
      var allAlbums = albums();
      var allPhotos = photos();
      renderAllPhotos(allAlbums, allPhotos);
      var existingCards = Object.create(null);
      Array.prototype.forEach.call(list.querySelectorAll('.album-manager__album[data-album-code]'), function (card) {
        existingCards[card.dataset.albumCode] = card;
      });
      if (page > Math.max(0, Math.ceil(allAlbums.length / PAGE_SIZE) - 1)) page = Math.max(0, Math.ceil(allAlbums.length / PAGE_SIZE) - 1);
      renderPager(allAlbums.length, Math.max(1, Math.ceil(allAlbums.length / PAGE_SIZE)));
      if (!allAlbums.length) {
        list.replaceChildren();
        var empty = el('p', 'album-manager__empty', '还没有相册，请先在下方编辑器创建相册。');
        list.appendChild(empty);
        return;
      }
      allAlbums.forEach(function (album, index) {
        var albumPhotos = photosForAlbum(album, index, allAlbums, allPhotos);
        var code = albumCode(album) || ('index:' + index);
        var details = existingCards[code] || el('details', 'album-manager__album');
        details.hidden = !(index >= page * PAGE_SIZE && index < (page + 1) * PAGE_SIZE);
        var isNewCard = !details.parentNode;
        if (isNewCard) {
          details.dataset.albumCode = code;
          // 相册卡片默认全部收起，避免多相册时占满屏幕。
          details.open = false;
        }
        var summary = details.querySelector('.album-manager__album-head') || el('summary', 'album-manager__album-head');
        summary.replaceChildren();
        var name = el('span', 'album-manager__album-name', albumTitle(album) || ('未命名相册 ' + (index + 1)));
        var count = el('span', 'count-pill', String(albumPhotos.length) + ' 张');
        summary.appendChild(name);
        var place = el('span', 'album-manager__album-place', locationText(album));
        summary.appendChild(place);
        summary.appendChild(count);
        if (!summary.parentNode) details.appendChild(summary);

        var body = details.querySelector('.album-manager__album-body') || el('div', 'album-manager__album-body');
        var uploadHost = uploadHosts[code];
        if (window.LGBatchUpload && !uploadHost) {
          uploadHost = el('div', 'album-manager__upload');
          uploadHosts[code] = uploadHost;
          window.LGBatchUpload.mount(uploadHost, {
            albums: allAlbums,
            defaultAlbum: albumCode(album),
            sessionId: 'album:' + albumCode(album),
            setDirty: options.setDirty,
            onAdded: function (rows) {
              var all = photos();
              var id = nextPhotoId(all);
              rows.forEach(function (row) { row.id = id++; all.push(row); });
              dirty();
              render();
            }
          });
        } else if (window.LGBatchUpload && uploadHost) {
          window.LGBatchUpload.mount(uploadHost, { albums: allAlbums });
        }
        if (uploadHost) body.appendChild(uploadHost);
        body.querySelectorAll(':scope > :not(.album-manager__upload)').forEach(function (node) { node.remove(); });
        var toolbar = el('div', 'album-manager__toolbar');
        var addButton = options.makeButton
          ? options.makeButton('+ 添加照片', 'button button-small button-primary', function () { openPicker(album, details); })
          : el('button', 'button button-small button-primary', '+ 添加照片');
        if (!options.makeButton) addButton.addEventListener('click', function () { openPicker(album, details); });
        var deleteSelected = options.makeButton
          ? options.makeButton('批量删除', 'button button-small button-remove', function () { batchDelete(album, details); })
          : el('button', 'button button-small button-remove', '批量删除');
        if (!options.makeButton) deleteSelected.addEventListener('click', function () { batchDelete(album, details); });
        var coverButton = options.makeButton
          ? options.makeButton('设为封面', 'button button-small button-outline', function () { setCover(album, details); })
          : el('button', 'button button-small button-outline', '设为封面');
        if (!options.makeButton) coverButton.addEventListener('click', function () { setCover(album, details); });
        var editButton = options.makeButton
          ? options.makeButton('编辑相册', 'button button-small button-outline', function () { openAlbumEdit(album, status); })
          : el('button', 'button button-small button-outline', '编辑相册');
        if (!options.makeButton) editButton.addEventListener('click', function () { openAlbumEdit(album, status); });
        var moveButton = options.makeButton
          ? options.makeButton('移入其他相册', 'button button-small button-outline', function () { moveSelected(album, details); })
          : el('button', 'button button-small button-outline', '移入其他相册');
        if (!options.makeButton) moveButton.addEventListener('click', function () { moveSelected(album, details); });
        var locationButton = options.makeButton
          ? options.makeButton('搜索位置', 'button button-small button-outline', function () { openAlbumLocation(album, status); })
          : el('button', 'button button-small button-outline', '搜索位置');
        if (!options.makeButton) locationButton.addEventListener('click', function () { openAlbumLocation(album, status); });
        var renameButton = options.makeButton
          ? options.makeButton('重命名相册', 'button button-small button-outline', function () { openAlbumRename(album); })
          : el('button', 'button button-small button-outline', '重命名相册');
        if (!options.makeButton) renameButton.addEventListener('click', function () { openAlbumRename(album); });
        var deleteButton = options.makeButton
          ? options.makeButton('删除相册', 'button button-small button-remove', function () { deleteAlbumWithConfirm(album); })
          : el('button', 'button button-small button-remove', '删除相册');
        if (!options.makeButton) deleteButton.addEventListener('click', function () { deleteAlbumWithConfirm(album); });
        toolbar.appendChild(addButton);
        toolbar.appendChild(deleteSelected);
        toolbar.appendChild(coverButton);
        toolbar.appendChild(editButton);
        toolbar.appendChild(moveButton);
        toolbar.appendChild(locationButton);
        toolbar.appendChild(renameButton);
        toolbar.appendChild(deleteButton);
        body.appendChild(toolbar);

        var status = el('p', 'album-manager__status', '');
        status.setAttribute('role', 'status');
        body.appendChild(status);

        if (!albumPhotos.length) {
          body.appendChild(el('p', 'album-manager__empty', '这个相册还没有照片，点右上角添加'));
        } else {
          var grid = el('div', 'album-manager__grid');
          albumPhotos.forEach(function (photo, photoIndex) {
            grid.appendChild(tile(photo, photoIndex, album, status));
          });
          body.appendChild(grid);
        }
        details.appendChild(body);
        list.appendChild(details);
        delete existingCards[code];
      });
      Object.keys(existingCards).forEach(function (code) { existingCards[code].remove(); });
    }

    function renderAllPhotos(allAlbums, allPhotos) {
      var current = filterDropdown ? filterDropdown.getValue() : nativeFilter.value;
      var filterOptions = [{ value: '', label: '所有相册' }];
      allAlbums.forEach(function (album, index) {
        var photoCount = photosForAlbum(album, index, allAlbums, allPhotos).length;
        filterOptions.push({ value: String(index), label: (albumTitle(album) || ('未命名相册 ' + (index + 1))) + (photoCount ? '' : '（0 张）') });
      });
      if (filterDropdown) {
        filterOptionsData = filterOptions;
        filterDropdown.refresh();
        filterDropdown.setValue(current, true);
        if (!filterOptions.some(function (option) { return option.value === current; })) filterDropdown.setValue('', true);
      } else {
        nativeFilter.replaceChildren();
        filterOptions.forEach(function (item) { var option = el('option', null, item.label); option.value = item.value; nativeFilter.appendChild(option); });
        nativeFilter.value = current;
        if (nativeFilter.value !== current) nativeFilter.value = '';
      }
      var selectedFilter = filterDropdown ? filterDropdown.getValue() : nativeFilter.value;
      var query = search.value.trim().toLocaleLowerCase();
      allGrid.replaceChildren();
      var count = 0;
      allPhotos.forEach(function (photo, index) {
        var owner = allAlbums.findIndex(function (album, albumIndex) {
          return matchesAlbum(photo, album, albumIndex, allAlbums);
        });
        if (selectedFilter !== '' && owner !== Number(selectedFilter)) return;
        var haystack = [photo.photo_text, photo.photo_date, photo.photo_location].join(' ').toLocaleLowerCase();
        if (query && haystack.indexOf(query) < 0) return;
        allGrid.appendChild(tile(photo, index, null, allStatus));
        count += 1;
      });
      allDelete.disabled = !count;
      allMove.disabled = !count;
      allCover.disabled = !count;
      allView.setAttribute('data-visible-count', String(count));
      if (!count) allGrid.appendChild(el('p', 'album-manager__empty', allPhotos.length ? '没有符合条件的照片。' : '还没有照片。'));
    }

    function selectedAllPhotos() {
      var selected = [];
      Array.prototype.forEach.call(allGrid.querySelectorAll('.album-manager__tile-check:checked'), function (box) {
        var photo = photos()[Number(box.dataset.index)];
        if (photo) selected.push(photo);
      });
      return selected;
    }

    async function batchDeleteAll() {
      var chosen = selectedAllPhotos();
      if (!chosen.length) { allStatus.textContent = '请先勾选要删除的照片。'; return; }
      if (!await window.LGModal.confirm('从内容列表移除选中的 ' + chosen.length + ' 张照片？图床上的文件不会删除。')) return;
      var all = photos();
      chosen.forEach(function (photo) { var at = all.indexOf(photo); if (at >= 0) all.splice(at, 1); });
      dirty(); rerender();
    }

    function moveAllSelected() {
      var chosen = selectedAllPhotos();
      if (!chosen.length) { allStatus.textContent = '请先勾选要移动的照片。'; return; }
      var allAlbums = albums();
      var menu = allAlbums.map(function (item, index) { return (index + 1) + '. ' + (albumTitle(item) || ('未命名相册 ' + (index + 1))); }).join('\n');
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
      window.LGModal.prompt({
        title: '移动照片',
        description: '选择要把选中的照片移入哪个相册。',
        fields: [{
          name: 'album', label: '目标相册', type: 'select',
          options: allAlbums.map(function (item, index) {
            return { value: String(index), label: (index + 1) + '. ' + (albumTitle(item) || ('未命名相册 ' + (index + 1))) };
          })
        }],
        confirmText: '移动'
      }).then(function (values) {
        if (!values) return;
        var target = allAlbums[Number(values.album)];
        if (!target) { allStatus.textContent = '无效的相册序号。'; return; }
        chosen.forEach(function (photo) { photo.album_code = albumCode(target); });
        dirty(); rerender();
      });
    }

    function setCoverAll() {
      var chosen = selectedAllPhotos();
      if (!chosen.length) { allStatus.textContent = '请先勾选一张照片作为封面。'; return; }
      var allAlbums = albums();
      var first = chosen[0];
      var ownerIndex = allAlbums.findIndex(function (album, index) { return matchesAlbum(first, album, index, allAlbums); });
      var owner = allAlbums[ownerIndex];
      if (!owner) { allStatus.textContent = '所选照片没有有效相册归属。'; return; }
      var cover = coverSource(first) || (!isVideoPhoto(first) ? String(first.photo_thumb || first.photo_url || '') : '');
      if (!cover) { allStatus.textContent = '这段视频还没有可用封面，请等自动封面生成后再试。'; return; }
      owner.cover = cover;
      dirty(); rerender();
      allStatus.textContent = '已把该照片设为「' + (albumTitle(owner) || '未命名相册') + '」的封面，记得点击「保存到线上」生效。';
    }

    function tile(photo, photoIndex, album, status) {
      var node = el('div', 'album-manager__tile');
      var checkbox = el('input', 'album-manager__tile-check');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', '选择第 ' + (photoIndex + 1) + ' 张照片');
      checkbox.dataset.index = String(photoIndex);
      node.appendChild(checkbox);

      var video = isVideoPhoto(photo);
      var videoUrl = videoSource(photo);
      var coverUrl = coverSource(photo);
      var thumbUrl = coverUrl || (video ? videoUrl : String(photo.photo_thumb || photo.photo_url || ''));
      var visual = el('div', 'album-manager__tile-visual');
      if (thumbUrl) {
        if (video && !coverUrl && videoUrl) {
          var preview = el('video');
          preview.src = videoUrl + '#t=0.1';
          preview.muted = true;
          preview.loop = false;
          preview.playsInline = true;
          preview.preload = 'auto';
          // 没有已保存封面的旧视频：先显示默认封面，解码出首帧后立刻替换，绝不能留一块黑底。
          preview.poster = '/Style/img/video-poster-fallback.webp';
          preview.setAttribute('muted', '');
          preview.setAttribute('playsinline', '');
          var markReady = function () {
            preview.removeAttribute('poster');
            preview.classList.add('is-ready');
          };
          preview.addEventListener('loadedmetadata', function () {
            try {
              var duration = Number(preview.duration);
              preview.currentTime = Number.isFinite(duration) && duration > 0 ? Math.min(0.1, duration / 2) : 0.1;
            } catch (_) { /* ignore */ }
          });
          preview.addEventListener('seeked', markReady);
          preview.addEventListener('loadeddata', function () { if (preview.currentTime > 0) markReady(); });
          preview.addEventListener('error', function () {
            preview.style.display = 'none';
            if (!visual.querySelector('.album-manager__tile-placeholder')) {
              visual.appendChild(el('span', 'album-manager__tile-placeholder', '▶'));
            }
          });
          visual.appendChild(preview);
        } else {
          var image = el('img');
          image.src = thumbUrl;
          image.alt = String(photo.photo_text || ('照片 ' + (photoIndex + 1)));
          // 后台相册页在 WebView 里滚动很快，lazy 解码跟不上会出现整屏空白，改为立即解码。
          image.loading = 'eager';
          image.decoding = 'async';
          visual.appendChild(image);
        }
      } else {
        visual.appendChild(el('span', 'album-manager__tile-placeholder', '▧'));
      }
      if (video) visual.appendChild(el('span', 'album-manager__video-badge', '▶ 视频' + (videoDuration(photo) ? ' · ' + videoDuration(photo) : '')));
      node.appendChild(visual);

      var meta = el('div', 'album-manager__tile-meta');
      meta.appendChild(el('span', 'album-manager__tile-index', '#' + (photoIndex + 1)));
      meta.appendChild(el('span', 'album-manager__tile-date', String(photo.photo_date || '')));
      node.appendChild(meta);

      var actions = el('div', 'album-manager__tile-actions');
      var editBtn = el('button', 'button button-small button-outline', '编辑');
      editBtn.type = 'button';
      editBtn.addEventListener('click', function (event) {
        event.preventDefault();
        if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
        window.LGModal.prompt({
          title: '编辑照片',
          description: '为这张照片填写说明与拍摄日期。',
          fields: [
            { name: 'text', label: '照片说明', value: String(photo.photo_text || '') },
            { name: 'date', label: '拍摄日期（YYYY-MM-DD）', value: String(photo.photo_date || '') }
          ],
          confirmText: '保存',
          validate: function (values) {
            if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(values.date).trim())) return '拍摄日期请填写 YYYY-MM-DD 格式。';
            return '';
          }
        }).then(function (values) {
          if (!values) return;
          photo.photo_text = String(values.text || '').trim();
          photo.photo_date = String(values.date || '').trim();
          dirty();
          rerender();
        });
      });
      var deleteBtn = el('button', 'button button-small button-remove', '删除');
      deleteBtn.type = 'button';
      deleteBtn.addEventListener('click', async function (event) {
        event.preventDefault();
        if (!await window.LGModal.confirm('从内容列表移除这张照片？图床上的文件不会删除。')) return;
        var all = photos();
        var at = all.indexOf(photo);
        if (at >= 0) all.splice(at, 1);
        dirty();
        rerender();
      });
      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);
      node.appendChild(actions);
      return node;
    }

    function selectedPhotos(details) {
      var boxes = details.querySelectorAll('.album-manager__tile-check:checked');
      var all = photosForOpenAlbum(details);
      var chosen = [];
      Array.prototype.forEach.call(boxes, function (box) {
        var photo = all[Number(box.dataset.index)];
        if (photo) chosen.push(photo);
      });
      return chosen;
    }

    /* 通过 details 在列表中的位置找回其相册和照片集合。 */
    function photosForOpenAlbum(details) {
      var allAlbums = albums();
      var index = Array.prototype.indexOf.call(list.children, details);
      var album = allAlbums[index];
      if (!album) return [];
      return photosForAlbum(album, index, allAlbums, photos());
    }

    async function batchDelete(album, details) {
      var chosen = selectedPhotos(details);
      if (!chosen.length) { setStatus(details, '请先勾选要删除的照片。'); return; }
      if (!await window.LGModal.confirm('从内容列表移除选中的 ' + chosen.length + ' 张照片？图床上的文件不会删除。')) return;
      var all = photos();
      chosen.forEach(function (photo) {
        var at = all.indexOf(photo);
        if (at >= 0) all.splice(at, 1);
      });
      dirty();
      rerender();
    }

    function setCover(album, details) {
      var chosen = selectedPhotos(details);
      if (!chosen.length) { setStatus(details, '请先勾选一张照片作为封面。'); return; }
      var first = chosen[0];
      album.cover = coverSource(first) || (!isVideoPhoto(first) ? String(first.photo_thumb || first.photo_url || '') : '');
      if (!album.cover && isVideoPhoto(first)) {
        setStatus(details, '视频需要单独填写图片封面后才能作为相册封面。');
        return;
      }
      dirty();
      rerender();
      setStatus(details, '已把第 ' + (photosForAlbum(album, albums().indexOf(album), albums(), photos())
        .indexOf(chosen[0]) + 1) + ' 张照片设为相册封面，记得点击「保存到线上」生效。');
    }

    /* 高德关键词搜索 → 弹窗选点 → 写入相册坐标；新建/编辑/单独设置位置共用。 */
    function searchPlaceAndSet(keyword, album, status) {
      if (status) status.textContent = '正在搜索高德地图…';
      return fetch('/api/admin/place-search?q=' + encodeURIComponent(keyword), { credentials: 'same-origin', headers: {} })
        .then(function (response) { return response.json().then(function (data) {
          if (!response.ok) throw new Error((data && (data.error || data.message)) || '搜索失败（HTTP ' + response.status + '）');
          return data.results || [];
        }); })
        .then(function (results) {
          if (!results.length) {
            if (status) status.textContent = '没有找到带坐标的地点，请更换关键词后重试。';
            return false;
          }
          return window.LGModal.prompt({
            title: '选择地点',
            description: '已找到 ' + results.length + ' 个地点，选择最接近的一个。',
            fields: [{
              // 结果可能有十几条：用可上下滑动的列表，而不是 dialog 内会被裁切的下拉面板。
              name: 'place', label: '地点', type: 'list',
              options: results.map(function (result, index) {
                var hint = [result.city, result.address].filter(function (part) {
                  return part && String(part) !== String(result.name || '');
                }).join(' · ');
                return { value: String(index), label: result.name || result.address || ('地点 ' + (index + 1)), hint: hint };
              })
            }],
            confirmText: '保存位置'
          }).then(function (chosen) {
            if (!chosen) return false;
            var result = results[Number(chosen.place)];
            if (!result) return false;
            setAlbumLocation(album, result);
            if (status) status.textContent = '已设置位置：' + locationText(album) + '，请保存更改。';
            return true;
          });
        });
    }

    function openAlbumLocation(album, status) {
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') {
        if (status) status.textContent = '弹窗组件尚未加载，请刷新后台后重试。';
        return;
      }
      window.LGModal.prompt({
        title: '设置相册位置',
        description: '在下方输入地点关键词，从高德搜索结果中选择；坐标、城市与地点会自动写入相册。',
        fields: [{ name: 'keyword', label: '位置关键词', placeholder: '例如：大理市洱海公园' }],
        validate: function (values) { return String(values.keyword || '').trim().length < 2 ? '请输入至少 2 个字的位置名称。' : ''; },
        confirmText: '搜索'
      }).then(function (values) {
        if (!values) return;
        return searchPlaceAndSet(String(values.keyword || '').trim(), album, status).then(function (ok) {
          if (ok) { dirty(); rerender(); }
        });
      }).catch(function (error) {
        if (status) status.textContent = '位置搜索失败：' + ((error && error.message) || '未知错误');
      });
    }

    /* 编辑相册：名称 + 拍摄日期（自绘日期选择模块）+ 位置关键词。 */
    function openAlbumEdit(album, status) {
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') {
        if (status) status.textContent = '弹窗组件尚未加载，请刷新后台后重试。';
        return;
      }
      window.LGModal.prompt({
        title: '编辑相册',
        description: '修改相册名称、拍摄日期或位置（位置填关键词后用高德搜索确认坐标）。作者由创建时的登录账号决定，不在此修改。',
        fields: [
          { name: 'title', label: '相册名称', value: albumTitle(album) },
          { name: 'date', label: '拍摄日期', type: 'date', value: String(album.date || ''), placeholder: 'YYYY-MM-DD（可留空）' },
          { name: 'location', label: '位置关键词（可选）', value: String(album.location || album.city || ''), placeholder: '例如：大理市洱海公园' }
        ],
        confirmText: '保存修改',
        validate: function (values) { return String(values.title || '').trim() ? '' : '请先填写相册名称。'; }
      }).then(function (values) {
        if (!values) return;
        album.title = String(values.title || '').trim();
        album.date = String(values.date || '').trim();
        var keyword = String(values.location || '').trim();
        var current = String(album.location || album.city || '');
        var located = keyword.length >= 2 && keyword !== current ? searchPlaceAndSet(keyword, album, status) : Promise.resolve(false);
        return located.then(function () {
          dirty(); rerender();
          if (status) status.textContent = '相册已更新，记得保存更改。';
        });
      }).catch(function (error) {
        if (status) status.textContent = '位置搜索失败：' + ((error && error.message) || '未知错误');
      });
    }

    /* 重命名相册：只改名称，不动照片与位置。 */
    function openAlbumRename(album) {
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
      window.LGModal.prompt({
        title: '重命名相册',
        description: '只修改相册名称，照片、日期与位置保持不变。',
        fields: [{ name: 'title', label: '相册名称', value: albumTitle(album), placeholder: '例如：春日旅行' }],
        confirmText: '保存名称',
        validate: function (values) { return String(values.title || '').trim() ? '' : '请先填写相册名称。'; }
      }).then(function (values) {
        if (!values) return;
        var title = String(values.title || '').trim();
        if (typeof api.renameAlbum === 'function') api.renameAlbum(album, title);
        else album.title = title;
        dirty();
        rerender();
      });
    }

    /* 删除相册：二次确认；相册里的照片从内容列表一并移除（图床文件不删除）。 */
    function deleteAlbumWithConfirm(album) {
      if (!window.LGModal || typeof window.LGModal.confirm !== 'function' || typeof api.deleteAlbum !== 'function') return;
      var name = albumTitle(album) || '未命名相册';
      var count = photosForAlbum(album, albums().indexOf(album), albums(), photos()).length;
      window.LGModal.confirm('删除相册「' + name + '」？\n相册内的 ' + count + ' 张照片会从内容列表一并移除（图床文件不会被删除）。')
        .then(function (ok) {
          if (!ok) return;
          api.deleteAlbum(album);
          dirty();
          rerender();
        });
    }

    function moveSelected(album, details) {
      var chosen = selectedPhotos(details);
      if (!chosen.length) { setStatus(details, '请先勾选要移动的照片。'); return; }
      var allAlbums = albums();
      var optionsText = allAlbums.map(function (item, index) {
        return (index + 1) + '. ' + (albumTitle(item) || ('未命名相册 ' + (index + 1)));
      }).join('\n');
      if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
      window.LGModal.prompt({
        title: '移动照片',
        description: '选择要把选中的照片移入哪个相册。',
        fields: [{
          name: 'album', label: '目标相册', type: 'select',
          options: allAlbums.map(function (item, index) {
            return { value: String(index), label: (index + 1) + '. ' + (albumTitle(item) || ('未命名相册 ' + (index + 1))) };
          })
        }],
        confirmText: '移动'
      }).then(function (values) {
        if (!values) return;
        var target = allAlbums[Number(values.album)];
        if (!target) { setStatus(details, '无效的相册序号。'); return; }
        chosen.forEach(function (photo) { photo.album_code = albumCode(target); });
        dirty();
        rerender();
      });
    }

    function setStatus(details, text) {
      var status = details ? details.querySelector('.album-manager__status') : allStatus;
      if (status) status.textContent = text;
    }

    function openPicker(album, details) {
      var picker = el('input');
      picker.type = 'file';
      picker.multiple = true;
      picker.accept = 'image/*,video/*';
      picker.hidden = true;
      picker.addEventListener('change', function () {
        var files = Array.prototype.slice.call(picker.files || []);
        if (!files.length) return;
        var compression = window.LGMediaCompression || {};
        var chain = Promise.resolve();
        var added = 0;
        setStatus(details, '正在处理 1 / ' + files.length + '…');
        files.forEach(function (file, index) {
          chain = chain.then(function () {
            var originalIsVideo = fileIsVideo(file);
        // 未单独指定时按文件类型取默认：图片 60%，视频 60%（同一批混合选择也各自生效）。
            var quality = typeof compression.defaultQualityForFile === 'function'
              ? compression.defaultQualityForFile(file)
        : (originalIsVideo ? (compression.DEFAULT_VIDEO_QUALITY || 0.6) : (compression.DEFAULT_QUALITY || 0.6));
            var metadataTask = originalIsVideo && typeof compression.extractVideoMetadata === 'function'
              ? compression.extractVideoMetadata(file).catch(function () { return null; })
              : Promise.resolve(null);
            return Promise.all([compress(file, quality), metadataTask]).then(function (prepared) {
              var optimized = prepared[0];
              var metadata = prepared[1];
              var isVideo = originalIsVideo || String(optimized.type || file.type || '').toLowerCase().indexOf('video/') === 0;
              return upload(optimized, albumCode(album) || FOLDER).then(function (result) {
                var posterTask = isVideo && metadata && metadata.poster
                  ? upload(new File([metadata.poster], 'video-cover-' + Date.now() + '-' + index + '.jpg', { type: 'image/jpeg' }), albumCode(album) || FOLDER)
                    .then(function (poster) { return poster && poster.url ? poster.url : ''; })
                    .catch(function () { return ''; })
                  : Promise.resolve('');
                var thumbTask = !isVideo && typeof compression.imageThumbnail === 'function'
                  ? compression.imageThumbnail(optimized).catch(function () { return null; })
                  : Promise.resolve(null);
                return posterTask.then(function (cover) {
                  return thumbTask.then(function (thumbFile) {
                    if (!thumbFile || isVideo) return '';
                    return upload(thumbFile, albumCode(album) || FOLDER).then(function (thumbnail) {
                      return thumbnail && thumbnail.url ? thumbnail.url : '';
                    }).catch(function () { return ''; });
                  }).then(function (thumbUrl) {
                    var duration = isVideo && metadata && metadata.duration && typeof compression.formatVideoDuration === 'function'
                      ? compression.formatVideoDuration(metadata.duration)
                      : '';
                    photos().push({
                      id: nextPhotoId(photos()),
                      album_code: albumCode(album),
                      photo_url: result.url,
                      photo_thumb: isVideo ? (cover || result.url) : (thumbUrl || result.url),
                      VideoCover: cover,
                      video_cover: cover,
                      video_duration: duration,
                      duration: duration,
                      photo_text: '',
                      photo_date: todayString(),
                      photo_location: '',
                      photo_lng: 0,
                      photo_lat: 0,
                      isVideo: isVideo
                    });
                    added += 1;
                  });
                });
              });
            });
          }).catch(function (error) {
            setStatus(details, '第 ' + (index + 1) + ' 张上传失败：' + ((error && error.message) || '未知错误'));
          }).then(function () {
            setStatus(details, '正在处理 ' + Math.min(index + 2, files.length) + ' / ' + files.length + '…');
          });
        });
        chain.then(function () {
          if (added) dirty();
          setStatus(details, '已添加 ' + added + ' 项（含照片/视频），请记得保存更改。');
          rerender();
        });
      });
      document.body.appendChild(picker);
      picker.click();
      window.setTimeout(function () { if (picker.parentNode) picker.parentNode.removeChild(picker); }, 60000);
    }

    render();
  }

  window.LGAlbumManager = { mount: mount };
}());
