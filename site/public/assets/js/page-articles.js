/**
 * LG_NewUI 点点滴滴页面模块
 * @version 2.0.0
 * @description articles.php 页面的 JS 逻辑（点赞系统）
 * @note 瀑布流和弥散光效果已迁移到 lg-pjax.js 的 MasonryManager 和 AuroraEffect
 */

;(function(window, $) {
    'use strict';

    // ============================================
    // 点赞系统模块
    // ============================================
    const LikeSystem = {
        _storageKey: 'lgnewui_article_likes',
        _toastTimer: null,
        _bound: false,

        /**
         * 初始化点赞系统：先渲染本地缓存（避免闪烁），再向服务端核对真实状态。
         */
        init() {
            this._render();
            this._bindEvents();
            this._syncFromServer();
            // 文章卡片由 site-content.js 异步渲染，首次同步时可能还没有按钮，
            // 因此内容就绪后必须再同步一次，否则刷新后点赞数会退回模板里的 0。
            if (!this._watching) {
                this._watching = true;
                const self = this;
                document.addEventListener('lg:site-content', function () {
                    self._render();
                    self._syncFromServer();
                });
            }
        },

        _getLikes() {
            const data = localStorage.getItem(this._storageKey);
            try { return data ? JSON.parse(data) : {}; } catch (_) { return {}; }
        },

        _isLiked(id) {
            return !!this._getLikes()[id];
        },

        _saveLike(id, liked) {
            const likes = this._getLikes();
            if (liked) likes[id] = Date.now(); else delete likes[id];
            try { localStorage.setItem(this._storageKey, JSON.stringify(likes)); } catch (_) {}
        },

        _render() {
            const self = this;
            $('.lgnewui-article-like').each(function() {
                const $btn = $(this);
                const id = $btn.attr('data-like-id') || $btn.attr('data-id');
                self._paint($btn, id ? self._isLiked(id) : false);
            });
        },

        /** 根据点赞状态重绘按钮（留言区同款心形图标：空心 / 实心红） */
        _paint($btn, liked) {
            $btn.toggleClass('is-liked', !!liked);
            $btn.toggleClass('active', !!liked);
            $btn.attr('aria-pressed', liked ? 'true' : 'false');
            const $icon = $btn.find('i.ph-heart');
            if ($icon.length) $icon.toggleClass('ph-fill', !!liked).toggleClass('ph', !liked);
        },

        _setCount(id, count) {
            const value = Number(count);
            if (!Number.isFinite(value)) return;
            $('.lgnewui-article-like[data-like-id="' + id + '"]').attr('data-count', String(value));
            $('[data-like-count="article:' + id + '"]').text(String(value));
        },

        _showToast(msg) {
            const $toast = $('#lgnewui-toast');
            if (!$toast.length) return;
            $toast.text(msg).addClass('show');
            if (this._toastTimer) clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => { $toast.removeClass('show'); }, 2000);
        },

        /**
         * 向服务端拉取真实点赞数 / 当前访客是否已点赞。
         * 点赞按访客区分（服务端用 lg_visit cookie + X-LG-Visitor 识别）。
         */
        _syncFromServer() {
            if (!window.LGEngagement || typeof window.LGEngagement.status !== 'function') return;
            const self = this;
            const ids = [];
            $('.lgnewui-article-like').each(function() {
                const id = $(this).attr('data-like-id');
                if (id && ids.indexOf(id) === -1) ids.push(id);
            });
            ids.forEach(function(id) {
                window.LGEngagement.status('article', id).then(function(state) {
                    if (!state) return;
                    self._paint($('.lgnewui-article-like[data-like-id="' + id + '"]'), !!state.liked);
                    self._saveLike(id, !!state.liked);
                    self._setCount(id, state.like_count);
                }).catch(function() { /* 统计服务不可用时静默降级 */ });
            });
        },

        _bindEvents() {
            if (this._bound) return;
            this._bound = true;
            const self = this;
            $(document).off('click.lgLike', '.lgnewui-article-like').on('click.lgLike', '.lgnewui-article-like', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const $btn = $(this);
                const id = $btn.attr('data-like-id') || $btn.attr('data-id');
                if (!id || $btn.data('busy')) return;

                $btn.removeClass('animating');
                void $btn[0].offsetWidth;
                $btn.addClass('animating');
                if ($btn.data('animTimer')) clearTimeout($btn.data('animTimer'));
                $btn.data('animTimer', setTimeout(() => { $btn.removeClass('animating'); }, 600));

                if (!window.LGEngagement || typeof window.LGEngagement.like !== 'function') {
                    self._showToast('点赞服务暂不可用，请稍后再试');
                    return;
                }

                $btn.data('busy', true);
                const wantLike = $btn.attr('aria-pressed') !== 'true';
                window.LGEngagement.like('article', id, wantLike).then(function(state) {
                    $btn.data('busy', false);
                    if (!state) return;
                    self._paint($btn, !!state.liked);
                    self._saveLike(id, !!state.liked);
                    self._setCount(id, state.like_count);
                    self._showToast(state.liked ? '点赞成功！' : '已取消点赞');
                }).catch(function(err) {
                    $btn.data('busy', false);
                    self._showToast(err && err.status === 403 ? '点赞已关闭' : '点赞失败，请稍后再试');
                    console.warn('[LikeSystem] like failed', err);
                });
            });
        }
    };

    // ============================================
    // 点点滴滴页面主模块
    // ============================================
    const LittleModule = {
        _initialized: false,

        /**
         * 初始化模块
         */
        init() {
            if (this._initialized) return;

            // 初始化点赞系统
            LikeSystem.init();

            this._initialized = true;
        },

        /**
         * 销毁模块
         */
        destroy() {
            $(document).off('.lgLike');
            // 解绑后必须复位标记，否则重新初始化时 _bindEvents 会以为已经绑过而直接返回。
            LikeSystem._bound = false;
            this._initialized = false;
        },

        /**
         * 刷新页面状态（PJAX 切换后调用）
         * @note PJAX 进入点滴页时不会重新执行 $(function)，只靠这里补初始化；
         *       否则点赞事件从未绑定，点小心心会直接跳进文章详情。
         */
        refresh() {
            if (!this._initialized) {
                this.init();
                return;
            }
            LikeSystem.init();
        }
    };

    // ============================================
    // 自动初始化
    // ============================================
    function bootArticlesPage() {
        if ($('#lgnewui-article-masonry').length === 0) return;
        LittleModule.init();

        // 初始化 Masonry 瀑布流
        if (window.LGPjax && window.LGPjax.MasonryManager) {
            window.LGPjax.MasonryManager.initArticleGrid();
        }

        // 初始化弥散光效果
        if (window.LGPjax && window.LGPjax.AuroraEffect) {
            window.LGPjax.AuroraEffect.init();
        }
    }
    $(function() {
        // 检测是否在点点滴滴页面
        bootArticlesPage();
    });
    // 本脚本可能是随 PJAX 页面一起异步加载的：此时 DOM 已就绪，$(function) 不会再执行，
    // pjax:end 也可能早于脚本加载完成，必须立刻补一次初始化，否则点赞事件永远不绑定。
    if (document.readyState !== 'loading') bootArticlesPage();

    // PJAX 完成后重新初始化
    $(document).on('pjax:end.lgLittle', function() {
        if ($('#lgnewui-article-masonry').length > 0) {
            LittleModule.refresh();
        }
    });

    // ============================================
    // 注册到 LGApp
    // ============================================
    if (window.LGApp) {
        window.LGApp.register('little', LittleModule);
    }

    // 暴露到全局
    window.LGLittleModule = LittleModule;

})(window, jQuery);
