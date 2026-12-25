/**
 * LGContextMenuLite — 轻量右键菜单（后台与文章整页共用）
 *
 * 主站的 lg-context-menu.js 依赖 Toastify / PJAX / RemixIcon，后台与 worker 渲染的
 * 整页文章（/page.php）没有这些依赖，因此这里提供一份零依赖实现，菜单项与主站保持一致：
 *   返回上页 / 刷新页面 / 复制页面链接 / 滚到底部 / 返回首页
 *   图片上额外提供：新标签页查看 / 复制图片地址
 *
 * 用法：
 *   <script src=".../context-menu-lite.js" data-back-to-top="true" defer></script>
 *   data-back-to-top="true" 时额外注入右下角「回到顶部」按钮，滚动超过 300px 才出现。
 */
(function (win, doc) {
    'use strict';

    var MENU_ID = 'lg-context-menu-lite';
    var TOP_ID = 'lg-back-to-top-lite';
    var menuEl = null;
    var bound = false;
    var styled = false;

    /* 自带样式：后台、文章整页都没有主站的 UI 样式表，注入一次即可保持三端外观一致。 */
    var CSS = [
        '.lg-context-menu-lite{position:fixed;z-index:2147483000;min-width:172px;padding:6px;',
        'border-radius:12px;background:#fffffdfa;border:1px solid rgba(24,24,27,.12);',
        'box-shadow:0 16px 40px rgba(24,24,27,.18);backdrop-filter:blur(10px);',
        'font:500 13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
        'color:#27272a;animation:lgcmLiteIn .12s ease-out}',
        '.lg-context-menu-lite[hidden]{display:none}',
        '@keyframes lgcmLiteIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}',
        '.lg-context-menu-lite__item{display:block;width:100%;padding:7px 12px;border:0;border-radius:8px;',
        'background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
        '.lg-context-menu-lite__item:hover,.lg-context-menu-lite__item:focus-visible{background:#f4ece8;color:#a9543c;outline:none}',
        '.lg-context-menu-lite__sep{height:1px;margin:5px 8px;background:rgba(24,24,27,.08)}',
        '.lg-back-to-top-lite{position:fixed;right:18px;bottom:24px;z-index:2147482000;display:flex;',
        'align-items:center;justify-content:center;width:42px;height:42px;padding:0;border:1px solid rgba(24,24,27,.1);',
        'border-radius:50%;background:#fffffdfa;color:#a9543c;cursor:pointer;opacity:0;visibility:hidden;',
        'transform:translateY(10px);transition:opacity .2s ease,transform .2s ease,visibility .2s;',
        'box-shadow:0 8px 22px rgba(24,24,27,.16)}',
        '.lg-back-to-top-lite.is-visible{opacity:1;visibility:visible;transform:none}',
        '.lg-back-to-top-lite:hover{background:#f7efe9;transform:translateY(-2px)}',
        '@media(max-width:768px){.lg-back-to-top-lite{right:12px;bottom:16px;width:38px;height:38px}}'
    ].join('');

    function injectStyle() {
        if (styled || doc.getElementById('lg-context-menu-lite-style')) return;
        styled = true;
        var style = doc.createElement('style');
        style.id = 'lg-context-menu-lite-style';
        style.textContent = CSS;
        doc.head.appendChild(style);
    }

    function isTouch() {
        if (win.matchMedia && win.matchMedia('(hover: none) and (pointer: coarse)').matches) return true;
        return win.innerWidth <= 768;
    }

    function toast(text) {
        var el = doc.getElementById('lgnewui-toast') || doc.getElementById('toast');
        if (!el) return;
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(function () { el.classList.remove('show'); }, 1800);
    }

    function copyText(text, okTip) {
        if (!text) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast(okTip || '已复制'); }, function () { fallbackCopy(text, okTip); });
            return;
        }
        fallbackCopy(text, okTip);
    }

    function fallbackCopy(text, okTip) {
        var area = doc.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', 'readonly');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        doc.body.appendChild(area);
        area.select();
        try { doc.execCommand('copy'); toast(okTip || '已复制'); } catch (e) { toast('复制失败，请手动复制'); }
        doc.body.removeChild(area);
    }

    /** 从右键目标向上找链接地址 */
    function findLink(el) {
        if (!el || !el.closest) return '';
        var a = el.closest('a');
        return a && a.href ? a.href : '';
    }

    /** 从右键目标向上找图片地址（含背景图） */
    function findImage(el) {
        if (!el || !el.closest) return '';
        var img = el.closest('img');
        if (img && img.currentSrc) return img.currentSrc;
        if (img && img.src) return img.src;
        var node = el;
        while (node && node !== doc.body) {
            try {
                var bg = win.getComputedStyle(node).backgroundImage;
                if (bg && bg !== 'none') {
                    var m = bg.match(/url\(["']?(.+?)["']?\)/i);
                    if (m) return m[1];
                }
            } catch (e) { /* 忽略跨域样式异常 */ }
            node = node.parentElement;
        }
        return '';
    }

    function scrollToTop() {
        win.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function scrollToBottom() {
        win.scrollTo({ top: doc.documentElement.scrollHeight, behavior: 'smooth' });
    }

    function reloadPage() {
        win.location.reload();
    }

    function goBack() {
        if (win.history.length > 1) win.history.back();
        else win.location.href = '/';
    }

    function goHome() {
        win.location.href = '/';
    }

    /** 根据右键上下文生成菜单项（与主站默认方案一致） */
    function buildItems(ctx) {
        var items = [];
        if (ctx.image) {
            items.push({ label: '新标签页查看', run: function () { win.open(ctx.image, '_blank', 'noopener'); } });
            items.push({ label: '复制图片地址', run: function () { copyText(ctx.image, '图片地址已复制'); } });
            items.push({ separator: true });
        }
        items.push({ label: '返回上页', run: goBack });
        items.push({ label: '刷新页面', run: reloadPage });
        items.push({ label: '复制页面链接', run: function () { copyText(win.location.href, '页面链接已复制'); } });
        items.push({ separator: true });
        items.push({ label: '回到顶部', run: scrollToTop });
        items.push({ label: '滚到底部', run: scrollToBottom });
        if (win.location.pathname !== '/' && win.location.pathname !== '/index.php') {
            items.push({ separator: true });
            items.push({ label: '返回首页', run: goHome });
        }
        return items;
    }

    function ensureMenu() {
        if (menuEl) return menuEl;
        menuEl = doc.createElement('div');
        menuEl.id = MENU_ID;
        menuEl.className = 'lg-context-menu-lite';
        menuEl.setAttribute('role', 'menu');
        menuEl.hidden = true;
        doc.body.appendChild(menuEl);
        return menuEl;
    }

    function dismiss() {
        if (!menuEl || menuEl.hidden) return;
        menuEl.hidden = true;
        menuEl.replaceChildren();
    }

    function position(menu, x, y) {
        menu.style.left = '0px';
        menu.style.top = '0px';
        menu.hidden = false;
        var rect = menu.getBoundingClientRect();
        var left = x;
        var top = y;
        if (left + rect.width > win.innerWidth - 8) left = Math.max(8, win.innerWidth - rect.width - 8);
        if (top + rect.height > win.innerHeight - 8) top = Math.max(8, win.innerHeight - rect.height - 8);
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }

    function show(x, y, ctx) {
        var menu = ensureMenu();
        menu.replaceChildren();
        buildItems(ctx).forEach(function (item) {
            if (item.separator) {
                var hr = doc.createElement('div');
                hr.className = 'lg-context-menu-lite__sep';
                menu.appendChild(hr);
                return;
            }
            var btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'lg-context-menu-lite__item';
            btn.setAttribute('role', 'menuitem');
            btn.textContent = item.label;
            btn.addEventListener('click', function () {
                dismiss();
                item.run();
            });
            menu.appendChild(btn);
        });
        position(menu, x, y);
    }

    function onContextMenu(event) {
        // 触屏设备保持浏览器原生行为（主站也是同样策略）。
        if (isTouch()) return;
        // 输入框内的右键保留原生「剪切/复制/粘贴」，否则编辑器会失去复制粘贴能力。
        var target = event.target;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        event.preventDefault();
        show(event.clientX, event.clientY, { link: findLink(target), image: findImage(target) });
    }

    /* ───────────── 回到顶部按钮 ───────────── */

    function ensureBackToTop() {
        if (doc.getElementById(TOP_ID)) return;
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.id = TOP_ID;
        btn.className = 'lg-back-to-top-lite';
        btn.setAttribute('aria-label', '回到顶部');
        btn.title = '回到顶部';
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5l7 7-1.4 1.4L13 8.8V19h-2V8.8L6.4 13.4 5 12z" fill="currentColor"/></svg>';
        btn.addEventListener('click', scrollToTop);
        doc.body.appendChild(btn);
        var sync = function () {
            btn.classList.toggle('is-visible', (win.scrollY || doc.documentElement.scrollTop || 0) > 300);
        };
        win.addEventListener('scroll', sync, { passive: true });
        sync();
    }

    function bind() {
        if (bound) return;
        bound = true;
        doc.addEventListener('contextmenu', onContextMenu);
        doc.addEventListener('click', function (event) {
            if (menuEl && !menuEl.hidden && !menuEl.contains(event.target)) dismiss();
        }, true);
        doc.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') dismiss();
        });
        win.addEventListener('blur', dismiss);
        win.addEventListener('resize', dismiss);
        win.addEventListener('scroll', dismiss, { passive: true });
    }

    function readFlag() {
        var script = doc.currentScript;
        if (!script) {
            var all = doc.querySelectorAll('script[src*="context-menu-lite"]');
            script = all.length ? all[all.length - 1] : null;
        }
        return !!(script && String(script.dataset.backToTop) === 'true');
    }

    win.LGContextMenuLite = {
        init: function () {
            injectStyle();
            bind();
            if (readFlag()) ensureBackToTop();
        },
        dismiss: dismiss,
        backToTop: ensureBackToTop
    };

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { win.LGContextMenuLite.init(); });
    else win.LGContextMenuLite.init();

})(window, document);
