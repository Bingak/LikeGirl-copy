/* 通用列表管理：为日常动态/活动/时间轴/足迹/文章/留言/纪念日等数组栏目提供
 * 搜索、状态筛选、新建、行内编辑、勾选批量删除的列表视图。编辑表单直接复用
 * addObjectFields，写入仍然走 onFieldInput 的 data-path 脏数据追踪。 */
(function () {
  'use strict';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function textOf(item) {
    if (!item || typeof item !== 'object') return '';
    return [item.title, item.name, item.eventname, item.label, item.text, item.content,
      item.description, item.desc, item.photo_text, item.city, item.author]
      .map(function (v) { return v == null ? '' : String(v); }).join(' ').toLowerCase();
  }

  function titleOf(item, index) {
    if (!item || typeof item !== 'object') return '第 ' + (index + 1) + ' 项';
    return String(item.title || item.name || item.eventname || item.label || item.text || item.photo_text ||
      item.description || item.desc || item.date || ('第 ' + (index + 1) + ' 项'));
  }

  function summaryOf(item) {
    if (!item || typeof item !== 'object') return '';
    var parts = [item.summary, item.description, item.desc, item.content, item.text, item.photo_text, item.bodyHtml];
    return String(parts.filter(Boolean).map(function (v) {
      return String(v).replace(/<[^>]*>/g, '').trim();
    }).join(' · ')).slice(0, 90);
  }

  function timeOf(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.date || item.photo_date || item.timestamp || item.created_at || '');
  }

  function placeOf(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.city || item.location || item.photo_location || '');
  }

  function thumbOf(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.photo_thumb || item.photo_url || item.thumb || item.image || item.cover || '');
  }

  function statusOf(item) {
    if (!item || typeof item !== 'object') return null;
    if (item.pending === true) return { label: '待审核', cls: 'is-pending' };
    if (item.done === true) return { label: '已完成', cls: 'is-done' };
    if (item.done === false) return { label: '待完成', cls: 'is-pending' };
    return null;
  }

  function articleRoleOf(item, accountNames) {
    if (!item || typeof item !== 'object' || !item.author) return null;
    var owner = String(item.author);
    if (owner === 'Boy' || owner === 'boy' || owner === 'male' || owner === accountNames.boy) return 'boy';
    if (owner === 'Girl' || owner === 'girl' || owner === 'female' || owner === accountNames.girl) return 'girl';
    return null;
  }

  var PAGE_SIZE = 8;

  function mount(host, options) {
    options = options || {};
    if (!host || host.querySelector('.manage-list')) return;
    var key = options.key || '';
    var items = Array.isArray(options.items) ? options.items : [];
    var path = Array.isArray(options.path) ? options.path : [key];
    var state = options.state || {};
    // 面板会被 renderSection 反复重建：查询词、筛选、展开行必须挂在 state 上，
    // 否则「点位置信息 / 保存后」会丢状态并整页回到新建草稿（列表看起来是空的）。
    state.ui = state.ui || {};
    state.ui.manageList = state.ui.manageList || {};
    var ui = state.ui.manageList[key] || (state.ui.manageList[key] = {query:'', filter:'all', expanded:-1, scrollTop:0, pageTop:0, page:0});
    if (typeof ui.page !== 'number' || ui.page < 0) ui.page = 0;
    var query = typeof ui.query === 'string' ? ui.query : '';
    var filter = ui.filter || 'all';
    var expanded = typeof ui.expanded === 'number' ? ui.expanded : -1;
    var selected = Object.create(null);

    var wrap = el('section', 'manage-list');
    var head = el('div', 'manage-list__head');
    var title = el('h2', null, options.title || '内容管理');
    head.appendChild(title);
    var toolbar = el('div', 'manage-list__toolbar');

    var search = el('input', 'field-input manage-list__search');
    search.type = 'search';
    search.placeholder = '搜索标题 / 内容 / 城市';
    search.setAttribute('aria-label', '搜索列表内容');
    // 浏览器 / 密码管理器会把账号名自动填进没有 name 的搜索框，导致列表一进来就是空的。
    search.setAttribute('autocomplete', 'off');
    search.setAttribute('autocorrect', 'off');
    search.setAttribute('autocapitalize', 'off');
    search.setAttribute('spellcheck', 'false');
    search.setAttribute('data-lpignore', 'true');
    search.setAttribute('data-form-type', 'other');
    search.name = 'manage-list-search-' + (key || 'section');
    search.value = query;
    search.addEventListener('input', function () { query = search.value.trim().toLowerCase(); ui.query = query; ui.page = 0; expanded = -1; ui.expanded = -1; renderRows(); });
    toolbar.appendChild(search);

    var hasDone = items.some(function (item) { return item && typeof item === 'object' && ('done' in item || 'pending' in item); });
    var filterBox = el('div', 'manage-list__filters');
    if (hasDone) {
      [['all', '全部'], ['done', '已完成'], ['pending', '待处理']].forEach(function (entry) {
        var apply = function () { filter = entry[0]; ui.filter = filter; ui.page = 0; expanded = -1; ui.expanded = -1; syncFilters(); renderRows(); };
        var button = options.makeButton
          ? options.makeButton(entry[1], 'button button-small button-outline manage-list__filter', apply)
          : el('button', 'button button-small button-outline manage-list__filter', entry[1]);
        if (!options.makeButton) button.addEventListener('click', apply);
        button.dataset.filter = entry[0];
        filterBox.appendChild(button);
      });
      toolbar.appendChild(filterBox);
    }

    // 留言等「只读来源」的栏目不允许手工新增，避免出现前端永远不会展示的空条目。
    if (options.allowCreate !== false) {
      var createButton = options.makeButton
        ? options.makeButton('+ 新建', 'button button-small button-primary', create)
        : el('button', 'button button-small button-primary', '+ 新建');
      if (!options.makeButton) createButton.addEventListener('click', create);
      toolbar.appendChild(createButton);
    }

    var batchButton = options.makeButton
      ? options.makeButton('批量删除', 'button button-small button-remove', batchDelete)
      : el('button', 'button button-small button-remove', '批量删除');
    if (!options.makeButton) batchButton.addEventListener('click', batchDelete);
    toolbar.appendChild(batchButton);
    head.appendChild(toolbar);
    wrap.appendChild(head);

    var statusLine = el('p', 'manage-list__status', '');
    statusLine.setAttribute('role', 'status');
    wrap.appendChild(statusLine);

    var pager = el('div', 'manage-list__pager');
    pager.setAttribute('aria-label', '列表分页');
    wrap.appendChild(pager);

    var table = el('div', 'manage-list__table');
    wrap.appendChild(table);
    host.appendChild(wrap);

    function syncFilters() {
      Array.prototype.forEach.call(filterBox.querySelectorAll('.manage-list__filter'), function (button) {
        button.classList.toggle('is-active', button.dataset.filter === filter);
      });
    }

    function visibleIndices() {
      var result = [];
      items.forEach(function (item, index) {
        if (query && textOf(item).indexOf(query) < 0) return;
        if (filter === 'done' && !(item && item.done === true)) return;
        if (filter === 'pending' && !(item && (item.done === false || item.pending === true))) return;
        result.push(index);
      });
      return result;
    }

    function isLocked(item, index) {
      if (key === 'status' && typeof options.isOtherOwner === 'function' && options.isOtherOwner(index)) return '仅对应账号可删除此状态';
      if (key === 'articles') {
        var role = articleRoleOf(item, options.accountNames || {});
        if (role && state.role && role !== state.role) return '仅文章作者可删除此文章';
      }
      return '';
    }

    // 重渲染会清空行节点，滚动位置也要跟着记住并复位，否则用户点一次编辑就跳回顶部。
    var scroller = document.getElementById('editor');
    function rememberScroll() {
      ui.scrollTop = scroller ? scroller.scrollTop : 0;
      ui.pageTop = window.pageYOffset || document.documentElement.scrollTop || 0;
    }
    if (scroller) scroller.addEventListener('scroll', rememberScroll, { passive: true });
    window.addEventListener('scroll', rememberScroll, { passive: true });
    function restoreScroll() {
      if (!ui.scrollTop && !ui.pageTop) return;
      window.requestAnimationFrame(function () {
        if (scroller) scroller.scrollTop = ui.scrollTop || 0;
        if (ui.pageTop) window.scrollTo(0, ui.pageTop);
      });
    }

    function renderPager(total, totalPages) {
      pager.replaceChildren();
      var info = el('span', 'manage-list__pager-info', '共 ' + total + ' 条 · 第 ' + (ui.page + 1) + ' / ' + totalPages + ' 页 · 每页 ' + PAGE_SIZE + ' 条');
      pager.appendChild(info);
      if (totalPages <= 1) return;
      var nav = el('div', 'manage-list__pager-nav');
      var first = options.makeButton
        ? options.makeButton('« 首页', 'button button-small button-outline', goFirst)
        : el('button', 'button button-small button-outline', '« 首页');
      if (!options.makeButton) first.addEventListener('click', goFirst);
      first.disabled = ui.page <= 0;
      nav.appendChild(first);
      var prev = options.makeButton
        ? options.makeButton('‹ 上一页', 'button button-small button-outline', goPrev)
        : el('button', 'button button-small button-outline', '‹ 上一页');
      if (!options.makeButton) prev.addEventListener('click', goPrev);
      prev.disabled = ui.page <= 0;
      nav.appendChild(prev);
      var next = options.makeButton
        ? options.makeButton('下一页 ›', 'button button-small button-outline', goNext)
        : el('button', 'button button-small button-outline', '下一页 ›');
      if (!options.makeButton) next.addEventListener('click', goNext);
      next.disabled = ui.page >= totalPages - 1;
      nav.appendChild(next);
      var last = options.makeButton
        ? options.makeButton('末页 »', 'button button-small button-outline', goLast)
        : el('button', 'button button-small button-outline', '末页 »');
      if (!options.makeButton) last.addEventListener('click', goLast);
      last.disabled = ui.page >= totalPages - 1;
      nav.appendChild(last);
      pager.appendChild(nav);

      function goFirst() { ui.page = 0; expanded = -1; ui.expanded = -1; renderRows(); }
      function goPrev() { ui.page = Math.max(0, ui.page - 1); expanded = -1; ui.expanded = -1; renderRows(); }
      function goNext() { ui.page = Math.min(totalPages - 1, ui.page + 1); expanded = -1; ui.expanded = -1; renderRows(); }
      function goLast() { ui.page = totalPages - 1; expanded = -1; ui.expanded = -1; renderRows(); }
    }

    function renderRows() {
      table.replaceChildren();
      var allIndices = visibleIndices();
      var totalPages = Math.max(1, Math.ceil(allIndices.length / PAGE_SIZE));
      if (ui.page > totalPages - 1) ui.page = totalPages - 1;
      if (ui.page < 0) ui.page = 0;
      renderPager(allIndices.length, totalPages);
      var indices = allIndices.slice(ui.page * PAGE_SIZE, (ui.page + 1) * PAGE_SIZE);
      if (!indices.length) {
        var empty = el('div', 'manage-list__empty-wrap');
        empty.appendChild(el('p', 'manage-list__empty', query || filter !== 'all'
          ? '没有匹配的条目。'
          : (options.allowCreate === false
            ? (options.emptyText || '这里还没有条目。')
            : '这里还没有条目，点「+ 新建」开始添加。')));
        if (query || filter !== 'all') {
          var reset = el('button', 'button button-small button-outline', '清除搜索与筛选');
          reset.type = 'button';
          reset.addEventListener('click', function () {
            query = ''; filter = 'all'; ui.query = ''; ui.filter = 'all'; ui.page = 0;
            search.value = ''; syncFilters(); renderRows();
          });
          empty.appendChild(reset);
        }
        table.appendChild(empty);
        return;
      }
      indices.forEach(function (index) {
        var item = items[index];
        var row = el('div', 'manage-list__row');
        var check = el('input', 'manage-list__check');
        check.type = 'checkbox';
        check.checked = !!selected[index];
        check.setAttribute('aria-label', '选择「' + titleOf(item, index) + '」');
        check.addEventListener('change', function () {
          if (check.checked) selected[index] = true; else delete selected[index];
        });
        row.appendChild(check);

        var thumb = el('div', 'manage-list__thumb');
        var url = thumbOf(item);
        if (url) {
          var img = el('img');
          img.src = url;
          img.alt = '';
          img.loading = 'lazy';
          thumb.appendChild(img);
        } else {
          thumb.appendChild(el('span', 'manage-list__thumb-placeholder', '▧'));
        }
        row.appendChild(thumb);

        var info = el('div', 'manage-list__info');
        info.appendChild(el('strong', 'manage-list__title', titleOf(item, index)));
        var summary = summaryOf(item);
        if (summary) info.appendChild(el('span', 'manage-list__summary', summary));
        row.appendChild(info);

        var meta = el('div', 'manage-list__meta');
        var time = timeOf(item);
        var place = placeOf(item);
        if (time) meta.appendChild(el('span', null, time));
        if (place) meta.appendChild(el('span', 'manage-list__place', place));
        if (options.showAuthor && item && item.author) meta.appendChild(el('span', 'manage-list__author', '作者 ' + String(item.author)));
        row.appendChild(meta);

        var status = statusOf(item);
        var badge = el('span', 'manage-list__badge' + (status ? ' ' + status.cls : ''), status ? status.label : '—');
        row.appendChild(badge);

        var actions = el('div', 'manage-list__actions');
        var editButton = options.makeButton
          ? options.makeButton('编辑', 'button button-small button-outline', function () { toggleEditor(index, row); })
          : el('button', 'button button-small button-outline', '编辑');
        if (!options.makeButton) editButton.addEventListener('click', function () { toggleEditor(index, row); });
        actions.appendChild(editButton);
        var deleteButton = options.makeButton
          ? options.makeButton('删除', 'button button-small button-remove', function () { removeOne(item, index); })
          : el('button', 'button button-small button-remove', '删除');
        if (!options.makeButton) deleteButton.addEventListener('click', function () { removeOne(item, index); });
        var lock = isLocked(item, index);
        if (lock) { deleteButton.disabled = true; deleteButton.title = lock; }
        actions.appendChild(deleteButton);
        row.appendChild(actions);

        row.addEventListener('click', function (event) {
          if (event.target.closest('button, input, a, .manage-list__editor')) return;
          toggleEditor(index, row);
        });
        table.appendChild(row);

        if (expanded === index) {
          var editor = el('div', 'manage-list__editor');
          if (typeof options.addObjectFields === 'function') {
            options.addObjectFields(editor, item, path.concat(index), 1);
          } else {
            editor.appendChild(el('p', 'manage-list__empty', '编辑器不可用。'));
          }
          table.appendChild(editor);
        }
      });
    }

    function toggleEditor(index, row) {
      expanded = expanded === index ? -1 : index;
      ui.expanded = expanded;
      renderRows();
    }

    function create() {
      var template = (options.rowDefaults && typeof options.rowDefaults === 'object') ? options.rowDefaults : null;
      var next = template ? JSON.parse(JSON.stringify(template)) : {};
      if ('id' in next) {
        next.id = items.reduce(function (max, item) { return Math.max(max, Number(item && item.id) || 0); }, 0) + 1;
      }
      if ('code' in next) next.code = String(Date.now());
      if ('timestamp' in next) next.timestamp = Math.floor(Date.now() / 1000);
      if (key === 'articles') {
        // 作者不在表单里填写：优先用站点设置里的男女昵称，取不到再退回账号名。
        var resolvedAuthor = typeof options.resolveArticleAuthor === 'function' ? options.resolveArticleAuthor(state.role) : '';
        next.author = resolvedAuthor || (options.authorNames && options.authorNames[state.role]) || (options.accountNames && options.accountNames[state.role]) || state.role || '';
      }
      /* 栏目自有的默认值（时间轴默认发布时间、按编辑者位置补天气）由调用方补齐，
       * 通用列表不猜业务语义。 */
      if (typeof options.onCreateItem === 'function') {
        try { options.onCreateItem(next, key, items); } catch (error) { if (window.console) console.warn('onCreateItem failed', error); }
      }
      items.push(next);
      if (typeof options.setDirty === 'function') options.setDirty(true);
      expanded = items.length - 1;
      ui.expanded = expanded;
      query = ''; filter = 'all'; ui.query = ''; ui.filter = 'all';
      ui.page = Math.floor((items.length - 1) / PAGE_SIZE);
      if (search) search.value = '';
      syncFilters();
      renderRows();
    }

    async function removeOne(item, index) {
      var lock = isLocked(item, index);
      if (lock) { statusLine.textContent = lock; return; }
      if (!await window.LGModal.confirm('确认删除「' + titleOf(item, index) + '」？')) return;
      items.splice(index, 1);
      delete selected[index];
      if (expanded === index) expanded = -1;
      if (expanded > index) expanded -= 1;
      ui.expanded = expanded;
      if (typeof options.setDirty === 'function') options.setDirty(true);
      renderRows();
      statusLine.textContent = '已删除 1 个条目，请记得保存更改。';
    }

    async function batchDelete() {
      var indices = Object.keys(selected).map(Number).filter(function (index) {
        return index >= 0 && index < items.length && !isLocked(items[index], index);
      });
      if (!indices.length) { statusLine.textContent = '请先勾选要删除的条目。'; return; }
      if (!await window.LGModal.confirm('确认删除选中的 ' + indices.length + ' 个条目？')) return;
      indices.sort(function (a, b) { return b - a; }).forEach(function (index) { items.splice(index, 1); });
      selected = Object.create(null);
      expanded = -1; ui.expanded = -1;
      if (typeof options.setDirty === 'function') options.setDirty(true);
      renderRows();
      statusLine.textContent = '已删除 ' + indices.length + ' 个条目，请记得保存更改。';
    }

    syncFilters();
    renderRows();
    restoreScroll();
  }

  window.LGManageList = { mount: mount };
}());
