/* Visual editor enhancement for bodyHtml/content fields. Keeps the canonical textarea
   in the form so app.js continues to own validation, serialization, and auth. */
(function () {
  'use strict';
  var TAGS = new Set(['A','P','BR','HR','DIV','SPAN','H1','H2','H3','H4','H5','H6','STRONG','B','EM','I','U','S','DEL','INS','BLOCKQUOTE','PRE','CODE','UL','OL','LI','DL','DT','DD','FIGURE','FIGCAPTION','IMG','PICTURE','SOURCE','VIDEO','AUDIO','TRACK','TABLE','THEAD','TBODY','TFOOT','TR','TH','TD','SUP','SUB','DETAILS','SUMMARY']);
  var VOID = new Set(['BR','HR','IMG','SOURCE','TRACK']);
  var DROP = new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','FORM','TEMPLATE']);
  var ATTRS = new Set(['class','title','alt','width','height','colspan','rowspan','scope','start','controls','loop','muted','poster','loading','decoding','srcset','media','type','open','datetime','cite','align','hidden','data-lg-hidden']);
  var CSS = new Set(['color','background-color','font-size','font-weight','font-style','text-align','text-decoration','line-height','letter-spacing','margin','margin-top','margin-bottom','padding','padding-left','border','border-color','border-width','border-style','border-radius','width','height','max-width','max-height','display','vertical-align','white-space']);
  function safeUrl(value, image) {
    var raw = String(value || '').trim();
    if (!raw || /[\u0000-\u001f\\]/.test(raw)) return '';
    if (/^(https?:|mailto:|tel:)/i.test(raw)) {
      try { var parsed = new URL(raw, window.location.href); return /^(https?:|mailto:|tel:)$/.test(parsed.protocol) ? raw : ''; } catch (_) { return ''; }
    }
    if (image && /^data:image\/(?:png|gif|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
    return /^(?:\/|\.\.?\/|#|\?)/.test(raw) && !raw.startsWith('//') ? raw : '';
  }
  function safeStyle(value) {
    return String(value || '').split(';').map(function (part) {
      var at = part.indexOf(':'); if (at < 1) return '';
      var name = part.slice(0, at).trim().toLowerCase(), val = part.slice(at + 1).trim();
      return CSS.has(name) && val && !/[<>\\]/.test(val) && !/(url\s*\(|expression|@import|var\s*\()/i.test(val) ? name + ':' + val : '';
    }).filter(Boolean).join(';');
  }
  function sanitize(html) {
    var parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
    var out = document.createDocumentFragment();
    function copyChildren(source, target, dropping) {
      Array.prototype.forEach.call(source.childNodes, function (node) {
        if (node.nodeType === 3) { if (!dropping) target.appendChild(document.createTextNode(node.nodeValue || '')); return; }
        if (node.nodeType !== 1) return;
        var tag = node.tagName;
        if (dropping) { if (DROP.has(tag)) return; copyChildren(node, target, true); return; }
        if (DROP.has(tag)) return;
        if (!TAGS.has(tag)) { copyChildren(node, target, false); return; }
        var el = document.createElement(tag.toLowerCase());
        Array.prototype.forEach.call(node.attributes, function (attr) {
          var name = attr.name.toLowerCase(), value = attr.value;
          if (/^on/i.test(name) || name === 'contenteditable' || name === 'id') return;
          if (name === 'style') { var cleaned = safeStyle(value); if (cleaned) el.setAttribute('style', cleaned); }
          else if (name === 'href' && tag === 'A') { var href = safeUrl(value, false); if (href) el.setAttribute('href', href); }
          else if (name === 'src' && ['IMG','VIDEO','AUDIO','SOURCE','TRACK'].indexOf(tag) >= 0) { var src = safeUrl(value, tag === 'IMG'); if (src) el.setAttribute('src', src); }
          else if (name === 'poster' && tag === 'VIDEO') { var poster = safeUrl(value, true); if (poster) el.setAttribute('poster', poster); }
          else if (ATTRS.has(name) && name !== 'srcset') el.setAttribute(name, value);
          else if (name === 'target' && tag === 'A' && value === '_blank') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
        });
        if (tag === 'A' && el.getAttribute('target') === '_blank') el.setAttribute('rel', 'noopener noreferrer');
        target.appendChild(el);
        if (!VOID.has(tag)) copyChildren(node, el, false);
      });
    }
    copyChildren(parsed.body, out, false);
    return out;
  }
  function serialize(canvas) {
    var holder = document.createElement('div');
    holder.appendChild(sanitize(canvas.innerHTML));
    return holder.innerHTML;
  }

  /* Inline commands rendered natively when the browser refuses execCommand. */
  var INLINE = {
    bold: { tag: 'strong' },
    italic: { tag: 'em' },
    underline: { tag: 'u' },
    strikeThrough: { tag: 's' },
    'strikethrough': { tag: 's' }
  };

  function enhance(textarea) {
    if (textarea.dataset.visualEnhanced === 'true') return;
    textarea.dataset.visualEnhanced = 'true';
    var wrapper = document.createElement('div'); wrapper.className = 'visual-editor-wrap';
    var canvas = document.createElement('div'); canvas.className = 'visual-editor-canvas';
    canvas.setAttribute('contenteditable', 'true'); canvas.setAttribute('role', 'textbox');
    canvas.setAttribute('aria-multiline', 'true'); canvas.setAttribute('aria-label', '正文可视化编辑器');
    canvas.spellcheck = true;
    canvas.appendChild(sanitize(textarea.value));
    textarea.classList.add('visual-editor-source'); textarea.setAttribute('aria-hidden', 'true'); textarea.tabIndex = -1;
    textarea.parentNode.insertBefore(wrapper, textarea); wrapper.appendChild(canvas); wrapper.appendChild(textarea);
    var syncing = false;
    var history = [serialize(canvas)], historyIndex = 0, historyLimit = 100;
    function recordSnapshot() {
      var snapshot = serialize(canvas);
      if (snapshot === history[historyIndex]) return;
      history = history.slice(0, historyIndex + 1);
      history.push(snapshot);
      if (history.length > historyLimit) history.shift();
      historyIndex = history.length - 1;
    }
    function restoreSnapshot(index) {
      if (index < 0 || index >= history.length || index === historyIndex) return false;
      historyIndex = index;
      syncing = true;
      canvas.replaceChildren(sanitize(history[historyIndex]));
      textarea.value = serialize(canvas);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      syncing = false;
      return true;
    }
    function undo() { return restoreSnapshot(historyIndex - 1); }
    function redo() { return restoreSnapshot(historyIndex + 1); }
    canvas.addEventListener('input', function () {
      if (syncing) return;
      syncing = true;
      textarea.value = serialize(canvas);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      syncing = false;
      recordSnapshot();
    });
    textarea.addEventListener('input', function () {
      if (syncing) return;
      // 只有内容真的来自外部（例如图片上传回填）时才重建画布。
      // 之前无条件 replaceChildren 会把选区一起销毁，导致点一次工具栏光标就跳回开头。
      if (String(textarea.value) === serialize(canvas)) { recordSnapshot(); return; }
      syncing = true;
      var clean = sanitize(textarea.value);
      var selection = window.getSelection();
      var inside = selection && selection.rangeCount && canvas.contains(selection.getRangeAt(0).commonAncestorContainer);
      canvas.replaceChildren(clean);
      if (inside) {
        var end = document.createRange(); end.selectNodeContents(canvas); end.collapse(false);
        try { selection.removeAllRanges(); selection.addRange(end); savedRange = end.cloneRange(); } catch (_) {}
      }
      syncing = false;
      recordSnapshot();
    });
    canvas.addEventListener('keydown', function (event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      var key = String(event.key || '').toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || (key === 'z' && event.shiftKey)) redo();
      else undo();
    });

    /* --- selection bookkeeping -------------------------------------------------
       The previous version only remembered the caret on mouseup/keyup, so clicking a
       toolbar button straight after typing lost the range and every command became a
       no-op. We now remember on selectionchange as well and always fall back to a
       caret at the end of the canvas instead of bailing out. */
    var savedRange = null;
    function remember() {
      var selection = window.getSelection();
      if (!selection || !selection.rangeCount) return false;
      var range = selection.getRangeAt(0);
      if (!canvas.contains(range.commonAncestorContainer)) return false;
      savedRange = range.cloneRange();
      return true;
    }
    function applyRange(range) {
      range = range.cloneRange();
      if (range.startContainer === canvas && range.startOffset > canvas.childNodes.length) range.setStart(canvas, canvas.childNodes.length);
      var selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
      return range;
    }
    /* Returns a live range that is guaranteed to sit inside the canvas. */
    function focusRange() {
      if (document.activeElement !== canvas) canvas.focus();
      var selection = window.getSelection();
      if (selection && selection.rangeCount) {
        var current = selection.getRangeAt(0);
        if (canvas.contains(current.commonAncestorContainer)) { savedRange = current.cloneRange(); return current; }
      }
      if (savedRange && canvas.contains(savedRange.commonAncestorContainer)) return applyRange(savedRange);
      var range = document.createRange();
      range.selectNodeContents(canvas); range.collapse(false);
      savedRange = range.cloneRange();
      return applyRange(range);
    }
    canvas.addEventListener('mouseup', remember);
    canvas.addEventListener('keyup', remember);
    canvas.addEventListener('focus', remember);
    canvas.addEventListener('blur', remember);
    document.addEventListener('selectionchange', function () { remember(); });
    function fragmentOf(node) {
      var fragment = document.createDocumentFragment();
      fragment.appendChild(node);
      return fragment;
    }
    function insertFragment(fragment, range) {
      var selection = window.getSelection();
      if (!range || !canvas.contains(range.commonAncestorContainer)) {
        range = document.createRange(); range.selectNodeContents(canvas); range.collapse(false);
      }
      var last = fragment.lastChild;
      if (!last) return;
      range.deleteContents(); range.insertNode(fragment); range.setStartAfter(last); range.collapse(true);
      canvas.focus(); selection.removeAllRanges(); selection.addRange(range);
      canvas.dispatchEvent(new Event('input', { bubbles: true })); remember();
    }
    canvas.addEventListener('paste', function (event) {
      event.preventDefault();
      var clipboard = event.clipboardData;
      if (!clipboard) return;
      var html = clipboard.getData('text/html');
      var fragment = html ? sanitize(html) : document.createDocumentFragment();
      if (!html) fragment.appendChild(document.createTextNode(clipboard.getData('text/plain')));
      var selection = window.getSelection();
      insertFragment(fragment, selection.rangeCount ? selection.getRangeAt(0) : null);
    });
    // Prevent native HTML and file drops from bypassing the paste sanitizer.
    canvas.addEventListener('dragover', function (event) { event.preventDefault(); });
    canvas.addEventListener('drop', function (event) { event.preventDefault(); });

    function wrapSelection(node) {
      var range = focusRange();
      if (range.collapsed) return false;
      try {
        var fragment = range.extractContents();
        node.appendChild(fragment);
        range.insertNode(node);
        range.selectNodeContents(node);
        applyRange(range);
        return true;
      } catch (_) { return false; }
    }
    function toggleHidden() {
      var range = focusRange();
      if (range.collapsed) return false;
      // 只打标记，不写 display:none：前台用模糊态「点击显形」，编辑器里也能再次选中取消。
      var host = document.createElement('span');
      host.setAttribute('data-lg-hidden', '1');
      var existing = range.commonAncestorContainer;
      var parent = existing.nodeType === 1 ? existing : existing.parentElement;
      var hidden = parent && parent.closest && parent.closest('[data-lg-hidden="1"]');
      if (hidden && canvas.contains(hidden)) {
        // Toggle back: un-hide the enclosing block instead of nesting another span.
        var inner = document.createDocumentFragment();
        while (hidden.firstChild) inner.appendChild(hidden.firstChild);
        hidden.parentNode.replaceChild(inner, hidden);
        canvas.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
      if (!wrapSelection(host)) return false;
      canvas.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    function runCommand(command) {
      if (command === 'undo') return undo();
      if (command === 'redo') return redo();
      if (command === 'clear') {
        if (!window.LGModal || typeof window.LGModal.confirm !== 'function') return false;
        return window.LGModal.confirm('确认清空正文？此操作可通过撤销恢复。').then(function (ok) {
          if (!ok) return false;
          canvas.replaceChildren();
          canvas.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        });
      }
      var range = focusRange();
      if (command === 'hidden') { return toggleHidden(); }
      if (command === 'createLink') {
        var sel = window.getSelection();
        var live = sel && sel.rangeCount ? sel.getRangeAt(0) : range;
        var selected = '';
        try { selected = live && !live.collapsed ? live.toString() : ''; } catch (_) {}
        // 弹窗会抢走焦点，先克隆选区，等用户填完再恢复到编辑器里。
        var saved = live && canvas.contains(live.commonAncestorContainer) ? live.cloneRange() : null;
        if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return false;
        return window.LGModal.prompt({
          title: '添加链接',
          description: '填写显示文字与网址，发布后点击文字即可跳转。',
          fields: [
            { name: 'text', label: '显示文字（说明）', value: selected || '' },
            { name: 'href', label: '链接地址', placeholder: 'https://example.com', value: '' }
          ],
          confirmText: '插入链接',
          validate: function (values) {
            if (!safeUrl(values.href, false)) return '请输入有效的链接地址（http(s)、mailto、tel 或站内相对地址）。';
            if (!String(values.text || '').trim()) return '请填写显示文字。';
            return '';
          }
        }).then(function (values) {
          if (!values) return false;
          var href = safeUrl(values.href, false);
          if (!href) return false;
          var anchor = document.createElement('a');
          anchor.setAttribute('href', href);
          anchor.setAttribute('target', '_blank');
          anchor.setAttribute('rel', 'noopener noreferrer');
          anchor.setAttribute('class', 'lg-content-link');
          anchor.textContent = String(values.text).trim();
          var target = saved ? applyRange(saved) : focusRange();
          insertFragment(fragmentOf(anchor), target);
          return true;
        }).catch(function () { return false; });
      }
      try {
        if (document.activeElement !== canvas) canvas.focus();
        applyRange(range);
        var ok = command === 'formatBlock' ? document.execCommand('formatBlock', false, 'blockquote') : document.execCommand(command, false, null);
        if (!ok && INLINE[command]) {
          var spec = INLINE[command];
          var inline = document.createElement(spec.tag);
          if (!wrapSelection(inline)) return false;
        }
      } catch (_) {
        return false;
      }
      canvas.dispatchEvent(new Event('input', { bubbles: true }));
      remember();
      return true;
    }
    textarea.addEventListener('admin:insert-media', function (event) {
      var media = event.detail || {};
      var src = safeUrl(media.url, false);
      if (!src) return; // leave event uncanceled so the caller can report failure
      var video = String(media.type).startsWith('video/');
      var node = document.createElement(video ? 'video' : 'img'); node.src = src;
      if (video) { node.controls = true; node.preload = 'metadata'; }
      else node.alt = '';
      var fragment = document.createDocumentFragment(); fragment.appendChild(node);
      event.preventDefault(); // only cancel after a valid insertion at the live caret
      insertFragment(fragment, focusRange());
    });
    wrapper._visualEditor = {
      canvas: canvas,
      command: runCommand,
      restore: function () { focusRange(); },
      sync: function () {
        var snapshot = serialize(canvas);
        if (textarea.value === snapshot) return;
        syncing = true;
        textarea.value = snapshot;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        syncing = false;
      },
      // Exposed for tests and for app.js to resize oversized pasted media.
      normalizeMedia: function () {
        [].forEach.call(canvas.querySelectorAll('img,video'), function (node) {
          if (!node.getAttribute('style')) node.setAttribute('style', 'max-width:min(100%,520px);max-height:360px');
        });
      }
    };
  }
  function findCanvas(target) {
    var toolbar = target.closest && target.closest('.rich-toolbar'); if (!toolbar) return null;
    var field = toolbar.parentElement; return field && field.querySelector('.visual-editor-canvas');
  }
  document.addEventListener('mousedown', function (event) {
    var button = event.target.closest && event.target.closest('.rich-toolbar button');
    if (!button) return;
    // 先把当前光标位置记下来，再阻止默认行为，避免按钮抢走焦点后选区丢失。
    var canvas = findCanvas(button);
    var wrapper = canvas && canvas.parentElement;
    var api = wrapper && wrapper._visualEditor;
    event.preventDefault();
    if (api && typeof api.restore === 'function') api.restore();
  }, true);
  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('.rich-toolbar button');
    if (!button) return;
    var canvas = findCanvas(button); if (!canvas) return;
    var command = button.dataset.command || '';
    // The image picker/upload flow is owned by media-upload.js; do not let the
    // visual editor toolbar delegate consume this button before its click handler.
    if (command === 'insertImage') return;
    var label = (button.textContent || '').trim();
    if (!command) command = label.indexOf('加粗') >= 0 ? 'bold' : label.indexOf('斜体') >= 0 ? 'italic' : label.indexOf('无序列表') >= 0 ? 'insertUnorderedList' : label.indexOf('有序列表') >= 0 ? 'insertOrderedList' : label.indexOf('下划线') >= 0 ? 'underline' : label.indexOf('删除线') >= 0 ? 'strikeThrough' : label.indexOf('引用') >= 0 ? 'formatBlock' : label.indexOf('撤销') >= 0 ? 'undo' : label.indexOf('重做') >= 0 ? 'redo' : label.indexOf('清空') >= 0 ? 'clear' : label.indexOf('清除格式') >= 0 ? 'removeFormat' : label.indexOf('隐藏') >= 0 ? 'hidden' : label.indexOf('链接') >= 0 ? 'createLink' : null;
    if (!command) return; // Image upload continues through the canonical field.
    event.preventDefault(); event.stopImmediatePropagation();
    var wrapper = canvas.parentElement, api = wrapper && wrapper._visualEditor;
    if (!api) { canvas.focus(); return; }
    var outcome = api.command(command);
    // createLink 打开自定义弹窗，用户填写期间不要提前同步尚未变化的正文。
    if (outcome && typeof outcome.then === 'function') outcome.then(function () { api.sync(); });
    else api.sync();
  }, true);
  var observer = new MutationObserver(function (records) {
    records.forEach(function (record) {
      Array.prototype.forEach.call(record.addedNodes, function (node) {
        if (node.nodeType !== 1) return;
        if (node.matches && node.matches('textarea.rich-editor')) enhance(node);
        if (node.querySelectorAll) node.querySelectorAll('textarea.rich-editor').forEach(enhance);
      });
    });
  });
  function start() {
    if (!document.body) return;
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll('textarea.rich-editor').forEach(enhance);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
  window.LGRichEditor = { sanitize: sanitize, serialize: serialize, enhance: enhance, TAGS: TAGS };
})();
