/**
 * LG_NewUI 时间轴页面模块
 * @version 2.0.0
 * @description timeline.php 页面的 JS 逻辑
 * @requires WaveSurfer.js (动态加载)
 */

; (function (window, $) {
    'use strict';

    // ============================================
    // 配置常量
    // ============================================
    const _assetBase = (window.LG_CONFIG && window.LG_CONFIG.assetBase) || '';
    const TIMELINE_CONFIG = {
        enableDiffusedLight: true,
        waveSurferUrl: _assetBase + '/Style/js/wavesurfer.min.js',
        apiUrl: 'services/timeline.php'
    };

    const MONTH_CN_MAP = {
        '01': '一月', '02': '二月', '03': '三月', '04': '四月',
        '05': '五月', '06': '六月', '07': '七月', '08': '八月',
        '09': '九月', '10': '十月', '11': '十一月', '12': '十二月'
    };

    const TYPE_MAP = {
        'text': { name: '文字', icon: 'ph-pencil-simple' },
        'text-image': { name: '文字+图片', icon: 'ph-image-square' },
        'image': { name: '照片', icon: 'ph-image' },
        'video': { name: '视频', icon: 'ph-video' },
        'audio': { name: '语音', icon: 'ph-microphone' },
        'ticket': { name: '机票', icon: 'ph-airplane' },
        'list': { name: '清单', icon: 'ph-list-checks' },
        'gift': { name: '礼物', icon: 'ph-gift' },
        'milestone': { name: '里程碑', icon: 'ph-flag' },
        'map': { name: '地点', icon: 'ph-map-pin' }
    };

    // ============================================
    // 工具函数
    // ============================================
    const Utils = {
        /**
         * 格式化时间（秒 -> mm:ss）
         * @param {number} seconds
         * @returns {string}
         */
        formatTime(seconds) {
            const minutes = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        },

        /** 转义进入 HTML 属性的媒体地址 / 标题，避免引号截断播放器参数。 */
        escapeAttr(value) {
            return String(value == null ? '' : value).replace(/[&"<>']/g, char => ({
                '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', "'": '&#39;'
            })[char]);
        },

        /** 视频封面默认图（历史脏数据里 thumbUrl 可能是视频地址）。 */
        DEFAULT_VIDEO_COVER: '/Style/img/video-poster-fallback.webp',

        /**
         * 判断一个地址是否是可播放的视频文件（用于识别被误当封面的脏数据）。
         * @param {string} value
         * @returns {boolean}
         */
        isVideoFileUrl(value) {
            return /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(String(value == null ? '' : value));
        },

        /**
         * 解析视频封面：为空或是视频文件地址时回退默认封面。
         * @param {string} value
         * @returns {string}
         */
        resolveVideoCover(value) {
            const url = String(value == null ? '' : value).trim();
            if (!url || this.isVideoFileUrl(url)) return this.DEFAULT_VIDEO_COVER;
            return url;
        },

        /**
         * 计算相对时间
         * @param {string} year
         * @param {string} month
         * @param {string} day
         * @returns {string}
         */
        getTimeAgo(year, month, day, time) {
            const y = parseInt(year, 10);
            const mo = parseInt(month, 10);
            const dd = parseInt(day, 10);
            // Never let a half-formed record turn into "NaN 年前": when the date
            // cannot be resolved we render nothing instead of a broken figure.
            if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(dd)) return '';
            const h = time ? parseInt(String(time).split(':')[0], 10) || 0 : 0;
            const m = time ? parseInt(String(time).split(':')[1], 10) || 0 : 0;
            const eventDate = new Date(y, mo - 1, dd, h, m);
            const today = new Date();
            const diffMs = today - eventDate;
            if (!Number.isFinite(diffMs)) return '';

            if (diffMs < 0) {
                const futureDays = Math.ceil(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
                if (futureDays <= 1) return '今天稍后';
                if (futureDays <= 2) return '明天';
                if (futureDays <= 7) return `${futureDays}天后`;
                return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            }

            const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
            const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
            const diffMinutes = Math.floor(diffMs / (1000 * 60));

            if (diffMinutes < 1) return '刚刚';
            if (diffMinutes < 60) return `${diffMinutes}分钟前`;
            if (diffHours < 24) return `${diffHours}小时前`;
            if (diffDays === 1) return '昨天';
            if (diffDays < 7) return `${diffDays}天前`;
            if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前`;
            if (diffDays < 365) return `${Math.floor(diffDays / 30)}个月前`;
            return `${Math.floor(diffDays / 365)}年前`;
        },

        /**
         * 生成弥散光样式
         * @returns {string}
         */
        getDiffusedLightStyle() {
            if (!TIMELINE_CONFIG.enableDiffusedLight) return '';

            const colors = [
                'rgba(254, 202, 202, 0.35)',
                'rgba(253, 186, 116, 0.35)',
                'rgba(249, 168, 212, 0.35)',
                'rgba(196, 181, 253, 0.35)',
                'rgba(147, 197, 253, 0.35)',
                'rgba(110, 231, 183, 0.35)'
            ];

            const color1 = colors[Math.floor(Math.random() * colors.length)];
            const color2 = colors[Math.floor(Math.random() * colors.length)];
            const pos1 = `top: ${Math.random() * -10}%; left: ${Math.random() * -10}%; width: 60%; height: 60%;`;
            const pos2 = `bottom: ${Math.random() * -10}%; right: ${Math.random() * -10}%; width: 60%; height: 60%;`;

            return `
                <div class="lgnewui-time-line-diffused-light" style="${pos1} background: radial-gradient(circle, ${color1} 0%, transparent 70%);"></div>
                <div class="lgnewui-time-line-diffused-light" style="${pos2} background: radial-gradient(circle, ${color2} 0%, transparent 70%);"></div>
            `;
        }
    };

    // ============================================
    // WaveSurfer 加载器
    // ============================================
    const WaveSurferLoader = {
        _loaded: false,
        _loading: false,
        _callbacks: [],

        /**
         * 加载 WaveSurfer 库
         * @param {Function} callback
         */
        load(callback) {
            if (typeof WaveSurfer !== 'undefined') {
                this._loaded = true;
                if (callback) callback();
                return;
            }

            if (this._loading) {
                if (callback) this._callbacks.push(callback);
                return;
            }

            this._loading = true;
            if (callback) this._callbacks.push(callback);

            const script = document.createElement('script');
            script.src = TIMELINE_CONFIG.waveSurferUrl;
            script.onload = () => {
                this._loaded = true;
                this._loading = false;
                this._callbacks.forEach(cb => cb());
                this._callbacks = [];
            };
            script.onerror = () => {
                console.error('[Timeline] Failed to load WaveSurfer');
                this._loading = false;
            };
            document.head.appendChild(script);
        },

        /**
         * 检查是否已加载
         * @returns {boolean}
         */
        isLoaded() {
            return this._loaded || typeof WaveSurfer !== 'undefined';
        }
    };

    // ============================================
    // 音频播放器管理
    // ============================================
    const AudioManager = {
        _instances: {},
        _counter: 0,

        /**
         * 获取下一个音频 ID
         * @returns {string}
         */
        getNextId() {
            return `audio-${this._counter++}`;
        },

        /**
         * 重置计数器
         */
        resetCounter() {
            this._counter = 0;
        },

        /**
         * 初始化所有音频播放器
         */
        initAll() {
            this.destroyAll();

            if (!WaveSurferLoader.isLoaded()) {
                WaveSurferLoader.load(() => this._initWaveSurfers());
            } else {
                this._initWaveSurfers();
            }
        },

        /**
         * 初始化 WaveSurfer 实例
         */
        _initWaveSurfers() {
            const wrappers = document.querySelectorAll('.lgnewui-timeline-audio-wrapper');

            wrappers.forEach(wrapper => {
                const id = wrapper.id.replace('audio-player-', '');
                const waveContainer = wrapper.querySelector('.lgnewui-timeline-audio-wave');
                const playBtnIcon = wrapper.querySelector('.lgnewui-timeline-audio-play-btn i');
                const durationText = wrapper.querySelector('.lgnewui-timeline-audio-duration');
                const audioUrl = wrapper.dataset.audioUrl;

                if (!waveContainer || !audioUrl) return;

                playBtnIcon.className = 'ph-bold ph-spinner';

                const ws = WaveSurfer.create({
                    container: waveContainer,
                    waveColor: '#cbd5e1',
                    progressColor: '#0f172a',
                    url: audioUrl,
                    height: 24,
                    barWidth: 1.5,
                    barRadius: 1,
                    barGap: 1.5,
                    cursorWidth: 0,
                    normalize: true,
                    interact: true,
                    backend: 'MediaElement'
                });

                this._instances[id] = ws;

                const waveArea = waveContainer.parentElement;

                ws.on('ready', () => {
                    wrapper.classList.remove('lgnewui-timeline-audio-loading');
                    wrapper.classList.add('lgnewui-timeline-audio-loaded');
                    playBtnIcon.className = 'ph-fill ph-play';
                    durationText.innerText = Utils.formatTime(ws.getDuration());
                    // Insert custom cursor line in wave-area (same as admin style)
                    if (waveArea && !waveArea.querySelector('.lgnewui-timeline-audio-cursor')) {
                        const cursor = document.createElement('div');
                        cursor.className = 'lgnewui-timeline-audio-cursor';
                        waveArea.appendChild(cursor);
                    }
                });

                ws.on('timeupdate', (currentTime) => {
                    const cursor = waveArea ? waveArea.querySelector('.lgnewui-timeline-audio-cursor') : null;
                    if (!cursor) return;
                    const dur = ws.getDuration ? ws.getDuration() : 0;
                    if (!dur) return;
                    cursor.style.left = ((currentTime / dur) * 100) + '%';
                });

                ws.on('play', () => { playBtnIcon.className = 'ph-fill ph-pause'; });
                ws.on('pause', () => { playBtnIcon.className = 'ph-fill ph-play'; });
                ws.on('finish', () => {
                    playBtnIcon.className = 'ph-fill ph-play';
                    durationText.innerText = Utils.formatTime(ws.getDuration());
                });
                ws.on('audioprocess', (t) => { durationText.innerText = Utils.formatTime(t); });
                ws.on('interaction', (t) => { durationText.innerText = Utils.formatTime(t); });
            });
        },

        /**
         * 切换播放状态
         * @param {string} id
         */
        toggle(id) {
            const ws = this._instances[id];
            const wrapper = document.getElementById(`audio-player-${id}`);

            if (!ws || !wrapper || wrapper.classList.contains('lgnewui-timeline-audio-loading')) return;

            if (ws.isPlaying()) {
                ws.pause();
            } else {
                // 暂停其他
                Object.keys(this._instances).forEach(otherId => {
                    if (otherId !== id && this._instances[otherId]) {
                        this._instances[otherId].pause();
                    }
                });
                ws.play();
            }
        },

        /**
         * 销毁所有实例
         */
        destroyAll() {
            Object.values(this._instances).forEach(ws => {
                try { ws.destroy(); } catch (e) { /* ignore */ }
            });
            this._instances = {};
        }
    };


    // ============================================
    // 卡片内容生成器
    // ============================================

    // 无自定义签章时的默认文案。
    // 必须含中文：字体栈是 'Dancing Script', 'Liu Jian Mao Cao', cursive，
    // Dancing Script 只有拉丁字形，纯拉丁文案（如 'By Someone'）会全部落在它上面，
    // 中文手写体永远不触发，视觉就与参考站不一致。
    const SIGNATURE_FALLBACK = '— — ——与你，不止今天';

    const CardGenerator = {
        _authors: {},

        /**
         * 设置作者配置
         * @param {Object} authors
         */
        setAuthors(authors) {
            this._authors = authors || {};
        },

        /**
         * 生成发布者头部
         * @param {Object} item
         * @returns {string}
         */
        getPublisherHeader(item) {
            const author = this._authors[item.author_id] || this._authors[item.author] || {};
            const authorName = author.name || item.author_name || '';
            const authorAvatar = author.avatar || item.author_avatar || '';
            const hasGender = author.gender === 'male' || author.gender === 'female';
            const genderIcon = author.gender === 'male' ? 'ph-gender-male' : 'ph-gender-female';
            const genderClass = author.gender === 'male' ? 'male' : 'female';
            const eventType = TYPE_MAP[item.type] || { name: '记录', icon: 'ph-note' };
            const timeAgo = Utils.getTimeAgo(item.year, item.month, item.day, item.time);

            const metaItems = [];
            if (item.time) metaItems.push(`<div class="lgnewui-time-line-meta-item"><i class="ph-fill ph-clock"></i><span>${item.time}</span></div>`);
            if (item.location) {
                const hasValidCoords = item.map_lat && item.map_lng && isFinite(item.map_lat) && isFinite(item.map_lng) && !(item.map_lat === 0 && item.map_lng === 0);
                if (hasValidCoords) {
                    metaItems.push(`<div class="lgnewui-time-line-meta-item lgnewui-tl-meta-location-link" onclick="event.stopPropagation(); if(typeof LGMiniMap!=='undefined') LGMiniMap.openFullscreen(${item.map_lat}, ${item.map_lng})" data-tooltip="${item.location}"><i class="ph-fill ph-map-pin"></i><span>${item.location}</span></div>`);
                } else {
                    metaItems.push(`<div class="lgnewui-time-line-meta-item" data-tooltip="${item.location}"><i class="ph-fill ph-map-pin"></i><span>${item.location}</span></div>`);
                }
            }
            if (item.weather) {
                // 后台存的是 phosphor 图标类（如 ph-sun）；旧数据或手写数据可能是裸名/数字码，统一兜底。
                const rawWeatherIcon = String(item.weatherIcon || '').trim();
                const wIcon = /^ph-[a-z0-9-]+$/.test(rawWeatherIcon) ? rawWeatherIcon : 'ph-cloud-sun';
                metaItems.push(`<div class="lgnewui-time-line-meta-item"><i class="ph-fill ${wIcon}"></i><span>${item.weather}</span></div>`);
            }
            if (item.moodLabel) {
                const mIconHtml = item.moodIconHtml || '<i class="ph-fill ph-smiley"></i>';
                metaItems.push(`<div class="lgnewui-time-line-meta-item">${mIconHtml}<span>${item.moodLabel}</span></div>`);
            }

            return `
                <div class="lgnewui-time-line-card-header">
                    <div class="lgnewui-time-line-card-header-top">
                        <div class="lg-author${hasGender ? ' show-gender' : ''}">
                            <div class="lg-author__ring">
                                <img src="${Utils.escapeAttr(authorAvatar)}" class="lg-author__avatar" alt="${Utils.escapeAttr(authorName)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.classList.add('loaded');this.src='/Style/img/avatar-boy.svg';">
                                ${hasGender ? `<div class="lg-author__badge ${genderClass}"><i class="ph-bold ${genderIcon}"></i></div>` : ''}
                            </div>
                            <div class="lg-author__text">
                                <span class="lg-author__name">${authorName}</span>
                                <div class="lgnewui-timeline-capsule style-contrast">
                                    <div class="lgnewui-timeline-capsule-icon-box"><i class="ph-bold ${eventType.icon}"></i></div>
                                    <span class="lgnewui-timeline-capsule-label">${eventType.name}</span>
                                    <div class="lgnewui-timeline-capsule-divider"></div>
                                    <span class="lgnewui-timeline-capsule-time">${timeAgo}</span>
                                </div>
                            </div>
                        </div>
                        <div class="lgnewui-time-line-date-badge">
                            <span class="lgnewui-time-line-date-day">${item.day}</span>
                            <div class="lgnewui-time-line-date-divider"></div>
                            <span class="lgnewui-time-line-date-month">${MONTH_CN_MAP[item.month] || ''}</span>
                        </div>
                    </div>
                    ${metaItems.length > 0 ? `<div class="lgnewui-time-line-meta">${metaItems.join('')}</div>` : ''}
                </div>
            `;
        },

        /**
         * 生成卡片内容
         * @param {Object} item
         * @returns {string}
         */
        generate(item) {
            const diffusedLights = Utils.getDiffusedLightStyle();
            const author = this._authors[item.author_id] || this._authors[item.author] || {};
            const extraClass = !TIMELINE_CONFIG.enableDiffusedLight ? 'no-diffused-light' : '';
            const header = this.getPublisherHeader(item);

            // 统一提取标题和描述，放在所有卡片内容的顶部
            const isTicket = item.type === 'ticket';
            const titleAndDesc = `
                ${item.title ? `<h3 class="lgnewui-time-line-card-title">${item.title}</h3>` : ''}
                ${item.desc ? `<p class="lgnewui-time-line-card-desc">${item.desc}</p>` : ''}
                ${(item.title || item.desc) && isTicket ? `<div style="height:1px; background:linear-gradient(to right, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0) 100%); margin:12px 0 16px;"></div>` : ''}
            `;

            // 关联链接
            let linkHtml = '';
            if (item.linkType && item.linkType !== 'none' && item.linkPath) {
                const linkConf = {
                    article: { icon: 'ph-newspaper-clipping', label: '关联文章', colorClass: 'icon-rose', hoverClass: 'hover-rose' },
                    album: { icon: 'ph-images-square', label: '关联相册', colorClass: 'icon-blue', hoverClass: 'hover-blue' },
                    external: { icon: 'ph-arrow-square-out', label: '外部链接', colorClass: 'icon-slate', hoverClass: 'hover-slate' }
                };
                const lc = linkConf[item.linkType] || linkConf.external;
                const linkTitle = item.linkTitle || lc.label;
                const linkTarget = item.linkType === 'external' ? ' target="_blank" rel="noopener noreferrer"' : '';
                const displayPath = item.linkPath.length > 50 ? item.linkPath.substring(0, 50) + '...' : item.linkPath;
                const arrowIcon = item.linkType === 'external' ? 'ph-arrow-square-out' : 'ph-caret-right';
                linkHtml = `
                <a class="lgnewui-tl-link-card${isTicket ? ' lgnewui-tl-link-card-ticket' : ''}" href="${item.linkPath}"${linkTarget}>
                    <div class="lgnewui-tl-link-card-icon ${lc.colorClass}"><i class="ph-fill ${lc.icon}"></i></div>
                    <div class="lgnewui-tl-link-card-body">
                        <div class="lgnewui-tl-link-card-title ${lc.hoverClass}">${linkTitle}</div>
                        <div class="lgnewui-tl-link-card-path">${displayPath}</div>
                    </div>
                    <i class="ph-bold ${arrowIcon} lgnewui-tl-link-card-${item.linkType === 'external' ? 'external' : 'arrow'}"></i>
                </a>`;
            }

            const likeHtml = '';

            // 签章兜底：优先自定义签章 → 站点默认文案（text / text-image / image 三个分支共用）
            // 默认文案与参考站渲染结果保持一致（'— ' + '— ——与你，不止今天'），
            // 中文部分会落到 'Liu Jian Mao Cao' 手写体，字体表现才与参考站一致；
            // 不要退回 'By ' + 作者名，纯拉丁字符只会命中 Dancing Script，中文手写体永远不触发。
            const signatureText = item.signature
                ? ('— ' + item.signature)
                : SIGNATURE_FALLBACK;

            switch (item.type) {
                case 'text':
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-time-line-card-footer">
                                    <div class="lgnewui-time-line-quote-icon"><i class="ph-fill ph-quotes"></i></div>
                                    <div class="lgnewui-time-line-signature">${signatureText}</div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'text-image':
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                ${item.mediaUrl ? `<div class="lgnewui-time-line-media-container" style="position:relative; overflow:hidden; margin-top:12px;">
                                    <img src="${item.mediaUrl}" loading="lazy" class="view-image-media" style="width:100%; height:100%; object-fit:cover; cursor:pointer;">
                                </div>` : ''}
                                <div class="lgnewui-time-line-card-footer">
                                    <div class="lgnewui-time-line-quote-icon"><i class="ph-fill ph-quotes"></i></div>
                                    <div class="lgnewui-time-line-signature">${signatureText}</div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'image':
                    const imgMeta = item.mediaMeta || {};
                    const imgMetaTags = [
                        imgMeta.format ? `<span class="lgnewui-tl-media-meta-tag"><i class="ph-bold ph-file-image"></i>${imgMeta.format}</span>` : '',
                        imgMeta.resolution ? `<span class="lgnewui-tl-media-meta-tag"><i class="ph-bold ph-frame-corners"></i>${imgMeta.resolution}</span>` : '',
                        imgMeta.fileSize ? `<span class="lgnewui-tl-media-meta-tag"><i class="ph-bold ph-database"></i>${imgMeta.fileSize}</span>` : '',
                    ].filter(Boolean).join('');
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-time-line-media-container" style="position:relative; overflow:hidden;">
                                    <img src="${item.mediaUrl}" loading="lazy" class="view-image-media" style="width:100%; height:100%; object-fit:cover; cursor:pointer;">
                                    ${imgMetaTags ? `<div class="lgnewui-tl-media-meta">${imgMetaTags}</div>` : ''}
                                </div>
                                <div class="lgnewui-time-line-card-footer">
                                    <div class="lgnewui-time-line-quote-icon"><i class="ph-fill ph-quotes"></i></div>
                                    <div class="lgnewui-time-line-signature">${signatureText}</div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'video':
                    // 有真实封面就直接用；没有时先显示无文字的柔和兜底图，随后由
                    // _hydrateVideoCovers 从视频本身截取真实首帧替换（并回填给播放器）。
                    const hasVideoCover = !!String(item.thumbUrl == null ? '' : item.thumbUrl).trim() && !Utils.isVideoFileUrl(item.thumbUrl);
                    const videoCoverUrl = Utils.resolveVideoCover(item.thumbUrl);
                    const videoMetaUrl = Utils.escapeAttr(item.mediaUrl);
                    const videoMetaCover = Utils.escapeAttr(videoCoverUrl);
                    // 自动填写的时长通常是 mm:ss；兼容 API 直接给秒数（数字）的旧记录。
                    const rawVideoDuration = String(item.duration == null ? '' : item.duration).trim();
                    const videoDurationLabel = !rawVideoDuration ? '' : (/^\d+(?:\.\d+)?$/.test(rawVideoDuration)
                        ? (Number(rawVideoDuration) > 0 ? Utils.formatTime(Number(rawVideoDuration)) : '')
                        : rawVideoDuration);
                    // 用 opacity:0 而不是 display:none 藏着兜底 video：display:none 的视频很多浏览器
                    // 不会预取 metadata，首帧就取不到；opacity:0 仍然会解码。
                    const videoFallbackHtml = item.mediaUrl
                        ? `<video src="${videoMetaUrl}" preload="metadata" muted playsinline style="width:100%; height:100%; object-fit:cover; pointer-events:none; position:absolute; inset:0; opacity:0;"></video>`
                        : '';
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-time-line-media-container video-player" role="button" tabindex="0" aria-label="播放视频：${Utils.escapeAttr(item.title || '时间轴视频')}" data-video-url="${videoMetaUrl}" data-video-cover="${videoMetaCover}" data-video-cover-missing="${hasVideoCover ? '0' : '1'}" style="cursor:pointer; position:relative; overflow:hidden; border-radius:12px; height:256px;">
                                    <img src="${videoMetaCover}" loading="lazy" alt="${Utils.escapeAttr(item.title || '视频封面')}" onerror="this.onerror=null;var v=this.parentNode.querySelector('video');if(v){this.style.display='none';v.style.opacity='1';}" style="width:100%; height:100%; object-fit:cover;">
                                    ${videoFallbackHtml}
                                    ${videoDurationLabel ? `<span class="lgnewui-tl-video-duration">${Utils.escapeAttr(videoDurationLabel)}</span>` : ''}
                                    <div class="lgnewui-tl-video-play-icon"><i class="ph-fill ph-play"></i></div>
                                </div>
                                <div class="lgnewui-time-line-card-footer">
                                    <div class="lgnewui-time-line-quote-icon"><i class="ph-fill ph-quotes"></i></div>
                                    <div class="lgnewui-time-line-signature">${signatureText}</div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'audio':
                    const audioId = AudioManager.getNextId();
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-timeline-audio-wrapper lgnewui-timeline-audio-loading" id="audio-player-${audioId}" data-audio-url="${item.mediaUrl}">
                                    <div class="lgnewui-timeline-audio-container">
                                        <div class="lgnewui-timeline-audio-play-btn" onclick="window.toggleTimelineAudio('${audioId}')"><i class="ph-fill ph-play"></i></div>
                                        <div class="lgnewui-timeline-audio-wave-area"><div class="lgnewui-timeline-audio-wave" id="audio-wave-${audioId}"></div></div>
                                        <div class="lgnewui-timeline-audio-duration">--:--</div>
                                    </div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'ticket':
                    return `
                    <div class="lgnewui-time-line-card lgnewui-time-line-ticket-card ${extraClass}">
                        <div class="lgnewui-time-line-ticket-overlay"></div>
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-ticket-notch lgnewui-time-line-ticket-notch-left"></div>
                            <div class="lgnewui-time-line-ticket-notch lgnewui-time-line-ticket-notch-right"></div>
                            <div class="lgnewui-time-line-ticket-content">
                                ${titleAndDesc}
                                <div class="lgnewui-time-line-ticket-route">
                                    <div><div class="lgnewui-time-line-ticket-city-code">${item.fromCode}</div><div class="lgnewui-time-line-ticket-city-name">${item.from}</div></div>
                                    <div class="lgnewui-time-line-ticket-plane"><i class="ph-fill ph-airplane"></i></div>
                                    <div style="text-align: right;"><div class="lgnewui-time-line-ticket-city-code">${item.toCode}</div><div class="lgnewui-time-line-ticket-city-name">${item.to}</div></div>
                                </div>
                                <div class="lgnewui-time-line-ticket-divider"></div>
                                <div class="lgnewui-time-line-ticket-details">
                                    <div class="lgnewui-time-line-ticket-detail-item"><span class="lgnewui-time-line-ticket-detail-label">Flight</span><span class="lgnewui-time-line-ticket-detail-value">${item.flightNo}</span></div>
                                    <div class="lgnewui-time-line-ticket-detail-item"><span class="lgnewui-time-line-ticket-detail-label">Seat</span><span class="lgnewui-time-line-ticket-detail-value lgnewui-time-line-ticket-seat">${item.seat}</span></div>
                                    <div class="lgnewui-time-line-ticket-qr"><i class="ph-fill ph-qr-code"></i></div>
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'list':
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-time-line-list-items">
                                    ${(item.items || []).map(todo => `
                                        <div class="lgnewui-time-line-list-item">
                                            <div class="lgnewui-time-line-list-checkbox ${todo.done ? 'checked' : ''}">${todo.done ? '<i class="ph-bold ph-check"></i>' : ''}</div>
                                            <span class="lgnewui-time-line-list-text ${todo.done ? 'checked' : ''}">${todo.text}</span>
                                        </div>
                                    `).join('')}
                                </div>
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                case 'gift':
                    const giftHasImage = item.giftImage && item.giftImage.trim();
                    const giftPartner = (() => {
                        const keys = Object.keys(this._authors);
                        for (const k of keys) {
                            if (String(k) !== String(item.author_id) && String(k) !== String(item.author)) return this._authors[k];
                        }
                        return {};
                    })();
                    const giftDir = giftPartner.name ? `赠予 ${giftPartner.name}` : '';

                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}

                                ${giftHasImage ? `
                                <div class="lgnewui-tl-gift-img-wrap">
                                    <div class="lgnewui-tl-gift-img-inner">
                                        <img src="${item.giftThumbUrl || item.giftImage}" referrerpolicy="no-referrer" loading="lazy" class="view-image-media" style="cursor:pointer;">
                                    </div>
                                    <div class="lgnewui-tl-gift-img-footer">
                                        <div class="lgnewui-tl-gift-img-left">
                                            <i class="ph-fill ph-gift"></i>
                                            <span class="lgnewui-tl-gift-img-name">${item.giftName || '神秘礼物'}</span>
                                        </div>
                                        ${item.giftPrice ? `<div class="lgnewui-tl-gift-img-price"><i class="lgnewui-tl-gift-sym"></i>${parseFloat(item.giftPrice).toFixed(2)}</div>` : ''}
                                    </div>
                                </div>
                                ` : `
                                <div class="lgnewui-tl-gift-simple">
                                    <div class="lgnewui-tl-gift-icon-box">
                                        <i class="ph-fill ph-gift"></i>
                                    </div>
                                    <div class="lgnewui-tl-gift-info">
                                        <div class="lgnewui-tl-gift-name">${item.giftName || '一份特别的礼物'}</div>
                                        ${item.giftPrice ? `<div class="lgnewui-tl-gift-price"><i class="lgnewui-tl-gift-sym"></i>${parseFloat(item.giftPrice).toFixed(2)}</div>` : ''}
                                    </div>
                                </div>
                                `}

                                ${giftDir ? `
                                <div class="lgnewui-tl-gift-dir">
                                    <i class="ph-fill ph-heart"></i><span>${giftDir}</span>
                                </div>
                                ` : ''}

                                ${linkHtml}
                            </div>
                        </div>
                    </div>`;

                case 'milestone':
                    const msVal = item.milestoneValue || '';
                    const msUnit = item.milestoneUnit || '';
                    const msCat = (item.milestoneCategory && item.milestoneCategory !== 'default') ? item.milestoneCategory : '';
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                <div class="lgnewui-tl-ms-panel">
                                    <div class="lgnewui-tl-ms-accent"></div>
                                    <span class="lgnewui-tl-ms-corner-bl"></span>
                                    <span class="lgnewui-tl-ms-corner-br"></span>
                                    ${msVal ? `
                                        <div class="lgnewui-tl-ms-figure">
                                            <span class="lgnewui-tl-ms-value">${msVal}</span>
                                            ${msUnit ? `<span class="lgnewui-tl-ms-unit">${msUnit}</span>` : ''}
                                        </div>` : ''}
                                    ${msCat ? `
                                        <div class="lgnewui-tl-ms-divider"></div>
                                        <div class="lgnewui-tl-ms-category">
                                            <i class="ph-fill ph-flag-pennant"></i><span>${msCat}</span>
                                        </div>` : ''}
                                </div>
                                ${linkHtml}
                            </div>
                        </div>
                    </div>`;

                case 'map':
                    const hasCoords = item.map_lat && item.map_lng;
                    const mapId = 'tl-map-' + (item.id || Math.random().toString(36).substr(2, 6));
                    return `
                    <div class="lgnewui-time-line-card ${extraClass}">
                        ${diffusedLights}
                        <div class="lgnewui-time-line-card-inner">
                            ${header}
                            <div class="lgnewui-time-line-card-content">
                                ${titleAndDesc}
                                ${hasCoords
                            ? `<div class="lgnewui-tl-map-preview" id="${mapId}" data-lat="${item.map_lat}" data-lng="${item.map_lng}" style="margin-top:16px;"></div>`
                            : `<div class="lgnewui-tl-map-empty" style="margin-top:16px;"><i class="ph-fill ph-map-pin"></i></div>`}
                                ${linkHtml}
                                ${likeHtml}
                            </div>
                        </div>
                    </div>`;

                default:
                    return `
                        <div class="lgnewui-time-line-card ${extraClass}">
                            ${diffusedLights}
                            <div class="lgnewui-time-line-card-inner">
                                ${header}
                                <div class="lgnewui-time-line-card-content">
                                    ${titleAndDesc}
                                    ${linkHtml}
                                </div>
                            </div>
                        </div>`;
            }
        }
    };


    // ============================================
    // 筛选标签模块（已禁用）
    // ============================================
    const FilterTabs = {
        _currentFilter: 'all',

        init(onFilterChange) {
            // 筛选功能已禁用，不做任何操作
        },

        getCurrentFilter() {
            return 'all';
        },

        destroy() {
            // 无需清理
        }
    };

    // ============================================
    // 滚动监听模块
    // ============================================
    const ScrollSpy = {
        _handler: null,

        /**
         * 初始化滚动监听
         */
        init() {
            this.destroy();

            const sections = document.querySelectorAll('.lgnewui-time-line-year-section');
            if (sections.length === 0) return;

            this._handler = () => {
                const triggerPoint = window.innerHeight / 2.5;
                let activeSection = null;

                sections.forEach((section, idx) => {
                    const rect = section.getBoundingClientRect();
                    const isLastSection = idx === sections.length - 1;

                    // 正常情况：section 在视口触发点范围内
                    if (rect.top <= triggerPoint && rect.bottom >= triggerPoint) {
                        activeSection = section;
                    }

                    // 特殊处理：最后一个 section，当其内部有节点被激活时也应该激活年份
                    if (isLastSection && !activeSection) {
                        const lastNode = section.querySelector('.lgnewui-time-line-event:last-child .lgnewui-time-line-node.active');
                        if (lastNode) {
                            activeSection = section;
                        }
                    }
                });

                if (activeSection) {
                    sections.forEach(el => el.classList.remove('active'));
                    activeSection.classList.add('active');
                }
            };

            window.addEventListener('scroll', this._handler, { passive: true });
            this._handler();
        },

        /**
         * 销毁
         */
        destroy() {
            if (this._handler) {
                window.removeEventListener('scroll', this._handler);
                this._handler = null;
            }
        }
    };

    // ============================================
    // 追光动画模块
    // ============================================
    const ChasingLight = {
        _cachedGroups: [],
        _cachedNodes: [],
        _resizeObserver: null,
        _scrollHandler: null,
        _resizeHandler: null,
        _intervalId: null,
        _ticking: false,

        /**
         * 初始化追光动画
         * @param {Array} timelineData - 时间轴数据
         */
        init(timelineData) {
            this.destroy();

            // 立即缓存布局并计算初始状态（无动画）
            this._cacheLayout(timelineData);
            // 同步执行一次更新，确保初始状态正确
            this._update();

            // 延迟绑定事件，等待 PJAX 滚动位置稳定
            setTimeout(() => {
                this._bindEvents(timelineData);
            }, 50);
        },

        /**
         * 缓存布局信息
         * @param {Array} timelineData
         */
        _cacheLayout(timelineData) {
            const scrollTop = window.pageYOffset || document.documentElement.scrollTop;

            this._cachedGroups = [];
            timelineData.forEach(group => {
                const mobileContainer = document.getElementById(`events-container-${group.year}`);
                const section = document.getElementById(`year-${group.year}`);

                if (!section) return;

                const rect = section.getBoundingClientRect();
                const mobileRect = mobileContainer ? mobileContainer.getBoundingClientRect() : rect;
                const mobileTrackHeight = mobileRect.height - 41;

                this._cachedGroups.push({
                    id: group.year,
                    pcTop: rect.top + scrollTop,
                    pcHeight: rect.height,
                    mobileTop: mobileRect.top + scrollTop + 41,
                    mobileTrackHeight: mobileTrackHeight,
                    pcLine: document.getElementById(`progress-line-pc-${group.year}`),
                    mobileLine: document.getElementById(`progress-line-mobile-${group.year}`)
                });
            });

            const rows = document.querySelectorAll('.lgnewui-time-line-event');
            this._cachedNodes = Array.from(rows).map(row => {
                const nodeId = row.getAttribute('data-node-id');
                const rect = row.getBoundingClientRect();
                const absoluteTop = rect.top + scrollTop + 41;
                const pcNode = document.getElementById(`pc-${nodeId}`);

                return {
                    absoluteTop: absoluteTop,
                    pcNode: pcNode,
                    mobileNode: document.getElementById(`mobile-${nodeId}`),
                    card: document.getElementById(`card-${nodeId}`),
                    connector: row.querySelector('.lgnewui-time-line-connector'),
                    activated: false  // 始终从 false 开始，由滚动逻辑决定激活
                };
            });
        },

        /**
         * 更新动画状态
         */
        _update() {
            const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
            const windowHeight = window.innerHeight;
            const triggerLine = scrollTop + (windowHeight * 0.5);

            // 先更新节点激活状态（一旦激活就保持，不会因为滚动回去而隐藏）
            this._cachedNodes.forEach(node => {
                const isTriggered = triggerLine > (node.absoluteTop - 15);

                if (isTriggered && !node.activated) {
                    node.activated = true;
                    if (node.pcNode) node.pcNode.classList.add('active');
                    if (node.mobileNode) node.mobileNode.classList.add('active');
                    if (node.connector) node.connector.classList.add('active');
                    const memoryCard = node.card ? node.card.querySelector('.lgnewui-time-line-card') : null;
                    if (memoryCard) memoryCard.classList.add('active');
                }
                // 移除了滚动回去时取消激活的逻辑，卡片一旦显示就保持显示
            });

            // 更新进度条
            const totalGroups = this._cachedGroups.length;
            const totalNodes = this._cachedNodes.length;
            // 检查最后一个节点是否已激活
            const lastNodeActivated = totalNodes > 0 && this._cachedNodes[totalNodes - 1].activated;

            this._cachedGroups.forEach((group, groupIdx) => {
                const isLastGroup = groupIdx === totalGroups - 1;

                if (group.pcLine) {
                    let pcProgress = 0;
                    if (triggerLine > group.pcTop) {
                        const distance = triggerLine - group.pcTop;
                        pcProgress = (distance / group.pcHeight) * 100;
                    }
                    // 最后一组：当最后一个节点已激活时直接填满
                    if (isLastGroup && lastNodeActivated) {
                        pcProgress = 100;
                    }
                    pcProgress = Math.max(0, Math.min(100, pcProgress));
                    group.pcLine.style.height = `${pcProgress}%`;
                }

                if (group.mobileLine) {
                    let mobileProgress = 0;
                    if (triggerLine > group.mobileTop) {
                        if (group.mobileTrackHeight > 0) {
                            mobileProgress = ((triggerLine - group.mobileTop) / group.mobileTrackHeight) * 100;
                        }
                    }
                    // 最后一组：当最后一个节点已激活时直接填满
                    if (isLastGroup && lastNodeActivated) {
                        mobileProgress = 100;
                    }
                    mobileProgress = Math.max(0, Math.min(100, mobileProgress));
                    group.mobileLine.style.height = `${mobileProgress}%`;
                }
            });
        },

        /**
         * 绑定事件
         * @param {Array} timelineData
         */
        _bindEvents(timelineData) {
            const self = this;

            // ResizeObserver
            const timelineContainer = document.getElementById('timeline-container');
            if (timelineContainer && typeof ResizeObserver !== 'undefined') {
                this._resizeObserver = new ResizeObserver(() => {
                    self._cacheLayout(timelineData);
                    self._update();
                });
                this._resizeObserver.observe(timelineContainer);
            }

            // 窗口 resize
            this._resizeHandler = () => {
                self._cacheLayout(timelineData);
                self._update();
            };
            window.addEventListener('resize', this._resizeHandler);

            // 滚动事件
            this._scrollHandler = () => {
                if (!self._ticking) {
                    window.requestAnimationFrame(() => {
                        self._update();
                        self._ticking = false;
                    });
                    self._ticking = true;
                }
            };
            window.addEventListener('scroll', this._scrollHandler, { passive: true });

            // 定时刷新（处理动态内容）
            this._intervalId = setInterval(() => {
                self._cacheLayout(timelineData);
                self._update();
            }, 1000);
        },

        /**
         * 销毁
         */
        destroy() {
            if (this._resizeObserver) {
                this._resizeObserver.disconnect();
                this._resizeObserver = null;
            }
            if (this._scrollHandler) {
                window.removeEventListener('scroll', this._scrollHandler);
                this._scrollHandler = null;
            }
            if (this._resizeHandler) {
                window.removeEventListener('resize', this._resizeHandler);
                this._resizeHandler = null;
            }
            if (this._intervalId) {
                clearInterval(this._intervalId);
                this._intervalId = null;
            }
            this._cachedGroups = [];
            this._cachedNodes = [];
        }
    };


    // ============================================
    // 数据服务模块
    // ============================================
    const DataService = {
        /**
         * 从后端获取时间轴数据（预留接口）
         * @returns {Promise<Object>}
         */
        /**
         * 将后台时间轴记录（title/date/content/city/coords）归一化为卡片所需结构。
         * 旧接口返回 year/month/day/type/desc/mediaUrl，新接口只给 title/date/content，
         * 这里统一成一份，避免页面出现 undefined 标题、NaN 年份与空白图片。
         * @param {Object} item
         * @returns {Object|null}
         */
        normalizeItem(item) {
            if (!item || typeof item !== 'object') return null;
            const row = Object.assign({}, item);
            let rawDate = row.date || row.created_at || row.timestamp || '';
            let y = parseInt(row.year, 10);
            let mo = parseInt(row.month, 10);
            let dd = parseInt(row.day, 10);
            if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(dd)) {
                const text = String(rawDate).trim();
                const matched = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
                if (matched) {
                    y = Number(matched[1]);
                    mo = Number(matched[2]);
                    dd = Number(matched[3]);
                    if (matched[4] && !row.time) row.time = matched[4] + ':' + matched[5];
                } else if (Number.isFinite(Number(text)) && String(text).trim() !== '') {
                    const stamp = Number(text);
                    const date = new Date(stamp > 1e12 ? stamp : stamp * 1000);
                    if (!Number.isNaN(date.getTime())) {
                        y = date.getFullYear();
                        mo = date.getMonth() + 1;
                        dd = date.getDate();
                    }
                }
            }
            if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(dd)) return null;
            row.year = String(y);
            row.month = String(mo).padStart(2, '0');
            row.day = String(dd).padStart(2, '0');
            row.date = y + '-' + row.month + '-' + row.day;

            const html = typeof row.content === 'string' ? row.content : '';
            const imageMatch = html.match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i);
            // 视频单独使用 mediaUrl，不能把正文里的插图误当成视频源。
            // 兼容旧数据里的 videoUrl，以及只写了 MP4/WebM 地址但没填 type 的记录。
            const requestedVideo = row.type === 'video' || !!(row.videoUrl || row.video_url) || (!row.type && /\.(mp4|webm|m4v|mov)(?:[?#]|$)/i.test(String(row.mediaUrl || '')));
            const videoUrl = requestedVideo ? String(row.mediaUrl || row.videoUrl || row.video_url || '').trim() : '';
            if (!requestedVideo && !row.mediaUrl && imageMatch) row.mediaUrl = imageMatch[1];
            if (videoUrl) {
                row.type = 'video';
                row.mediaUrl = videoUrl;
                row.thumbUrl = String(row.thumbUrl || row.videoCover || row.thumb || '').trim();
            } else if (requestedVideo) {
                // 选择了视频却没有可播放的地址：回退成文字卡，不把空地址交给播放器。
                row.type = 'text';
            } else if (!row.type) {
                row.type = row.mediaUrl ? 'image' : 'text';
            }
            // 后台可显式选择「文字 / 图片 / 文字+图片」；选了图片却没有图时回退成文字卡片，避免出现空白卡。
            if (row.type === 'image' && !row.mediaUrl) row.type = 'text';
            if (!row.desc) {
                const plain = html
                    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
                    .replace(/<[^>]*>/g, ' ')
                    .replace(/&nbsp;/gi, ' ')
                    .replace(/&amp;/gi, '&')
                    .replace(/&lt;/gi, '<')
                    .replace(/&gt;/gi, '>')
                    .replace(/&quot;/gi, '"')
                    .replace(/&#39;/gi, "'")
                    .replace(/\s+/g, ' ')
                    .trim();
                if (plain) row.desc = plain;
            }
            if (!row.title && row.desc) {
                row.title = row.desc.length > 24 ? row.desc.slice(0, 24) + '…' : row.desc;
            }
            const point = Array.isArray(row.coords) ? row.coords : null;
            if (point && point.length === 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))) {
                if (row.map_lng == null) row.map_lng = Number(point[0]);
                if (row.map_lat == null) row.map_lat = Number(point[1]);
            }
            if (!row.location) row.location = row.city || row.place || '';
            if (row.author_id == null) row.author_id = row.author || 1;
            if (row.id == null) row.id = row.date + '-' + (row.title || row.desc || '');
            return row;
        },

        /**
         * 两位主角的名字只认站点设置（site.boy / site.girl），头像认后台位置设置
         * （location.boy.avatar / location.girl.avatar）。页面静态注入的
         * TIMELINE_AUTHORS、首屏快照或 location.*.name 可能还是旧值，
         * 每次请求和首屏渲染前都从当前站点配置回灌，避免后台改名/换头像后仍显示默认值。
         */
        syncAuthors(base) {
            const authors = Object.assign({}, base || window.TIMELINE_AUTHORS || {});
            const bootDoc = window.__LG_BOOTSTRAP__ || {};
            const liveDoc = window.LG_SITE_CONTENT || {};
            const boot = bootDoc.site || {};
            const live = liveDoc.site || {};
            const config = window.LG_CONFIG || {};
            const read = (keys) => {
                for (const source of [live, boot, config]) {
                    for (const key of keys) {
                        const value = typeof source[key] === 'string' ? source[key].trim() : '';
                        if (value) return value;
                    }
                }
                return '';
            };
            const boy = read(['boy', 'maleName']);
            const girl = read(['girl', 'femaleName']);
            const readAvatar = (personKey, legacyKeys) => {
                // 页面首屏的 __LG_BOOTSTRAP__ 与运行中的 LG_SITE_CONTENT 都来自
                // /api/site-content，头像每次上传后会以新的 URL 出现在这里。
                // 已有实时内容时以它为准：最新快照里头像为空代表后台已清空，
                // 不能再到旧的首屏快照里把换掉的头像找回来。
                const readFromDoc = (doc) => {
                    const location = doc && doc.location;
                    if (!location || typeof location !== 'object') return { present:false, value:'' };
                    const people = location.location && typeof location.location === 'object' ? location.location : location;
                    const person = people[personKey];
                    if (!person || typeof person !== 'object') return { present:false, value:'' };
                    return { present:true, value: typeof person.avatar === 'string' ? person.avatar.trim() : '' };
                };
                const liveAvatar = readFromDoc(liveDoc);
                if (liveAvatar.present) return { found:true, value:liveAvatar.value };
                const bootAvatar = readFromDoc(bootDoc);
                if (bootAvatar.present) return { found:true, value:bootAvatar.value };
                for (const source of [live, boot, config]) {
                    for (const key of legacyKeys) {
                        const value = typeof source[key] === 'string' ? source[key].trim() : '';
                        if (value) return { found:true, value:value };
                    }
                }
                return { found:false, value:'' };
            };
            const boyAvatar = readAvatar('boy', ['maleAvatar', 'boyAvatar']);
            const girlAvatar = readAvatar('girl', ['femaleAvatar', 'girlAvatar']);
            // 后台清空自定义头像时回到站点默认图，不能保留上一次渲染的旧 URL。
            if (boyAvatar.found && !boyAvatar.value) boyAvatar.value = '/Style/img/avatar-boy.svg';
            if (girlAvatar.found && !girlAvatar.value) girlAvatar.value = '/Style/img/avatar-girl.svg';
            const assign = (keys, name, avatar) => {
                if (!name && !avatar) return;
                keys.forEach(key => {
                    if (!authors[key] || typeof authors[key] !== 'object') return;
                    if (name) authors[key].name = name;
                    if (avatar) authors[key].avatar = avatar;
                });
            };
            assign(['1', 'male'], boy, boyAvatar.value);
            assign(['2', 'female'], girl, girlAvatar.value);
            window.TIMELINE_AUTHORS = authors;
            return authors;
        },

        fetchData() {
            return new Promise((resolve, reject) => {
                $.ajax({
                    url: TIMELINE_CONFIG.apiUrl,
                    type: 'GET',
                    dataType: 'json',
                    success(res) {
                        if (res && res.code === 200) {
                            const list = Array.isArray(res.data) ? res.data : (res.data && Array.isArray(res.data.data) ? res.data.data : []);
                            resolve({
                                authors: DataService.syncAuthors(),
                                data: list.map(item => DataService.normalizeItem(item)).filter(Boolean)
                            });
                        } else {
                            reject(new Error((res && res.msg) || '获取数据失败'));
                        }
                    },
                    error(err) {
                        reject(err);
                    }
                });
            });
        },

        /**
         * 根据筛选条件过滤数据
         * @param {Array} rawData
         * @param {string} filter
         * @returns {Array}
         */
        filterData(rawData, filter) {
            if (filter === 'all') return rawData;
            return rawData.filter(item => String(item.author_id) === String(filter) || item.author === filter);
        },

        /**
         * 按年份分组数据
         * @param {Array} data
         * @returns {Array}
         */
        groupByYear(data) {
            const grouped = {};
            data.forEach(item => {
                if (!grouped[item.year]) grouped[item.year] = [];
                grouped[item.year].push(item);
            });
            // 同一年内也要新的在前：先按 YYYY-MM-DD，再按 HH:MM，最后按 id 兜底。
            const newestFirst = (a, b) => {
                if (a.date !== b.date) return a.date < b.date ? 1 : -1;
                const ta = a.time || '', tb = b.time || '';
                if (ta !== tb) return ta < tb ? 1 : -1;
                if (a.id === b.id) return 0;
                return a.id < b.id ? 1 : -1;
            };
            return Object.keys(grouped).sort().reverse().map(year => ({
                year,
                events: grouped[year].slice().sort(newestFirst)
            }));
        }
    };

    // ============================================
    // 时间轴渲染器
    // ============================================
    const TimelineRenderer = {
        /**
         * 渲染时间轴
         * @param {Array} timelineData - 分组后的数据
         * @param {number} totalGroups - 总分组数
         */
        render(timelineData, totalGroups) {
            const container = document.getElementById('timeline-container');
            if (!container) return;

            if (timelineData.length === 0) {
                var hint = document.getElementById('timelineScrollHint');
                if (hint) hint.style.display = 'none';
                var _ab = (window.LG_CONFIG && window.LG_CONFIG.assetBase) || '';
                var _sb = (window.LG_CONFIG && window.LG_CONFIG.siteBase) || '';
                container.innerHTML =
                    '<div class="lgnewui-no-data lgnewui-no-data--orange">' +
                    '<div class="lgnewui-no-data-wrap"><div class="lgnewui-no-data-content">' +
                    '<div class="lgnewui-no-data-icon lgnewui-no-data-icon--orange"><svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg></div>' +
                    '<h3 class="lgnewui-no-data-title">\u8fd8\u6ca1\u6709\u8bb0\u5f55\u4e0b\u4efb\u4f55\u8db3\u8ff9</h3>' +
                    '<p class="lgnewui-no-data-desc">\u8fd9\u91cc\u8fd8\u6ca1\u6709\u65f6\u5149\u8f68\u8ff9\uff0c\u8fc7\u6bb5\u65f6\u95f4\u518d\u6765\u770b\u770b\u5427\u3002</p>' +
                    '<div class="lgnewui-no-data-actions"><a class="lgnewui-no-data-btn lgnewui-no-data-btn-primary" href="' + _sb.replace(/\/$/, '') + '/index.php"><i class="ph ph-house"></i> \u8fd4\u56de\u9996\u9875</a></div>' +
                    '</div></div></div>';
                return;
            }

            // 重置音频计数器
            AudioManager.resetCounter();

            let html = '<div class="lgnewui-time-line-wrapper">';
            let eventCounter = 0;

            timelineData.forEach((group, groupIdx) => {
                const isLastGroup = groupIdx === timelineData.length - 1;
                const trackClass = isLastGroup ? 'lgnewui-time-line-track trail-mask' : 'lgnewui-time-line-track';
                const yearLabel = group.year && group.year !== 'undefined' && group.year !== 'NaN' ? group.year : '时间未记录';

                html += `
                    <div class="lgnewui-time-line-year-section" id="year-${group.year}">
                        <div class="lgnewui-time-line-year-badge-mobile">
                            <div class="lgnewui-time-line-year-badge-inner">
                                <span class="lgnewui-time-line-year-badge-year">${yearLabel}</span>
                                <div class="lgnewui-time-line-year-badge-divider"></div>
                                <span class="lgnewui-time-line-year-badge-chapter">Chapter ${totalGroups - groupIdx}</span>
                            </div>
                        </div>
                        <div class="lgnewui-time-line-year-sidebar">
                            <div class="lgnewui-time-line-year-sticky">
                                <div class="lgnewui-time-line-year-number">
                                    ${yearLabel}
                                    <span class="lgnewui-time-line-year-sparkle"><i class="ph-fill ph-sparkle"></i></span>
                                </div>
                                <p class="lgnewui-time-line-year-chapter">Chapter ${totalGroups - groupIdx}</p>
                            </div>
                        </div>
                        <div class="lgnewui-time-line-track-wrapper">
                            <div class="lgnewui-time-line-track-inner ${trackClass}">
                                <div class="lgnewui-time-line-progress" id="progress-line-pc-${group.year}"></div>
                            </div>
                        </div>
                        <div class="lgnewui-time-line-events" id="events-container-${group.year}">
                            <div class="lgnewui-time-line-track-mobile ${trackClass}">
                                <div class="lgnewui-time-line-progress" id="progress-line-mobile-${group.year}"></div>
                            </div>
                            <div class="lgnewui-time-line-events-inner">
                                ${group.events.map(item => {
                    const cardHTML = CardGenerator.generate(item);
                    const nodeId = `node-${eventCounter++}`;
                    return `
                                        <div class="lgnewui-time-line-event" data-node-id="${nodeId}">
                                            <div class="lgnewui-time-line-node-wrapper-pc">
                                                <div class="lgnewui-time-line-node" id="pc-${nodeId}"></div>
                                                <div class="lgnewui-time-line-connector"></div>
                                            </div>
                                            <div class="lgnewui-time-line-node-wrapper-mobile">
                                                <div class="lgnewui-time-line-node" id="mobile-${nodeId}"></div>
                                            </div>
                                            <div class="lgnewui-time-line-card-wrapper" id="card-${nodeId}">
                                                ${cardHTML}
                                            </div>
                                        </div>`;
                }).join('')}
                            </div>
                        </div>
                    </div>`;
            });

            html += '</div>';
            container.innerHTML = html;

            // 头像渐显兜底：
            // loveImg.css 给 .lg-photo / .lg-author__avatar 设了 opacity:0 + blur，
            // 只有挂上 .loaded 才回到可见。相册/点滴页由 site-content.js 的 image()
            // 和 LazyLoadManager 负责，时间轴的头像是本文件直接拼的裸 <img>，
            // 没有任何监听，于是永远停在 opacity:0（图其实已经加载成功）。
            this._revealAvatars(container);
            this._hydrateVideoCovers(container);

            // 初始化音频播放器
            AudioManager.initAll();

            // 加载点赞状态
            if (typeof LGInteraction !== 'undefined') LGInteraction.reinit();

            // 初始化地图卡片中的迷你地图
            if (typeof LGMiniMap !== 'undefined') {
                container.querySelectorAll('.lgnewui-tl-map-preview').forEach(el => {
                    const lat = parseFloat(el.dataset.lat);
                    const lng = parseFloat(el.dataset.lng);
                    if (isFinite(lat) && isFinite(lng)) {
                        LGMiniMap.render({ el, lat, lng, zoom: 15 });
                    }
                });
            }
        },

        /**
         * 给时间轴头像补 .loaded，解除 loveImg.css 的 opacity:0 渐显
         * @param {HTMLElement} container
         */
        _revealAvatars(container) {
            const avatars = container.querySelectorAll('.lg-author__avatar');
            avatars.forEach(img => {
                const reveal = () => img.classList.add('loaded');
                // 已缓存/已解码的直接显示，避免错过 load 事件后永久透明
                if (img.complete && img.naturalWidth > 0) {
                    reveal();
                } else {
                    img.addEventListener('load', reveal, { once: true });
                    img.addEventListener('error', reveal, { once: true });
                }
            });
        },

        /**
         * 视频没有单独封面时，用浏览器直接解码视频生成首帧（不依赖 ffmpeg）。
         * 只在 data-video-cover-missing="1" 的容器上执行，成功后同时更新
         * data-video-cover，点击播放时 DPlayer 也能直接用它做 poster。
         * 任意一步失败都静默保留柔和兜底图，不影响视频播放。
         */
        async _hydrateVideoCovers(container) {
            const hosts = container.querySelectorAll('.video-player[data-video-cover-missing="1"]');
            for (const host of hosts) {
                const url = host.getAttribute('data-video-url');
                const img = host.querySelector('img');
                if (!url || !img) continue;
                let objectUrl = '';
                const probe = document.createElement('video');
                try {
                    const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
                    if (!response.ok) throw new Error('HTTP ' + response.status);
                    const blob = await response.blob();
                    if (!blob.size) throw new Error('empty video');
                    objectUrl = URL.createObjectURL(blob);
                    probe.muted = true;
                    probe.playsInline = true;
                    probe.preload = 'auto';
                    const ready = new Promise((resolve, reject) => {
                        probe.addEventListener('loadeddata', resolve, { once: true });
                        probe.addEventListener('error', () => reject(new Error('video decode failed')), { once: true });
                        probe.src = objectUrl;
                    });
                    await ready;
                    if (!probe.videoWidth || !probe.videoHeight) throw new Error('empty frame');
                    const duration = Number(probe.duration);
                    const target = (isFinite(duration) && duration > 0)
                        ? Math.min(1.2, Math.max(0.01, duration * 0.1), duration * 0.5)
                        : 0.1;
                    await new Promise(resolve => {
                        let finished = false;
                        const finish = () => { if (finished) return; finished = true; clearTimeout(timer); resolve(); };
                        const timer = setTimeout(finish, 2500);
                        probe.addEventListener('seeked', finish, { once: true });
                        try { probe.currentTime = target; } catch (e) { finish(); }
                    });
                    if (!probe.videoWidth || !probe.videoHeight) throw new Error('empty frame');
                    const maxSide = Math.max(probe.videoWidth, probe.videoHeight);
                    const scale = Math.min(1, 1280 / maxSide);
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(probe.videoWidth * scale));
                    canvas.height = Math.max(1, Math.round(probe.videoHeight * scale));
                    const context = canvas.getContext('2d');
                    if (!context) throw new Error('no canvas');
                    context.drawImage(probe, 0, 0, canvas.width, canvas.height);
                    const frame = canvas.toDataURL('image/jpeg', 0.82);
                    if (!frame || frame.length < 128) throw new Error('empty poster');
                    if (host.isConnected && img.isConnected) {
                        img.src = frame;
                        img.style.display = '';
                        host.setAttribute('data-video-cover', frame);
                        host.dataset.videoCoverMissing = '0';
                    }
                } catch (error) {
                    // 保留无文字的柔和兜底图；不要在用户页面抛错。
                } finally {
                    try { probe.pause(); probe.removeAttribute('src'); probe.load(); } catch (e) {}
                    if (objectUrl) URL.revokeObjectURL(objectUrl);
                }
            }
        }
    };

    // ============================================
    // 时间轴主模块
    // ============================================
    const TimelineModule = {
        _initialized: false,
        _authors: {},
        _rawData: [],
        _loadSeq: 0,
        _loadPromise: null,

        /**
         * 初始化模块
         * @param {Object} options - 配置选项
         * @param {Object} options.authors - 作者配置
         * @param {Array} options.rawData - 原始数据
         */
        init(options = {}) {
            if (this._initialized) return;

            // 从参数或全局变量获取配置
            this._authors = options.authors || this._authors || window.TIMELINE_AUTHORS || {};

            // 没有任何本地数据时（首屏 / PJAX 回跳）必须走接口，
            // 否则会用空数组先渲染成「还没有记录任何足迹」，把随后到达的真实数据覆盖掉。
            const hasOptionData = Array.isArray(options.rawData);
            const rawData = hasOptionData
                ? options.rawData
                : (this._rawData.length ? this._rawData : window.TIMELINE_RAW_DATA);
            if (!Array.isArray(rawData)) {
                this.loadFromServer();
                return;
            }
            this._rawData = rawData;

            // 设置作者配置
            CardGenerator.setAuthors(this._authors);

            // 初始化筛选标签
            FilterTabs.init((filter) => {
                this._onFilterChange(filter);
            });

            // 渲染时间轴
            this._renderTimeline();

            // 初始化滚动监听
            ScrollSpy.init();

            // 初始化追光动画
            const timelineData = DataService.groupByYear(this._rawData);
            ChasingLight.init(timelineData);

            // 入场动画
            this._playEntranceAnimation();

            this._initialized = true;
        },

        /**
         * 销毁模块
         */
        destroy() {
            FilterTabs.destroy();
            ScrollSpy.destroy();
            ChasingLight.destroy();
            AudioManager.destroyAll();
            this._initialized = false;
        },

        /**
         * 刷新模块（PJAX 切换后调用）
         */
        refresh() {
            this.destroy();
            this.init();
        },

        /**
         * 筛选变化处理
         * @param {string} filter
         */
        _onFilterChange(filter) {
            this._renderTimeline(filter);
            ScrollSpy.init();

            const filteredData = DataService.filterData(this._rawData, filter);
            const timelineData = DataService.groupByYear(filteredData);
            ChasingLight.init(timelineData);

            this._playEntranceAnimation();
        },

        /**
         * 渲染时间轴
         * @param {string} filter
         */
        _renderTimeline(filter = 'all') {
            const filteredData = DataService.filterData(this._rawData, filter);
            const timelineData = DataService.groupByYear(filteredData);
            const totalGroups = DataService.groupByYear(this._rawData).length;

            TimelineRenderer.render(timelineData, totalGroups);
        },

        /**
         * 播放入场动画
         */
        _playEntranceAnimation() {
            setTimeout(() => {
                document.querySelectorAll('.lgnewui-time-line-event').forEach((el, idx) => {
                    el.style.animationDelay = `${idx * 0.1}s`;
                    el.classList.add('fade-in-up');
                });
            }, 50);
        },

        /**
         * 从后端加载数据
         * @returns {Promise}
         */
        loadFromServer() {
            // 页面内联脚本、pjax:end 与 LGApp 的 initByPage 可能同时触发本方法。
            // 重复请求会让先渲染好的内容被后到的响应（尤其是失败响应）覆盖，
            // 因此同一时刻只保留一个在途请求。
            if (this._loadPromise) return this._loadPromise;

            const container = document.getElementById('timeline-container');
            if (!container) return Promise.resolve();

            // 销毁旧实例
            this.destroy();

            const seq = ++this._loadSeq;
            this._loadPromise = DataService.fetchData().then(result => {
                if (seq !== this._loadSeq) return;
                // 请求返回时页面可能已被 PJAX 切走，此时不要标记为已初始化，
                // 否则下次进入轨迹页会因 _initialized 直接跳过渲染。
                if (!document.getElementById('timeline-container')) return;

                this._authors = DataService.syncAuthors(result.authors);
                this._rawData = result.data;
                CardGenerator.setAuthors(this._authors);

                // 初始化筛选标签
                FilterTabs.init((filter) => {
                    this._onFilterChange(filter);
                });

                this._renderTimeline();
                ScrollSpy.init();
                const timelineData = DataService.groupByYear(this._rawData);
                ChasingLight.init(timelineData);
                this._playEntranceAnimation();
                this._initialized = true;
            }).catch(err => {
                if (seq !== this._loadSeq) return;
                console.error('[Timeline] Load data error:', err);
                this._renderLoadFailure();
            }).then(() => {
                if (seq === this._loadSeq) this._loadPromise = null;
            });
            return this._loadPromise;
        },

        /**
         * 加载失败时给出可见提示与重试入口（原先直接清成「暂无数据」，无法区分）
         */
        _renderLoadFailure() {
            const container = document.getElementById('timeline-container');
            if (!container) return;
            container.innerHTML =
                '<div class="lgnewui-no-data lgnewui-no-data--orange">' +
                '<div class="lgnewui-no-data-wrap"><div class="lgnewui-no-data-content">' +
                '<div class="lgnewui-no-data-icon lgnewui-no-data-icon--orange"><svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v5"/><path d="M12 16.5v.01"/></svg></div>' +
                '<h3 class="lgnewui-no-data-title">足迹加载失败</h3>' +
                '<p class="lgnewui-no-data-desc">网络似乎不太稳定，可以点下面按钮重新加载。</p>' +
                '<div class="lgnewui-no-data-actions"><button type="button" class="lgnewui-no-data-btn lgnewui-no-data-btn-primary" data-timeline-retry>重新加载</button></div>' +
                '</div></div></div>';
            const retry = container.querySelector('[data-timeline-retry]');
            if (retry) retry.addEventListener('click', () => this.loadFromServer());
        }
    };

    // ============================================
    // 自动初始化
    // ============================================
    $(function () {
        // 检测是否在时间轴页面
        if ($('#timeline-container').length > 0) {
            TimelineModule.loadFromServer();
        }
    });

    // PJAX 完成后重新初始化
    $(document).on('pjax:end.lgTimeline', function () {
        if ($('#timeline-container').length > 0) {
            TimelineModule.loadFromServer();
        }
    });

    // 后台保存站点名称后，其他标签页或站点内容刷新会广播新数据；
    // 已渲染的轨迹卡片就地重绘作者名，不必等刷新整页。
    document.addEventListener('lg:site-content', function (event) {
        if (!TimelineModule._initialized || !TimelineModule._rawData.length) return;
        const detail = event && event.detail;
        if (!detail || !detail.site || typeof detail.site !== 'object') return;
        TimelineModule._authors = DataService.syncAuthors(TimelineModule._authors);
        CardGenerator.setAuthors(TimelineModule._authors);
        TimelineModule._renderTimeline();
    });

    // ============================================
    // 暴露到全局
    // ============================================
    window.toggleTimelineAudio = (id) => AudioManager.toggle(id);
    window.LGTimelineModule = TimelineModule;

    // 注册到 LGApp
    if (window.LGApp) {
        window.LGApp.register('timeline', TimelineModule);
    }

})(window, jQuery);
