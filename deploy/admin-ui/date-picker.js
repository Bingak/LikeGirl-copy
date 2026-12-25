/* 日期选择器：替换浏览器原生 date 控件（各平台样式不一、移动端弹窗很丑）。
 *
 * 只负责交互与取值，校验仍交给 admin-search-date.js 的 normalizeDateInput，
 * 避免出现两套日期规则。监听器在模块级别只注册一次，避免字段重建时累积。
 */
(function () {
  'use strict';

  var MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
  var WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
  var openPicker = null;

  function pad(value) { return String(value).padStart(2, '0'); }

  function toDateString(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function parseDateString(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
    if (!match) return null;
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return null;
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function closeAll() {
    if (!openPicker) return;
    var picker = openPicker;
    openPicker = null;
    if (picker.popup) picker.popup.hidden = true;
    if (picker.wrap) picker.wrap.classList.remove('is-open');
    if (picker.input) picker.input.setAttribute('aria-expanded', 'false');
  }

  // 按输入框的位置摆放弹层，并保证不超出视口。
  // 后台的二级弹窗是 <dialog>，其入场动画带有 transform，会改变 fixed 的包含块；
  // 弹层挂进 dialog 时改用 absolute，并把视口坐标换算成 dialog 内容盒坐标。
  function place(picker) {
    var popup = picker.popup;
    if (!popup || popup.hidden) return;
    var host = picker.host || document.body;
    var inDialog = host !== document.body;
    var rect = picker.wrap.getBoundingClientRect();
    var viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    var viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    var box = inDialog ? host.getBoundingClientRect() : null;
    // 窄屏下 dialog 可滚动：弹层限高并内部滚动，避免把 dialog 撑出滚动条。
    if (inDialog) {
      var maxHeight = Math.max(140, host.clientHeight - 24);
      if (popup.style.maxHeight !== maxHeight + 'px') popup.style.maxHeight = maxHeight + 'px';
    } else if (popup.style.maxHeight) {
      popup.style.maxHeight = '';
    }
    var width = popup.offsetWidth || 284;
    var height = popup.offsetHeight || 340;
    // 可视范围：视口内缩 12px；在 dialog 里再收紧到对话框的 padding 盒。
    var minLeft = 12, maxLeft = Math.max(12, viewportWidth - width - 12);
    var minTop = 12, maxTop = Math.max(12, viewportHeight - height - 12);
    if (box) {
      var leftEdge = box.left + host.clientLeft;
      var topEdge = box.top + host.clientTop;
      minLeft = Math.max(minLeft, leftEdge + 12);
      maxLeft = Math.min(maxLeft, leftEdge + host.clientWidth - width - 12);
      if (maxLeft < minLeft) maxLeft = minLeft;
      minTop = Math.max(minTop, topEdge + 12);
      maxTop = Math.min(maxTop, topEdge + host.clientHeight - height - 12);
      if (maxTop < minTop) maxTop = minTop;
    }
    var left = Math.min(Math.max(rect.left, minLeft), maxLeft);
    var limitBottom = box ? Math.min(box.top + host.clientTop + host.clientHeight - 12, viewportHeight - 12) : viewportHeight - 12;
    var top = rect.bottom + 8;
    if (top + height > limitBottom) {
      var above = rect.top - height - 8;
      top = above >= minTop ? above : Math.max(minTop, Math.min(maxTop, limitBottom - height));
    }
    if (top < minTop) top = minTop;
    if (box) {
      left = left - (box.left + host.clientLeft) + host.scrollLeft;
      top = top - (box.top + host.clientTop) + host.scrollTop;
    }
    popup.style.left = Math.round(left) + 'px';
    popup.style.top = Math.round(top) + 'px';
  }

  function reposition() {
    if (openPicker) place(openPicker);
  }

  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);

  // 模块级监听器：只在脚本加载时注册一次，字段被 app.js 重建也不会叠加。
  document.addEventListener('click', function (event) {
    if (!openPicker) return;
    if (openPicker.wrap && openPicker.wrap.contains(event.target)) return;
    if (openPicker.popup && openPicker.popup.contains(event.target)) return;
    // 点输入框聚焦时会先打开弹层盖住输入框，mouseup 落到弹层按钮上，
    // 浏览器把 click 的 target 解析成弹层与输入框的共同祖先 <dialog>。
    // 这种情况不算点在外面，否则日历刚打开就被自己关掉。
    if (openPicker.host && openPicker.host !== document.body
        && openPicker.host.contains(event.target)) return;
    closeAll();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeAll();
  });

  function build(picker) {
    var popup = document.createElement('div');
    popup.className = 'date-picker-popup';
    popup.hidden = true;
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '选择日期');

    var head = document.createElement('div');
    head.className = 'date-picker-head';
    var prev = document.createElement('button');
    prev.type = 'button'; prev.className = 'date-picker-nav'; prev.setAttribute('aria-label', '上个月'); prev.innerHTML = '‹';
    var title = document.createElement('div');
    title.className = 'date-picker-title';
    var next = document.createElement('button');
    next.type = 'button'; next.className = 'date-picker-nav'; next.setAttribute('aria-label', '下个月'); next.innerHTML = '›';
    head.appendChild(prev); head.appendChild(title); head.appendChild(next);

    var grid = document.createElement('div');
    grid.className = 'date-picker-grid';

    var foot = document.createElement('div');
    foot.className = 'date-picker-foot';
    var todayBtn = document.createElement('button');
    todayBtn.type = 'button'; todayBtn.className = 'date-picker-action'; todayBtn.textContent = '今天';
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button'; clearBtn.className = 'date-picker-action date-picker-action--ghost'; clearBtn.textContent = '清除';
    foot.appendChild(todayBtn); foot.appendChild(clearBtn);

    popup.appendChild(head); popup.appendChild(grid); popup.appendChild(foot);
    // 弹层挂到 body 并用 fixed 定位：后台字段容器有 overflow:hidden 与入场动画，
    // 放在字段内部会被裁切、被后面的输入框盖住，导致看不到也点不到。
    document.body.appendChild(popup);
    picker.popup = popup; picker.grid = grid; picker.title = title;

    function render() {
      var cursor = picker.cursor;
      title.textContent = cursor.getFullYear() + ' 年 ' + MONTHS[cursor.getMonth()];
      grid.textContent = '';
      WEEKDAYS.forEach(function (label) {
        var cell = document.createElement('span');
        cell.className = 'date-picker-weekday';
        cell.textContent = label;
        grid.appendChild(cell);
      });
      var first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      var offset = (first.getDay() + 6) % 7;
      var start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
      var selected = parseDateString(picker.input.value);
      var today = new Date(); today.setHours(0, 0, 0, 0);
      for (var i = 0; i < 42; i += 1) {
        var day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        var key = toDateString(day);
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'date-picker-day';
        button.textContent = String(day.getDate());
        button.dataset.date = key;
        if (day.getMonth() !== cursor.getMonth()) button.classList.add('is-outside');
        if (key === toDateString(today)) button.classList.add('is-today');
        if (selected && key === toDateString(selected)) button.classList.add('is-selected');
        if (picker.max && key > picker.max) { button.disabled = true; button.classList.add('is-disabled'); }
        button.setAttribute('aria-label', key);
        grid.appendChild(button);
      }
    }

    function commit(value) {
      picker.input.value = value;
      picker.input.dispatchEvent(new Event('input', { bubbles: true }));
      picker.input.dispatchEvent(new Event('change', { bubbles: true }));
      closeAll();
      picker.input.focus();
    }

    prev.addEventListener('click', function (event) { event.preventDefault(); picker.cursor = new Date(picker.cursor.getFullYear(), picker.cursor.getMonth() - 1, 1); render(); });
    next.addEventListener('click', function (event) { event.preventDefault(); picker.cursor = new Date(picker.cursor.getFullYear(), picker.cursor.getMonth() + 1, 1); render(); });
    grid.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('.date-picker-day') : null;
      if (!target || target.disabled) return;
      event.preventDefault();
      commit(target.dataset.date);
    });
    todayBtn.addEventListener('click', function (event) {
      event.preventDefault();
      var value = toDateString(new Date());
      if (picker.max && value > picker.max) value = picker.max;
      commit(value);
    });
    clearBtn.addEventListener('click', function (event) { event.preventDefault(); commit(''); });
    picker.render = render;
  }

  function attach(input, options) {
    if (!input || input.dataset.lgDatePicker === '1') return null;
    options = options || {};
    input.dataset.lgDatePicker = '1';
    input.type = 'text';
    input.setAttribute('inputmode', 'numeric');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-haspopup', 'dialog');
    input.setAttribute('aria-expanded', 'false');
    if (!input.placeholder) input.placeholder = 'YYYY-MM-DD';

    var wrap = document.createElement('div');
    wrap.className = 'date-picker-field';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'date-picker-toggle';
    toggle.setAttribute('aria-label', '打开日历选择日期');
    toggle.textContent = '📅';
    wrap.appendChild(toggle);

    var picker = {
      input: input,
      wrap: wrap,
      max: typeof options.max === 'string' ? options.max : '',
      cursor: parseDateString(input.value) || new Date()
    };
    build(picker);

    function open() {
      if (openPicker && openPicker !== picker) closeAll();
      openPicker = picker;
      // 后台的二级弹窗用的是 <dialog>（顶层 top-layer）。popup 挂在 body 上时
      // 会被 dialog 的顶层遮罩压住，只能从弹窗外面看见、点不到，所以在打开前
      // 把 popup 挪进最近的 dialog 里，保证它和日期输入框处在同一层。
      var host = document.body;
      if (input.closest) {
        var dialog = input.closest('dialog');
        if (dialog && dialog.open) host = dialog;
      }
      if (picker.popup.parentNode !== host) host.appendChild(picker.popup);
      picker.host = host;
      picker.popup.style.position = host === document.body ? 'fixed' : 'absolute';
      picker.cursor = parseDateString(input.value) || new Date();
      picker.render();
      picker.popup.hidden = false;
      place(picker);
      // 字体/内容加载后高度可能变化，下一帧再校准一次；dialog 入场动画
      // 结束时 transform 归位，再校准一次，避免缩放期间的坐标误差。
      window.requestAnimationFrame(function () { place(picker); });
      if (dialog && host === dialog && dialog.addEventListener) {
        dialog.addEventListener('animationend', reposition, { once: true });
      }
      wrap.classList.add('is-open');
      input.setAttribute('aria-expanded', 'true');
    }

    toggle.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (picker.popup.hidden) open(); else closeAll();
    });
    input.addEventListener('focus', function () { if (picker.popup.hidden) open(); });
    input.addEventListener('click', function () { if (picker.popup.hidden) open(); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeAll();
      if (event.key === 'ArrowDown') { event.preventDefault(); open(); }
    });
    return picker;
  }

  window.LGDatePicker = {
    attach: attach,
    close: closeAll,
    isOpen: function () { return !!openPicker; },
    toDateString: toDateString,
    parseDateString: parseDateString
  };
})();
