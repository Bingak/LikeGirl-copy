/**
 * imglist 瀑布流模块 — 支持 pjax 重新初始化
 * 懒加载由全局 LazyLoadManager (lg-app.js) 统一管理
 * callback_loaded 中自动添加 loaded class + 调用 relayout()
 */
window.ImglistApp = (function() {
    'use strict';

    let page = 0;
    let loading = false;
    let hasMore = true;
    let msnry = null;
    // 每次 init/reload 递增：只有最新一次请求的响应才允许往 grid 里追加卡片。
    // 之前 $(ready) 的自动 init、lg-pjax 的延迟 init、site-content 水合时的 reload
    // 会同时发多个 page=1 的请求，每个响应都 append 一遍，同一个相册就出现两张一样的照片。
    let requestSeq = 0;
    let activeXhr = null;
    let grid, loadBtn, loadMoreWrap, loadDone, loadingEl, totalCountEl;
    let CODE = '';
    let ALBUM_NAME = '';
    let cardMinHeight = '';
    let cardMaxHeight = '';

    const API  = 'services/photo-list.php';

    function escHtml(s) {
        if (!s) return '';
        const d = document.createElement('div');
        d.textContent = s;
        return d.innerHTML;
    }

    function formatDate(dateStr) {
        if (!dateStr) return '';
        const parts = dateStr.split('-');
        if (parts.length >= 3) {
            return `${parts[0]}年${parseInt(parts[1])}月${parseInt(parts[2])}日`;
        }
        return dateStr;
    }

    const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
    const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
    // 历史脏数据里 photo_thumb 可能存的是视频地址，当 <img src> 必然加载失败，统一回退默认封面图。
    const DEFAULT_VIDEO_COVER = '/Style/img/video-poster-fallback.webp';

    function cleanUrl(value) {
        return String(value || '').trim().split(/[?#]/)[0];
    }

    function isVideoUrl(value) {
        return VIDEO_EXT.test(cleanUrl(value));
    }

    function isImageUrl(value) {
        return IMAGE_EXT.test(cleanUrl(value));
    }

    // 只允许图片地址进 <img src>，视频地址一律替换成默认封面。
    function imageSafe(url) {
        return url && isVideoUrl(url) ? DEFAULT_VIDEO_COVER : url;
    }

    function isVideoItem(item) {
        const flag = item.isVideo ?? item.is_video ?? item.photo_type ?? item.type;
        return flag === true || flag === 1 || flag === '1' || String(flag).toLowerCase() === 'video'
            || isVideoUrl(item.photo_url || item.video_url || item.url || item.photo_thumb);
    }

    function videoSource(item) {
        return item.photo_url || item.video_url || item.url || (isVideoUrl(item.photo_thumb) ? item.photo_thumb : '');
    }

    function videoCover(item) {
        const candidates = [item.VideoCover, item.video_cover, item.thumbUrl, item.thumb, item.photo_thumb];
        const still = candidates.find(url => url && isImageUrl(url));
        if (still) return still;
        return candidates.find(url => url && !isVideoUrl(url)) || '';
    }

    function videoDuration(item) {
        const raw = item.video_duration ?? item.duration ?? item.photo_duration;
        if (raw == null || raw === '') return '';
        if (typeof raw === 'string' && raw.indexOf(':') >= 0) return raw.trim();
        const seconds = Math.max(0, Math.round(Number(raw) || 0));
        if (!Number.isFinite(seconds) || seconds <= 0) return '';
        const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
        const two = n => String(n).padStart(2, '0');
        return (h ? two(h) + ':' : '') + two(m) + ':' + two(s);
    }

    function buildCard(item) {
        const isVideo = isVideoItem(item);
        const videoUrl = videoSource(item);
        const coverUrl = videoCover(item);
        const thumbSrc = isVideo
            ? (coverUrl || DEFAULT_VIDEO_COVER)
            : imageSafe(item.photo_thumb || item.photo_url);
        const showInfo = item.photo_text || item.photo_byname || item.photo_date;
        const showInfoClass = (showInfo && grid.dataset.showInfo === 'true') ? ' show-info-default' : '';

        const videoAttrs = isVideo
            ? ` data-video-url="${escHtml(videoUrl)}" data-video-cover="${escHtml(coverUrl)}"`
            : '';

        // card 高度限制内联样式
        let cardStyle = '';
        const styleParts = [];
        if (cardMinHeight) styleParts.push('min-height:' + cardMinHeight);
        if (cardMaxHeight) styleParts.push('max-height:' + cardMaxHeight);
        if (styleParts.length) cardStyle = ` style="${styleParts.join(';')}"`;

        const typeTag = isVideo
            ? `<div class="tag type-tag"><i class="ph ph-video-camera"></i> 视频${videoDuration(item) ? ' · ' + escHtml(videoDuration(item)) : ''}</div>`
            : '<div class="tag type-tag"><i class="ph ph-image"></i> 图文</div>';
        const locationTag = item.photo_location
            ? (item.photo_lng && item.photo_lat && item.photo_lng !== '0' && item.photo_lat !== '0'
                ? `<div class="tag location-tag has-coords" data-lng="${escHtml(item.photo_lng)}" data-lat="${escHtml(item.photo_lat)}"><i class="ph ph-map-pin"></i><span>${escHtml(item.photo_location)}</span></div>`
                : `<div class="tag location-tag"><i class="ph ph-map-pin"></i><span>${escHtml(item.photo_location)}</span></div>`)
            : '';
        const playBtn = isVideo ? '<button class="play-btn"><i class="ph-fill ph-play"></i></button>' : '';
        const infoBtn = showInfo ? '<button class="info-toggle-btn"><i class="ph ph-info"></i></button>' : '';
        const titleHtml = item.photo_text ? `<p class="title">${escHtml(item.photo_text)}</p>` : '';
        const mediaStyle = cardMinHeight ? ` style="min-height:${cardMinHeight}"` : '';
        // 视频封面兜底：没有静态封面时用 <video> 取首帧。
        // preload 用 metadata 而不是 auto —— auto 会把整段视频都拉下来，移动端流量爆炸；
        // metadata + #t=0.1 + 主动 seek 只取首帧所需的那一小段 Range（Worker 已支持 Range）。
        // 旧版写死 preload=metadata 却从不 seek，解码不出画面，loadeddata 永不触发，
        // .loaded 加不上，卡片就一直是 opacity:0 的黑块。
        const videoStillSrc = videoUrl ? videoUrl + '#t=0.1' : '';
        // poster 兜底默认封面：解码慢或失败时至少显示占位图，而不是黑块。
        const mediaHtml = isVideo && !coverUrl
            ? `<video class="bg-img video-thumb"${mediaStyle} src="${escHtml(videoStillSrc)}" poster="${DEFAULT_VIDEO_COVER}" muted playsinline webkit-playsinline preload="metadata" data-original="${escHtml(videoUrl)}"></video>`
            : `<img class="bg-img lazy"${mediaStyle} data-src="${escHtml(thumbSrc)}" data-original="${escHtml(videoUrl || item.photo_url)}" alt="">`;

        // 头像
        const avatarHtml = item.up_avatar
            ? `<img src="${escHtml(item.up_avatar)}" class="avatar" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
            : '';
        // 性别图标 + 昵称
        const genderIcon = item.up_gender
            ? `<i class="ph-bold ${item.up_gender === 'male' ? 'ph-gender-male' : 'ph-gender-female'} gender-icon ${escHtml(item.up_gender)}"></i>`
            : '';
        const nameHtml = item.photo_byname
            ? `<span class="author-name">${genderIcon}${escHtml(item.photo_byname)}</span>`
            : '';

        // 日期：年月日 + 相对时间
        let dateHtml = '';
        if (item.photo_date) {
            const formatted = formatDate(item.photo_date);
            const ago = item.photo_date_ago ? ` · ${escHtml(item.photo_date_ago)}` : '';
            dateHtml = `<span class="date-text">${escHtml(formatted)}${ago}</span>`;
        }

        return `<div class="imglist-masonry-col">
            <div class="card${showInfoClass}"${videoAttrs}${cardStyle} data-original="${escHtml(videoUrl || item.photo_url)}">
                ${mediaHtml}
                <div class="tags-group">${typeTag}${locationTag}</div>
                ${playBtn}
                ${infoBtn}
                <div class="overlay-blur"></div>
                <div class="overlay">
                    ${titleHtml}
                    <div class="footer">
                        <div class="user-info">${avatarHtml}${nameHtml}</div>
                        ${dateHtml}
                    </div>
                </div>
            </div>
        </div>`;
    }

    function setLoadingState(isLoading) {
        if (!loadBtn) return;
        const btnText = loadBtn.querySelector('.btn-text');
        if (isLoading) {
            btnText.innerHTML = '<i class="ph ph-spinner-gap imglist-spin"></i> 加载中...';
            loadBtn.disabled = true;
        } else {
            btnText.innerHTML = '<i class="ph ph-arrow-down"></i> 加载更多';
            loadBtn.disabled = false;
        }
    }

    function loadPage() {
        if (loading || !hasMore) return;
        loading = true;
        page++;
        const seq = requestSeq;

        const isFirstPage = page === 1;
        const loadStart = Date.now();

        if (isFirstPage) {
            if (loadingEl) loadingEl.style.display = '';
        } else {
            setLoadingState(true);
        }

        const xhr = $.ajax({
            url: `${API}?code=${encodeURIComponent(CODE)}&page=${page}&per_page=20`,
            dataType: 'json',
            success(res) {
                if (seq !== requestSeq) return;
                if (res.code !== 200 || !res.data) {
                    loading = false;
                    if (loadingEl) loadingEl.style.display = 'none';
                    setLoadingState(false);
                    return;
                }

                const { data } = res;

                // 非首页：保证至少 600ms spinner 缓冲
                const elapsed = Date.now() - loadStart;
                const bufferDelay = isFirstPage ? 0 : Math.max(0, 600 - elapsed);

                setTimeout(() => {
                    if (seq !== requestSeq) return;
                    const targetGrid = document.getElementById('imglist-grid') || grid;
                    if (!targetGrid) { loading = false; return; }
                    grid = targetGrid;
                    if (isFirstPage && data.counts) {
                        const chipText = totalCountEl && totalCountEl.querySelector('.lgnew-new-photo-head-chip-text');
                        if (chipText) chipText.textContent = `共 ${data.counts.total} 项`;
                        if (totalCountEl) totalCountEl.style.display = '';
                    }

                    // 记录渲染前的最后一个卡片，用于滚动定位
                    const existingCols = grid.querySelectorAll('.imglist-masonry-col');
                    const scrollTarget = !isFirstPage && existingCols.length > 0 ? existingCols[existingCols.length - 1] : null;

                    const temp = document.createElement('div');
                    temp.innerHTML = data.photos.map(item => buildCard(item)).join('');
                    // 兜底去重：编号相同的照片只保留一张，即使接口或旧数据里重复出现。
                    const seen = new Set([...grid.querySelectorAll('.card')].map(c => c.getAttribute('data-original') || '').filter(Boolean));
                    const newItems = [...temp.children].filter(el => {
                        const card = el.querySelector('.card');
                        const key = card ? (card.getAttribute('data-original') || '') : '';
                        if (!key) return true;
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    });
                    newItems.forEach(el => grid.appendChild(el));

                    if (isFirstPage) {
                        if (loadingEl) loadingEl.style.display = 'none';
                        if (typeof Masonry !== 'undefined') {
                            msnry = new Masonry(grid, {
                                itemSelector: '.imglist-masonry-col',
                                columnWidth: '.imglist-masonry-col',
                                percentPosition: true
                            });
                        }
                        if (typeof adjustImgMinHeight === 'function') adjustImgMinHeight();
                    } else {
                        if (msnry) msnry.appended(newItems);
                        setLoadingState(false);
                    }

                    // 每张图片加载完成后触发 Masonry 重排
                    newItems.forEach(el => {
                        const media = el.querySelector('.bg-img');
                        if (!media) return;
                        const done = () => {
                            media.classList.add('loaded');
                            relayout();
                        };
                        if (media.tagName === 'VIDEO') {
                            // 视频缩略图三步走：metadata → seek 到 0.1s → seeked/loadeddata 才出画面。
                            // 少任何一步都会停在黑块（.loaded 没加上，CSS 里 opacity 一直是 0）。
                            const seek = () => {
                                // 有真实尺寸就按视频比例铺，别用固定的 9/16 裁掉画面。
                                if (media.videoWidth && media.videoHeight) {
                                    media.style.aspectRatio = media.videoWidth + ' / ' + media.videoHeight;
                                }
                                try { media.currentTime = 0.1; } catch (e) { /* ignore */ }
                            };
                            media.addEventListener('loadeddata', done, { once: true });
                            media.addEventListener('seeked', done, { once: true });
                            media.addEventListener('canplay', done, { once: true });
                            media.addEventListener('error', done, { once: true });
                            if (media.readyState >= 2) {
                                seek();
                                done();
                            } else if (media.readyState >= 1) {
                                seek();
                            } else {
                                media.addEventListener('loadedmetadata', seek, { once: true });
                            }
                            // 兜底：3 秒还没解码出来就先显示（poster 兜底图），别让卡片一直空着。
                            setTimeout(done, 3000);
                        } else {
                            media.addEventListener('load', done, { once: true });
                            media.addEventListener('error', done, { once: true });
                            if (media.complete && media.naturalWidth > 0) done();
                        }
                    });

                    // 通知全局懒加载扫描新元素
                    if (window.lazyLoadInstance) window.lazyLoadInstance.update();

                    hasMore = data.pagination.has_more;
                    if (loadMoreWrap) loadMoreWrap.style.display = hasMore ? '' : 'none';
                    if (loadDone) loadDone.style.display = hasMore ? 'none' : '';
                    loading = false;

                    // 非首页 → 自动滚动到新内容区域（留 80px 顶部空间）
                    if (!isFirstPage && scrollTarget) {
                        const nextEl = scrollTarget.nextElementSibling;
                        if (nextEl) {
                            setTimeout(() => {
                                const rect = nextEl.getBoundingClientRect();
                                const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
                                window.scrollTo({ top: scrollTop + rect.top - 80, behavior: 'smooth' });
                            }, 100);
                        }
                    }
                }, bufferDelay);
            },
            error() {
                if (seq !== requestSeq) return;
                loading = false;
                if (loadingEl) loadingEl.style.display = 'none';
                setLoadingState(false);
            }
        });
        activeXhr = xhr;
    }

    function handleGridClick(e) {
        // 定位标签点击：打开地图并自动展开相册照片
        const locTag = e.target.closest('.location-tag.has-coords');
        if (locTag) {
            e.stopPropagation();
            const lng = parseFloat(locTag.dataset.lng);
            const lat = parseFloat(locTag.dataset.lat);
            if (!isNaN(lng) && !isNaN(lat) && window.LGMap) {
                LGMap.open({ mode: 'albums', coords: [lng, lat], zoom: 18, albumCode: CODE, albumName: ALBUM_NAME });
            }
            return;
        }

        const card = e.target.closest('.card');
        if (!card) return;

        // info 按钮：toggle overlay 显示
        if (e.target.closest('.info-toggle-btn')) {
            e.stopPropagation();
            // 先收起其他所有卡片
            grid.querySelectorAll('.card.show-info-default').forEach(c => {
                if (c !== card) c.classList.remove('show-info-default');
            });
            card.classList.toggle('show-info-default');
            return;
        }

        // 移动端：overlay 已展开时，点击卡片任意位置收起（非播放按钮）
        if (card.classList.contains('show-info-default') && !e.target.closest('.play-btn')) {
            const isMobile = window.matchMedia('(max-width: 768px)').matches;
            if (isMobile) {
                e.stopPropagation();
                card.classList.remove('show-info-default');
                return;
            }
        }

        // 视频播放按钮
        if (e.target.closest('.play-btn')) {
            e.stopPropagation();
            const videoUrl = card.getAttribute('data-video-url');
            const videoCover = card.getAttribute('data-video-cover');
            if (videoUrl && window.VideoModal) window.VideoModal.open(videoUrl, videoCover);
            return;
        }

        // 非视频卡片 → 打开灯箱预览原图
        if (!card.hasAttribute('data-video-url')) {
            const allImgs = [...grid.querySelectorAll('.card:not([data-video-url]) .bg-img')];
            const urls = allImgs.map(img => img.getAttribute('data-original') || img.getAttribute('data-src') || img.src);
            const clickedImg = card.querySelector('.bg-img');
            const currentUrl = clickedImg ? (clickedImg.getAttribute('data-original') || clickedImg.getAttribute('data-src') || clickedImg.src) : '';
            if (window.ViewImage && urls.length) {
                ViewImage.display(urls, currentUrl);
            }
        }
    }

    /** Masonry 重排（由全局 LazyLoad callback_loaded 调用） */
    function relayout() {
        if (msnry) {
            msnry.layout();
        }
    }

    /** 每个 grid 只绑一次监听：pjax 会换掉 DOM，换了就重新绑，同一节点不重复绑。 */
    let boundGrid = null;
    function bindOnce() {
        if (!grid || boundGrid === grid) return;
        boundGrid = grid;
        if (!loadBtn) loadBtn = document.getElementById('imglist-load-btn');
        if (loadBtn) loadBtn.addEventListener('click', loadPage);
        grid.addEventListener('click', handleGridClick);
    }

    function init() {
        grid = document.getElementById('imglist-grid');
        if (!grid) return;

        CODE = grid.dataset.code || '';
        ALBUM_NAME = grid.dataset.albumName || '';

        // 根据屏幕宽度读取对应的卡片高度限制
        const isMobile = window.matchMedia('(max-width: 768px)').matches;
        const prefix = isMobile ? 'mobile' : 'pc';
        const minH = grid.dataset[prefix + 'MinHeight'];
        const maxH = grid.dataset[prefix + 'MaxHeight'];
        cardMinHeight = minH ? minH + 'px' : '';
        cardMaxHeight = maxH ? maxH + 'px' : '';

        loadBtn = document.getElementById('imglist-load-btn');
        loadMoreWrap = document.getElementById('imglist-load-more');
        loadDone = document.getElementById('imglist-load-done');
        loadingEl = document.getElementById('imglist-loading');
        totalCountEl = document.getElementById('imglist-total-count');

        resetRequest();
        page = 0; loading = false; hasMore = true;
        if (msnry) { msnry.destroy(); msnry = null; }
        grid.innerHTML = '';
        if (loadMoreWrap) loadMoreWrap.style.display = 'none';
        if (loadDone) loadDone.style.display = 'none';

        bindOnce();
        loadPage();
    }

    /**
     * 内容水合后相册编号可能与静态快照不同（快照里写的是构建时的示例相册），
     * site-content.js 会改写 #imglist-grid 的 data-code，此时必须按新编号重拉照片，
     * 否则相册详情永远显示 0 张。
     */
    function reload() {
        if (!grid) grid = document.getElementById('imglist-grid');
        if (!grid) return;
        CODE = grid.dataset.code || CODE;
        ALBUM_NAME = grid.dataset.albumName || ALBUM_NAME;
        resetRequest();
        page = 0; loading = false; hasMore = true;
        if (msnry) { msnry.destroy(); msnry = null; }
        grid.innerHTML = '';
        if (loadMoreWrap) loadMoreWrap.style.display = 'none';
        if (loadDone) loadDone.style.display = 'none';
        bindOnce();
        loadPage();
    }

    function destroy() {
        resetRequest();
        if (msnry) { msnry.destroy(); msnry = null; }
        page = 0; loading = false; hasMore = true;
    }

    /** 作废在途请求：旧的 init/reload 响应即使晚到也不会再写入 grid。 */
    function resetRequest() {
        requestSeq += 1;
        if (activeXhr && typeof activeXhr.abort === 'function') {
            try { activeXhr.abort(); } catch (e) { /* ignore */ }
        }
        activeXhr = null;
    }

    return { init, destroy, relayout, reload };
})();

// 首次加载（非 pjax）时自动初始化
$(function() {
    if (document.getElementById('imglist-grid')) {
        ImglistApp.init();
    }
});
