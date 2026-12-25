/* Runtime content for the site. Committed JSON is the only data template. */
(function (window, document) {
    'use strict';
    if (window.LGSiteContent) return;

    var q = function (selector, root) { return (root || document).querySelector(selector); };
    var all = function (selector, root) { return Array.from((root || document).querySelectorAll(selector)); };
    var text = function (value) { return typeof value === 'string' || typeof value === 'number' ? String(value) : ''; };
    var rows = function (value) { return Array.isArray(value) ? value.filter(function (row) { return row && typeof row === 'object'; }) : []; };
    var config = window.LG_CONFIG || (window.LG_CONFIG = {});
    var base = new URL(String(config.siteBase || '/').replace(/\/?$/, '/'), window.location.origin);
    if (base.origin !== window.location.origin) base = new URL('/', window.location.origin);
    var endpoint = new URL('api/site-content', base);
    endpoint.searchParams.set('site', text(config.siteId || config.site || window.location.host));
    endpoint.searchParams.set('location', window.location.pathname + window.location.search);

    function safeUrl(value) {
        if (typeof value !== 'string' || !value.trim()) return '';
        try {
            var url = new URL(value, base);
            return /^(https?):$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
        } catch (_) { return ''; }
    }
    function route(page, key, value) {
        var url = new URL(page, base);
        if (key) url.searchParams.set(key, text(value));
        return url.href;
    }
    (function albumMediaDialogStyles() {
        if (document.getElementById('lg-album-media-dialog-style')) return;
        var style = document.createElement('style'); style.id = 'lg-album-media-dialog-style';
        style.textContent = '.lg-album-media-dialog{border:0;padding:0;background:#111;border-radius:12px;max-width:94vw;max-height:90vh;overflow:hidden}.lg-album-media-dialog::backdrop{background:rgba(0,0,0,.88)}.lg-album-media-dialog img,.lg-album-media-dialog video{display:block;max-width:94vw;max-height:90vh;object-fit:contain}';
        document.head.appendChild(style);
    }());
    function put(el, value) { if (el) el.textContent = text(value); }
    function setImage(el, value, alt) {
        if (!el) return;
        var url = safeUrl(value);
        el.removeAttribute('srcset');
        el.removeAttribute('data-srcset');
        el.removeAttribute('data-src');
        el.removeAttribute('onerror');
        if (url) { if (el.src !== url) el.src = url; } else el.removeAttribute('src');
        el.alt = text(alt);
        el.hidden = !url;
    }
    function add(parent, tag, classes, value) {
        var el = document.createElement(tag);
        if (classes) el.className = classes;
        if (value != null) put(el, value);
        if (parent) parent.appendChild(el);
        return el;
    }
    function icon(parent, classes) { return add(parent, 'i', 'ph-fill ' + classes); }
    function image(parent, classes, url, alt, fallbackUrl) {
        if (!safeUrl(url)) return null;
        var el = add(parent, 'img', classes);
        el.loading = 'lazy'; el.decoding = 'async'; el.referrerPolicy = 'no-referrer'; setImage(el, url, alt);
        // 与其他页面的懒加载渐变一致：图片解码完成后加 .loaded，CSS 里从模糊渐显。
        // 若图片已缓存（complete），下一帧直接补上 .loaded，避免渐变卡住。
        var reveal = function () { el.classList.add('loaded'); };
        var fallback = safeUrl(fallbackUrl), fellBack = false;
        if (el.complete && el.naturalWidth > 0) reveal();
        else {
            el.addEventListener('load', reveal, { once: true });
            el.addEventListener('error', function () {
                // 旧照片记录把原图同时写进了 photo_thumb；若对应的轻量缩略图尚未生成（404），
                // 静默回退到原图，绝不能因为优化图缺失而把照片格留空。
                if (!fellBack && fallback && fallback !== url) {
                    fellBack = true;
                    el.addEventListener('load', reveal, { once: true });
                    el.addEventListener('error', reveal, { once: true });
                    el.src = fallback;
                } else reveal();
            }, { once: true });
        }
        return el;
    }
    function video(parent, classes, url, alt, poster) {
        var safe = safeUrl(url);
        if (!safe) return null;
        var el = add(parent, 'video', classes);
        el.muted = true;
        el.loop = false;
        el.playsInline = true;
        el.setAttribute('muted', '');
        el.setAttribute('playsinline', '');
        el.setAttribute('webkit-playsinline', '');
        // preload 用 metadata：只取头部信息，不整段下载。
        // 光靠 metadata 解不出画面，所以下面必须主动 seek 到 0.1s 才会触发 seeked/loadeddata，
        // 否则 .loaded 永远加不上，缩略图停在 opacity:0 的黑块。
        el.preload = 'metadata';
        // poster 只能是图片地址：脏数据里可能塞了视频地址，直接跳过。
        // 没有可用封面时用默认封面兜底，解码慢也不会露出黑块。
        var cover = poster && !isVideoUrl(poster) ? safeUrl(poster) : '';
        el.poster = cover || DEFAULT_VIDEO_COVER;
        // #t=0.1 让浏览器直接定位到第一帧，避免首帧是黑场。
        el.src = safe + (safe.indexOf('#') >= 0 ? '' : '#t=0.1');
        var revealed = false;
        var reveal = function () {
            if (revealed) return;
            revealed = true;
            el.classList.add('loaded');
        };
        var seekFirstFrame = function () {
            // 拿到真实尺寸就按视频比例铺，别用固定的 9/16 裁掉画面。
            if (el.videoWidth && el.videoHeight) el.style.aspectRatio = el.videoWidth + ' / ' + el.videoHeight;
            try { el.currentTime = 0.1; } catch (e) { /* ignore */ }
        };
        el.addEventListener('loadeddata', reveal);
        el.addEventListener('seeked', reveal);
        el.addEventListener('canplay', reveal);
        el.addEventListener('error', reveal);
        if (el.readyState >= 2) reveal();
        else if (el.readyState >= 1) seekFirstFrame();
        else el.addEventListener('loadedmetadata', seekFirstFrame);
        // 兜底：3 秒还没解码出来就先显示（有 poster 兜底图），别让卡片一直空着。
        setTimeout(reveal, 3000);
        el.alt = text(alt);
        return el;
    }
    var VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
    var IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
    // 历史脏数据里封面字段可能存的是视频地址，当 <img src> 用必然加载失败，统一回退到默认封面图。
    var DEFAULT_VIDEO_COVER = '/Style/img/video-poster-fallback.webp';
    function cleanPath(value) { return text(value).trim().split(/[?#]/)[0]; }
    function isVideoUrl(value) { return VIDEO_EXT.test(cleanPath(value)); }
    function isImageUrl(value) { return IMAGE_EXT.test(cleanPath(value)); }
    function imageSafe(url) { return url && isVideoUrl(url) ? DEFAULT_VIDEO_COVER : url; }
    function isVideoRow(row) {
        var flag = row.isVideo ?? row.is_video ?? row.photo_type ?? row.type;
        return flag === true || flag === 1 || flag === '1' || String(flag).toLowerCase() === 'video'
            || isVideoUrl(row.photo_url || row.video_url || row.url || row.mediaUrl || row.photo_thumb);
    }
    function stillCover(row) {
        var candidates = [row.VideoCover, row.video_cover, row.thumbUrl, row.thumb, row.photo_thumb];
        var still = candidates.find(function (url) { return url && isImageUrl(url); });
        if (still) return still;
        return candidates.find(function (url) { return url && !isVideoUrl(url); }) || '';
    }
    function durationLabel(row) {
        var raw = row && (row.video_duration ?? row.duration ?? row.photo_duration);
        if (typeof raw === 'string' && raw.indexOf(':') >= 0) return raw.trim();
        var seconds = Math.round(Number(raw) || 0);
        if (!Number.isFinite(seconds) || seconds <= 0) return '';
        var m = Math.floor(seconds / 60), s = seconds % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    function collection(host, entries, render, empty) {
        if (!host) return;
        var children = document.createDocumentFragment();
        entries.forEach(function (row) { render(children, row); });
        if (!children.childNodes.length) add(children, 'p', 'lg-site-content-empty', empty || '暂无记录');
        host.replaceChildren(children);
    }
    function coords(value) {
        return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90 ? value.slice() : null;
    }
    function haversineKm(a, b) {
        a = coords(a); b = coords(b);
        if (!a || !b) return NaN;
        var rad = Math.PI / 180, lat1 = a[1] * rad, lat2 = b[1] * rad;
        var dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
        var h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
        return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }
    function mapLink(el, mode, value) {
        if (!el) return;
        el.removeAttribute('onclick');
        var point = coords(value);
        el.onclick = point ? function () {
            if (window.LGMap && typeof window.LGMap.open === 'function') window.LGMap.open({ mode: mode, coords: point, zoom: 16 });
        } : null;
    }
    function dayNumber(value) {
        var match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/.exec(text(value));
        if (!match) return NaN;
        var valueDate = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
        return valueDate.toISOString().slice(0, 10) === match[0].slice(0, 10) ? valueDate.getTime() / 86400000 : NaN;
    }
    function daysFromToday(value) {
        var now = new Date();
        return dayNumber(value) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
    }
    function done(row) { return row.done === true || row.done === 1 || row.done === '1'; }
    function authorName(row) { return text(row.author && row.author.name || row.author || row.publisher && row.publisher.name); }
    // 历史数据里相册作者写过账号名，统一归一到站点作者名；
    // 保证头像、性别徽章按作者正确显示。
    function canonicalAuthorName(name) {
        var who = text(name).trim();
        var lower = who.toLowerCase();
        if (lower === 'boy' || lower === 'male') return text(config.maleName) || 'Boy';
        if (lower === 'girl' || lower === 'female') return text(config.femaleName) || 'Girl';
        return who;
    }
    // 后台保存的作者名大小写不统一（可能写角色名、站点昵称或大小写变体），
    // 作者身份比较一律忽略大小写，避免女方相册被误判成男性徽章。
    function sameAuthor(raw, configured) {
        var a = text(raw).trim().toLowerCase();
        var b = text(configured).trim().toLowerCase();
        return !!a && !!b && a === b;
    }
    function authorGender(row) {
        var who = canonicalAuthorName(authorName(row)).toLowerCase();
        if (sameAuthor(who, config.femaleName)) return 'female';
        if (sameAuthor(who, config.maleName)) return 'male';
        // 兜底：直接写通用角色名 boy / girl。
        if (who === 'girl' || who === 'female') return 'female';
        if (who === 'boy' || who === 'male') return 'male';
        return 'male';
    }
    // 展示名统一回写成后台配置的写法（girl → 站点配置里的女方昵称）。
    function authorLabel(row) {
        var who = canonicalAuthorName(authorName(row));
        if (!who) return '';
        if (sameAuthor(who, config.femaleName)) return text(config.femaleName);
        if (sameAuthor(who, config.maleName)) return text(config.maleName);
        if (who.toLowerCase() === 'girl') return text(config.femaleName) || who;
        if (who.toLowerCase() === 'boy') return text(config.maleName) || who;
        return who;
    }
    function authorAvatar(row) {
        var author = canonicalAuthorName(authorName(row));
        var explicit = row.author && row.author.avatar || row.publisher && row.publisher.avatar;
        if (explicit) return explicit;
        // 认不出的作者保持原来的空头像，不擅自套用某一方的头像。
        if (!author) return '';
        if (sameAuthor(author, config.femaleName) || author.toLowerCase() === 'girl') return config.femaleAvatar;
        if (sameAuthor(author, config.maleName) || author.toLowerCase() === 'boy') return config.maleAvatar;
        return '';
    }
    function cover(row) { return imageSafe(row.thumb || row.cover || row.image); }

    var counter;
    function startCounter(start) {
        var days = q('#lgnewui-day-counter-days');
        if (counter) { window.clearInterval(counter); counter = null; }
        if (!days) return;
        // 与首页 CountdownModule 共用同一个开始时间，避免两个计时器各写一份导致天数来回跳。
        if (window.LG_CONFIG && typeof window.LG_CONFIG === 'object') window.LG_CONFIG.startTime = text(start);
        document.dispatchEvent(new CustomEvent('lg:site-content:start-time', { detail: { startTime: text(start) } }));
        put(q('#lgnewui-day-start-date-display'), text(start).slice(0, 16).replace('T', ' '));
        var timestamp = Date.parse(text(start).replace(' ', 'T'));
        function tick() {
            var seconds = Number.isFinite(timestamp) ? Math.max(0, Math.floor((Date.now() - timestamp) / 1000)) : 0;
            put(days, Math.floor(seconds / 86400));
            put(q('#lgnewui-day-counter-hours'), String(Math.floor(seconds / 3600) % 24).padStart(2, '0'));
            put(q('#lgnewui-day-counter-minutes'), String(Math.floor(seconds / 60) % 60).padStart(2, '0'));
            put(q('#lgnewui-day-counter-seconds'), String(seconds % 60).padStart(2, '0'));
        }
        tick(); if (Number.isFinite(timestamp)) counter = window.setInterval(tick, 1000);
    }

    function siteRuntime(start) {
        var startDay = dayNumber(start);
        var now = new Date();
        var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
        var days = Number.isFinite(startDay) ? Math.max(0, today - startDay) : 0;
        all('.lgnewui-stats-title[data-lg-tip="我们的小世界"]').forEach(function (title) {
            var card = title.closest('.lgnewui-flex-col-runtime');
            var value = card && q('.lgnewui-runtime-num', card);
            if (value) put(value, days.toLocaleString());
        });
    }

    function identity(data) {
        var site = data.site || {}, loc = data.location || {};
        // Published content stores people directly under location; accept the older
        // nested shape as well so every renderer consumes one canonical structure.
        var people = loc.location && typeof loc.location === 'object' ? loc.location : loc;
        var boy = people.boy || {}, girl = people.girl || {};
        var rawStatus = data.status || [];
        var status = Array.isArray(rawStatus) ? rows(rawStatus) : Object.keys(rawStatus).map(function (key) {
            var value = rawStatus[key];
            return value && typeof value === 'object' ? Object.assign({ id: key }, value) : { id: key, text: value };
        });
        // Status ownership is keyed by the authenticated editor role (boy/girl).
        // Normalize the common person aliases without changing the published row.
        status = status.map(function (entry) {
            var role = text(entry.role).toLowerCase();
            var id = text(entry.id).toLowerCase();
            if (role === 'male') role = 'boy';
            if (role === 'female') role = 'girl';
            if (!role && ['boy', 'girl'].includes(id)) role = id;
            return Object.assign({}, entry, { role: role });
        });
        config.title = text(site.title);
        config.boy = config.maleName = text(site.boy || site.maleName || boy.name);
        config.girl = config.femaleName = text(site.girl || site.femaleName || girl.name);
        // 页面的静态 title/description 仍是默认 Boy 与 Girl；契约改为站点设置
        // 里的姓名后，同步维护描述里的称谓，避免页面源码与正文各叫各的。
        var coupleNames = config.maleName + '与' + config.femaleName;
        all('meta[name="description"], meta[name="keywords"], meta[property="og:description"], meta[name="twitter:description"]').forEach(function (meta) {
            var content = meta.getAttribute('content') || '';
            var updated = content.replace(/\bBoy\s*与\s*Girl\b/g, coupleNames).replace(/\bBoy\s*&\s*Girl\b/g, config.maleName + ' & ' + config.femaleName);
            if (updated !== content) meta.setAttribute('content', updated);
        });
        config.maleAvatar = safeUrl(boy.avatar || site.maleAvatar || site.boyAvatar || config.maleAvatar);
        config.femaleAvatar = safeUrl(girl.avatar || site.femaleAvatar || site.girlAvatar || config.femaleAvatar);
        config.startTime = text(site.startTime);
        siteRuntime(site.siteStartTime);
        all('.lgnewui-home-weather-card[data-weather-slot]').forEach(function (card) {
            var isGirl = card.getAttribute('data-weather-slot') === '2';
            var slot = isGirl ? girl : boy;
            var name = isGirl ? config.femaleName : config.maleName;
            var avatar = isGirl ? config.femaleAvatar : config.maleAvatar;
            var city = text(slot.city || slot.label);
            if (city) {
                card.setAttribute('data-location-name', city);
                put(q('.lgnewui-home-weather-text-city', card), city);
            }
            // 天气卡上的名字与头像同样以后台「站点设置 / 位置」为准。
            put(q('.lgnewui-home-weather-username', card), name);
            var avatarImg = q('.lgnewui-home-weather-avatar', card);
            if (avatarImg && avatar) setImage(avatarImg, avatar, name);
        });
        // 时间轴页面把两位主角的头像写死在 timeline.php 里，后台换头像后那边不会跟着变；
        // 这里把站点配置回灌进 TIMELINE_AUTHORS，页面只要重新渲染卡片就能拿到新头像。
        if (window.TIMELINE_AUTHORS && typeof window.TIMELINE_AUTHORS === 'object') {
            var timelineAuthors = window.TIMELINE_AUTHORS;
            [['1', config.maleAvatar, config.maleName], ['male', config.maleAvatar, config.maleName],
                ['2', config.femaleAvatar, config.femaleName], ['female', config.femaleAvatar, config.femaleName]].forEach(function (entry) {
                var slot = timelineAuthors[entry[0]];
                if (!slot || typeof slot !== 'object') return;
                if (entry[1]) slot.avatar = entry[1];
                if (entry[2]) slot.name = entry[2];
            });
        }
        all('.avatar-male').forEach(function (el) { setImage(el, config.maleAvatar, config.maleName); });
        all('.avatar-female').forEach(function (el) { setImage(el, config.femaleAvatar, config.femaleName); });
        all('[data-site-content="title"]').forEach(function (el) { put(el, config.title); });
        all('[data-site-content="boy"]').forEach(function (el) { put(el, config.maleName); });
        all('[data-site-content="girl"]').forEach(function (el) { put(el, config.femaleName); });
        // 吸顶 Logo、头像下方的名字气泡都写死在模板里；后台改名后要在这里回灌，
        // 以 data-lg-tip（角色昵称）或所在头像容器判定归属。
        all('.stuck-logo__name').forEach(function (el) {
            var tip = text(el.getAttribute('data-lg-tip')).toLowerCase();
            var isGirl = tip === text(config.femaleName).toLowerCase() || tip === 'girl' || tip === 'female';
            put(el, isGirl ? config.femaleName : config.maleName);
            el.setAttribute('data-lg-tip', isGirl ? config.femaleName : config.maleName);
        });
        all('.img-male > .shadow-blur, .img-female > .shadow-blur').forEach(function (el) {
            put(el, el.parentElement.classList.contains('img-female') ? config.femaleName : config.maleName);
        });
        function statusTimeValue(entry) {
            var value = entry && (entry.updated_at || entry.updatedAt || entry.timestamp);
            if (typeof value === 'number' && value > 0) return value < 1e12 ? value * 1000 : value;
            var parsed = Date.parse(String(value || '').replace(' ', 'T'));
            return Number.isFinite(parsed) ? parsed : 0;
        }

        function person(slot, short, name, place, index) {
            var box = q('.img-' + slot);
            if (!box) return;
            var wanted = slot === 'male' ? 'boy' : 'girl';
            var row = {};
            status.forEach(function (entry) {
                var id = text(entry.id).toLowerCase();
                if (!(entry.role === wanted || id === slot || id === short || text(entry.title) === name)) return;
                // 后台把「当前状态」定义为同角色里 updated_at 最新的那一条。
                // 头像必须取同一条，否则多条历史状态并存时会一直显示最旧的一条，
                // 后台改动看起来「没生效」（其实 D1 已经更新了）。
                if (!row.id || statusTimeValue(entry) > statusTimeValue(row)) row = entry;
            });
            var namedStatus = data.status && !Array.isArray(data.status) ? data.status[name] : null;
            if (namedStatus != null && !row.id) row = typeof namedStatus === 'object' ? namedStatus : { text: namedStatus };
            var statusText = text(row.text || row.status || '').trim();
            var hasAge = false, statusAgeValue = '';
            var explicitlyOffline = row.offline === true || row.online === false || text(row.status).toLowerCase() === 'offline';
            if (explicitlyOffline && (!statusText || statusText.toLowerCase() === 'offline')) statusText = '离线';
            var updatedAt = row.updated_at || row.updatedAt || row.timestamp;
            if (typeof updatedAt === 'string' && /^\d+(?:\.\d+)?$/.test(updatedAt.trim())) {
                updatedAt = Number(updatedAt.trim());
            }
            if (typeof updatedAt === 'number' && updatedAt > 0 && updatedAt < 1e12) updatedAt *= 1000;
            if (updatedAt) {
                var statusTime = typeof updatedAt === 'number' ? updatedAt : Date.parse(updatedAt);
                var age = Date.now() - statusTime;
                if (Number.isFinite(age) && age >= 0) {
                    var minutes = Math.floor(age / 60000);
                    var hours = Math.floor(minutes / 60);
                    var days = Math.floor(hours / 24);
                    var offline = explicitlyOffline;
                    // 1 小时内算「在线」，超过 1 小时显示「x 小时前」，超过 24 小时显示「x 天前」。
                    var isOnline = !offline && minutes < 60;
                    var statusAgeText;
                    if (offline) statusAgeText = '离线';
                    else if (isOnline) statusAgeText = '在线';
                    else if (days > 0) statusAgeText = days + '天前';
                    else statusAgeText = hours + '小时前';
                    hasAge = true;
                    statusAgeValue = statusAgeText;
                    var statusAge = q('.lgewui-head-avatar-status-time', box);
                    if (statusAge) put(statusAge, statusAgeText);
                    var statusBox = q('.lgewui-head-avatar-status-text', box);
                    if (statusBox) {
                        statusBox.classList.toggle('lgewui-head-avatar-status-offline', offline);
                        statusBox.classList.toggle('lgewui-head-avatar-status-online', isOnline);
                        statusBox.classList.toggle('lgewui-head-avatar-status-away', !offline && !isOnline);
                        // lucide.createIcons() replaces <i data-lucide> with <svg data-lucide>,
                        // so the icon may already be an SVG when we run after page load. Match both.
                        var statusIcon = statusBox.querySelector('i[data-lucide], svg[data-lucide]');
                        if (statusIcon) {
                            var iconName = offline ? 'wifi-off' : (isOnline ? 'wifi' : 'clock');
                            var iconClass = offline ? 'lgewui-head-avatar-icon-offline' : (isOnline ? 'lgewui-head-avatar-icon-online' : 'lgewui-head-avatar-icon-away');
                            var oldSvg = statusIcon.tagName.toLowerCase() === 'svg'
                                ? statusIcon.getAttribute('data-lucide') === iconName
                                : false;
                            if (!oldSvg) {
                                // Fresh icon element: let lucide build the SVG from the data-lucide name.
                                var fresh = document.createElement('i');
                                fresh.setAttribute('data-lucide', iconName);
                                fresh.className = iconClass;
                                statusIcon.parentNode.replaceChild(fresh, statusIcon);
                                statusIcon = fresh;
                            }
                            statusIcon.classList.remove('lgewui-head-avatar-icon-offline', 'lgewui-head-avatar-icon-online', 'lgewui-head-avatar-icon-away');
                            statusIcon.classList.add(iconClass);
                            if (!oldSvg && window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
                        }
                    }
                }
            }
            // 中间那颗胶囊的 <em> 只负责时间语义（「x 分钟前 / 离线」），
            // 后台填写的状态文字改为渲染在下方 mood 胶囊里，两者互不覆盖。
            var statusLabel = q('.lgewui-head-avatar-status-text em', box);
            if (statusLabel) {
                var pillText;
                // 状态文字已经交给下方 mood 胶囊，这里只留时间语义，避免同一句话出现两次。
                if (explicitlyOffline) pillText = '离线';
                else if (hasAge) pillText = statusAgeValue;
                // 没有时间戳也没有显式离线标记时，保留服务端渲染的文案（通常是「离线」）。
                else pillText = text(statusLabel.textContent).trim() || '在线';
                if (pillText) put(statusLabel, pillText);
            }
            // Keep the portrait bubble in sync with whatever the backend stores; the
            // server-rendered data-src is only a placeholder, and the `.loaded` class
            // is what releases the blur-in animation.
            var portrait = q('img.aiv_touxiang', box);
            if (portrait) {
                var portraitUrl = slot === 'male' ? config.maleAvatar : config.femaleAvatar;
                if (portraitUrl && portrait.src !== portraitUrl) {
                    portrait.removeAttribute('data-src');
                    portrait.src = portraitUrl;
                }
                if (portraitUrl) portrait.classList.add('loaded');
            }
            // 状态类（在线 / 离开 / 离线）已在上面的时间分支里按分钟数切换过，
            // 这里不再重复覆盖，否则「在线」会被 !explicitlyOffline 重新写回「离开」。
            // 气泡底部展示后台设置的状态文字（后台「状态」那栏），不是定位城市。
            // 兼容旧模板：个别页面底部可能残留「位置」胶囊，就地换回状态胶囊。
            var legacyLocation = q('.lgewui-head-avatar-location', box);
            if (!q('.lgewui-head-avatar-mood', box) && legacyLocation) {
                legacyLocation.classList.remove('lgewui-head-avatar-location');
                legacyLocation.classList.add('lgewui-head-avatar-mood');
                var legacyLocationIcon = q('i', legacyLocation);
                if (legacyLocationIcon) {
                    legacyLocationIcon.setAttribute('data-lucide', 'message-circle');
                    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
                }
            }
            var moodBox = q('.lgewui-head-avatar-mood', box);
            if (moodBox) {
                var moodEm = q('em', moodBox);
                // 模板里写的是「状态未设置」，先留作占位文案。
                var moodFallback = text(moodEm ? moodEm.textContent : '').trim() || '状态未设置';
                var moodText = text(statusText).trim();
                // 「离线 / 在线」是中间那颗时间胶囊的语义，拿来当状态会两行重复。
                if (!moodText || /^(离线|在线|offline|online)$/i.test(moodText)) moodText = moodFallback;
                put(moodEm, moodText);
                // 胶囊始终显示：没有后台状态时也露出「状态未设置」占位，头像里不会缺一块。
                moodBox.hidden = false;
                moodBox.removeAttribute('hidden');
                moodBox.style.display = '';
            }
            var emoji = q('.lgewui-head-avatar-status-emoji', box);
            if (emoji) { emoji.textContent = ''; emoji.hidden = true; }
        }
        person('male', 'boy', config.maleName, boy, 0);
        person('female', 'girl', config.femaleName, girl, 1);
        var savedDistanceKm = Number(data.location && data.location.distanceKm);
        var distanceKm = Number.isFinite(savedDistanceKm) && savedDistanceKm > 0
            ? savedDistanceKm : haversineKm(boy.coords, girl.coords);
        var distance = Number.isFinite(distanceKm) ? distanceKm.toFixed(1) : '—';
        all('.km-value').forEach(function (el) { put(el, distance); });
        // 地图 lovers 模式的名字/头像/坐标也写死在模板里，改后台位置后要同步。
        // 模板里的初始顺序是右→左（女生在前），不能按数组下标把男生写进第一位；
        // 这里重建为固定的 [男生, 女生] 顺序，名字只取站点设置，头像取位置设置。
        if (window.LGMAP_CONFIG && Array.isArray(window.LGMAP_CONFIG.lovers)) {
            var loverFields = [[boy, config.maleName, config.maleAvatar], [girl, config.femaleName, config.femaleAvatar]];
            window.LGMAP_CONFIG.lovers = loverFields.map(function (src, i) {
                var person = src[0] || {};
                var entry = {};
                if (Array.isArray(person.coords) && person.coords.length === 2) entry.coords = person.coords;
                if (src[1]) entry.name = src[1];
                var label = text(person.city || person.label);
                if (label) { entry.label = label; entry.city = label; }
                var avatar = text(person.avatar) || src[2];
                if (avatar) entry.avatar = avatar;
                return entry;
            });
        }
        var settings = data.commentSettings || {};
        config.commentSettings = settings;
        var disabled = settings.enableComments === false;
        ['#lgmsgEditor', '#lgmsgDrawerEditor'].forEach(function (selector) {
            var editor = q(selector);
            if (!editor) return;
            editor.contentEditable = String(!disabled);
            if (disabled) editor.setAttribute('data-placeholder', '留言暂未开放');
        });
        all('#lgmsgSubmitBtn, #lgmsgDrawerSubmitBtn').forEach(function (button) {
            if (disabled) { button.disabled = true; button.dataset.disabledBySettings = '1'; }
            else if (button.dataset.disabledBySettings) { button.disabled = false; delete button.dataset.disabledBySettings; }
        });
        // 各页 <title> 里写死了站名（「关于 — LOVE NEST」等），后台改站名后同步替换，
        // 只换站名那一段，保留页面自己的前缀。首页计时器那里仍整段用站名。
        if (config.title && document.title.indexOf('LOVE NEST') !== -1) {
            document.title = document.title.replace(/LOVE NEST/g, config.title);
        }
        if (q('#lgnewui-day-counter-days')) { if (config.title) document.title = config.title; startCounter(config.startTime); }
    }

    var featureTimer = null, featureSpinning = false;
    function featureAlbum(data) {
        var card = q('#moment-card');
        if (featureTimer) { window.clearInterval(featureTimer); featureTimer = null; }
        if (!card) return;
        var media = q('.lgnewui-smart-card__media', card), switcher = q('.lgnewui-smart-card__switch-btn', card);
        // 这张大卡片现在展示「相册」，不再读后台已经删除的「日常动态」。
        var list = newestFirst(rows(data.albums)), index = 0;
        function show() {
            var item = list[index] || null;
            var field = function (name) { return q('.lgnewui-smart-card__' + name, card); };
            var photos = item ? Number(item.photoCount == null ? item.count : item.photoCount) : 0;
            if (!Number.isFinite(photos) || photos < 0) photos = 0;
            // 顶部胶囊是「发布者」语义；相册没有作者字段，这里用「回忆相册」+ 照片数，
            // 避免相册标题在胶囊和大标题里重复出现两次。
            put(field('name'), item ? (authorLabel(item) || '回忆相册') : '回忆相册');
            put(field('time'), item ? (photos ? photos + ' 张照片' : '相册') : '');
            put(field('title'), item ? (text(item.title || item.name) || '未命名相册') : '暂无相册');
            put(field('date'), item ? item.date : '');
            put(field('desc'), item ? (text(item.description || item.desc) || (photos ? '共 ' + photos + ' 张照片' : '')) : '点「进入相册」去看看我们收集的回忆。');
            var place = item ? text(item.location || item.city) : '';
            put(field('location-text'), place);
            if (field('location-pill')) field('location-pill').hidden = !place;
            setImage(field('avatar'), item ? authorAvatar(item) : '', '');
            if (field('album-link')) field('album-link').href = item && text(item.code) ? route('album-detail.php', 'code', text(item.code)) : route('albums.php');
            if (!media) return;
            media.replaceChildren();
            var layer = image(media, 'lgnewui-smart-card__media-layer', item ? cover(item) : '', item ? (item.title || '') : '');
            // 自动轮播换图时淡入，避免硬闪。
            if (layer && featureSpinning) {
                layer.classList.remove('lgnewui-smart-card__layer-swap');
                void layer.offsetWidth;
                layer.classList.add('lgnewui-smart-card__layer-swap');
            }
        }
        if (switcher) {
            switcher.disabled = list.length < 2;
            switcher.onclick = function () { if (list.length > 1) { index = (index + 1) % list.length; show(); } };
        }
        show();
        // 顶部大卡片自动轮播：每 3 秒切下一个相册，手动点刷新按钮会重新计时。
        if (list.length < 2) return;
        var spin = function () {
            if (!card.isConnected) { window.clearInterval(featureTimer); featureTimer = null; return; }
            if (document.hidden) return;
            index = (index + 1) % list.length;
            featureSpinning = true;
            show();
            featureSpinning = false;
        };
        featureTimer = window.setInterval(spin, 3000);
        if (switcher) {
            switcher.addEventListener('click', function () {
                if (featureTimer) { window.clearInterval(featureTimer); featureTimer = null; }
                if (card.isConnected && list.length > 1) featureTimer = window.setInterval(spin, 3000);
            });
        }
    }

    // 相册没有独立的创建时间字段，date 是唯一的时间键；code 是毫秒级时间戳，
    // 用来兜住同一天新建的多个相册。首页轮播和列表页都用这一份顺序。
    function newestFirst(list) {
        return list.slice().sort(function (a, b) {
            var da = text(a.date), db = text(b.date);
            if (da !== db) return da < db ? 1 : -1;
            var ca = text(a.code || a.id), cb = text(b.code || b.id);
            if (ca.length !== cb.length) return ca.length < cb.length ? 1 : -1;
            if (ca === cb) return 0;
            return ca < cb ? 1 : -1;
        });
    }
    function albumTile(parent, row) {
        var link = add(add(parent, 'div'), 'a', 'lgnewui-mosaic-item');
        var img = add(link, 'img', 'lgnewui-mosaic-img');
        img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        var badge = add(add(link, 'div', 'lgnewui-mosaic-pos-tr'), 'div', 'lgnewui-chip--dark-glass');
        var badgeText = add(badge, 'span');
        var content = add(add(link, 'div', 'lgnewui-mosaic-overlay'), 'div', 'lgnewui-mosaic-overlay-content');
        var author = add(content, 'div', 'lgnewui-capsule lgnewui-capsule--avatar lgnewui-mosaic-avatar-mb');
        var avatar = add(author, 'img', 'lgnewui-capsule__img');
        avatar.loading = 'lazy'; avatar.referrerPolicy = 'no-referrer';
        var authorText = add(author, 'span', 'lgnewui-capsule__text lgnewui-text-white');
        var title = add(content, 'h3', 'u-font-serif lgnewui-mosaic-title');
        var date = add(content, 'div', 'u-font-serif lgnewui-mosaic-date');
        return function (next) {
            if (!next) return;
            link.href = route('album-detail.php', 'code', next.code);
            setImage(img, cover(next), next.title || '');
            // 角标以前只显示一个裸数字（没填地点时是「0」/「5」），容易被当成图片数且看不出含义。
            var badgePhotos = Number(next.photoCount == null ? next.count : next.photoCount);
            if (!Number.isFinite(badgePhotos) || badgePhotos < 0) badgePhotos = 0;
            put(badgeText, [next.location || next.city, badgePhotos + ' 张'].filter(Boolean).join(' · '));
            setImage(avatar, authorAvatar(next), authorLabel(next));
            put(authorText, authorLabel(next));
            put(title, text(next.title || next.name));
            put(date, text(next.date));
        };
    }
    function albumPreview(list) {
        var host = q('#album .lgnewui-mosaic-grid');
        if (!host) return;
        Array.from(host.classList).forEach(function (name) { if (/^lgnewui-mosaic-count-/.test(name)) host.classList.remove(name); });
        var count = Math.max(1, Math.min(3, list.length));
        host.classList.add('lgnewui-mosaic-count-' + count);
        if (!list.length) {
            collection(host, [], function () {}, '暂无相册');
            return;
        }
        var paints = [], fragment = document.createDocumentFragment();
        for (var i = 0; i < count; i++) paints.push(albumTile(fragment, list[i]));
        host.replaceChildren(fragment);
        paints.forEach(function (paint, index) { paint(list[index]); });
    }
    // 相册卡上的体积角标（参考站每张照片右上角都有）不在内容数据里，只能渲染后
    // 向图床发 HEAD 拿 Content-Length。结果按 URL 缓存，并用 IntersectionObserver
    // 限制成「进入视口才查」，避免一次刷出 9 个并发请求。
    var fileSizeCache = {}, fileSizeQueue = [], fileSizeBusy = 0, fileSizeWatcher = null;
    function formatFileSize(bytes) {
        var size = Number(bytes);
        if (!Number.isFinite(size) || size <= 0) return '';
        if (size >= 1048576) { var mb = size / 1048576; return (mb >= 9.95 ? Math.round(mb) : Math.round(mb * 10) / 10) + 'MB'; }
        return Math.max(1, Math.round(size / 1024)) + 'KB';
    }
    function pumpFileSizes() {
        while (fileSizeBusy < 4 && fileSizeQueue.length) {
            (function (job) {
                fileSizeBusy += 1;
                window.fetch(job.url, { method: 'HEAD', credentials: 'omit' })
                    .then(function (response) { return response.ok ? formatFileSize(response.headers.get('Content-Length')) : ''; })
                    .catch(function () { return ''; })
                    .then(function (label) {
                        fileSizeBusy -= 1;
                        fileSizeCache[job.url] = label;
                        if (label) job.el.textContent = label;
                        else if (job.el.parentNode) job.el.parentNode.removeChild(job.el);
                        pumpFileSizes();
                    });
            })(fileSizeQueue.shift());
        }
    }
    function watchFileSize(box, url) {
        var label = q('.lg-file-size', box);
        if (!label || !url) return;
        if (Object.prototype.hasOwnProperty.call(fileSizeCache, url)) {
            var hit = fileSizeCache[url];
            if (hit) label.textContent = hit; else if (label.parentNode) label.parentNode.removeChild(label);
            return;
        }
        var start = function () {
            if (label.dataset.queued) return;
            label.dataset.queued = '1';
            fileSizeQueue.push({ url: url, el: label });
            pumpFileSizes();
        };
        if (!window.IntersectionObserver) { start(); return; }
        if (!fileSizeWatcher) {
            fileSizeWatcher = new window.IntersectionObserver(function (entries) {
                entries.forEach(function (entry) {
                    if (!entry.isIntersecting) return;
                    fileSizeWatcher.unobserve(entry.target);
                    entry.target.dispatchEvent(new window.Event('lg:file-size-visible'));
                });
            }, { rootMargin: '160px' });
        }
        label.addEventListener('lg:file-size-visible', start, { once: true });
        fileSizeWatcher.observe(label);
    }
    // 与参考站一致的宫格规则：1/2/3 张走各自的等比布局，4/6/9 张是等分方形，
    // 超过 9 张只铺 9 格并叠一层「+N」遮罩。
    function albumMediaLayout(size) {
        if (size <= 1) return { grid: 'grid-1', square: false };
        if (size === 2) return { grid: 'grid-2', square: false };
        if (size === 3) return { grid: 'grid-3', square: false };
        if (size === 4) return { grid: 'grid-4', square: true };
        if (size === 5) return { grid: 'grid-5', square: false };
        if (size === 6) return { grid: 'grid-6', square: true };
        if (size === 7) return { grid: 'grid-7', square: false };
        if (size === 8) return { grid: 'grid-8', square: false };
        return { grid: 'grid-9', square: true };
    }
    // 列表宫格只需要很小的预览图，点开才加载原图。新建记录由后台上传时单独生成
    // 缩略图并写入 photo_thumb；老记录两列都指向同一张原图，使用随站点部署的
    // 720px WebP 预览（/uploads/thumbs/），原图地址继续留给 ViewImage 大图查看。
    function cardPhotoThumb(photo, full) {
        var raw = text(photo.photo_thumb || photo.photo_url || photo.thumb || photo.url);
        if (!raw || raw !== full) return { src: imageSafe(raw || full), fallback: '' };
        return { src: imageSafe(raw), fallback: '' };
    }
    function albumGallery(row, photos) {
        var code = text(row.code);
        var own = photos.filter(function (photo) { return text(photo.album_code || photo.album_id) === code; });
        own = own.filter(function (photo) { return safeUrl(photo.photo_thumb || photo.photo_url || photo.thumb || photo.url); });
        if (own.length) {
            // 照片按拍摄日期倒序，同一天按入库顺序（id）倒序，跟详情页保持一致。
            own = own.slice().sort(function (a, b) {
                var da = text(a.photo_date || a.date), db = text(b.photo_date || b.date);
                if (da !== db) return da < db ? 1 : -1;
                return (Number(b.id) || 0) - (Number(a.id) || 0);
            });
            return own.map(function (photo) {
                var thumb = text(photo.photo_thumb || photo.photo_url || photo.thumb || photo.url);
                var full = text(photo.photo_url || photo.video_url || photo.url || photo.mediaUrl || photo.photo_thumb || photo.thumb) || thumb;
                var isVideo = isVideoRow(photo) || isVideoUrl(full);
                var cover = isVideo ? (stillCover(photo) || '') : '';
                var cardThumb = isVideo ? { src: imageSafe(cover || ''), fallback: '' } : cardPhotoThumb(photo, full);
                return {
                    // 视频没有静态封面时 thumb 留空，交给 <video preload="metadata"> 取首帧兜底，
                    // 绝不能把视频地址塞进 <img src>。
                    thumb: cardThumb.src,
                    thumbFallback: cardThumb.fallback,
                    full: full,
                    video: isVideo,
                    cover: cover,
                    duration: isVideo ? durationLabel(photo) : '',
                    title: text(photo.photo_text || photo.title)
                };
            });
        }
        // 内容库里还没有该相册的照片明细时，退化成封面单图，卡片不会空掉。
        var fallback = cover(row);
        return safeUrl(fallback) ? [{ thumb: fallback, full: fallback, video: false, title: '' }] : [];
    }
    // 媒体区域自己处理点击（图片走 ViewImage、视频走 VideoModal），卡片跳转必须让路，
    // 否则会「先弹预览、再跳相册」双重响应。
    var CARD_JUMP_EXCLUDE = '.lg-photo-box, .lg-media, .lg-overlay';
    // 整卡可点：卡片内部的链接/按钮/媒体区域保持各自行为，其余位置点击或回车都跳详情。
    function bindCardJump(card, href) {
        card.addEventListener('click', function (event) {
            var target = event.target;
            if (!target || typeof target.closest !== 'function') return;
            if (target.closest('a, button')) return;
            // 显式排除媒体格子/媒体容器/+N 遮罩及其内部元素
            if (target.closest(CARD_JUMP_EXCLUDE)) return;
            window.location.href = href;
        });
        card.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            window.location.href = href;
        });
    }
    function albumGrid(list, media) {
        var host = q('#pjax-container .lg-masonry-grid');
        if (!host) return;
        var photos = rows(media);
        var count = Math.max(1, all('.lg-masonry-col', host).length || 2);
        var fragment = document.createDocumentFragment(), columns = [];
        for (var i = 0; i < count; i++) columns.push(add(fragment, 'div', 'lg-masonry-col'));
        list.forEach(function (row, index) {
            var code = text(row.code), title = text(row.title || row.name) || '未命名相册';
            var detailHref = route('album-detail.php', 'code', code);
            var card = add(columns[index % count], 'article', 'lg-card');
            if (code) {
                // 整个卡片都可点击进入相册详情；卡片内的链接/按钮保持各自行为。
                card.classList.add('lg-card--link');
                card.dataset.albumCode = code;
                card.setAttribute('role', 'link');
                card.setAttribute('tabindex', '0');
                card.setAttribute('aria-label', title + '，查看相册详情');
                bindCardJump(card, detailHref);
            }
            var gallery = albumGallery(row, photos);
            var total = Number(row.photoCount == null ? row.count : row.photoCount);
            if (!Number.isFinite(total) || total < 0) total = 0;
            total = Math.max(total, gallery.length);
            var who = authorLabel(row) || text(config.maleName) || 'Boy';
            var isGirl = authorGender(row) === 'female';
            // Header：头像环 + 性别徽章 + 作者名/日期；多图相册右上角是跳转按钮。
            var header = add(card, 'div', 'lg-header');
            var author = add(header, 'div', 'lg-author show-gender');
            var ring = add(author, 'div', 'lg-author__ring');
            image(ring, 'lg-author__avatar', authorAvatar(row), who);
            add(add(ring, 'div', 'lg-author__badge ' + (isGirl ? 'female' : 'male')), 'i',
                'ph-bold ph-gender-' + (isGirl ? 'female' : 'male'));
            var authorText = add(author, 'div', 'lg-author__text');
            add(authorText, 'span', 'lg-author__name', who);
            add(authorText, 'span', 'lg-author__meta', row.date);
            if (code && total > 1) {
                var jump = add(header, 'a', 'lg-header-action');
                jump.href = detailHref;
                jump.setAttribute('aria-label', '进入「' + title + '」相册');
                add(jump, 'i', 'ph-bold ph-arrow-right');
            }
            var content = add(card, 'div', 'lg-content');
            var link = add(add(content, 'h3', 'lg-title'), 'a', '', title);
            link.href = detailHref;
            if (gallery.length) {
                var layout = albumMediaLayout(Math.min(gallery.length, 9));
                var mediaBox = add(card, 'div', 'lg-media ' + layout.grid);
                var last = Math.min(gallery.length, 9) - 1;
                gallery.slice(0, 9).forEach(function (photo, index) {
                    var box = add(mediaBox, 'div', 'lg-photo-box' + (layout.square ? ' square' : ''));
                    if (photo.video) {
                        box.classList.add('is-video');
                        box.dataset.videoUrl = photo.full;
                        box.dataset.videoCover = photo.cover || '';
                    }
                    // 视频无静态封面时走 <video preload="metadata"> 取首帧；有封面才用 <img>，
                    // 且图片地址必须过 imageSafe，避免把视频地址塞进 <img src>。
                    var media = photo.video && !photo.cover
                        ? video(box, 'lg-photo', photo.full, photo.title || title, photo.cover)
                        : image(box, 'lg-photo', photo.video ? imageSafe(photo.cover || photo.thumb) : photo.thumb, photo.title || title, photo.thumbFallback);
                    if (media && media.tagName === 'IMG' && safeUrl(photo.full)) media.dataset.original = photo.full;
                    if (photo.video) icon(box, 'lg-video-icon ph-play');
                    if (photo.video && photo.duration) add(box, 'span', 'lg-video-duration', photo.duration);
                    box.addEventListener('click', function (event) {
                        // 「+N」遮罩本身是 <a>，点它应该进相册详情，媒体处理器不能接管（否则 preventDefault 会掐掉跳转）。
                        if (event.target && typeof event.target.closest === 'function' && event.target.closest('.lg-overlay')) return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (photo.video) {
                        if (window.VideoModal) window.VideoModal.open(photo.full, photo.cover || '');
                        else {
                            var modalVideo = document.createElement('video');
                            modalVideo.src = photo.full; modalVideo.poster = photo.cover || '';
                            modalVideo.controls = true; modalVideo.autoplay = true; modalVideo.playsInline = true;
                            var videoDialog = document.createElement('dialog'); videoDialog.className = 'lg-album-media-dialog';
                            videoDialog.appendChild(modalVideo); document.body.appendChild(videoDialog);
                            videoDialog.addEventListener('click', function (e) { if (e.target === videoDialog) videoDialog.close(); });
                            videoDialog.addEventListener('close', function () { modalVideo.pause(); videoDialog.remove(); });
                            videoDialog.showModal();
                        }
                            return;
                        }
                        var items = gallery.filter(function (entry) { return !entry.video; }).map(function (entry) { return entry.full || entry.thumb; });
                        if (window.ViewImage && items.length) window.ViewImage.display(items, photo.full || photo.thumb);
                        else {
                            var imageDialog = document.createElement('dialog'); imageDialog.className = 'lg-album-media-dialog';
                            var fullImage = document.createElement('img'); fullImage.src = photo.full || photo.thumb; fullImage.alt = photo.title || title;
                            imageDialog.appendChild(fullImage); document.body.appendChild(imageDialog);
                            imageDialog.addEventListener('click', function () { imageDialog.close(); });
                            imageDialog.addEventListener('close', function () { imageDialog.remove(); });
                            imageDialog.showModal();
                        }
                    });
                    add(box, 'span', 'lg-file-size');
                    // 视频没有静态封面时 thumb 为空，体积角标改用视频自身地址，避免角标整块消失。
                    watchFileSize(box, photo.full || photo.thumb);
                    // 「+N」遮罩要叠在最后一格照片上，不能作为宫格的兄弟节点，
                    // 否则 grid-N 会多算一格、整块被撑成满屏。
                    if (index === last && gallery.length > 9) {
                        var overlay = add(box, 'a', 'lg-overlay');
                        overlay.href = detailHref;
                        add(overlay, 'span', '', '+' + (gallery.length - 9));
                    }
                });
            }
            var footer = add(card, 'div', 'lg-footer');
            var placeText = text(row.location || row.city);
            var place = add(footer, 'button', 'lg-location-tag');
            place.type = 'button';
            add(place, 'i', 'ph-fill ph-map-pin');
            add(place, 'span', '', placeText);
            var mapPoint = coords(row.coords);
            mapLink(place, 'albums', mapPoint);
            place.disabled = !mapPoint;
            place.hidden = !placeText;
            if (placeText) place.dataset.tooltip = placeText;
            var actions = add(footer, 'div', 'lg-actions-left');
            var views = add(actions, 'div', 'lg-action-item');
            views.title = '浏览量';
            add(views, 'i', 'ph ph-eye');
            add(views, 'span', '', '0').dataset.viewCount = 'album:' + code;
            var like = add(actions, 'div', 'lg-action-item');
            like.dataset.likeTarget = 'album';
            like.dataset.likeId = code;
            like.title = '点赞';
            add(like, 'i', 'ph ph-heart');
            add(like, 'span', 'lg-interaction-like-num', '0').dataset.likeCount = 'album:' + code;
            if (total > 1) {
                var counter = add(actions, 'div', 'lg-photo-count');
                counter.title = '共 ' + total + ' 张照片';
                add(counter, 'span', 'num', (total < 10 ? '0' : '') + total);
                add(counter, 'span', 'label', 'PICS');
            }
        });
        if (!list.length) add(fragment, 'p', 'lg-site-content-empty', '暂无相册');
        host.replaceChildren(fragment);
        // 卡片注入后让 Masonry 重算容器高度，否则容器高度停留在 0，页脚会盖住卡片。
        if (window.LGPjax && window.LGPjax.MasonryManager && window.LGPjax.MasonryManager.relayout) {
            window.LGPjax.MasonryManager.relayout('.lg-masonry-grid');
        }
    }
    function albumDetail(list) {
        var header = q('.lgnew-new-photo-head-hero-header');
        if (!header) return;
        var grid = q('#imglist-grid'), page = new URL(window.location.href);
        var code = page.searchParams.get('code') || (grid && grid.dataset.code);
        var album = list.find(function (row) { return text(row.code) === code; });
        if (grid && code) { grid.dataset.viewId = text(code); grid.dataset.albumSlug = text(code); }
        var meta = q('#lg-view-meta');
        if (meta && code) { meta.dataset.viewId = text(code); meta.dataset.albumSlug = text(code); }
        var stage = q('#pjax-container');
        // 统计脚本按容器的 data-view-id 识别当前相册，静态模板里是空串，必须补上。
        if (stage && code) { stage.dataset.viewId = text(code); stage.dataset.albumSlug = text(code); }
        all('[data-like-target="album"]').forEach(function (button) { button.dataset.likeId = text(code); });
        all('[data-view-count^="album:"]').forEach(function (el) { el.dataset.viewCount = 'album:' + text(code); });
        all('[data-like-count^="album:"]').forEach(function (el) { el.dataset.likeCount = 'album:' + text(code); });
        var row = album || {}, title = row.title || row.name || '相册不存在';
        put(q('.lgnew-new-photo-head-title', header), title);
        if (config.title) document.title = title + ' — ' + config.title;
        setImage(q('.lgnew-new-photo-head-hero-img', header), imageSafe(row.cover || row.image || row.thumb), title);
        var titleArea = q('.lgnew-new-photo-head-title-area', header);
        if (titleArea) {
            all('p, .lgnew-new-photo-head-desc', titleArea).forEach(function (el) { el.remove(); });
            if (row.description || row.desc) add(titleArea, 'p', 'lgnew-new-photo-head-desc', row.description || row.desc);
        }
        var ref = q('.lgnew-new-photo-head-watermark', header);
        if (ref) { ref.replaceChildren(); add(ref, 'span', 'lgnew-new-photo-head-watermark-dot'); ref.append('ALBUM REF. ' + (album ? text(code) : '—')); }
        var avatar = q('.lgnew-new-photo-head-chip-avatar', header);
        if (avatar) { setImage(avatar, authorAvatar(row), authorLabel(row)); put(avatar.nextElementSibling, authorLabel(row)); }
        var place = q('.lgnew-new-photo-head-chip-location', header);
        if (place) { place.hidden = !(row.location || row.city); put(q('.lgnew-new-photo-head-chip-text', place), row.location || row.city); mapLink(place, 'albums', row.coords); }
        var right = all('.lgnew-new-photo-head-info-right .lgnew-new-photo-head-chip-text', header);
        put(right[0], row.date);
        var days = daysFromToday(row.date); put(right[1], Number.isFinite(days) ? (days < 0 ? -days + ' 天前' : days + ' 天后') : '');
        if (grid) {
            var previousCode = grid.dataset.code || '';
            grid.dataset.albumName = album ? text(title) : '';
            if (album) grid.dataset.code = text(code);
            // 静态快照里的相册编号来自构建时的示例相册；编号被改正后必须让
            // ImglistApp 按新编号重拉照片，否则详情页永远显示 0 张。
            if (album && text(code) !== previousCode && window.ImglistApp && typeof window.ImglistApp.reload === 'function') {
                window.ImglistApp.reload();
            }
        }
        if (!album) {
            all('#imglist-load-more, #imglist-total-count').forEach(function (el) { el.style.display = 'none'; });
            var loadButton = q('#imglist-load-btn'); if (loadButton) loadButton.disabled = true;
        } else {
            var loadButton = q('#imglist-load-btn'); if (loadButton) loadButton.disabled = false;
        }
    }

    // 点滴（文章）列表：镜像站原本由后端 PHP 循环输出卡片，静态化后容器为空，
    // 后台新增/编辑文章前台就永远看不到。这里按 little.css 的结构在运行时渲染。
    function plainText(html) {
        return String(html == null ? '' : html)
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
    }
    function articleDate(value) {
        var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
        if (!match) return null;
        var months = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
        return { day: match[3], month: months[Number(match[2]) - 1] || '', year: match[1] };
    }
    function articles(list) {
        var host = q('#lgnewui-article-masonry');
        if (!host) return;
        var section = host.closest('.lgnewui-article-grid');
        var empty = q('#pjax-container .lgnewui-no-data');
        if (empty) empty.style.display = list.length ? 'none' : '';
        if (section) {
            if (list.length) section.classList.remove('PhotoHide');
            else section.classList.add('PhotoHide');
        }
        var fragment = document.createDocumentFragment();
        list.forEach(function (row, index) {
            var id = text(row.id);
            if (!id) return;
            var item = add(fragment, 'div', 'lgnewui-article-masonry-item');
            var card = add(item, 'a', 'lgnewui-article-card-base lgnewui-article-theme-light lgnewui-article-aurora-spot');
            card.href = route('page.php', 'id', id);
            card.dataset.articleId = id;
            var header = add(card, 'div', 'lgnewui-article-card-header');
            var dateGroup = add(header, 'div', 'lgnewui-article-date-group');
            var parsed = articleDate(row.date);
            add(dateGroup, 'span', 'lgnewui-article-big-day', parsed ? parsed.day : '--');
            add(dateGroup, 'span', 'lgnewui-article-date-divider');
            var monthYear = add(dateGroup, 'div', 'lgnewui-article-month-year-group');
            add(monthYear, 'span', 'lgnewui-article-month-chinese', parsed ? parsed.month : '未定');
            add(monthYear, 'span', 'lgnewui-article-year-text', parsed ? parsed.year : '');
            var serial = add(header, 'div', 'lgnewui-article-badge-serial');
            add(serial, 'span', 'lgnewui-article-label', 'NO.');
            add(serial, 'span', 'lgnewui-article-num', String(list.length - index).padStart(2, '0'));
            add(card, 'h3', 'lgnewui-article-card-title', row.title || '无题');
            var summary = plainText(row.summary || row.description || row.bodyHtml);
            add(card, 'p', 'lgnewui-article-card-desc', summary.slice(0, 220) || '打开看看我们都写了些什么。');
            var footer = add(card, 'div', 'lgnewui-article-card-footer');
            var author = add(footer, 'div', 'lg-author');
            var ring = add(author, 'div', 'lg-author__ring');
            image(ring, 'lg-author__avatar', authorAvatar(row), authorLabel(row));
            var authorText = add(author, 'div', 'lg-author__text');
            add(authorText, 'span', 'lg-author__name', authorLabel(row) || 'Boy');
            var meta = add(authorText, 'span', 'lg-author__meta');
            icon(meta, 'ph-map-pin'); add(meta, 'span', '', row.city || row.location || '我们的家');
            // 文章页已移除留言/评论入口，只保留点赞；图标与交互样式复用留言区那一套，
            // 并靠右对齐（lgnewui-article-interact-box 由 CSS 推到 footer 右侧）。
            var interactions = add(footer, 'div', 'lgnewui-article-interact-box');
            var likeWrap = add(interactions, 'div', 'lgnewui-article-like-wrap');
            var likeCount = String(Number(row.like_count || row.likes) || 0);
            var like = add(likeWrap, 'button', 'lgnewui-message-like-btn lgnewui-article-like');
            like.type = 'button'; like.dataset.id = id; like.dataset.count = likeCount;
            like.dataset.likeTarget = 'article'; like.dataset.likeId = id;
            like.setAttribute('aria-label', '点赞'); like.setAttribute('aria-pressed', 'false');
            icon(like, 'ph-heart');
            add(likeWrap, 'span', 'lgnewui-message-like-count', likeCount).dataset.likeCount = 'article:' + id;
        });
        if (!list.length) add(fragment, 'p', 'lg-site-content-empty', '暂无文章');
        host.replaceChildren(fragment);
        if (window.LGPjax && window.LGPjax.MasonryManager) window.LGPjax.MasonryManager.initArticleGrid();
        if (window.LGPjax && window.LGPjax.AuroraEffect) window.LGPjax.AuroraEffect.init();
        if (window.LGLittleModule && typeof window.LGLittleModule.refresh === 'function') window.LGLittleModule.refresh();
    }

    function eventPreviews(list) {
        collection(q('#events .lgnewui-events-grid'), list.slice(0, 4), function (parent, row) {
            var url = done(row) ? safeUrl(cover(row)) : '', locked = !done(row);
            var variant = url ? 'lgnewui-event-card--has-img' : 'lgnewui-event-card--locked';
            var link = add(parent, 'a', 'lgnewui-event-card lgnewui-event-card--link ' + variant);
            var target = new URL(route('lovelist.php')); target.hash = 'event-' + encodeURIComponent(text(row.id)); link.href = target.href;
            if (url) { image(link, 'lgnewui-event-bg-img', url, ''); add(link, 'div', 'lgnewui-event-overlay'); }
            var content = add(link, 'div', 'lgnewui-event-content');
            icon(add(add(content, 'div', 'lgnewui-flex-between-center'), 'div', 'lgnewui-event-icon'), locked ? 'ph-lock-key' : 'ph-heart');
            var copy = add(content, 'div', 'lgnewui-event-content-mt');
            add(copy, 'h3', 'lgnewui-event-title lgnewui-text-xl lgnewui-font-bold' + (url ? ' lgnewui-text-white' : ''), row.name);
            add(copy, 'p', 'lgnewui-event-note' + (url ? ' lgnewui-text-white' : ' lgnewui-event-note-color'), row.note || row.description || (locked ? '未完成' : '已完成'));
            add(content, 'div', url ? 'lgnewui-event-footer-glass' : 'lgnewui-event-footer-light', [row.date, row.city].filter(Boolean).join(' · '));
        }, '暂无事件');
    }
    // 清单卡片：必须与 lovelist.php 中静态预渲染的 DOM 完全一致，
    // 否则会出现「其他样式的卡片」且展开/收起失效（.card-header 点击依赖该结构）。
    function loveList(list) {
        var host = q('#list_data');
        if (!host) return;
        var completed = list.filter(done).length;
        [completed, list.length, list.length - completed].forEach(function (count, index) { put(q('.LgLoveList-tab[data-id="' + (index + 1) + '"] .tab-badge'), count); });
        var arrowSvg = function (parent) {
            var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('width', '20'); svg.setAttribute('height', '20');
            svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none');
            svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
            svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
            var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', 'M6 9l6 6 6-6'); svg.appendChild(path);
            if (parent) parent.appendChild(svg);
            return svg;
        };
        collection(host, list, function (parent, row) {
            var isDone = done(row);
            var card = add(parent, 'div', 'love-card');
            card.id = 'event-' + text(row.id);
            card.dataset.done = isDone ? '1' : '0';
            card.dataset.eventId = text(row.id);
            card.setAttribute('data-aos', 'fade-up');
            card.setAttribute('data-aos-delay', String((parent.childNodes.length || 0) * 45 % 300));
            if (window.location.hash === '#event-' + encodeURIComponent(text(row.id))) card.classList.add('lgnewui-highlight');

            var header = add(card, 'button', 'card-header');
            header.type = 'button';
            header.setAttribute('aria-expanded', 'false');
            header.setAttribute('aria-controls', 'event-details-' + text(row.id));
            header.setAttribute('aria-label', text(row.name) + (isDone ? '，已完成' : '，未完成'));
            var left = add(header, 'span', 'header-left');
            var dot = add(left, 'span', 'status-dot ' + (isDone ? 'com' : 'air'));
            dot.setAttribute('aria-hidden', 'true');
            add(left, 'span', 'event-name', row.name);
            add(left, 'span', 'event-tags').setAttribute('aria-hidden', 'true');
            var right = add(header, 'span', 'header-right');
            var toggle = add(right, 'span', 'toggle-icon');
            toggle.setAttribute('aria-hidden', 'true');
            arrowSvg(toggle);

            var body = add(card, 'div', 'card-body');
            body.id = 'event-details-' + text(row.id);
            var content = add(body, 'div', 'body-content');
            var mark = add(content, 'div', 'achievement-watermark' + (isDone ? '' : ' wm-pending'));
            mark.setAttribute('aria-hidden', 'true');
            icon(mark, 'ph-seal-check');

            var gallery = add(content, 'div', 'body-gallery');
            // imgurl 在历史数据里可能是数组、逗号/换行分隔的字符串，甚至是最早的 "0"；
            // 以前只认数组，字符串图片会被整段丢掉，于是「后台已上传图片」却显示「暂无影像」。
            var rawPhotos = [];
            if (Array.isArray(row.imgurl)) rawPhotos = row.imgurl.slice();
            else if (Array.isArray(row.photos)) rawPhotos = row.photos.slice();
            else if (row.imgurl != null && String(row.imgurl).trim() !== '' && String(row.imgurl).trim() !== '0') {
                rawPhotos = String(row.imgurl).split(/[,，\s]+/);
            }
            if (row.image) rawPhotos.push(row.image);
            if (row.thumb) rawPhotos.push(row.thumb);
            var seenPhotos = {};
            var photos = rawPhotos.map(function (url) { return safeUrl(url); }).filter(function (url) {
                if (!url || seenPhotos[url]) return false;
                seenPhotos[url] = true;
                return true;
            });
            if (photos.length) {
                add(gallery, 'div', 'img-counter', '1 / ' + photos.length);
                var carousel = add(gallery, 'div', 'f-carousel ConventionPhoto');
                carousel.setAttribute('view-image', '');
                photos.forEach(function (url) {
                    var slide = add(carousel, 'div', 'f-carousel__slide');
                    var img = add(slide, 'img', 'lazy');
                    img.draggable = false;
                    // 轮播里若混进了视频地址，同样只能换成默认封面图，不能塞给 <img data-src>。
                    img.setAttribute('data-src', safeUrl(imageSafe(url)));
                    img.alt = text(row.name);
                });
            } else {
                var placeholder = add(gallery, 'div', 'no-img-placeholder');
                icon(placeholder, 'ph-image').className = 'ph-light ph-image';
                add(placeholder, 'span', '', '暂无影像');
            }

            var info = add(content, 'div', 'body-info');
            add(info, 'div', 'body-full-title', row.name);
            // 完成时间：date 缺失时回落到 updated_at / timestamp，避免整块只显示「---」。
            var timeValue = text(row.date || row.updated_at || row.timestamp || '');
            if (/^\d{10}$/.test(timeValue)) timeValue = new Date(Number(timeValue) * 1000).toISOString().slice(0, 10);
            else if (/^\d{13}$/.test(timeValue)) timeValue = new Date(Number(timeValue)).toISOString().slice(0, 10);
            else timeValue = timeValue.slice(0, 10);
            var time = add(info, 'div', 'info-item');
            add(time, 'span', 'info-label', '完成时间 / TIME');
            var timeNode = add(time, 'span', 'info-value', timeValue || '未填写');
            if (!timeValue) timeNode.classList.add('info-value--empty');
            var place = add(info, 'div', 'info-item');
            add(place, 'span', 'info-label', '达成地点 / LOCATION');
            var placeValue = add(place, 'span', 'info-value', row.city || row.location || '未填写');
            if (!(row.city || row.location)) placeValue.classList.add('info-value--empty');
            if (coords(row.coords)) {
                placeValue.classList.add('lovelist-location-link', 'has-coords');
                placeValue.setAttribute('data-tooltip', text(row.city || '查看地图'));
                mapLink(placeValue, 'events', row.coords);
            }
            if (row.note || row.description) {
                var note = add(info, 'div', 'info-item remark-item');
                add(note, 'span', 'info-label', '甜蜜备注 / NOTE');
                add(note, 'span', 'info-value', row.note || row.description);
            }
        }, '暂无事件');
        // 重建后需要重新初始化第三方组件（轮播、图标、滚动动画）
        if (window.LGListModule && typeof window.LGListModule._initCarousels === 'function') {
            window.LGListModule._initCarousels('#list_data .ConventionPhoto');
        }
        if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
        if (window.AOS && typeof window.AOS.refresh === 'function') window.AOS.refresh();
        var selected = q('.love-card.lgnewui-highlight', host);
        if (selected) { selected.classList.add('active'); selected.scrollIntoView({ block: 'center' }); }
    }
    function homepageChecklist(list) {
        var section = q('.lgnewui-lovelist-completed');
        if (!section) return;
        var host = section.closest('.lgnewui-widget');
        if (!host) return;
        // 清单卡片整卡可点，进入清单页；只绑定一次，避免每次刷新重复挂监听。
        if (!host.dataset.lovelistLink) {
            host.dataset.lovelistLink = '1';
            host.classList.add('lgnewui-widget--link');
            host.setAttribute('role', 'link');
            host.setAttribute('tabindex', '0');
            host.setAttribute('aria-label', '清单，查看全部计划');
            bindCardJump(host, route('lovelist.php'));
        }
        var completed = list.filter(done).length;
        var total = list.length;
        var percent = total ? Math.round(completed * 100 / total) : 0;
        put(section, completed);
        put(q('.lgnewui-lovelist-total', host), total);
        put(q('.lgnewui-num-huge span', host), percent);
        var fill = q('.lgnewui-progress__bar', host);
        if (fill) fill.style.width = percent + '%';
        var suffix = q('.lgnewui-num-suffix', host);
        if (suffix) put(suffix, '%');
    }

    // 首页纪念日卡片复刻后台样式：左侧图标方块 + 「起始日：/目标日：」日期行，
    // 右侧峰值天数 + 注释（阳历生日、开始时间或后台 note）。
    var LOVEDAY_CLOCK_PATH = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4V6h-2v7.6l5 3 1-1.7-4-2.5z';
    var LOVEDAY_HEART_PATH = 'M12 21s-7-4.4-9.3-8.1C.9 9.7 2.4 6 6 6c2.2 0 3.6 1.3 4.4 2.6h3.2C14.4 7.3 15.8 6 18 6c3.6 0 5.1 3.7 3.3 6.9C19 16.6 12 21 12 21z';

    function svgShape(parent, viewBox, pathData) {
        if (!parent) return null;
        var ns = 'http://www.w3.org/2000/svg';
        if (typeof document.createElementNS !== 'function') return icon(parent, 'ph-heart');
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', viewBox);
        svg.setAttribute('aria-hidden', 'true');
        var shape = document.createElementNS(ns, 'path');
        shape.setAttribute('d', pathData);
        svg.appendChild(shape);
        parent.appendChild(svg);
        return svg;
    }

    function loveDayInfo(row) {
        var match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(text(row && row.date));
        if (!match) return { days: NaN, month: 0, day: 0, time: '' };
        var month = Number(match[2]), day = Number(match[3]);
        var annual = row.annual === true || row.annual === 1 || row.annual === '1';
        var now = new Date();
        var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        var target = new Date(Number(match[1]), month - 1, day);
        if (annual) {
            target = new Date(now.getFullYear(), month - 1, day);
            if (target < today) target = new Date(now.getFullYear() + 1, month - 1, day);
        }
        return {
            days: Math.round((target - today) / 86400000),
            month: month,
            day: day,
            time: match[4] && match[5] ? ('0' + match[4]).slice(-2) + ':' + match[5] : ''
        };
    }

    function loveDays(list) {
        var host = q('#loveday-list .lgnewui-loveday-grid');
        if (!host) return;
        collection(host, list, function (parent, row) {
            var annual = row.annual === true || row.annual === 1 || row.annual === '1';
            var info = loveDayInfo(row);
            var future = info.days > 0;
            var wrapper = add(parent, 'div');
            var card = add(wrapper, 'div', 'lgnewui-widget lgnewui-widget--loveday-vibrant lgnewui-widget--loveday-' + (future ? 'future' : 'past'));
            add(card, 'div', 'lgnewui-loveday-sup-label', future ? '还有' : '已经');
            var content = add(card, 'div', 'lgnewui-flex-between-center lgnewui-loveday-content');
            var left = add(content, 'div', 'lgnewui-flex-center-gap');
            left.tabIndex = 0;
            var iconBox = add(left, 'div', ' lgnewui-icon-box-glass-white');
            svgShape(iconBox, '0 0 24 24', annual ? LOVEDAY_CLOCK_PATH : LOVEDAY_HEART_PATH);
            var copy = add(left, 'div', 'lgnewui-loveday-copy');
            add(copy, 'div', 'lgnewui-loveday-title', row.title || '未命名纪念日');
            var date = add(copy, 'div', 'lgnewui-loveday-date');
            add(date, 'span', 'lgnewui-loveday-date-line', (annual ? '目标日：' : '起始日：') + (text(row.date) || '未设置'));
            if (row.desc) add(date, 'span', 'lgnewui-loveday-date-line', row.desc);
            var right = add(content, 'div', 'lgnewui-text-right');
            var count = add(right, 'div', 'lgnewui-loveday-count', Number.isFinite(info.days) ? Math.abs(info.days) : '—');
            add(count, 'span', 'lgnewui-loveday-unit', '天');
            var sub = '';
            if (annual && info.month) sub = '阳历 ' + info.month + '月' + info.day + '日';
            else if (info.time) sub = info.time + ' 开始';
            else sub = text(row.note) || (future ? '未来' : '已度过');
            if (sub) add(right, 'div', 'lgnewui-loveday-lunar-inline', sub);
        }, '暂无纪念日');
    }
    function loversPanel(data) {
        var loc = data.location || {};
        var people = rows(loc.lovers);
        var siteInfo = data.site && typeof data.site === 'object' ? data.site : {};
        var loverDefaults = [
            { name: text(siteInfo.boy || 'Boy'), avatar: text(loc.boy && loc.boy.avatar || '/Style/img/avatar-boy.svg') },
            { name: text(siteInfo.girl || 'Girl'), avatar: text(loc.girl && loc.girl.avatar || '/Style/img/avatar-girl.svg') }
        ];
        ['left', 'right'].forEach(function (side, index) {
            var person = Object.assign({}, people[index] || loverDefaults[index] || {});
            var fallback = loverDefaults[index] || {};
            if (!text(person.avatar)) person.avatar = fallback.avatar;
            // 名字以站点设置为准；location.lovers 里的旧名字只作最后兜底。
            var canonicalName = index === 0 ? text(siteInfo.boy || siteInfo.maleName) : text(siteInfo.girl || siteInfo.femaleName);
            person.name = canonicalName || text(person.name) || fallback.name;
            put(q('#lover-' + side + '-name'), person.name);
            // 后台已不再手填「标签」，这里优先用高德回填的城市，标签只作兜底。
            put(q('#lover-' + side + '-location'), person.city || person.label);
            setImage(q('#lover-' + side + '-avatar'), person.avatar, person.name);
        });
        var people = loc.location && typeof loc.location === 'object' ? loc.location : loc;
        var declaredDistance = loc.distanceKm == null || loc.distanceKm === '' ? NaN : Number(loc.distanceKm);
        var distanceKm = Number.isFinite(declaredDistance) ? declaredDistance :
            haversineKm(people.boy && people.boy.coords, people.girl && people.girl.coords);
        var distanceText = Number.isFinite(distanceKm) ? distanceKm.toFixed(1) + ' km' : '—';
        ['#love-distance-text', '#love-distance-text-panel'].forEach(function (selector) {
            put(q(selector), distanceText);
        });
        // 足迹板块已下线；地图「留言模式」只展示留言标记。
    }

    /* 「每年重复」的纪念日（在一起纪念日等）：后台只保存一次填写的日期，
     * 这里把它顺延到下一次发生的日期，交给地图的情侣模式倒计时面板使用。
     * 生日卡片已下线：生日仍保留在纪念日列表/后台数据中，但不再送到地图。 */
    function isBirthdayAnniversary(title) {
        return /(?:生日|寿辰|诞辰|生辰)/.test(text(title));
    }
    function anniversaries(list) {
        var today = new Date();
        today.setHours(0, 0, 0, 0);
        var entries = [];
        list.forEach(function (item) {
            if (!item || !(item.annual === true || item.annual === 1 || item.annual === '1')) return;
            var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(item.date));
            if (!match) return;
            var title = text(item.title || item.name || '纪念日');
            if (isBirthdayAnniversary(title)) return;
            var month = Number(match[2]);
            var day = Number(match[3]);
            if (month < 1 || month > 12 || day < 1 || day > 31) return;
            var next = new Date(today.getFullYear(), month - 1, day);
            if (next < today) next = new Date(today.getFullYear() + 1, month - 1, day);
            entries.push({
                title: title,
                date: next.getFullYear() + '-' + ('0' + (next.getMonth() + 1)).slice(-2) + '-' + ('0' + next.getDate()).slice(-2),
                daysLeft: Math.ceil((next - today) / 86400000)
            });
        });
        entries.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
        var mapConfig = window.LGMAP_CONFIG;
        if (!mapConfig) return;
        // 地图右下角的纪念日卡片改成轮播：给出完整列表，同时保留 nextAnniversary 兼容旧逻辑。
        mapConfig.anniversaries = entries;
        if (entries.length) {
            mapConfig.nextAnniversary = { title: entries[0].title, date: entries[0].date, daysLeft: entries[0].daysLeft };
        } else {
            delete mapConfig.nextAnniversary;
            var birthdayPanel = q('#anniversary-panel');
            if (birthdayPanel) birthdayPanel.remove();
        }
    }

    // 留言正文里的 OwO 短码（:@(看热闹)）要渲染成表情图，表情表整页只拉一次。
    var shortcodeMap = null, shortcodeLoading = null;
    var shortcodePattern = /:@\([^)]+\)|::\([^)]+\)/g;
    function shortcodePrefix() {
        return String(config.owoBase || 'OwO').replace(/\/?$/, '/');
    }
    function shortcodeImageUrl(icon) {
        // emoji.json 里的 icon 是相对 OwO/images 的路径，例如 emoji/aru/xxx_2x.png。
        return shortcodePrefix() + 'images/' + String(icon).replace(/^\/+/, '');
    }
    function loadShortcodes() {
        if (shortcodeMap || shortcodeLoading) return shortcodeLoading;
        var url = new URL(shortcodePrefix() + 'emoji.json', base);
        shortcodeLoading = window.fetch(url.href, { credentials: 'same-origin' })
            .then(function (response) { return response.ok ? response.json() : null; })
            .then(function (data) {
                var map = Object.create(null), count = 0;
                Object.keys(data || {}).forEach(function (key) {
                    var group = data[key];
                    var entries = group && Array.isArray(group.container) ? group.container : [];
                    entries.forEach(function (item) {
                        if (item && item.data && item.icon) { map[item.data] = shortcodeImageUrl(item.icon); count += 1; }
                    });
                });
                shortcodeMap = map;
                // 表情表晚到时，把已经落成纯文本的短码就地升级成图片。
                all('.lg-msg-shortcode').forEach(function (node) {
                    var image = map[node.getAttribute('data-shortcode') || ''];
                    if (!image || !node.parentNode) return;
                    var img = document.createElement('img');
                    img.className = 'emoji';
                    img.src = image;
                    img.loading = 'lazy';
                    img.alt = node.getAttribute('data-shortcode') || '';
                    img.setAttribute('data-emoji', img.alt);
                    node.parentNode.replaceChild(img, node);
                });
                return count ? map : null;
            })
            .catch(function () { return null; });
        return shortcodeLoading;
    }
    function shortcodeImage(code) {
        var img = document.createElement('img');
        img.className = 'emoji';
        img.src = shortcodeMap[code];
        img.loading = 'lazy';
        img.alt = code;
        img.setAttribute('data-emoji', code);
        return img;
    }
    function messageText(parent, value) {
        var source = text(value), last = 0, match;
        shortcodePattern.lastIndex = 0;
        while ((match = shortcodePattern.exec(source)) !== null) {
            if (match.index > last) parent.appendChild(document.createTextNode(source.slice(last, match.index)));
            if (shortcodeMap && shortcodeMap[match[0]]) {
                parent.appendChild(shortcodeImage(match[0]));
            } else {
                // 表情表还没到：先留占位，加载完成后原地替换成图片。
                var raw = document.createElement('span');
                raw.className = 'lg-msg-shortcode';
                raw.setAttribute('data-shortcode', match[0]);
                raw.textContent = match[0];
                parent.appendChild(raw);
            }
            last = shortcodePattern.lastIndex;
        }
        if (last < source.length) parent.appendChild(document.createTextNode(source.slice(last)));
        return parent;
    }

    // 头像规则和留言页 page-messages.js 保持一致：优先用留言自带头像，
    // 否则 QQ 号走 qlogo，匿名/无 QQ 用站点默认头像。
    function messageAvatar(row) {
        var own = text(row.avatar);
        if (/^https?:\/\//i.test(own) || own.charAt(0) === '/' || own.indexOf('data:image/') === 0) return own;
        var anonList = Array.isArray(config.anonAvatars) ? config.anonAvatars : [];
        var fallback = anonList[0] || text(config.anonymousAvatar) || '/Style/img/avatar-boy.svg';
        if (text(row.qq) === 'anon' || !text(row.qq)) return fallback;
        var qq = text(row.qq).trim();
        if (/^\d{5,12}$/.test(qq)) return 'https://q1.qlogo.cn/g?b=qq&nk=' + qq + '&s=100';
        return fallback;
    }

    // 留言卡的徽章文案：后台只给 type/level，参考站还有「管理员 / N 级」两种展示。
    function badgeMeta(row) {
        var badge = row.badge || {};
        var type = text(badge.type), label = text(badge.label), level = Number(badge.level);
        if (type === 'developer') return { cls: 'lgnewui-home-message-badge--developer', icon: 'ph-fill ph-code', label: label || '开发者' };
        if (type === 'admin') return { cls: 'lgnewui-home-message-badge--admin', icon: 'ph-fill ph-seal-check', label: label || '管理员' };
        if (Number.isFinite(level) && level > 1) return { cls: 'lgnewui-home-message-badge--level', icon: 'ph ph-arrow-bend-down-right', label: (label || level + ' 级') };
        return null;
    }
    function messagePreview(messages) {
        var track = q('.lgnewui-home-message-track');
        if (!track || !Array.isArray(messages)) return;
        track.replaceChildren();
        loadShortcodes();
        if (!messages.length) {
            // 数据清空后仍保留留言模块：放一张引导卡片，滚动组件可正常克隆它。
            var empty = add(track, 'a', 'lgnewui-home-message-card lgnewui-home-message-card--empty');
            empty.href = route('messages.php');
            var emptyHead = add(empty, 'div', 'lgnewui-home-message-header');
            add(emptyHead, 'span', 'lgnewui-home-message-user-name', '还没有留言');
            add(empty, 'div', 'lgnewui-home-message-content', '这里还没有祝福留言，来写下第一条吧～');
            return;
        }
        messages.forEach(function (row) {
            var card = add(track, 'a', 'lgnewui-home-message-card');
            card.href = route('messages.php') + '#comment_' + encodeURIComponent(row.id);
            var header = add(card, 'div', 'lgnewui-home-message-header');
            // 与留言页一致：QQ 头像用 qlogo，匿名/无头像用站点默认头像。
            image(header, 'lgnewui-home-message-avatar', messageAvatar(row), row.name || '访客');
            var info = add(header, 'div', 'lgnewui-home-message-user-info');
            // 名字、徽章、时间分两行排：徽章跟名字同一行，时间单独一行。
            var nameRow = add(info, 'div', 'lgnewui-home-message-name-row');
            add(nameRow, 'span', 'lgnewui-home-message-user-name', row.name);
            var badge = badgeMeta(row);
            if (badge) {
                var chip = add(nameRow, 'span', 'lgnewui-home-message-badge ' + badge.cls);
                add(chip, 'i', badge.icon);
                add(chip, 'span', '', badge.label);
            }
            var when = text(row.timeStr || row.time || row.date);
            if (when) add(info, 'span', 'lgnewui-home-message-post-time', when.replace('T', ' ').slice(0, 16));
            var content = add(card, 'div', 'lgnewui-home-message-content');
            messageText(content, row.text);
            content.title = text(row.text);
            add(card, 'div', 'lgnewui-home-message-divider');
            var chips = [
                { icon: 'ph-fill ph-map-pin', text: text(row.city || row.address), after: '' },
                { icon: 'ph-bold ph-devices', text: text(row.os), after: 'lgnewui-chip--no-transform' },
                { icon: 'ph-bold ph-globe', text: text(row.browser), after: 'lgnewui-chip--no-transform' }
            ].filter(function (chip) { return chip.text; });
            if (!chips.length) return;
            var footer = add(card, 'div', 'lgnewui-home-message-footer');
            chips.forEach(function (chip) {
                var span = add(footer, 'span', ['lgnewui-chip', 'lgnewui-chip--light', chip.after].filter(Boolean).join(' '));
                add(span, 'i', chip.icon);
                add(span, 'span', '', chip.text);
            });
        });
    }

    // 首页四张统计小卡（点滴/留言/相册/轨迹）整卡可点，进入对应模块页。
    var STAT_PAGES = { '点滴': 'articles.php', '留言': 'messages.php', '相册': 'albums.php', '轨迹': 'timeline.php' };
    function bindStatCards() {
        all('.lgnewui-stats-title[data-lg-tip]').forEach(function (title) {
            var page = STAT_PAGES[title.getAttribute('data-lg-tip')];
            var widget = page && title.closest('.lgnewui-widget');
            // PJAX 换页会重建 DOM，用 dataset 标记避免重复挂监听。
            if (!widget || widget.dataset.jumpPage) return;
            widget.dataset.jumpPage = page;
            widget.classList.add('lgnewui-widget--link');
            widget.setAttribute('role', 'link');
            widget.setAttribute('tabindex', '0');
            widget.setAttribute('aria-label', text(title) + '，查看' + text(title) + '模块');
            bindCardJump(widget, route(page));
        });
    }

    // 「回忆相册」大卡整卡可点：跳到当前展示的那本相册（右上角按钮的地址实时读取，
    // 点过切换按钮后会跟着换），没有相册时退回相册列表页。
    function bindFeatureCard() {
        var card = q('#moment-card');
        if (!card || card.dataset.jumpPage) return;
        card.dataset.jumpPage = '1';
        card.classList.add('lgnewui-smart-card--link');
        card.setAttribute('role', 'link');
        card.setAttribute('tabindex', '0');
        card.setAttribute('aria-label', '回忆相册，查看当前相册详情');
        function target() {
            var link = q('.lgnewui-smart-card__album-link', card);
            return (link && link.href) || route('albums.php');
        }
        card.addEventListener('click', function (event) {
            if (event.target.closest('a, button')) return;
            window.location.href = target();
        });
        card.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            if (event.target.closest('a, button')) return;
            event.preventDefault();
            window.location.href = target();
        });
    }

    function statCards(data) {
        var stats = data.stats || {};
        var messageCount = stats.messages && (stats.messages.total ?? stats.messages);
        var counts = {
            // 「点滴」统计卡片指向的是文章（articles.php），不再统计已下线的日常动态。
            articles: rows(data.articles).length,
            albums: rows(data.albums).length,
            messages: Number.isFinite(Number(messageCount)) ? Number(messageCount) : rows(data.messages).length,
            // 「轨迹」卡片对应 timeline.php，数它的真实条数。
            timeline: rows(data.timeline).length
        };
        var tips = { '点滴': 'articles', '相册': 'albums', '留言': 'messages', '轨迹': 'timeline' };
        all('.lgnewui-stats-title[data-lg-tip]').forEach(function (title) {
            var key = tips[title.getAttribute('data-lg-tip')];
            var widget = title.closest('.lgnewui-widget');
            var value = key && widget && q('.lgnewui-stats-num', widget);
            if (value) { value.dataset.stat = key; put(value, counts[key]); }
        });
    }

    function hydrate(data) {
        var albums = newestFirst(rows(data.albums).filter(function (row) { return text(row.code) !== ''; }));
        var events = rows(data.events).filter(function (row) { return text(row.id) !== ''; });
        identity(data);
        var copyright = text((data.site || {}).copyright);
        // 默认版权文案（含旧版固定文案/旧姓名生成的文案）始终跟随站点设置里的男女名字。
        if (!copyright || copyright === '2026 Boy & Girl 版权所有' || /^2026 .+ & .+ 版权所有$/.test(copyright)) {
            copyright = '2026 ' + (config.maleName || 'Boy') + ' & ' + (config.femaleName || 'Girl') + ' 版权所有';
        }
        all('[data-site-copyright]').forEach(function (el) { put(el, copyright); });
        statCards(data);
        bindStatCards(); bindFeatureCard();
        featureAlbum(data); albumPreview(albums); albumGrid(albums, data.photos); albumDetail(albums);
        eventPreviews(events); loveList(events); homepageChecklist(events);
        // Love Days are the single editor-managed anniversary collection. Legacy
        // milestone rows are merged into it by the content projection, so this is
        // the only source rendered on the cards and the map.
        var loveDayRows = rows(data.loveDays);
        loveDays(loveDayRows);
        anniversaries(loveDayRows);
        articles(rows(data.articles));
        loversPanel(data); messagePreview(data.messages);
        // The homepage carousel snapshots/clones its children during page-index init.
        // Refresh it after replacing the message cards so it never scrolls stale clones.
        document.dispatchEvent(new window.CustomEvent('lg:site-content:messages', { detail: data.messages }));
        window.LG_SITE_CONTENT = data;
        document.dispatchEvent(new window.CustomEvent('lg:site-content', { detail: data }));
    }
    var sequence = 0;
    function withLiveMessages(data) {
        var messageUrl = new URL('services/message-list.php', base);
        return window.fetch(messageUrl.href, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' })
            .then(function (response) { if (!response.ok) throw new Error('message-list HTTP ' + response.status); return response.json(); })
            .then(function (result) {
                if (!result || result.code !== 200 || !result.data || !Array.isArray(result.data.items)) return data;
                data.messages = result.data.items;
                data.stats = Object.assign({}, data.stats || {}, {
                    messages: { total: Number(result.data.pagination && result.data.pagination.total) || result.data.items.length }
                });
                return data;
            }).catch(function () { return data; });
    }
    function refresh() {
        var current = ++sequence;
        var requestUrl = new URL(endpoint.href);
        requestUrl.searchParams.set('location', window.location.pathname + window.location.search);
        return window.fetch(requestUrl.href, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' })
            .then(function (response) { if (!response.ok) throw new Error('site-content HTTP ' + response.status); return response.json(); })
            .then(function (data) {
                if (!data || typeof data.site !== 'object' || !data.site || !Array.isArray(data.albums) || !Array.isArray(data.events) || !Array.isArray(data.moments) || !Array.isArray(data.milestones)) throw new Error('Invalid site-content response');
                return withLiveMessages(data);
            }).then(function (data) {
                if (current === sequence) hydrate(data);
                return data;
            }).catch(function (error) {
                if (window.console) window.console.warn('Site content hydration unavailable', error);
                return null;
            });
    }
    var api = window.LGSiteContent = { ready: null, refresh: refresh };
    function start() {
        var boot = window.__LG_BOOTSTRAP__;
        if (boot && typeof boot.site === 'object' && boot.site && Array.isArray(boot.albums)
            && Array.isArray(boot.events) && Array.isArray(boot.moments) && Array.isArray(boot.milestones)) {
            // Server-inlined snapshot: render synchronously during DOMContentLoaded,
            // no /api/site-content round trip and no blank/"torn" first paint.
            hydrate(boot);
            api.ready = Promise.resolve(boot);
        } else {
            api.ready = refresh();
        }
        // 数据请求失败时统计卡与大卡也要能点（它们的 DOM 是静态模板）。
        bindStatCards(); bindFeatureCard();
        if (window.jQuery) window.jQuery(document).on('pjax:start.lgSiteContent', function () {
            // 旧页面发出的内容请求即使更晚返回，也不能再向正在加载的新容器注入旧页面视图。
            sequence += 1;
        });
        if (window.jQuery) window.jQuery(document).on('pjax:end.lgSiteContent', refresh);
        window.addEventListener('pageshow', function (event) { if (event.persisted) refresh(); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
}(window, document));
