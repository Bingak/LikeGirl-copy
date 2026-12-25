/* Site-styled in-page prompts for the admin workbench.
   Replaces window.prompt/confirm so every external-info dialog matches the site UI. */
(function () {
  'use strict';

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = String(text);
    return element;
  }

  function activeDialog() {
    return document.querySelector('dialog.lg-modal');
  }

  function closeAll() {
    var open = activeDialog();
    if (open && typeof open.close === 'function') open.close();
  }

  function buildField(spec, dialog) {
    var field = spec || {};
    var wrap = node('label', 'lg-modal__field');
    wrap.appendChild(node('span', 'lg-modal__label', field.label || field.name || ''));
    var control;
    if (field.type === 'select') {
      // 自绘下拉：原生 select 每个浏览器的选项面板样式都不一样，且无法与站内 UI 对齐。
      // 值仍然写进一个隐藏 input，这样 values() 的 [data-lg-modal-field] 收集逻辑保持不变。
      var hidden = node('input');
      hidden.type = 'hidden';
      hidden.value = field.value != null ? String(field.value) : '';
      var choices = (field.options || []).map(function (option) {
        return {
          value: option && option.value != null ? String(option.value) : '',
          label: option && option.label != null ? String(option.label) : String(option && option.value || '')
        };
      });
      var dropdown = window.LGDropdown && typeof window.LGDropdown.create === 'function'
        ? window.LGDropdown.create({
            value: hidden.value,
            placeholder: field.placeholder ? String(field.placeholder) : '请选择',
            ariaLabel: field.label || field.name || '请选择',
            searchable: false,
            options: choices,
            // dialog 在 top-layer，挂在 body 的浮层会被遮罩挡住，需要放进 dialog 内部。
            panelHost: dialog || null,
            onChange: function (value) { hidden.value = value; }
          })
        : null;
      if (dropdown) {
        wrap.classList.add('lg-modal__field--dropdown');
        if (field.name) hidden.dataset.lgModalField = String(field.name);
        wrap.appendChild(hidden);
        wrap.appendChild(dropdown.element.parentNode);
        return wrap;
      }
      // LGDropdown 未加载时退回原生 select，保证弹窗仍然可用。
      control = node('select', 'field-input lg-modal__input');
      (field.options || []).forEach(function (option) {
        var item = document.createElement('option');
        item.value = option.value != null ? String(option.value) : '';
        item.textContent = option.label != null ? String(option.label) : item.value;
        if (String(field.value || '') === item.value) item.selected = true;
        control.appendChild(item);
      });
    } else if (field.type === 'list') {
      // 长列表（如高德搜索结果）：值写入隐藏 input，选项渲染成可上下滑动的列表，
      // 避免在 dialog 内用下拉面板时被裁切、无法滚动。
      var listHidden = node('input');
      listHidden.type = 'hidden';
      var listOptions = field.options || [];
      var listValue = field.value != null ? String(field.value) : '';
      if (listValue === '' && listOptions.length) listValue = String(listOptions[0].value);
      listHidden.value = listValue;
      var list = node('div', 'lg-modal__list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', field.label || field.name || '请选择');
      list.setAttribute('tabindex', '0');
      function syncListSelection() {
        Array.prototype.forEach.call(list.querySelectorAll('.lg-modal__list-item'), function (item) {
          var selected = item.getAttribute('data-value') === listValue;
          item.setAttribute('aria-selected', selected ? 'true' : 'false');
        });
      }
      listOptions.forEach(function (option) {
        var value = option && option.value != null ? String(option.value) : '';
        var labelText = option && option.label != null ? String(option.label) : value;
        var hintText = option && option.hint != null ? String(option.hint) : '';
        var item = node('button', 'lg-modal__list-item');
        item.type = 'button';
        item.setAttribute('role', 'option');
        item.setAttribute('data-value', value);
        item.appendChild(node('span', 'lg-modal__list-item-label', labelText));
        if (hintText) item.appendChild(node('span', 'lg-modal__list-item-hint', hintText));
        item.appendChild(node('span', 'lg-modal__list-item-mark', '\u2713'));
        item.addEventListener('click', function () {
          listValue = value;
          listHidden.value = value;
          syncListSelection();
          item.focus();
        });
        list.appendChild(item);
      });
      syncListSelection();
      wrap.classList.add('lg-modal__field--list');
      if (field.name) listHidden.dataset.lgModalField = String(field.name);
      wrap.appendChild(listHidden);
      wrap.appendChild(list);
      return wrap;
    } else if (field.type === 'date') {
      control = node('input', 'field-input lg-modal__input');
      control.type = 'text';
      control.setAttribute('inputmode', 'numeric');
      control.setAttribute('autocomplete', 'off');
      control.value = field.value != null ? String(field.value) : '';
      control.placeholder = field.placeholder ? String(field.placeholder) : 'YYYY-MM-DD';
    } else if (field.type === 'textarea') {
      control = node('textarea', 'field-input lg-modal__input');
      control.rows = 4;
      control.value = field.value != null ? String(field.value) : '';
      if (field.placeholder) control.placeholder = String(field.placeholder);
    } else {
      control = node('input', 'field-input lg-modal__input');
      control.type = field.type === 'password' ? 'password' : 'text';
      control.value = field.value != null ? String(field.value) : '';
      if (field.placeholder) control.placeholder = String(field.placeholder);
    }
    if (field.name) control.dataset.lgModalField = String(field.name);
    wrap.appendChild(control);
    // attach 会把 input 包进 .date-picker-field，必须在 input 已入 DOM 之后调用。
    if (field.type === 'date' && window.LGDatePicker && typeof window.LGDatePicker.attach === 'function') {
      window.LGDatePicker.attach(control, {});
    }
    return wrap;
  }

  function open(spec, resolve) {
    var options = spec || {};
    var dialog = node('dialog', 'lg-modal');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('role', 'dialog');
    if (options.title) dialog.setAttribute('aria-label', String(options.title));

    var head = node('div', 'lg-modal__head');
    var heading = node('div', 'lg-modal__heading');
    heading.appendChild(node('div', 'eyebrow', options.eyebrow || '内容管理'));
    heading.appendChild(node('h2', null, options.title || '请输入'));
    head.appendChild(heading);
    dialog.appendChild(head);

    var body = node('div', 'lg-modal__body');
    if (options.description) body.appendChild(node('p', 'lg-modal__desc', options.description));
    var fields = options.fields || [];
    fields.forEach(function (field) { body.appendChild(buildField(field, dialog)); });
    var message = node('p', 'captcha-hint lg-modal__message');
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');
    body.appendChild(message);
    dialog.appendChild(body);

    var actions = node('div', 'dialog-actions lg-modal__actions');
    var cancel = node('button', 'button button-outline', options.cancelText || '取消');
    cancel.type = 'button';
    var confirm = node('button', 'button button-primary', options.confirmText || '确定');
    confirm.type = 'button';
    if (options.cancelText === '') cancel.hidden = true;
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    dialog.appendChild(actions);

    var settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      if (window.LGDropdown && typeof window.LGDropdown.close === 'function') window.LGDropdown.close();
      if (typeof dialog.close === 'function') dialog.close();
      if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
      resolve(value);
    }
    function values() {
      var result = {};
      Array.prototype.forEach.call(dialog.querySelectorAll('[data-lg-modal-field]'), function (control) {
        result[control.dataset.lgModalField] = control.value;
      });
      return result;
    }
    cancel.addEventListener('click', function () { finish(null); });
    confirm.addEventListener('click', function () {
      var result = values();
      if (typeof options.validate === 'function') {
        var error = options.validate(result);
        if (error) { message.textContent = String(error); return; }
      }
      finish(result);
    });
    dialog.addEventListener('cancel', function (event) { event.preventDefault(); finish(null); });
    dialog.addEventListener('click', function (event) {
      if (event.target !== dialog) return;
      // 点弹窗空白处才算取消。日期选择器这类控件会在 mousedown/focus 时把弹层
      // 插进 <dialog> 并盖住输入框，此时 mouseup 命中的是弹层里的按钮，
      // 浏览器会把 click 的 target 解析成二者共同的祖先（也就是 dialog），
      // 不能据此关闭弹窗，否则点日期输入框会连带整个窗口一起消失。
      if (window.LGDatePicker && typeof window.LGDatePicker.isOpen === 'function'
          && window.LGDatePicker.isOpen()) return;
      finish(null);
    });
    dialog.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA'
          && !(event.target.closest && event.target.closest('.lg-dropdown'))) {
        event.preventDefault(); confirm.click();
      }
    });

    document.body.appendChild(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', 'open');
    var first = dialog.querySelector('[data-lg-modal-field]');
    if (first && first.type !== 'hidden') {
      try { first.focus(); first.select && first.select(); } catch (_) {}
    } else {
      var firstTrigger = dialog.querySelector('.lg-dropdown__trigger');
      if (firstTrigger) firstTrigger.focus(); else confirm.focus();
    }
  }

  function prompt(options) {
    closeAll();
    return new Promise(function (resolve) { open(options, resolve); });
  }

  function confirmMessage(options) {
    var spec = typeof options === 'string'
      ? { description: options, title: '请确认', confirmText: '确定', cancelText: '取消' }
      : options || {};
    spec.fields = [];
    return prompt(spec).then(function (value) { return !!value; });
  }

  function alertMessage(options) {
    var spec = typeof options === 'string' ? { description: options, title: '提示' } : options || {};
    spec.fields = [];
    if (!spec.confirmText) spec.confirmText = '知道了';
    spec.cancelText = '';
    return prompt(spec);
  }

  window.LGModal = { prompt: prompt, confirm: confirmMessage, alert: alertMessage };
})();
