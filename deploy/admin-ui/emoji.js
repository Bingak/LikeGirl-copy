/* 后台表情渲染：访客留言里保存的是 :@(期待) 这样的短码，后台要显示成表情图片。
 * 清单来自前台同一份 /OwO/emoji.json，避免两套映射。 */
(function () {
  'use strict';
  var SHORTCODE = /:{1,2}\[?@?\(([^)]{1,40})\)\]?/g;
  var BASE = '/OwO';
  var mapping = null;
  var pending = null;

  function build(manifest) {
    var map = {};
    if (!manifest || typeof manifest !== 'object') return map;
    Object.keys(manifest).forEach(function (group) {
      var entry = manifest[group];
      if (!entry || typeof entry !== 'object') return;
      var container = entry.container || entry.items || [];
      if (!Array.isArray(container)) return;
      container.forEach(function (item) {
        if (!item || typeof item !== 'object') return;
        var code = String(item.data || item.text || '');
        var icon = String(item.icon || '');
        if (code && icon) map[code] = BASE + '/images/' + icon.replace(/^\/+/, '');
      });
    });
    return map;
  }

  function load() {
    if (mapping) return Promise.resolve(mapping);
    if (pending) return pending;
    pending = fetch(BASE + '/emoji.json', { credentials: 'same-origin' }).then(function (response) {
      if (!response.ok) throw new Error('emoji manifest ' + response.status);
      return response.json();
    }).then(function (manifest) {
      mapping = build(manifest);
      return mapping;
    }).catch(function () {
      mapping = {};
      return mapping;
    });
    return pending;
  }

  /* 把纯文本短码拆成 [文字, 表情图片, 文字…] 的文档片段；清单未就绪时返回纯文本，
     并在清单到达后由调用方就地重渲染（本模块不持有 DOM 引用）。 */
  function render(text) {
    var raw = String(text == null ? '' : text);
    var fragment = document.createDocumentFragment();
    if (!mapping || !Object.keys(mapping).length) {
      fragment.appendChild(document.createTextNode(raw));
      return fragment;
    }
    var last = 0;
    raw.replace(SHORTCODE, function (match, name, offset) {
      var code = String(match || '').trim();
      var key = ':@(' + name + ')';
      var src = mapping[code] || mapping[key] || mapping['::(' + name + ')'];
      if (!src) return match;
      if (offset > last) fragment.appendChild(document.createTextNode(raw.slice(last, offset)));
      var img = document.createElement('img');
      img.className = 'emoji';
      img.src = src;
      img.alt = name;
      img.loading = 'lazy';
      fragment.appendChild(img);
      last = offset + match.length;
      return match;
    });
    if (last < raw.length) fragment.appendChild(document.createTextNode(raw.slice(last)));
    return fragment;
  }

  function ready(callback) {
    load().then(function () { if (typeof callback === 'function') callback(); });
  }

  window.LGEmoji = { load: load, render: render, ready: ready, build: build };
})();
