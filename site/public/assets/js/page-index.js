/**
 * LG_NewUI 首页模块
 * @version 2.0.0
 * @description index.php 页面专属 JS 逻辑
 */

;(function(window, $) {
    'use strict';

    const { Utils, TimerManager } = window.LGApp || {};
    const config = window.LG_CONFIG || {};

    // ============================================
    // 倒计时模块
    // ============================================
    const CountdownModule = {
        _els: null,
        _startDate: null,
        _timerId: null,

        init() {
            this._els = {
                days: document.getElementById('lgnewui-day-counter-days'),
                hours: document.getElementById('lgnewui-day-counter-hours'),
                minutes: document.getElementById('lgnewui-day-counter-minutes'),
                seconds: document.getElementById('lgnewui-day-counter-seconds')
            };

            if (!this._els.days) return;

            // 站点接口返回的相恋开始时间可能比构建快照更新，这里跟随实时值，
            // 避免与 site-content.js 的计时器各写一份、造成天数来回跳。
            this._bindLiveStart();

            // 从全局配置获取开始时间
            const startTime = config.startTime;
            if (startTime) {
                this._startDate = new Date(startTime);
                this._tick();
                TimerManager.setInterval('indexCountdown', () => this._tick(), 1000);
            }
        },

        _bindLiveStart() {
            if (this._liveStartBound) return;
            this._liveStartBound = true;
            document.addEventListener('lg:site-content:start-time', (event) => {
                const startTime = event && event.detail && event.detail.startTime;
                if (!startTime) return;
                const parsed = new Date(startTime);
                if (Number.isNaN(parsed.getTime())) return;
                this._startDate = parsed;
                this._tick();
            });
        },

        destroy() {
            TimerManager.clearInterval('indexCountdown');
        },

        _tick() {
            if (!this._startDate || !this._els.days) return;

            const now = new Date();
            const diff = now - this._startDate;

            const days = Math.floor(diff / (1000 * 60 * 60 * 24));
            const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
            const minutes = Math.floor((diff / 1000 / 60) % 60);
            const seconds = Math.floor((diff / 1000) % 60);

            // 天/时/分：只更新文字，不触发动画（减少 DOM 操作）
            this._setText(this._els.days, days);
            this._setText(this._els.hours, hours.toString().padStart(2, '0'));
            this._setText(this._els.minutes, minutes.toString().padStart(2, '0'));
            // 秒：带动画更新
            this._updateValue(this._els.seconds, seconds.toString().padStart(2, '0'));
        },

        /**
         * 静默更新文字（无动画）
         */
        _setText(el, newValue) {
            if (!el) return;
            const newStr = newValue.toString();
            if (el.innerText !== newStr) {
                el.innerText = newStr;
            }
        },

        _updateValue(el, newValue) {
            if (!el) return;
            const newStr = newValue.toString();
            if (el.innerText !== newStr) {
                el.innerText = newStr;
                // 用 rAF 双帧技巧重置动画，避免 void el.offsetWidth 强制回流
                el.classList.remove('lgnewui-day-anim-active');
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        el.classList.add('lgnewui-day-anim-active');
                    });
                });
            }
        }
    };

    // ============================================
    // Love Day 筛选模块
    // ============================================
    const LoveDayFilter = {
        init() {
            this._initSliderPosition();
            this._bindEvents();
        },

        _bindEvents() {
            // 使用事件委托
            $(document).off('click.loveDayFilter', '.lgnewui-ios-tab');
            $(document).on('click.loveDayFilter', '.lgnewui-ios-tab', (e) => {
                const btn = e.currentTarget;
                const type = btn.dataset.filter;
                this.filter(type, btn);
            });
        },

        _initSliderPosition() {
            const activeTab = document.querySelector('.lgnewui-ios-tab.active');
            const slider = document.querySelector('.lgnewui-ios-tabs-slider');
            if (activeTab && slider) {
                slider.style.width = activeTab.offsetWidth + 'px';
                slider.style.transform = 'translateX(' + activeTab.offsetLeft + 'px)';
            }
        },

        filter(type, btn) {
            const tabs = document.querySelectorAll('.lgnewui-ios-tab');
            const slider = document.querySelector('.lgnewui-ios-tabs-slider');

            // 更新激活状态
            tabs.forEach(tab => tab.classList.remove('active'));
            btn.classList.add('active');

            // 移动滑块（transform 配合 CSS 弹性曲线）
            if (slider) {
                slider.style.width = btn.offsetWidth + 'px';
                slider.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
            }

            // 筛选项目（骨架卡片过渡）
            const items = document.querySelectorAll('.lgnewui-widget--loveday-vibrant');
            let visibleIndex = 0;

            items.forEach(item => {
                const isPast = item.classList.contains('lgnewui-widget--loveday-past');
                const isFuture = item.classList.contains('lgnewui-widget--loveday-future');
                // site-content.js 用数据重建卡片时，每张卡只包在普通 <div> 里（没有 data-aos）。
                // 只隐藏卡片本身会把空白网格单元留在原位，导致剩下的倒计时卡片漂到中间。
                let wrapper = item.closest('[data-aos]') || item.parentElement || item;
                if (wrapper && wrapper.classList && wrapper.classList.contains('lgnewui-loveday-grid')) wrapper = item;

                let show = false;
                if (type === 'all') show = true;
                else if (type === 'past' && isPast) show = true;
                else if (type === 'future' && isFuture) show = true;

                if (show) {
                    wrapper.style.display = '';
                    // 先显示骨架态
                    item.classList.add('lgnewui-skeleton-card');
                    // 插入圆角骨架条
                    var bars = item.querySelector('.lgnewui-skeleton-bars');
                    if (!bars) {
                        bars = document.createElement('div');
                        bars.className = 'lgnewui-skeleton-bars';
                        bars.innerHTML = '<div class="sk-left"><div class="sk-bar sk-title"></div><div class="sk-bar sk-date"></div></div><div class="sk-right"><div class="sk-bar sk-num"></div><div class="sk-bar sk-unit"></div></div>';
                        item.appendChild(bars);
                    }
                    wrapper.classList.add('aos-animate');
                    // 延迟后移除骨架，恢复真实内容（保证最低可感知时间）
                    setTimeout(() => {
                        item.classList.remove('lgnewui-skeleton-card');
                        var b = item.querySelector('.lgnewui-skeleton-bars');
                        if (b) b.remove();
                    }, 450 + visibleIndex * 80);
                    visibleIndex++;
                } else {
                    wrapper.style.display = 'none';
                }
            });
        }
    };


    // ============================================
    // 数字计数动画模块
    // ============================================
    const CountUpAnimation = {
        _observer: null,
        // 开关：window.LG_COUNTUP_ENABLED = false 可关闭，默认开启
        _enabled: false,

        init() {
            // 读取全局开关
            if (typeof window.LG_COUNTUP_ENABLED !== 'undefined') {
                this._enabled = !!window.LG_COUNTUP_ENABLED;
            }
            if (!this._enabled) {
                return;
            }

            this._observer = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        const el = entry.target;
                        const targetText = el.textContent.replace(/,/g, '');
                        const target = parseInt(targetText);

                        if (!isNaN(target) && !el.classList.contains('counted')) {
                            this._animate(el, 0, target, 2000);
                            el.classList.add('counted');
                        }
                    }
                });
            }, { threshold: 0.5 });

            // 观察所有统计数字元素
            document.querySelectorAll('.lgnewui-stats-num, .lgnewui-runtime-num, .lgnewui-num-huge span:first-child').forEach(el => {
                this._observer.observe(el);
            });
        },

        destroy() {
            if (this._observer) {
                this._observer.disconnect();
                this._observer = null;
            }
        },

        _animate(obj, start, end, duration) {
            let startTimestamp = null;
            const step = (timestamp) => {
                if (!startTimestamp) startTimestamp = timestamp;
                const progress = Math.min((timestamp - startTimestamp) / duration, 1);
                obj.textContent = Math.floor(progress * (end - start) + start).toLocaleString();
                if (progress < 1) {
                    window.requestAnimationFrame(step);
                } else {
                    obj.textContent = end.toLocaleString();
                }
            };
            window.requestAnimationFrame(step);
        }
    };

    // ============================================
    // 时光碎片卡片 (MomentCard)
    // ============================================
    class MomentCard {
        constructor(containerId, data = []) {
            this.container = document.getElementById(containerId);
            if (!this.container) return;

            this.data = data;
            this.pool = [];
            this.currentId = null;
            this.isAnimating = false;

            // DOM 元素缓存
            this.mediaContainer = this.container.querySelector('.lgnewui-smart-card__media');
            // 回忆相册大卡的切换按钮由 site-content.js 的相册轮播接管；这里保留 null，
            // 避免旧的日常动态轮播把按钮禁用、写「仅有一条记录」提示或制造点击冲突。
            this.switchBtn = null;
            this.elAvatar = this.container.querySelector('.lgnewui-smart-card__avatar');
            this.elName = this.container.querySelector('.lgnewui-smart-card__name');
            this.elTime = this.container.querySelector('.lgnewui-smart-card__time');
            this.elLocPill = this.container.querySelector('.lgnewui-smart-card__location-pill');
            this.elLocText = this.container.querySelector('.lgnewui-smart-card__location-text');
            this.elTitle = this.container.querySelector('.lgnewui-smart-card__title');
            this.elDate = this.container.querySelector('.lgnewui-smart-card__date');
            this.elDesc = this.container.querySelector('.lgnewui-smart-card__desc');
            this.elAlbumLink = this.container.querySelector('.lgnewui-smart-card__album-link');

            this.animDuration = 1200;
            this._destroyed = false;
            this._timers = [];

            this._initPool();
            this._bindEvents();
            this.next();

            // 少于 2 条时禁用刷新按钮
            if (this.data.length < 2 && this.switchBtn) {
                this.switchBtn.disabled = true;
                this.switchBtn.style.opacity = '0.3';
                this.switchBtn.style.cursor = 'not-allowed';
                this.switchBtn.title = '仅有一条记录';
            }

            if (window.lazyLoadInstance) {
                window.lazyLoadInstance.update();
            }
        }

        _initPool() {
            this.pool = this.data.map(item => item.id);
        }

        _bindEvents() {
            if (this.switchBtn) {
                this.switchBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.next();
                });
            }
            // 视频播放按钮：事件委托
            if (this.mediaContainer) {
                this.mediaContainer.addEventListener('click', (e) => {
                    const playBtn = e.target.closest('.lgnewui-smart-card__play-btn');
                    if (playBtn && window.VideoModal) {
                        e.preventDefault();
                        e.stopPropagation();
                        window.VideoModal.open(
                            playBtn.getAttribute('data-video-url'),
                            playBtn.getAttribute('data-video-cover') || ''
                        );
                    }
                });
            }
        }

        next() {
            if (this._destroyed || this.isAnimating || this.data.length === 0) return;

            if (this.pool.length === 0) {
                this._initPool();
                if (this.pool.length > 1 && this.currentId) {
                    this.pool = this.pool.filter(id => id !== this.currentId);
                }
            }

            const randomIndex = Math.floor(Math.random() * this.pool.length);
            const nextId = this.pool[randomIndex];
            this.pool.splice(randomIndex, 1);

            const item = this.data.find(d => d.id === nextId);
            if (!item) return;

            this.currentId = nextId;
            this._animateSwitch(item);
        }

        _animateSwitch(item) {
            if (this._destroyed || !this.mediaContainer) return;
            this.isAnimating = true;
            if (this.switchBtn) this.switchBtn.classList.add('loading');

            const newLayer = document.createElement('div');
            newLayer.className = 'lgnewui-smart-card__media-layer lgnewui-smart-card__anim-enter';

            if (item.type === 'video') {
                const coverSrc = item.video_cover || item.url || '';
                newLayer.innerHTML = `<img data-src="${coverSrc}" alt="${item.title || ''}" class="lgnewui-smart-card__media-layer lazy">` +
                    `<button class="lgnewui-smart-card__play-btn" data-video-url="${item.original || ''}" data-video-cover="${coverSrc}">` +
                    `<i class="ph-fill ph-play"></i></button>`;
            } else {
                newLayer.innerHTML = `<img data-src="${item.url}" data-original="${item.original}" alt="${item.title || ''}" class="lgnewui-smart-card__media-layer lazy view-image-media">`;
            }

            const oldLayer = this.mediaContainer.lastElementChild;
            if (oldLayer) {
                oldLayer.className = 'lgnewui-smart-card__media-layer lgnewui-smart-card__anim-exit';
            }

            this.mediaContainer.appendChild(newLayer);

            if (window.lazyLoadInstance) {
                window.lazyLoadInstance.update();
            }

            this._updateText(item);

            this._defer(() => {
                if (oldLayer) oldLayer.remove();
                this.isAnimating = false;
                if (this.switchBtn) this.switchBtn.classList.remove('loading');
            }, this.animDuration);
        }

        _defer(callback, delay) {
            const timer = setTimeout(() => {
                this._timers = this._timers.filter(id => id !== timer);
                if (!this._destroyed) callback();
            }, delay);
            this._timers.push(timer);
        }

        destroy() {
            this._destroyed = true;
            this._timers.forEach(id => clearTimeout(id));
            this._timers = [];
            this.isAnimating = false;
            if (this.switchBtn) this.switchBtn.classList.remove('loading');
        }

        _updateText(item) {
            if (this.elAvatar && item.publisher?.avatar) {
                this.elAvatar.src = item.publisher.avatar;
                this.elAvatar.classList.add('loaded');
            }
            if (this.elName && item.publisher?.name) {
                this.elName.textContent = item.publisher.name;
            }
            if (this.elTime) {
                this.elTime.textContent = item.publishTime || '刚刚';
            }
            // 更新相册链接
            if (this.elAlbumLink && item.img_code) {
                this.elAlbumLink.href = 'album-detail.php?code=' + item.img_code;
            }

            const animElements = [this.elTitle, this.elDate, this.elDesc];
            animElements.forEach(el => {
                if (!el) return;
                el.classList.remove('lgnewui-smart-card__text-stagger');
                el.style.opacity = '0';
            });

            // 重置 location pill 动画
            if (this.elLocPill) {
                this.elLocPill.classList.remove('lgnewui-smart-card__loc-anim');
                this.elLocPill.style.opacity = '0';
                this.elLocPill.style.transform = 'scale(0.8)';
            }

            if (this.elTitle) this.elTitle.textContent = item.title || '';

            if (item.location) {
                if (this.elLocText) this.elLocText.textContent = item.location;
                if (this.elLocPill) this.elLocPill.classList.add('active');
            } else {
                if (this.elLocPill) this.elLocPill.classList.remove('active');
            }

            if (item.date) {
                if (this.elDate) this.elDate.textContent = item.date;
                if (this.elDate) this.elDate.classList.add('active');
            } else {
                if (this.elDate) this.elDate.classList.remove('active');
            }

            if (item.description) {
                if (this.elDesc) this.elDesc.textContent = item.description;
                if (this.elDesc) this.elDesc.style.display = 'block';
            } else {
                if (this.elDesc) this.elDesc.style.display = 'none';
            }

            // 顺序动画：title → location → date → desc
            if (this.elTitle) {
                this._defer(() => {
                    this.elTitle.style.opacity = '';
                    this.elTitle.classList.add('lgnewui-smart-card__text-stagger');
                }, 50);
            }

            if (item.location && this.elLocPill) {
                this._defer(() => {
                    this.elLocPill.style.opacity = '';
                    this.elLocPill.style.transform = '';
                    this.elLocPill.classList.add('lgnewui-smart-card__loc-anim');
                }, 120);
            }

            if (item.date && this.elDate) {
                this._defer(() => {
                    this.elDate.style.opacity = '';
                    this.elDate.classList.add('lgnewui-smart-card__text-stagger');
                }, 180);
            }

            if (item.description && this.elDesc) {
                this._defer(() => {
                    this.elDesc.style.opacity = '';
                    this.elDesc.classList.add('lgnewui-smart-card__text-stagger');
                }, 240);
            }
        }

        setData(newData) {
            if (this._destroyed) return;
            this.data = newData;
            this._initPool();
        }
    }


    // ============================================
    // Epilogue 结语模块
    // ============================================
    const EpilogueModule = {
        _quotes: [],
        _currentIndex: -1,
        _quoteEl: null,
        _apiEndpoint: 'services/random_quote.php',
        _loading: false,
        _generation: 0,
        _quoteTimer: null,

        init() {
            this._generation += 1;
            this._loading = false;
            if (this._quoteTimer) {
                clearTimeout(this._quoteTimer);
                this._quoteTimer = null;
            }
            this._quoteEl = document.getElementById('epilogue-quote-text');
            const btnRefresh = document.getElementById('epilogue-btn-refresh');
            const btnCopy = document.getElementById('epilogue-btn-copy');
            const btnRandomAlbum = document.getElementById('epilogue-random-album');
            const btnRandomArticle = document.getElementById('epilogue-random-article');

            if (!this._quoteEl) return;

            // 从 API 加载文案
            this._fetchQuote(true, this._generation);

            // 绑定事件
            if (btnRefresh) {
                btnRefresh.addEventListener('click', () => this._fetchQuote(false));
            }
            if (btnCopy) {
                btnCopy.addEventListener('click', () => this._copyText());
            }
            if (btnRandomAlbum) {
                btnRandomAlbum.addEventListener('click', () => this._randomAlbum());
            }
            if (btnRandomArticle) {
                btnRandomArticle.addEventListener('click', () => this._randomArticle());
            }
            const btnLeaving = document.getElementById('epilogue-leaving-btn');
            if (btnLeaving) {
                btnLeaving.addEventListener('click', () => this._openLeavingModal());
            }
        },

        async _fetchQuote(isInitial = false, generation = this._generation) {
            if (generation !== this._generation || this._loading || !this._quoteEl) return;
            this._loading = true;

            try {
                const res = await fetch(this._apiEndpoint);
                const data = await res.json();
                const text = (data && data.text) ? data.text : '未完待续，敬请期待下一章的精彩。';
                if (generation !== this._generation || !this._quoteEl.isConnected) return;
                this._applyQuote(text, isInitial, generation);
            } catch (e) {
                if (generation !== this._generation || !this._quoteEl || !this._quoteEl.isConnected) return;
                this._applyQuote('未完待续，敬请期待下一章的精彩。', isInitial, generation);
            } finally {
                if (generation === this._generation) this._loading = false;
            }
        },

        _applyQuote(text, isInitial = false, generation = this._generation) {
            if (generation !== this._generation || !this._quoteEl || !this._quoteEl.isConnected) return;

            if (isInitial) {
                this._quoteEl.textContent = text;
                return;
            }

            this._quoteEl.classList.add('switching');
            if (this._quoteTimer) clearTimeout(this._quoteTimer);
            this._quoteTimer = setTimeout(() => {
                this._quoteTimer = null;
                if (generation !== this._generation || !this._quoteEl || !this._quoteEl.isConnected) return;
                this._quoteEl.textContent = text;
                this._quoteEl.classList.remove('switching');
            }, 600);
        },

        destroy() {
            this._generation += 1;
            this._loading = false;
            if (this._quoteTimer) {
                clearTimeout(this._quoteTimer);
                this._quoteTimer = null;
            }
            this._quoteEl = null;
        },

        _openLeavingModal() {
            const mesBtn = document.getElementById('mes');
            if (mesBtn) {
                mesBtn.click();
            } else {
                this._pjaxNavigate((window.LG_CONFIG && window.LG_CONFIG.siteBase || '') + 'messages.php');
            }
        },

        _copyText() {
            if (!this._quoteEl) return;
            if (window.LGClipboard) {
                LGClipboard.copy(this._quoteEl.textContent, { success: '已复制到剪贴板' });
            }
        },

        /* 随机入口的落地页必须是真实存在的相册/文章：服务端只从实时内容库里挑，
           空池时返回 404，此时不跳转，避免落到「相册不存在」这类空壳页面。 */
        _toast(message) {
            // Toast 由 lg-app.js 挂在 LGApp 上；页面里也有全局 Toastify 可用。
            const toast = window.LGApp && window.LGApp.Toast;
            if (toast && typeof toast.info === 'function') {
                toast.info(message);
            } else if (typeof Toastify !== 'undefined' && Toastify.showScenario) {
                Toastify.showScenario('info', { text: message });
            }
        },

        async _randomAlbum() {
            const generation = this._generation;
            const base = (window.LG_CONFIG && window.LG_CONFIG.siteBase) || '';
            let target = '';
            try {
                const res = await fetch(base + 'services/random_album.php', { cache: 'no-store' });
                const data = await res.json();
                if (generation !== this._generation) return;
                if (data && data.code === 200 && data.img_code) {
                    target = base + 'album-detail.php?code=' + encodeURIComponent(data.img_code);
                } else {
                    this._toast((data && data.msg) || '还没有可看的相册');
                }
            } catch (e) {
                if (generation !== this._generation) return;
                this._toast('相册服务暂时不可用');
            }
            if (target) this._pjaxNavigate(target);
        },

        _pjaxNavigate(url) {
            const a = document.createElement('a');
            a.href = url;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
        },

        async _randomArticle() {
            const generation = this._generation;
            const base = (window.LG_CONFIG && window.LG_CONFIG.siteBase) || '';
            let target = '';
            try {
                const res = await fetch(base + 'services/random_article.php', { cache: 'no-store' });
                const data = await res.json();
                if (generation !== this._generation) return;
                if (data && data.code === 200 && data.id != null) {
                    target = base + 'page.php?id=' + encodeURIComponent(data.id);
                } else {
                    this._toast((data && data.msg) || '还没有可读的碎片');
                }
            } catch (e) {
                if (generation !== this._generation) return;
                this._toast('文章服务暂时不可用');
            }
            if (target) this._pjaxNavigate(target);
        }
    };

    // ============================================
    // 天气卡片模块
    // ============================================
    const WeatherModule = {
        _config: {
            apiBase: 'services/weather.php'
        },
        _refreshTimer: null,
        _session: 0,
        _visibilityHandler: null,

        init() {
            this.destroy();
            const session = this._session;
            if (config.weatherEnabled === false) {
                return;
            }

            this._syncCities();
            this._onSiteContent = () => this._syncCities();
            document.addEventListener('lg:site-content', this._onSiteContent);
            const weatherCards = document.querySelectorAll('.lgnewui-home-weather-card');
            if (!weatherCards.length) {
                return;
            }

            this._refreshAll(session);
            // Refresh shortly after local midnight.
            this._lastRefreshDate = new Date().toDateString();
            const scheduleNext = () => {
                if (session !== this._session) return;
                const now = new Date();
                const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
                this._refreshTimer = setTimeout(async () => {
                    if (session !== this._session) return;
                    if (!document.hidden) {
                        this._lastRefreshDate = new Date().toDateString();
                        await this._refreshAll(session);
                    }
                    if (session !== this._session) return;
                    scheduleNext();
                }, next.getTime() - now.getTime());
            };
            scheduleNext();
            this._visibilityHandler = () => {
                if (session !== this._session) return;
                if (!document.hidden && this._lastRefreshDate !== new Date().toDateString()) {
                    this._lastRefreshDate = new Date().toDateString();
                    this._refreshAll(session);
                }
            };
            document.addEventListener('visibilitychange', this._visibilityHandler);
        },

        destroy() {
            this._session += 1;
            if (this._refreshTimer) {
                clearTimeout(this._refreshTimer);
                this._refreshTimer = null;
            }
            if (this._onSiteContent) {
                document.removeEventListener('lg:site-content', this._onSiteContent);
                this._onSiteContent = null;
            }
            if (this._visibilityHandler) {
                document.removeEventListener('visibilitychange', this._visibilityHandler);
                this._visibilityHandler = null;
            }
        },

        _syncCities() {
            const content = window.LG_SITE_CONTENT || {};
            const location = content.location || {};
            const people = location.location && typeof location.location === 'object' ? location.location : location;
            ['boy', 'girl'].forEach((person, index) => {
                const row = people[person] || {};
                const card = document.querySelector('.lgnewui-home-weather-card[data-weather-slot="' + (index + 1) + '"]');
                if (!card) return;
                const city = row.city || row.label || '';
                card.dataset.locationName = city;
                const cityEl = card.querySelector('.lgnewui-home-weather-text-city');
                if (cityEl && city) cityEl.textContent = city;
            });
        },

        _buildUrl(cardEl) {
            const base = (window.LG_CONFIG && window.LG_CONFIG.siteBase) || '';
            const u = new URL(base + this._config.apiBase, window.location.origin);
            const slot = cardEl.getAttribute('data-weather-slot') || '1';
            const content = window.LG_SITE_CONTENT || {};
            const location = content.location || {};
            const people = location.location && typeof location.location === 'object' ? location.location : location;
            const row = slot === '2' ? (people.girl || {}) : (people.boy || {});
            const coords = Array.isArray(row.coords) ? row.coords : [];
            const city = row.city || row.label || '';
            u.searchParams.set('mode', 'couple');
            u.searchParams.set('slot', slot);
            if (coords.length === 2) { u.searchParams.set('lng', coords[0]); u.searchParams.set('lat', coords[1]); }
            else if (city) u.searchParams.set('city', city);
            const wt = (window.LG_CONFIG && window.LG_CONFIG.weatherToken) || '';
            if (wt) u.searchParams.set('_wt', wt);
            return u.toString();
        },

        _getRelativeTime(iso, now = new Date()) {
            if (!iso) return '--';
            const updateTime = new Date(iso);
            const diffMs = now - updateTime;
            if (!Number.isFinite(diffMs) || diffMs < 0) return '--';
            const diffMins = Math.floor(diffMs / 60000);
            if (diffMins < 1) return '刚刚';
            if (diffMins < 60) return `${diffMins}分钟前`;
            const hours = Math.floor(diffMins / 60);
            if (hours < 24) return `${hours}小时前`;
            return '离线';
        },

        async _fetchNow(cardEl) {
            const url = this._buildUrl(cardEl);
            const resp = await fetch(url, { headers: { 'Accept': 'application/json' } });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json().catch(() => null);
            if (!data || data.code !== 200 || !data.data) throw new Error(data ? `Err: ${data.code}` : 'No Data');
            return data.data;
        },

        _renderCard(cardEl, payload) {
            const timeTag = cardEl.querySelector('.lgnewui-home-weather-time-tag');
            IndexModule._renderWeatherLastUpdated(timeTag, payload.obsTime);

            const tempEl = cardEl.querySelector('.lgnewui-home-weather-text-temp');
            if (tempEl) tempEl.textContent = (payload.temp ?? '--') + '°';

            const cityName = payload.city || cardEl.getAttribute('data-location-name') || '--';
            const statusText = payload.desc || '--';
            const cityEl = cardEl.querySelector('.lgnewui-home-weather-text-city');
            const statusEl = cardEl.querySelector('.lgnewui-home-weather-text-status');
            if (cityEl) cityEl.textContent = cityName;
            if (statusEl) statusEl.textContent = statusText;

            const iconEl = cardEl.querySelector('.lgnewui-home-weather-icon-main');
            const iconCode = payload.icon || '999';
            if (iconEl) {
                iconEl.className = `qi-${iconCode}-fill lgnewui-home-weather-icon-main`;
            }

            const humidityEl = cardEl.querySelector('.stat-humidity');
            const visEl = cardEl.querySelector('.stat-vis');
            const feelsEl = cardEl.querySelector('.stat-feels');

            if (humidityEl) humidityEl.textContent = (payload.humidity ?? '--') + '%';
            if (visEl) visEl.textContent = (payload.vis ?? '--') + 'km';
            if (feelsEl) feelsEl.textContent = (payload.feelsLike ?? '--') + '°';
        },

        async _updateCard(cardEl, session = this._session) {
            if (!cardEl || session !== this._session) return false;

            try {
                const data = await this._fetchNow(cardEl);
                if (session !== this._session || !cardEl.isConnected) return false;
                this._renderCard(cardEl, data);
                return true;
            } catch (e) {
                if (session !== this._session || !cardEl.isConnected) return false;
                console.error('Weather update failed:', e);
                const statusEl = cardEl.querySelector('.lgnewui-home-weather-text-status');
                if (statusEl) statusEl.textContent = '离线';
                return false;
            }
        },

        async _refreshAll(session = this._session) {
            const weatherCards = document.querySelectorAll('.lgnewui-home-weather-card');
            await Promise.all(Array.from(weatherCards).map(card => this._updateCard(card, session)));
        }
    };


    // ============================================
    // 首页主模块
    // ============================================
    const IndexModule = {
        _initialized: false,
        _momentCard: null,
        _messageScroller: null,
        _lifecycle: 0,

        _renderWeatherLastUpdated(timeTag, obsTime, now = new Date()) {
            if (timeTag) timeTag.textContent = WeatherModule._getRelativeTime(obsTime, now);
        },

        init() {
            if (this._initialized) return;
            const lifecycle = ++this._lifecycle;

            // 初始化倒计时
            CountdownModule.init();

            // 初始化 Love Day 筛选
            LoveDayFilter.init();

            // 初始化数字动画
            CountUpAnimation.init();

            // 初始化结语模块
            EpilogueModule.init();

            // 初始化天气卡片
            WeatherModule.init();

            // 初始化时光碎片卡片
            this._initMomentCard(lifecycle);

            // 锁定卡片随机弥散光斑
            this._initLockedCardGlow();

            // 留言滚动卡片
            this._messageScroller = new LgNewUiHomeMessageScroller('#messageCarousel', { speed: 0.8 });

            this._initialized = true;
        },

        destroy() {
            this._lifecycle += 1;
            EpilogueModule.destroy();
            CountdownModule.destroy();
            CountUpAnimation.destroy();
            WeatherModule.destroy();
            if (this._momentCard && typeof this._momentCard.destroy === 'function') {
                this._momentCard.destroy();
            }
            this._momentCard = null;
            if (this._messageScroller && typeof this._messageScroller.destroy === 'function') {
                this._messageScroller.destroy();
            }
            this._messageScroller = null;
            this._initialized = false;
        },

        _initLockedCardGlow() {
            var cards = document.querySelectorAll('.lgnewui-event-card--locked');
            var colors = [
                'rgba(196, 181, 253, 0.22)', // 淡紫
                'rgba(147, 197, 253, 0.22)',  // 淡蓝
                'rgba(249, 168, 212, 0.20)',  // 淡粉
                'rgba(253, 186, 116, 0.18)',  // 淡橙
                'rgba(134, 239, 172, 0.18)',  // 淡绿
                'rgba(165, 180, 252, 0.20)',  // 靛蓝
            ];
            function pick() { return colors[Math.floor(Math.random() * colors.length)]; }
            cards.forEach(function(card) {
                var c1 = pick(), c2 = pick();
                while (c2 === c1) c2 = pick();
                card.style.setProperty('--glow-tl', c1);
                card.style.setProperty('--glow-br', c2);
            });
        },

        _initMomentCard(lifecycle = this._lifecycle) {
            const isCurrent = () => lifecycle === this._lifecycle && this._initialized;
            // 从 API 加载相册数据
            const base = (config && config.siteBase) || '';
            fetch(base + 'services/moments.php')
                .then(response => {
                    if (!response.ok) throw new Error('网络响应失败');
                    return response.json();
                })
                .then(data => {
                    // 连续点击期间旧请求可能比新页面晚到，不能再创建旧卡片或写回首页。
                    if (!isCurrent()) return;
                    if (!Array.isArray(data) || data.length === 0) {
                        const placeholderData = [{
                            id: 1,
                            type: 'image',
                            url: config.femaleAvatar || config.maleAvatar || '',
                            original: '',
                            img_code: '',
                            publisher: {
                                name: config.maleName || '\u6211\u4eec',
                                avatar: config.maleAvatar || ''
                            },
                            publishTime: '\u7b49\u5f85\u56de\u5fc6...',
                            location: '',
                            date: '',
                            title: '\u65f6\u5149\u788e\u7247',
                            description: '\u8fd9\u91cc\u5c06\u8bb0\u5f55\u4f60\u4eec\u7684\u7f8e\u597d\u77ac\u95f4'
                        }];
                        this._momentCard = new MomentCard('moment-card', placeholderData);
                        return;
                    }
                    this._momentCard = new MomentCard('moment-card', data);
                })
                .catch(error => {
                    if (!isCurrent()) return;
                    console.error('\u52a0\u8f7d\u65f6\u5149\u788e\u7247\u5931\u8d25:', error);
                    const fallbackData = [{
                        id: 1,
                        type: 'image',
                        url: config.maleAvatar || '',
                        original: '',
                        img_code: '',
                        publisher: { name: config.maleName || '\u6211\u4eec', avatar: config.maleAvatar || '' },
                        publishTime: '\u56de\u5fc6\u4e2d...',
                        location: '',
                        date: '',
                        title: '\u65f6\u5149\u788e\u7247',
                        description: '\u7f51\u7edc\u5c0f\u5dee\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5'
                    }];
                    this._momentCard = new MomentCard('moment-card', fallbackData);
                });
        }
    };

    // ============================================
    // 留言无缝滚动组件
    // ============================================
    class LgNewUiHomeMessageScroller {
        constructor(containerSelector, options) {
            options = options || {};
            this.container = document.querySelector(containerSelector);
            if (!this.container) return;
            this.track = this.container.querySelector('.lgnewui-home-message-track');
            if (!this.track) return;

            this.speed = options.speed || 0.8;
            this.originalCards = Array.from(this.track.children);
            this.clonedCards = [];
            this.progress = 0;
            this.isHovering = false;
            this.isDragging = false;
            this.startX = 0;
            this.startProgress = 0;
            this.dragDistance = 0;
            this.shiftDistance = 0;
            this.animationFrameId = null;
            this._paused = false;
            this._scrollable = false;

            // 用箭头函数绑定 this，避免每帧创建新函数
            this._animateBound = () => {
                if (this._paused) return;
                if (!this.isDragging && !this.isHovering) {
                    this.progress += this.speed;
                }
                if (this.shiftDistance > 0) {
                    if (this.progress >= this.shiftDistance) {
                        this.progress -= this.shiftDistance;
                    } else if (this.progress < 0) {
                        this.progress += this.shiftDistance;
                    }
                }
                this.track.style.transform = 'translate3d(' + (-this.progress) + 'px,0,0)';
                this.animationFrameId = requestAnimationFrame(this._animateBound);
            };

            // 具名引用，便于 destroy 时移除
            this._onPointerMove = (e) => {
                if (!this.isDragging) return;
                var dx = this.startX - e.clientX;
                this.dragDistance = Math.abs(dx);
                this.progress = this.startProgress + dx;
            };
            this._onPointerUp = () => { if (this.isDragging) this.isDragging = false; };
            this._isInViewport = true;
            this._onVisibilityChange = () => {
                this._updatePaused();
            };

            this._init();
            this._onSiteContentMessages = () => this.refreshCards();
            document.addEventListener('lg:site-content:messages', this._onSiteContentMessages);
            // 留言卡由 site-content.js 异步注入：数据可能早于或晚于这里初始化完成。
            // 数据就绪后再强制重建一次，避免首访停在「空轨道 → 静态卡」的竞态里。
            if (window.LGSiteContent && window.LGSiteContent.ready) {
                window.LGSiteContent.ready.then(() => this.refreshCards());
            }
        }

        refreshCards() {
            if (!this.track) return;
            // Keep event listeners/observers alive, but rebuild the original + cloned cards
            // from the freshly hydrated source instead of retaining stale detached nodes.
            this.originalCards = Array.from(this.track.children).filter(card => card.getAttribute('aria-hidden') !== 'true');
            this._rebuild();
            this._updatePaused();
        }

        // 只有一条留言时不该滚动：不克隆副本、不跑 RAF，卡片静态居中。
        _rebuild() {
            this._scrollable = this.originalCards.length > 1;
            this.container.classList.toggle('is-static', !this._scrollable);
            // 留言卡是异步注入的：冷加载首页时容器还在首屏下方，IntersectionObserver
            // 已先一步回调出 isIntersecting=false。若这里再要求 _isInViewport 才启动，
            // 就会永远停在静态状态，只有访问留言页再 pjax 回来（恢复滚动位置、再次
            // 触发 observer）才开始滚动。因此只按「是否有多张卡 + 标签页是否可见」
            // 决定是否跑动画，不再受视口可见性阻挡；离屏时 transform 更新开销可忽略。
            if (this._scrollable && !document.hidden) {
                this._paused = false;
                if (!this.animationFrameId) this._start();
            }
            this.track.replaceChildren(...this.originalCards);
            this.clonedCards = [];
            if (this._scrollable) {
                this.originalCards.forEach(card => {
                    const clone = card.cloneNode(true);
                    clone.setAttribute('aria-hidden', 'true');
                    this.track.appendChild(clone);
                    this.clonedCards.push(clone);
                });
            }
            this.progress = 0;
            this.track.style.transform = 'translate3d(0,0,0)';
            this.shiftDistance = this.clonedCards.length
                ? this.clonedCards[0].offsetLeft - this.originalCards[0].offsetLeft
                : 0;
            if (!this._scrollable && this.animationFrameId) {
                cancelAnimationFrame(this.animationFrameId);
                this.animationFrameId = null;
            }
        }

        _start() {
            if (!this._scrollable || this.animationFrameId) return;
            this._paused = false;
            this.animationFrameId = requestAnimationFrame(this._animateBound);
        }

        _updatePaused() {
            // 视口可见性不再暂停动画（见 _rebuild 注释）：否则冷加载时留言区在
            // 首屏下方，observer 的 false 回调会把刚启动的动画立刻掐停。
            var shouldPause = document.hidden || !this._scrollable;
            if (shouldPause) {
                this._paused = true;
                if (this.animationFrameId) { cancelAnimationFrame(this.animationFrameId); this.animationFrameId = null; }
            } else {
                // 数据注入后可能从「空轨道」变成多卡，此时 _paused 未必是 true；
                // 只要没有在跑 RAF 就无条件恢复，避免永久停在静态状态。
                this._start();
            }
        }

        _init() {
            this._rebuild();

            this.resizeObserver = new ResizeObserver(() => {
                if (this.originalCards.length > 0 && this.clonedCards.length > 0) {
                    this.shiftDistance = this.clonedCards[0].offsetLeft - this.originalCards[0].offsetLeft;
                }
            });
            this.resizeObserver.observe(this.track);

            // 视口检测：离开视口暂停 RAF
            this._intersectionObserver = new IntersectionObserver((entries) => {
                this._isInViewport = entries[0].isIntersecting;
                this._updatePaused();
            }, { threshold: 0 });
            this._intersectionObserver.observe(this.container);

            this._bindEvents();
            this._start();
        }

        _bindEvents() {
            this.container.addEventListener('pointerenter', () => { this.isHovering = true; });
            this.container.addEventListener('pointerleave', () => { this.isHovering = false; });

            this.container.addEventListener('pointerdown', (e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                this.isDragging = true;
                this.dragDistance = 0;
                this.startX = e.clientX;
                this.startProgress = this.progress;
            });

            window.addEventListener('pointermove', this._onPointerMove);
            window.addEventListener('pointerup', this._onPointerUp);
            window.addEventListener('pointercancel', this._onPointerUp);
            document.addEventListener('visibilitychange', this._onVisibilityChange);

            this.track.addEventListener('click', (e) => {
                if (this.dragDistance > 5) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            });
        }

        destroy() {
            document.removeEventListener('lg:site-content:messages', this._onSiteContentMessages);
            this._paused = true;
            if (this.animationFrameId) { cancelAnimationFrame(this.animationFrameId); this.animationFrameId = null; }
            if (this.resizeObserver) this.resizeObserver.disconnect();
            if (this._intersectionObserver) this._intersectionObserver.disconnect();
            window.removeEventListener('pointermove', this._onPointerMove);
            window.removeEventListener('pointerup', this._onPointerUp);
            window.removeEventListener('pointercancel', this._onPointerUp);
            document.removeEventListener('visibilitychange', this._onVisibilityChange);
        }
    }

    // ============================================
    // 注册到 LGApp
    // ============================================
    if (window.LGApp) {
        window.LGApp.register('index', IndexModule);
    }

    // 暴露到全局
    window.LGIndexModule = IndexModule;

    // 兼容旧代码的全局函数
    window.filterLoveDays = (type, btn) => {
        LoveDayFilter.filter(type, btn);
    };

    window.initLoveDaySlider = () => {
        LoveDayFilter._initSliderPosition();
    };

})(window, jQuery);
