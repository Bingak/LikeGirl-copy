/* Site and album engagement adapter. Load after lg-interaction.js. */
(function (window, document) {
  'use strict';
  var endpoint = '/api/engagement';
  var albumKey = '';
  var busy = false;
  var siteViewStarted = false;
  function root() { return document.querySelector('#pjax-container') || document.body; }
  function isAlbumPage() { var el = root(); return !!(el && el.getAttribute('data-view-target') === 'album'); }
  function albumSlug() {
    var el = root();
    var slug = (el && (el.getAttribute('data-album-slug') || el.getAttribute('data-view-id'))) || '';
    // 相册编号由 site-content 在运行时写进照片墙与 meta 节点，容器属性可能还是空的；
    // 这里再兜底读一次，#imglist-grid 的 data-code 才是权威来源。
    if (!slug || slug === 'album:') {
      var grid = document.querySelector('#imglist-grid');
      slug = (grid && (grid.getAttribute('data-album-slug') || grid.getAttribute('data-code'))) || '';
    }
    return slug;
  }
  function n(value) { return Number(value || 0).toLocaleString(); }
  function visitorId() {
    try {
      var key = 'lg_engagement_visitor';
      var id = window.localStorage.getItem(key);
      if (!/^[a-f0-9]{32}$/.test(id || '')) { id = ''; for (var i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16); window.localStorage.setItem(key, id); }
      return id;
    } catch (_) { return ''; }
  }
  function post(payload) {
    var headers = { 'Content-Type': 'application/json' };
    var id = visitorId(); if (id) headers['X-LG-Visitor'] = id;
    return fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: headers, body: JSON.stringify(payload) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function getAlbum() {
    var slug = albumSlug();
    return fetch(endpoint + '?album=' + encodeURIComponent(slug), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function renderAlbum(data) {
    if (!data) return;
    var slug = albumSlug();
    if (!slug) return;
    document.querySelectorAll('[data-view-count="album:' + CSS.escape(slug) + '"]').forEach(function (el) { el.textContent = n(data.views); el.title = n(data.uniqueViewers || 0) + ' 位独立访客'; });
    document.querySelectorAll('[data-like-count="album:' + CSS.escape(slug) + '"]').forEach(function (el) { el.textContent = n(data.likes); });
    document.querySelectorAll('[data-like-target="album"]').forEach(function (el) {
      el.classList.toggle('is-liked', !!data.liked); el.classList.toggle('lg-interaction-liked', !!data.liked);
      el.setAttribute('aria-pressed', data.liked ? 'true' : 'false');
      var icon = el.querySelector('.ph-heart'); if (icon) { icon.classList.toggle('ph-fill', !!data.liked); icon.classList.toggle('ph', !data.liked); }
    });
  }
  // 相册列表页每张卡片都带 data-view-count/data-like-count，但详情页那套
  // albumSlug() 只认「当前相册」，所以这里按卡片上的编号逐个取计数。
  function listAlbumCodes() {
    var codes = [];
    document.querySelectorAll('[data-view-count^="album:"]').forEach(function (el) {
      var code = (el.getAttribute('data-view-count') || '').slice(6);
      if (code && code !== albumSlug() && codes.indexOf(code) === -1) codes.push(code);
    });
    return codes;
  }
  function renderListCounters() {
    var codes = listAlbumCodes();
    if (!codes.length) return;
    // One batched request instead of one per card; the server returns a map of
    // { albumCode: counters }, cutting dozens of round trips on albums.php.
    fetch(endpoint + '?albums=' + encodeURIComponent(codes.join(',')), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (map) {
        if (!map) return;
        codes.forEach(function (code) {
          var data = map[code];
          if (!data) return;
          document.querySelectorAll('[data-view-count="album:' + CSS.escape(code) + '"]').forEach(function (el) {
            el.textContent = n(data.views); el.title = n(data.uniqueViewers || 0) + ' 位独立访客';
          });
          document.querySelectorAll('[data-like-count="album:' + CSS.escape(code) + '"]').forEach(function (el) { el.textContent = n(data.likes); });
          document.querySelectorAll('[data-like-target="album"][data-like-id="' + CSS.escape(code) + '"]').forEach(function (el) {
            el.classList.toggle('is-liked', !!data.liked); el.classList.toggle('lg-interaction-liked', !!data.liked);
            el.setAttribute('aria-pressed', data.liked ? 'true' : 'false');
            var icon = el.querySelector('.ph-heart'); if (icon) { icon.classList.toggle('ph-fill', !!data.liked); icon.classList.toggle('ph', !data.liked); }
          });
        });
      }).catch(function () {});
  }
  // 站点内容是异步渲染的，模板计数器初始写死为 0。 hydrate 完成后只读取一次
  // 真实计数（不增加浏览量），避免「第一次打开是 0，点一下点赞才刷新」。
  function syncCounters() {
    if (isAlbumPage()) {
      var slug = albumSlug();
      if (slug) getAlbum().then(renderAlbum).catch(function () {});
      return;
    }
    renderListCounters();
  }
  function renderSite(data) {
    [['busuanzi_today_pv', data.todayPv], ['busuanzi_today_uv', data.todayUv], ['busuanzi_site_pv', data.totalPv], ['busuanzi_site_uv', data.totalUv]].forEach(function (pair) {
      var el = document.getElementById(pair[0]); if (el) el.textContent = n(pair[1]);
    });
    var metrics = document.querySelectorAll('.lgnewui-traffic-metric');
    [data.todayPv, data.todayUv, data.totalUv, data.totalPv].forEach(function (v, i) {
      if (metrics[i]) metrics[i].setAttribute('data-lg-tip', ['访问次数：' + n(v), '今日访客：' + n(v), '累计访客：' + n(v), '总访问次：' + n(v)][i]);
    });
  }
  function setPendingToUnavailable() {
    ['busuanzi_today_pv', 'busuanzi_today_uv', 'busuanzi_site_pv', 'busuanzi_site_uv'].forEach(function (id) {
      var el = document.getElementById(id); if (el && el.textContent.indexOf('加载中') !== -1) el.textContent = '—';
    });
    document.querySelectorAll('.lgnewui-traffic-metric').forEach(function (el) {
      if (el.textContent.indexOf('加载中') !== -1) el.textContent = '—';
    });
  }
  function logError(e) { setPendingToUnavailable(); if (window.console && console.warn) console.warn('[LGEngagement]', e); }
  function refresh() {
    if (isAlbumPage()) {
      var slug = albumSlug();
      // 相册编号由 site-content 异步写入；脚本先于数据就绪时这里还是空串，
      // 不能就此放弃，等站点内容渲染完成的事件再来一次，否则统计永远是 0。
      if (!slug || slug === albumKey) return; albumKey = slug;
      post({ kind: 'album-view', album: slug }).then(function () { return getAlbum(); }).then(renderAlbum).catch(logError);
    } else {
      albumKey = '';
      // Read counters on all pages; count a site view only on the homepage.
      var isHome = location.pathname === '/' || location.pathname === '/index.php';
      renderListCounters();
      if (isHome && !siteViewStarted) { siteViewStarted = true; post({ kind: 'site-view' }).then(renderSite).catch(logError); }
      else fetch(endpoint).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(renderSite).catch(logError);
    }
  }
  document.addEventListener('click', function (event) {
    var btn = event.target.closest && event.target.closest('[data-like-target="album"]');
    if (!btn) return;
    // 列表页卡片用自身的 data-like-id；详情页回落到当前相册编号。
    var code = albumSlug() || btn.getAttribute('data-like-id') || '';
    if (!code) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (busy) return; busy = true;
    post({ kind: 'album-like', album: code, liked: btn.getAttribute('aria-pressed') !== 'true' })
      .then(function (data) {
        if (!data) return;
        document.querySelectorAll('[data-view-count="album:' + CSS.escape(code) + '"]').forEach(function (el) {
          el.textContent = n(data.views); el.title = n(data.uniqueViewers || 0) + ' 位独立访客';
        });
        document.querySelectorAll('[data-like-count="album:' + CSS.escape(code) + '"]').forEach(function (el) { el.textContent = n(data.likes); });
        document.querySelectorAll('[data-like-target="album"][data-like-id="' + CSS.escape(code) + '"]').forEach(function (el) {
          el.classList.toggle('is-liked', !!data.liked); el.classList.toggle('lg-interaction-liked', !!data.liked);
          el.setAttribute('aria-pressed', data.liked ? 'true' : 'false');
          var icon = el.querySelector('.ph-heart'); if (icon) { icon.classList.toggle('ph-fill', !!data.liked); icon.classList.toggle('ph', !data.liked); }
        });
      })
      .catch(logError).finally(function () { busy = false; });
  }, true);
  // 站点内容 hydrate 完成后计数节点才出现，这里补一次只读刷新（不增加浏览量）。
  document.addEventListener('lg:site-content', function () { setTimeout(syncCounters, 0); });
  // hydrate 可能早于本脚本注册监听；ready 再兜底一次，确保首屏不是 0。
  if (window.LGSiteContent && window.LGSiteContent.ready) {
    window.LGSiteContent.ready.then(function () { setTimeout(syncCounters, 0); }).catch(function () {});
  }
  function visitorHeaders() { var id = visitorId(); return id ? { 'X-LG-Visitor': id } : {}; }
  function targetStatus(targetType, targetId) {
    return fetch(endpoint + '?target_type=' + encodeURIComponent(targetType) + '&target_id=' + encodeURIComponent(targetId) + '&action=status', { credentials: 'same-origin', headers: visitorHeaders() })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function targetLike(targetType, targetId, liked) {
    if (typeof liked === 'boolean') return post({ target_type: targetType, target_id: targetId, action: liked ? 'like' : 'unlike' });
    return targetStatus(targetType, targetId).then(function (state) {
      return post({ target_type: targetType, target_id: targetId, action: state.liked ? 'unlike' : 'like' });
    });
  }
  function targetComments(targetType, targetId, limit) {
    return fetch(endpoint + '?target_type=' + encodeURIComponent(targetType) + '&target_id=' + encodeURIComponent(targetId) + '&action=comments&limit=' + encodeURIComponent(limit || 50), { credentials: 'same-origin', headers: visitorHeaders() })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function submitComment(targetType, targetId, text, name) {
    return post({ target_type: targetType, target_id: targetId, action: 'comment', text: text, name: name || '' });
  }
  window.LGEngagement = { init: refresh, isAlbumPage: isAlbumPage, status: targetStatus, like: targetLike, comments: targetComments, comment: submitComment };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh); else refresh();
  document.addEventListener('pjax:end', function () { setTimeout(refresh, 0); });
  // site-content 渲染完成后编号才可用，这时补一次统计刷新。
  document.addEventListener('lg:site-content', function () { setTimeout(refresh, 0); });
  if (window.jQuery) window.jQuery(document).on('pjax:complete.lgEngagement', function () { setTimeout(refresh, 0); });
})(window, document);
