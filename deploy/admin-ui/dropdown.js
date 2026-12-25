/* 自绘下拉菜单：替代浏览器原生 select（各端样式不一致、选项里无法放操作按钮）。
 * 与 date-picker.js 保持一致的做法：弹层挂到 body、position:fixed、按触发按钮的
 * getBoundingClientRect 定位，模块级只注册一次 document 点击/Esc 监听器。
 * 对外只暴露 window.LGDropdown.create(config)，返回 { element, open, close,
 * setValue, getValue, refresh }。 */
(function () {
  'use strict';

  var openDropdown = null;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function normalizeOption(option) {
    if (option == null) return null;
    if (typeof option !== 'object') return { value: String(option), label: String(option), raw: null };
    var value = option.value == null ? '' : String(option.value);
    var label = option.label != null ? String(option.label)
      : (option.title != null ? String(option.title) : (option.name != null ? String(option.name) : value));
    return { value: value, label: label, raw: option };
  }

  function place(instance) {
    var panel = instance.panel;
    if (!panel || panel.hidden) return;
    var rect = instance.trigger.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    // 弹层宽度跟随触发按钮但不超过 320px：面板挂在 body 上时 min-width:100% 会变成整页宽度。
    var vwCap = Math.min(320, Math.round(vw * 0.92));
    panel.style.minWidth = Math.max(120, Math.min(Math.round(rect.width), vwCap)) + 'px';
    var width = panel.offsetWidth || 220;
    var height = panel.offsetHeight || 240;
    // panelHost：把弹层放进 <dialog> 等「顶层」容器内部（top-layer 会挡住 body 上的浮层），
    // 此时改用 absolute 定位，坐标相对宿主盒子换算。
    var host = instance.host;
    var left = rect.left;
    var top = rect.bottom + 6;
    var placedUp = false;
    if (host) {
      var hostRect = host.getBoundingClientRect();
      left = rect.left - hostRect.left + host.scrollLeft;
      top = rect.bottom - hostRect.top + host.scrollTop + 6;
      var hostWidth = host.clientWidth + host.scrollLeft;
      var hostHeight = host.clientHeight + host.scrollTop;
      if (left + width > hostWidth - 8) left = Math.max(8, hostWidth - width - 8);
      if (left < 8) left = 8;
      // 优先向下展开；放不下就向上；都放不进宿主时，收进宿主内，避免把宿主撑出滚动条。
      if (top + height > hostHeight - 6) {
        var aboveHost = rect.top - hostRect.top + host.scrollTop - height - 6;
        if (aboveHost >= 4) { top = aboveHost; placedUp = true; }
        else top = Math.max(4, Math.min(top, hostHeight - height - 6));
      }
    } else {
      if (left + width > vw - 12) left = Math.max(12, Math.min(left, vw - width - 12));
      if (left < 12) left = 12;
      if (top + height > vh - 12) {
        var above = rect.top - height - 6;
        top = above >= 12 ? above : Math.max(12, vh - height - 12);
        placedUp = above >= 12;
      }
    }
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
    // 向上展开时把弹层动画原点翻转到下沿，出入场更自然。
    panel.classList.toggle('lg-dropdown__panel--up', placedUp);
  }

  function closeAll() {
    if (!openDropdown) return;
    var instance = openDropdown;
    openDropdown = null;
    if (instance.trigger) instance.trigger.setAttribute('aria-expanded', 'false');
    if (instance.wrap) instance.wrap.classList.remove('is-open');
    var panel = instance.panel;
    if (!panel) return;
    // 关闭时先播放收起动画，再真正隐藏；期间若重新打开则取消这次隐藏。
    panel.classList.remove('is-opening');
    panel.classList.add('is-closing');
    window.setTimeout(function () {
      if (openDropdown === instance) return;
      panel.hidden = true;
      panel.classList.remove('is-closing');
    }, 130);
  }

  function reposition() { if (openDropdown) place(openDropdown); }

  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);

  document.addEventListener('click', function (event) {
    if (!openDropdown) return;
    if (openDropdown.wrap && openDropdown.wrap.contains(event.target)) return;
    if (openDropdown.panel && openDropdown.panel.contains(event.target)) return;
    closeAll();
  });

  document.addEventListener('keydown', function (event) {
    var instance = openDropdown;
    if (!instance) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAll();
      if (instance.trigger) instance.trigger.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      instance._move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter' && instance.search && document.activeElement === instance.search) {
      event.preventDefault();
      instance._chooseActive();
    }
  });

  function create(config) {
    config = config || {};

    var wrap = el('div', 'lg-dropdown' + (config.wrapClassName ? ' ' + config.wrapClassName : ''));
    var trigger = el('button', 'lg-dropdown__trigger' + (config.className ? ' ' + config.className : ''));
    trigger.type = 'button';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-haspopup', 'listbox');
    if (config.ariaLabel) trigger.setAttribute('aria-label', config.ariaLabel);
    var valueEl = el('span', 'lg-dropdown__value');
    var caret = el('span', 'lg-dropdown__caret', '⌄');
    caret.setAttribute('aria-hidden', 'true');
    trigger.appendChild(valueEl);
    trigger.appendChild(caret);
    wrap.appendChild(trigger);

    // 弹层挂到 body：字段容器有 overflow:hidden 和入场动画，放在里面会被裁切。
    var panel = el('div', 'lg-dropdown__panel');
    panel.hidden = true;
    panel.setAttribute('role', 'listbox');
    if (config.ariaLabel) panel.setAttribute('aria-label', config.ariaLabel);
    var search = el('input', 'lg-dropdown__search');
    search.type = 'search';
    search.placeholder = '搜索选项';
    search.setAttribute('aria-label', '搜索选项');
    search.hidden = true;
    var optionsBox = el('div', 'lg-dropdown__options');
    var footer = el('div', 'lg-dropdown__footer');
    footer.hidden = true;
    panel.appendChild(search);
    panel.appendChild(optionsBox);
    panel.appendChild(footer);
    var host = config.panelHost || null;
    if (host) panel.style.position = 'absolute';
    (host || document.body).appendChild(panel);

    var current = config.value == null ? '' : String(config.value);
    var all = [];
    var visible = [];
    var activeIndex = -1;

    function getOptions() {
      var src = typeof config.options === 'function' ? config.options() : config.options;
      var list = Array.isArray(src) ? src.map(normalizeOption).filter(Boolean) : [];
      if (config.noneLabel != null && !list.some(function (option) { return option.value === ''; })) {
        list.unshift({ value: '', label: String(config.noneLabel), raw: null });
      }
      return list;
    }

    function selectedOption(list) {
      for (var i = 0; i < list.length; i += 1) if (list[i].value === current) return list[i];
      return null;
    }

    function updateTrigger() {
      var option = selectedOption(all);
      valueEl.textContent = option ? option.label : (config.placeholder || '请选择');
      if (option) valueEl.classList.remove('is-placeholder');
      else valueEl.classList.add('is-placeholder');
    }

    function syncActive() {
      var nodes = optionsBox.children;
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i];
        if (!node.classList || !node.classList.contains('lg-dropdown__option')) continue;
        var isSelected = node.getAttribute('data-value') === current;
        node.classList.toggle('is-active', i === activeIndex);
        node.classList.toggle('is-selected', isSelected);
        node.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      }
    }

    function move(step) {
      if (!visible.length) return;
      activeIndex = (activeIndex + step + visible.length) % visible.length;
      syncActive();
      var node = optionsBox.children[activeIndex];
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
    }

    function choose(index) {
      var option = visible[index];
      if (!option) return;
      setValue(option.value);
      closeAll();
      trigger.focus();
    }

    function renderOptions(filter) {
      var query = String(filter || '').trim().toLowerCase();
      visible = all.filter(function (option) {
        return !query || option.label.toLowerCase().indexOf(query) >= 0 || option.value.toLowerCase().indexOf(query) >= 0;
      });
      optionsBox.textContent = '';
      if (!visible.length) {
        optionsBox.appendChild(el('div', 'lg-dropdown__empty', '没有匹配的选项'));
        activeIndex = -1;
        return;
      }
      visible.forEach(function (option, index) {
        var row = el('div', 'lg-dropdown__option');
        row.style.setProperty('--option-index', String(index));
        row.setAttribute('role', 'option');
        row.setAttribute('data-value', option.value);
        var main = el('button', 'lg-dropdown__option-main');
        main.type = 'button';
        var check = el('span', 'lg-dropdown__check', option.value === current ? '✓' : '');
        check.setAttribute('aria-hidden', 'true');
        var label = el('span', 'lg-dropdown__option-label', option.label);
        main.appendChild(check);
        main.appendChild(label);
        main.addEventListener('click', function (event) { event.stopPropagation(); choose(index); });
        row.appendChild(main);
        if (typeof config.optionActions === 'function') {
          var actions = config.optionActions(option) || [];
          actions.forEach(function (action) {
            if (!action) return;
            var button = el('button', 'lg-dropdown__action' + (action.className ? ' ' + action.className : ''), action.label);
            button.type = 'button';
            if (action.aria) button.setAttribute('aria-label', action.aria);
            button.addEventListener('click', function (event) {
              event.stopPropagation();
              if (typeof action.onClick === 'function') action.onClick(option, event);
            });
            row.appendChild(button);
          });
        }
        optionsBox.appendChild(row);
      });
      var selectedIndex = -1;
      visible.forEach(function (option, index) { if (option.value === current) selectedIndex = index; });
      activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
      syncActive();
    }

    function setValue(value, silent) {
      current = value == null ? '' : String(value);
      updateTrigger();
      if (!silent && typeof config.onChange === 'function') config.onChange(current, selectedOption(all));
    }

    function refresh() {
      all = getOptions();
      updateTrigger();
      if (!panel.hidden) renderOptions(search.hidden ? '' : search.value);
    }

    var instance = {
      element: trigger,
      wrap: wrap,
      panel: panel,
      host: host,
      trigger: trigger,
      search: search,
      open: function () {
        if (openDropdown && openDropdown !== instance) closeAll();
        all = getOptions();
        var useSearch = config.searchable === true || (config.searchable !== false && all.length > 8);
        search.hidden = !useSearch;
        search.value = '';
        footer.textContent = '';
        footer.hidden = typeof config.footer !== 'function';
        if (typeof config.footer === 'function') config.footer(footer, instance);
        renderOptions('');
        panel.hidden = false;
        panel.classList.remove('is-closing');
        panel.classList.add('is-opening');
        window.setTimeout(function () { panel.classList.remove('is-opening'); }, 220);
        wrap.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        openDropdown = instance;
        place(instance);
        window.requestAnimationFrame(function () { place(instance); });
        if (!search.hidden) search.focus();
      },
      close: closeAll,
      setValue: setValue,
      getValue: function () { return current; },
      refresh: refresh,
      _move: move,
      _chooseActive: function () { choose(activeIndex); }
    };

    trigger.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (panel.hidden) instance.open();
      else closeAll();
    });
    trigger.addEventListener('keydown', function (event) {
      if (panel.hidden && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        instance.open();
      }
    });
    search.addEventListener('input', function () { renderOptions(search.value); });
    search.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeAll();
        trigger.focus();
      }
    });

    refresh();
    return instance;
  }

  window.LGDropdown = { create: create, close: closeAll };
}());
