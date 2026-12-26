(function () {
  'use strict';

  var sections = [
    ['site', '站点设置', '网站基本信息与通用设置', '✳'],
    ['location', '位置', '地点及位置详情', '⌖'],
    ['status', '状态', '当前状态及说明', '◉'],
    ['albums', '相册', '管理照片相册', '▤'],
    ['messages', '留言', '查看、隐藏或删除访客实时留言', '✉'],
    ['events', '活动', '安排活动及日期', '▦'],
    ['timeline', '时间轴', '按时间记录大事小事', '↗'],
    ['loveDays', '纪念日', '记录在一起、生日、建站等重要日期；开启“每年重复”后每年自动顺延', '♡'],
    ['articles', '文章', '编辑网站故事与随笔', '▤']
  ];
  var rowDefaults = {
    status: {role:'boy', text:'', updated_at:''},
    moments: {id:1, title:'', description:'', date:'', url:'', img_code:'', city:'', location:'', coords:[null, null]},
    albums: {code:'', title:'', date:'', description:'', cover:'', location:'', city:'', coords:[null, null]},
    photos: {id:1, album_code:'', photo_url:'', photo_thumb:'', photo_text:'', photo_date:'', photo_location:'', photo_lng:0, photo_lat:0, isVideo:false},
    messages: {id:1, name:'', text:'', timestamp:0, parent_id:null},
    events: {id:1, eventname:'', imgurl:'0', name:'', done:false, date:'', city:'', location:'', image:'', coords:[null, null]},
    dialogues: {role:'male', type:'text', content:''},
    data: {id:1, settings:{}, dialogues:[]},
    about: {title:'', content:''},
    timeline: {title:'', date:'', content:'', city:'', coords:[null, null], type:'text', mediaUrl:'', thumbUrl:'', duration:'', weather:'', weatherIcon:''},
    loveDays: {id:1, title:'', date:'', desc:'', note:'', annual:false, done:true, city:'', coords:[null, null]},
    articles: {id:1, title:'', author:'', date:'', summary:'', cover:'', city:'', location:'', coords:[null, null], mood:'', weather:'', bodyHtml:''}
  };
  var rootDefaults = {
    site:{}, location:{}, status:[], moments:[], albums:[], photos:[], messages:[], events:[],
    commentSettings:{}, timeline:[], loveDays:[], articles:[]
  };
  var fieldLabels = {
    copyright:'版权信息', albums:'相册', articles:'文章', avatar:'头像', avatars:'头像设置', bg:'背景', boy:'男生',
    city:'城市', colors:'配色', commentSettings:'评论设置',
    content:'内容', coords:'坐标', customAvatar:'自定义头像', data:'数据', date:'日期',
    desc:'描述', dialogueName:'对话名称', dialogues:'对话', done:'已完成', enableComments:'启用评论', endingText:'结束语',
    eventname:'活动名称', events:'活动', female:'女方', girl:'女生', id:'编号', imgurl:'图片地址',
    label:'标签', location:'位置', logo:'网站标志', loveDays:'纪念日', milestones:'纪念日（已合并）', male:'男方', messages:'留言',
    moments:'日常动态', name:'名称', notification:'通知', photos:'照片', requireModeration:'需要审核',
    role:'角色', settings:'设置', site:'站点设置', startTime:'相恋开始时间（含时刻）', status:'状态', swapViewpoint:'切换视角',
    text:'文字', thumbnail:'缩略图', timeline:'时间轴', title:'标题', type:'类型', writing:'文案',
    description:'描述', url:'链接地址', img_code:'图片编号', code:'相册编号', cover:'封面', album_code:'相册编号',
    photo_url:'照片地址', photo_thumb:'照片缩略图', photo_text:'照片说明', photo_date:'拍摄日期', isVideo:'是否为视频',
    photo_location:'照片地点', photo_lng:'经度', photo_lat:'纬度', image:'图片地址', thumb:'缩略图地址', about:'关于',
    siteStartTime:'建站日期（我们的小世界）',
    timestamp:'时间戳', parent_id:'父留言编号', author:'作者', bodyHtml:'正文（HTML）', Value:'值', date:'日期',
    annual:'每年重复', updated_at:'更新时间', mediaUrl:'视频地址', thumbUrl:'视频封面', duration:'视频时长'
    , weather:'天气', weatherIcon:'天气图标', summary:'摘要', mood:'心情', music:'文章音乐'
  };
  var VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
  function looksLikeVideoUrl(value) { return VIDEO_EXT.test(String(value || '').trim().split(/[?#]/)[0]); }
  function formatChinaTime(date) {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date || new Date()).reduce(function (map, part) { map[part.type] = part.value; return map; }, {});
    return parts.year + '-' + parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute;
  }
  // 时间轴卡片的天气图标走 phosphor（前台用 <i class="ph-fill ...">），
  // 而天气接口给的是和风数字码，这里做一次映射，避免把 "100" 直接塞进 class。
  var WEATHER_ICON_CODES = [
    [[100, 150], 'ph-sun'],
    [[101, 102, 103, 151, 152, 153], 'ph-cloud-sun'],
    [[104, 154], 'ph-cloud'],
    [[300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318, 350, 351, 399], 'ph-cloud-rain'],
    [[400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 456, 457, 499], 'ph-cloud-snow'],
    [[500, 501, 502, 503, 504, 507, 508, 509, 510, 511, 512, 513, 514, 515], 'ph-cloud-fog'],
    [[302, 303], 'ph-cloud-lightning']
  ];
  function weatherIconFor(code) {
    var numeric = Number(code);
    if (!Number.isFinite(numeric)) return 'ph-cloud-sun';
    // 雷暴码要先于普通降雨命中，否则 302/303 会被雨图标吃掉。
    if (numeric === 302 || numeric === 303) return 'ph-cloud-lightning';
    for (var i = 0; i < WEATHER_ICON_CODES.length; i += 1) {
      if (WEATHER_ICON_CODES[i][0].indexOf(numeric) >= 0) return WEATHER_ICON_CODES[i][1];
    }
    return 'ph-cloud-sun';
  }
  // 编辑者位置：优先用当前登录账号在「位置」里配置的坐标，其次是浏览器定位。
  function editorCoords() {
    var loc = state.content && state.content.location;
    var role = state.role === 'girl' ? 'girl' : 'boy';
    var person = loc && (loc[role] || loc[role === 'boy' ? 'girl' : 'boy']);
    var pair = person && Array.isArray(person.coords) ? person.coords : null;
    if (pair && pair.length === 2 && pair.every(function (v) { return v !== null && v !== undefined && v !== ''; })) {
      var lng = Number(pair[0]), lat = Number(pair[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) return Promise.resolve({ lng: lng, lat: lat, city: person.city || person.label || '' });
    }
    if (!navigator.geolocation) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var settled = false;
      var finish = function (value) { if (!settled) { settled = true; resolve(value); } };
      window.setTimeout(function () { finish(null); }, 8000);
      navigator.geolocation.getCurrentPosition(function (position) {
        finish({ lng: position.coords.longitude, lat: position.coords.latitude, city: '' });
      }, function () { finish(null); }, { timeout: 8000, maximumAge: 600000 });
    });
  }
  // 复用主页「访客天气」模块：同一个 /services/weather.php?mode=ip 接口。
  // 有编辑者坐标时带 geo=1 精确到所在位置；拿不到坐标就退回接口按请求 IP 定位。
  function visitorWeatherRequest(point) {
    var query = 'mode=ip&_rt=' + Date.now();
    if (point && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))) {
      query += '&geo=1&lat=' + encodeURIComponent(point.lat) + '&lng=' + encodeURIComponent(point.lng) + '&city=' + encodeURIComponent(point.city || '当前位置');
    }
    return request('/services/weather.php?' + query, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  }
  function fetchEditorWeather() {
    return editorCoords().catch(function () { return null; }).then(function (point) {
      return visitorWeatherRequest(point).then(function (payload) { return { payload: payload, point: point }; });
    });
  }
  function applyWeatherToItem(item, weather) {
    if (!weather || weather.temp === null || weather.temp === undefined || weather.temp === '') return false;
    var temp = Number(weather.temp);
    item.weather = String(weather.desc || '天气') + ' ' + (Number.isFinite(temp) ? Math.round(temp) : weather.temp) + '°';
    item.weatherIcon = weatherIconFor(weather.icon);
    if (!item.city && weather.city) item.city = String(weather.city);
    return true;
  }
  // 自动取得的值同步写回隐藏表单字段（同时经 input 事件落到 state.content）。
  function syncHiddenFieldValue(path, value) {
    var wanted = JSON.stringify(path);
    var matched = false;
    Array.prototype.forEach.call(document.querySelectorAll('.field-row'), function (node) {
      if (node.dataset.path !== wanted) return;
      var input = node.querySelector('.field-input');
      if (!input) return;
      matched = true;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    if (!matched) setDirty(true);
  }
  // 新建时间轴条目：发布时间默认此刻，天气与图标按编辑者位置自动获取，编辑者不用手填。
  function onCreateTimelineItem(next, key, items) {
    // 发布时间自动写入「当前北京时间（精确到分钟）」，时间轴卡片据此显示时钟与相对时间。
    next.date = formatChinaTime(new Date());
    next.weather = '';
    next.weatherIcon = '';
    fetchEditorWeather().then(function (result) {
      var payload = result && result.payload;
      var point = result && result.point;
      var weather = payload && payload.data;
      if (!applyWeatherToItem(next, weather)) return;
      if (point && (!Array.isArray(next.coords) || next.coords.every(function (v) { return v === null || v === undefined || v === ''; }))) next.coords = [point.lng, point.lat];
      var index = Array.isArray(items) ? items.indexOf(next) : -1;
      if (index < 0) return;
      var base = ['timeline', index];
      syncHiddenFieldValue(base.concat(['weather']), next.weather);
      syncHiddenFieldValue(base.concat(['weatherIcon']), next.weatherIcon);
      if (next.city) syncHiddenFieldValue(base.concat(['city']), next.city);
      setDirty(true);
    }).catch(function () { /* 天气只是锦上添花，拿不到就不写，不阻塞新建 */ });
  }
  // 新建文章条目：日期默认今天；作者按后台设置的男女昵称自动写入；
  // 天气与城市复用主页「访客天气」模块自动获取，编辑者不用填写。
  function onCreateArticleItem(next, key, items) {
    if (!next.date) next.date = formatChinaTime(new Date()).slice(0, 10);
    fetchEditorWeather().then(function (result) {
      var weather = result && result.payload && result.payload.data;
      var point = result && result.point;
      if (!weather || weather.temp === null || weather.temp === undefined || weather.temp === '') return;
      var temp = Number(weather.temp);
      next.weather = String(weather.desc || '天气') + ' ' + (Number.isFinite(temp) ? Math.round(temp) : weather.temp) + '°';
      if (!next.city && weather.city) next.city = String(weather.city);
      if (point && (!Array.isArray(next.coords) || next.coords.every(function (v) { return v === null || v === undefined || v === ''; }))) next.coords = [point.lng, point.lat];
      var index = Array.isArray(items) ? items.indexOf(next) : -1;
      if (index < 0) return;
      syncHiddenFieldValue(['articles', index, 'weather'], next.weather);
      if (next.city) syncHiddenFieldValue(['articles', index, 'city'], next.city);
      setDirty(true);
    }).catch(function () { /* 天气拿不到就不写，不阻塞新建 */ });
  }
  // 文章的「作者」不对外开放填写：按当前登录身份取站点设置里的男女昵称。
  function siteAuthorName(role) {
    var site = state.content && isRecord(state.content.site) ? state.content.site : {};
    var isGirl = /girl|yoren|female/i.test(String(role || ''));
    var name = String((isGirl ? site.girl : site.boy) || '').trim();
    return name || authorNames[role] || '';
  }
  // 文章归属：作者名可能写成角色名、账号名或站点昵称，统一折算成 boy / girl 两侧。
  function roleSide(role) {
    return /girl|yoren|female/i.test(String(role || '')) ? 'girl' : 'boy';
  }
  function articleOwnerSide(item) {
    if (!isRecord(item)) return null;
    var raw = String(item.author || '').trim();
    if (!raw) return null;
    var site = state.content && isRecord(state.content.site) ? state.content.site : {};
    var lower = raw.toLowerCase();
    var hit = function (list) {
      return list.some(function (value) { return value && String(value).trim().toLowerCase() === lower; });
    };
    var boyNames = ['boy', 'male', 'bing', site.boy, accountNames.boy, accountNames.bing, authorNames.boy, authorNames.bing];
    var girlNames = ['girl', 'female', 'yoren', site.girl, accountNames.girl, accountNames.yoren, authorNames.girl, authorNames.yoren];
    if (hit(girlNames)) return 'girl';
    if (hit(boyNames)) return 'boy';
    return null;
  }
  // 老数据里的作者写过 Boy/Girl/角色名，打开文章栏目时统一归一到站点昵称，保存后落库。
  function normalizeArticleAuthors(items) {
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (!isRecord(item)) return;
      // 对方的文章一个字段都不能动（服务端只忽略 author，补 coords 等会被判成篡改）。
      var ownerSide = articleOwnerSide(item);
      if (ownerSide && state.role && ownerSide !== roleSide(state.role)) return;
      // 城市/地点改走高德搜索后，坐标字段必须存在，编辑面板才会出现搜索模块。
      if (!Array.isArray(item.coords)) item.coords = [null, null];
      var raw = String(item.author || '').trim().toLowerCase();
      if (!raw) { item.author = siteAuthorName('boy'); return; }
      if (raw === 'boy' || raw === 'male' || raw === '1') item.author = siteAuthorName('boy');
      else if (raw === 'girl' || raw === 'female' || raw === '2') item.author = siteAuthorName('girl');
      else if (raw === String(accountNames.boy || '').toLowerCase()) item.author = siteAuthorName('boy');
      else if (raw === String(accountNames.girl || '').toLowerCase()) item.author = siteAuthorName('girl');
    });
  }
  var accountNames = { boy: 'Boy', girl: 'Gril' };
  // 内容作者的展示名：相册/文章默认写 Boy、Girl（accountNames 是账号显示名，仅用于登录身份）。
  var authorNames = { boy: 'Boy', girl: 'Girl' };
  var knownSections = sections.map(function (entry) { return entry[0]; });
  var navGroups = [
    ['概览', ['site', 'status', 'location', 'loveDays']],
    ['内容', ['articles', 'timeline', 'albums']],
    ['互动', ['messages']],
    ['计划', ['events']]
  ];
  var state = { content: null, original: null, sha: null, role: null, active: null, dirty: false, pending: false };
  // 后台视图会随登录/退出切换；异步响应只有仍属于当前视图时才能改 DOM。
  var viewEpoch = 0;
  var moderationRequestId = 0;
  var overviewLiveRequestId = 0;
  var commentReviewRequestId = 0;
  var notifySettingsRequestId = 0;
  var mediaSettingsRequestId = 0;
  var $ = function (id) { return document.getElementById(id); };
  $('settingsButton').hidden = true;
  $('mobileNavToggle').hidden = true;

  function request(path, options) {
    options = options || {};
    options.credentials = 'same-origin';
    options.headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    startProgress();
    return fetch(path, options).then(function (response) {
      return response.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (_) { data = {}; }
        if (!response.ok) {
          var error = new Error(data && (data.error || data.message) || '');
          error.status = response.status;
          error.data = data;
          error.detail = data && data.detail || '';
          error.raw = text || '';
          throw error;
        }
        return data;
      });
    }).then(function (data) { finishProgress(); return data; }, function (error) { finishProgress(); throw error; });
  }
  var progressTimer = null;
  var pendingRequests = 0;
  function progressBar() {
    var bar = document.getElementById('adminProgress');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'adminProgress'; bar.className = 'admin-progress';
      bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-hidden', 'true');
      document.body.appendChild(bar);
    }
    return bar;
  }
  function startProgress() {
    pendingRequests += 1;
    if (pendingRequests > 1) return;
    var bar = progressBar();
    clearTimeout(progressTimer);
    bar.classList.add('is-active'); bar.style.width = '12%';
    progressTimer = setTimeout(function () { bar.style.width = '72%'; }, 220);
  }
  function finishProgress() {
    pendingRequests = Math.max(0, pendingRequests - 1);
    // 一个页面会并发加载多份数据；先完成的小请求不能提前收掉仍在等待的进度条。
    if (pendingRequests > 0) return;
    var bar = progressBar();
    clearTimeout(progressTimer);
    bar.style.width = '100%';
    progressTimer = setTimeout(function () {
      bar.classList.remove('is-active'); bar.style.width = '0';
    }, 260);
  }
  function describeError(error) {
    if (!error) return '发生错误，请稍后重试。';
    switch (error.message) {
      case 'Human verification is not configured': return '人机验证服务未配置，请联系管理员。';
      case 'Admin account is not configured': return '此管理账号尚未配置，请联系管理员。';
      case 'Invalid or expired captcha': return '人机验证未通过或已失效，请重新完成验证。';
      case 'Human verification is temporarily unavailable': return '人机验证服务暂时不可用，请稍后重试。';
      case 'Invalid credentials': return '密码不正确，请重试。';
    }
    if (error.status === 400) return '提交内容无效，请检查字段后重试。';
    if (error.status === 401) return '请先登录后再继续。';
    if (error.status === 403) return '没有权限执行此操作。';
    if (error.status === 413) return '提交内容超过 512 KB 限制。';
    // Surface storage/service details for admin actions (for example a failed
    // moderation switch) instead of mistaking every 502 for a GitHub outage.
    if (error.status >= 500 && error.data && error.data.detail) {
      return (error.data.error || '服务暂时不可用') + '：' + String(error.data.detail).slice(0, 180);
    }
    if (error.status === 502) return 'GitHub 内容服务暂不可用，请检查令牌权限或稍后重试。';
    if (error.status === 429) return '操作过于频繁，请稍后重试。';
    if (error.status === 503) return '服务未配置或暂不可用，请联系管理员。';
    return '发生错误，请稍后重试。';
  }
  function showMessage(el, text, kind) {
    el.textContent = text || '';
    el.className = 'message' + (kind ? ' message-' + kind : '');
  }
  var adminSearchDate = window.AdminSearchDate;
  if (!adminSearchDate) throw new Error('Admin search/date helpers failed to load.');
  function setDirty(dirty) {
    state.dirty = dirty;
    if (dirty && typeof persistDraft === 'function') persistDraft();
    if (dirty) window.__LG_ADMIN_UNSAVED = true;
    else if (!state.pending) window.__LG_ADMIN_UNSAVED = false;
    $('dirtyBadge').hidden = !dirty;
    setPending(state.pending);
    updatePreview();
  }
  function setPending(pending) {
    state.pending = pending;
    $('saveButton').disabled = pending || !state.dirty;
    $('resetButton').disabled = pending || !state.dirty;
    $('saveButton').innerHTML = pending ? '<span class="spinner" aria-hidden="true"></span> 正在保存…' : '<span class="save-icon" aria-hidden="true">↥</span> 保存更改';
  }
  function updatePreview() {
    if (!state.content) return;
    var note = $('jsonPreview');
    if (note) note.textContent = '上方表单中的更改将作为结构化网站内容保存。';
  }
  function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function isScalar(value) { return value === null || ['string', 'number', 'boolean'].indexOf(typeof value) >= 0; }
  function scalarType(value) {
    if (value === null) return 'null';
    return typeof value;
  }
  function displayKey(key) {
    return Object.prototype.hasOwnProperty.call(fieldLabels, key) ? fieldLabels[key] : key;
  }
  // 时间输入只让用户选「日期 + 时间」，保存时再补成带时区的 ISO 字符串，
  // 这样后台不用手输秒和 +08:00，首页倒计时也仍然按北京时间解析。
  function normalizeDateTimeLocal(value) {
    var match = String(value || '').trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    return match ? match[1] + 'T' + match[2] : '';
  }
  function isRoleOwnedPath(path) {
    if (!state.role) return false;
    if (path[0] === 'location' && path.length >= 2 && (path[1] === 'boy' || path[1] === 'girl')) return path[1] !== state.role;
    if (path[0] === 'location' && path.length >= 3 && (path[1] === 'lovers' || path[1] === 'items')) return true;
    if (path[0] === 'status' && typeof path[1] === 'number' && path[2] !== 'role') {
      return isOtherOwner(path[1]);
    }
    return false;
  }
  function isOtherOwner(index) {
    if (!state.role) return false;
    var row = state.content && state.content.status && state.content.status[index];
    if (!row || typeof row !== 'object') return false;
    var owner = row.role === 'male' ? 'boy' : row.role === 'female' ? 'girl' : row.role;
    return !!(owner && owner !== state.role);
  }
  function addField(parent, key, value, path, depth) {
    var row = document.createElement('div');
    row.className = 'field-row';
    row.dataset.path = JSON.stringify(path);
    if (path[0] === 'timeline' && ['mediaUrl', 'thumbUrl', 'duration'].indexOf(key) >= 0) {
      row.classList.add('timeline-video-only');
      row.hidden = key !== 'mediaUrl';
    }
    if (isRoleOwnedPath(path) && path[0] === 'location') row.classList.add('owner-hidden');
    var label = document.createElement('label');
    label.className = 'field-label';
    // 清单（events）里的 date 实际含义是「完成时间」，前台读不到会显示「未填写」，
    // 这里在后台明确标成完成时间，避免和「计划日期」混淆。
    label.textContent = (path[0] === 'events' && key === 'date') ? '完成时间' : displayKey(key);
    if (path[0] === 'events' && key === 'date') {
      label.title = '清单在前台展示的「完成时间 / TIME」，留空会显示未填写';
    }
    var input;
    if (key === 'role' && path[0] === 'status') {
      input = document.createElement('input'); input.className = 'field-input'; input.value = accountNames[value] || String(value || ''); input.readOnly = true;
      input.setAttribute('aria-label', '状态发布者（由登录账号确定）'); row.appendChild(label); row.appendChild(input);
    } else if (key === 'album_code' && path[0] === 'photos' && Array.isArray(state.content.albums) && state.content.albums.length) {
      // 照片归属用相册标题下拉选择，避免手填编号造成相册详情取不到照片。
      var albumOptions = [{ value: '', label: '（不归属任何相册）' }].concat(state.content.albums.filter(function (album) { return album && typeof album === 'object'; }).map(function (album) {
        return { value: String(album.code || ''), label: String(album.title || album.name || album.code || '未命名相册') };
      }));
      if (window.LGDropdown) {
        // 自绘下拉：读写都走隐藏 input 的 data-path，沿用 onFieldInput 的脏数据追踪。
        var hidden = document.createElement('input');
        hidden.type = 'hidden'; hidden.className = 'field-input lg-dropdown__value-host';
        hidden.dataset.path = JSON.stringify(path);
        hidden.dataset.valueType = 'string';
        hidden.value = String(value || '');
        input = window.LGDropdown.create({
          value: String(value || ''),
          options: albumOptions,
          placeholder: '（不归属任何相册）',
          ariaLabel: '归入相册',
          wrapClassName: 'field-dropdown',
          className: 'field-input',
          onChange: function (newValue) {
            hidden.value = newValue;
            hidden.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }).element;
        row.appendChild(label);
        row.appendChild(hidden);
        row.appendChild(input.parentNode);
      } else {
        // 兜底：LGDropdown 未加载时退回原生 select，行为与原来完全一致。
        input = document.createElement('select'); input.className = 'field-input';
        albumOptions.forEach(function (option) {
          var node = document.createElement('option'); node.value = option.value; node.textContent = option.label; input.appendChild(node);
        });
        input.value = String(value || '');
        row.appendChild(label); row.appendChild(input);
      }
    } else if ((key === 'bodyHtml' || key === 'content') && typeof value === 'string') {
      var toolbar = document.createElement('div'); toolbar.className = 'rich-toolbar';
      [['加粗', 'bold'], ['斜体', 'italic'], ['下划线', 'underline'], ['删除线', 'strikeThrough'], ['隐藏', 'hidden'], ['• 无序列表', 'insertUnorderedList'], ['1. 有序列表', 'insertOrderedList'], ['引用', 'formatBlock'], ['↗ 链接', 'createLink'], ['▧ 图片', 'insertImage'], ['撤销', 'undo'], ['清空', 'clear'], ['清除格式', 'removeFormat']].forEach(function (tool) {
        var control = makeButton(tool[0], 'button button-small button-outline', function () {
          // 已启用可视化编辑器时，所有格式化命令都交给 rich-editor.js 处理：
          // 它知道当前选区，能保持光标位置；这里的 textarea 分支只作为兜底。
          var visualWrap = row.querySelector('.visual-editor-wrap');
          var visualApi = visualWrap && visualWrap._visualEditor;
          if (visualApi && tool[1] !== 'insertImage') {
            if (typeof visualApi.restore === 'function') visualApi.restore();
            if (typeof visualApi.command === 'function') visualApi.command(tool[1]);
            if (typeof visualApi.sync === 'function') visualApi.sync();
            return;
          }
          var start = input.selectionStart, end = input.selectionEnd;
          if (tool[1] !== 'insertImage') input.focus();
          var selected = input.value.slice(start, end) || '文字', before = '', after = '';
          if (tool[1] === 'bold') { before = '<strong>'; after = '</strong>'; }
          else if (tool[1] === 'italic') { before = '<em>'; after = '</em>'; }
          else if (tool[1] === 'insertUnorderedList') { before = '<ul>\n  <li>'; after = '</li>\n</ul>'; }
          else if (tool[1] === 'insertOrderedList') { before = '<ol>\n  <li>'; after = '</li>\n</ol>'; }
          else if (tool[1] === 'insertImage') {
            var pickerShell = row.querySelector('.media-picker-shell');
            if (pickerShell) {
              var bodyPicker = pickerShell.querySelector('input[type="file"]');
              if (bodyPicker) bodyPicker.click();
            }
            return;
          }
          else if (tool[1] === 'createLink') {
            if (!window.LGModal || typeof window.LGModal.prompt !== 'function') return;
            window.LGModal.prompt({
              title: '添加链接',
              description: '填写显示文字与网址，发布后点击文字即可跳转。',
              fields: [
                { name: 'text', label: '显示文字（说明）', value: selected === '文字' ? '' : selected },
                { name: 'href', label: '链接地址', placeholder: 'https://example.com', value: '' }
              ],
              confirmText: '插入链接',
              validate: function (values) {
                if (!/^(https?:|mailto:|tel:)/i.test(String(values.href || '').trim()) && !/^(\/|\.\.?\/|#|\?)/.test(String(values.href || '').trim())) return '请输入有效的链接地址（http(s)、mailto、tel 或站内相对地址）。';
                if (!String(values.text || '').trim()) return '请填写显示文字。';
                return '';
              }
            }).then(function (values) {
              if (!values) return;
              var href = String(values.href).trim();
              var label = String(values.text).trim();
              var range = row._savedRange || { start: input.selectionStart, end: input.selectionEnd };
              var start = typeof range.start === 'number' ? range.start : input.selectionStart;
              var end = typeof range.end === 'number' ? range.end : input.selectionEnd;
              var markup = '<a href="' + href.replace(/["<>]/g, '') + '" target="_blank" rel="noopener noreferrer" class="lg-content-link">' + label.replace(/[<>&"]/g, '') + '</a>';
              input.setRangeText(markup, start, end, 'end');
              input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            return;
          }
          else return; // undo/redo/隐藏/引用等由 rich-editor.js 的可视化编辑器处理。
          input.setRangeText(before + selected + after, start, end, 'select');
          input.dispatchEvent(new Event('input', {bubbles:true}));
        });
        control.dataset.command = tool[1];
        control.setAttribute('aria-label', tool[0]);
        toolbar.appendChild(control);
      });
      toolbar.addEventListener('mousedown', function () {
        if (input && typeof input.selectionStart === 'number') {
          row._savedRange = { start: input.selectionStart, end: input.selectionEnd };
        }
      });
      row.appendChild(label); row.appendChild(toolbar);
      input = document.createElement('textarea'); input.rows = 12; input.value = value; input.className = 'field-input rich-editor';
      row.appendChild(input);
      var bodyMedia = document.createElement('div'); bodyMedia.className = 'media-picker-shell';
      bodyMedia.style.position = 'absolute'; bodyMedia.style.width = '1px'; bodyMedia.style.height = '1px'; bodyMedia.style.overflow = 'hidden'; bodyMedia.style.opacity = '0'; bodyMedia.style.pointerEvents = 'none';
      var bodyPicker = document.createElement('input'); bodyPicker.type = 'file'; bodyPicker.accept = 'image/*,video/*'; bodyPicker.className = 'media-picker'; bodyPicker.dataset.insertIntoBody = 'true'; bodyPicker.setAttribute('aria-label', '选择插入正文的图片或视频');
      bodyMedia.appendChild(bodyPicker); row.appendChild(bodyMedia);
    } else if (key === 'type' && path[0] === 'timeline' && (value === undefined || value === null || typeof value === 'string')) {
      // 时间轴类型：文字 / 图片 / 文字+图片 / 视频（视频与正文插图分开存储）。
      var timelineRawType = String(value || 'text');
      var timelineValue = ['image', 'text-image', 'video'].indexOf(timelineRawType) >= 0 ? timelineRawType : 'text';
      input = document.createElement('input');
      input.type = 'hidden';
      input.className = 'lg-dropdown__value-host';
      // 隐藏 input 必须带上路径与类型：下面的自绘下拉分支会提前 return，
      // 走不到函数末尾统一的 dataset 赋值，保存时就收不到「类型」的改动。
      input.dataset.path = JSON.stringify(path);
      input.dataset.valueType = 'string';
      input.value = timelineValue;
      var timelineOptions = [{ value: 'text', label: '文字' }, { value: 'image', label: '图片' }, { value: 'text-image', label: '文字 + 图片' }, { value: 'video', label: '视频' }];
      function toggleTimelineVideoFields(show) {
        Array.prototype.forEach.call(parent.querySelectorAll('.timeline-video-only'), function (field) {
          var path = JSON.parse(field.dataset.path || '[]');
          field.hidden = !show || path[path.length - 1] !== 'mediaUrl';
        });
      }
      row.appendChild(label);
      if (window.LGDropdown) {
        var timelineDropdown = window.LGDropdown.create({
          value: timelineValue,
          options: timelineOptions,
          ariaLabel: '类型',
          wrapClassName: 'field-dropdown',
          className: 'field-input',
          onChange: function (newValue) {
            input.value = newValue;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            toggleTimelineVideoFields(newValue === 'video');
          }
        });
        row.appendChild(input);
        row.appendChild(timelineDropdown.element.parentNode);
      } else {
        var timelineFallback = document.createElement('select');
        timelineFallback.className = 'field-input';
        timelineOptions.forEach(function (option) {
          var item = document.createElement('option');
          item.value = option.value;
          item.textContent = option.label;
          if (timelineValue === option.value) item.selected = true;
          timelineFallback.appendChild(item);
        });
        var timelineHidden = document.createElement('input');
        timelineHidden.type = 'hidden';
        timelineHidden.dataset.path = JSON.stringify(path);
        timelineHidden.dataset.valueType = 'string';
        timelineHidden.value = timelineValue;
        timelineFallback.addEventListener('change', function () {
          timelineHidden.value = timelineFallback.value;
          timelineHidden.dispatchEvent(new Event('input', { bubbles: true }));
          toggleTimelineVideoFields(timelineFallback.value === 'video');
        });
        row.appendChild(timelineHidden);
        row.appendChild(timelineFallback);
      }
      // 字段还在逐个创建，等本轮渲染完成后按实际类型设置视频字段的初始可见性。
      window.setTimeout(function () { toggleTimelineVideoFields(timelineValue === 'video'); }, 0);
    } else if ((key === 'photo_date' || key === 'date' || key === 'siteStartTime') && (!value || (/^\d{4}-\d{2}-\d{2}$/.test(String(value)) && adminSearchDate.normalizeDateInput(String(value))))) {
      input = document.createElement('input');
      input.className = 'field-input';
      // 原生 date 控件在各浏览器/移动端弹窗样式差异巨大且不可控，统一换成
      // 自绘日历（date-picker.js）；仍保留 YYYY-MM-DD 文本格式与既有校验。
      input.type = 'text';
      input.placeholder = 'YYYY-MM-DD';
      input.value = adminSearchDate.normalizeDateInput(String(value || ''));
      input.setAttribute('aria-describedby', 'content-date-hint');
      row.appendChild(label);
      row.appendChild(input);
      var dateMax = '';
      if (window.LGDatePicker && typeof window.LGDatePicker.attach === 'function') {
        window.LGDatePicker.attach(input, { max: dateMax });
      } else {
        input.type = 'date';
        if (dateMax) input.setAttribute('max', dateMax);
      }
      var dateHint = document.createElement('span');
      dateHint.id = 'content-date-hint';
      dateHint.className = 'field-hint';
      dateHint.textContent = key === 'photo_date' ? '选择照片实际拍摄日期（YYYY-MM-DD）；可留空，留空保存时自动记为今天，也可以填写将来的日期。'
        : key === 'siteStartTime' ? '首页下方「我们的小世界」天数卡从这一天开始计算，只填日期（YYYY-MM-DD），不含时刻；与上方「相恋开始时间」是两套独立数据。'
        : '使用日期选择器，保存格式为 YYYY-MM-DD；可留空。';
      row.appendChild(dateHint);
    } else if (path[0] === 'site' && key === 'startTime') {
      input = document.createElement('input');
      input.className = 'field-input';
      input.type = 'datetime-local';
      input.step = '60';
      input.value = normalizeDateTimeLocal(value);
      input.dataset.valueFormat = 'iso-datetime';
      row.appendChild(label);
      row.appendChild(input);
      var startTimeHint = document.createElement('span');
      startTimeHint.className = 'field-hint';
      startTimeHint.textContent = '首页「Together Since」相恋倒计时从这一刻开始计算：含日期与时刻（北京时间，保存为带 +08:00 的 ISO 时间）；与下方「建站日期」是两套独立数据。';
      row.appendChild(startTimeHint);
      // 清空会让首页倒计时失去起点，离开输入框时恢复成当前保存值。
      input.addEventListener('change', function () {
        if (input.value) return;
        input.value = normalizeDateTimeLocal(getAtPath(state.content, ['site', 'startTime']));
      });
    } else if (typeof value === 'boolean') {
      row.classList.add('field-toggle');
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = value;
      input.className = 'field-input field-checkbox';
      label.appendChild(input);
      label.classList.add('toggle-label');
      row.appendChild(label);
      if (key === 'annual') {
        var annualHint = document.createElement('span');
        annualHint.className = 'field-hint';
        annualHint.textContent = '开启后每年自动顺延到下一次，不用再改年份（生日、纪念日等）。';
        row.appendChild(annualHint);
      }
    } else if (typeof value === 'string' && (value.length > 100 || value.indexOf('\n') >= 0)) {
      input = document.createElement('textarea');
      input.rows = Math.min(8, Math.max(3, Math.ceil(value.length / 75)));
      input.value = value;
      input.className = 'field-input';
      row.appendChild(label);
      row.appendChild(input);
    } else {
      input = document.createElement('input');
      input.className = 'field-input';
      input.type = typeof value === 'number' ? 'number' : 'text';
      input.value = value == null ? '' : String(value);
      if (value === null) input.placeholder = '未设置';
      row.appendChild(label);
      row.appendChild(input);
    }
    if (key === 'copyright' && path[0] === 'site') {
      var copyrightPrefix = document.createElement('span'); copyrightPrefix.className = 'field-prefix'; copyrightPrefix.textContent = 'Copyright © ';
      row.insertBefore(copyrightPrefix, input);
      var copyrightHint = document.createElement('span'); copyrightHint.className = 'field-hint'; copyrightHint.textContent = '只填 © 之后的内容，例如：2026 Boy & Girl 版权所有'; row.appendChild(copyrightHint);
    }
    input.dataset.path = JSON.stringify(path);
    input.dataset.valueType = scalarType(value);
    if (isRoleOwnedPath(path) && !(key === 'avatar' && path[0] === 'location' && (path[1] === 'boy' || path[1] === 'girl'))) {
      input.disabled = true;
      row.classList.add('field-readonly');
      var ownership = document.createElement('span'); ownership.className = 'field-hint ownership-hint'; ownership.textContent = '仅 ' + (path[0] === 'location' ? (path[1] === 'boy' ? accountNames.boy : accountNames.girl) : (function () { var rowData = state.content && state.content.status && state.content.status[path[1]]; var owner = rowData && (rowData.role === 'male' ? 'boy' : rowData.role === 'female' ? 'girl' : rowData.role); return accountNames[owner] || accountNames.boy; })()) + ' 可编辑'; row.appendChild(ownership);
    } else if (path[0] === 'articles' && key === 'author') {
      input.readOnly = true;
      row.classList.add('field-readonly');
      var articleHint = document.createElement('span'); articleHint.className = 'field-hint ownership-hint';
      articleHint.textContent = '自动取站点设置里的男女昵称，同时决定文章归属账号，不能手动修改';
      row.appendChild(articleHint);
    }
    if (path[0] === 'articles' && path.length === 2) {
      // 文章详情页会读取这些字段：封面、摘要、心情；城市/地点由高德搜索写入。
      var articleHints = {
        summary: '列表卡片与搜索摘要；留空时自动截取正文开头。',
        cover: '详情页顶部封面图，留空则不显示；可填图床地址或站内 /uploads/ 路径。',
        mood: '这一天的心情（如：开心、想念），留空不显示。'
      };
      var articleHintText = articleHints[key];
      if (articleHintText) {
        var articleFieldHint = document.createElement('span'); articleFieldHint.className = 'field-hint';
        articleFieldHint.textContent = articleHintText; row.appendChild(articleFieldHint);
      }
    }
    var MEDIA_KEYS = ['url', 'cover', 'photo_url', 'avatar', 'imgurl', 'image', 'mediaUrl', 'thumbUrl'];
    if (MEDIA_KEYS.indexOf(key) >= 0) {
      input.placeholder = 'https://… 或 /uploads/…';
      // The shared media-upload.js module owns compression, section routing and
      // progress reporting; this is only the picker it enhances.
      var uploadShell = document.createElement('div'); uploadShell.className = 'media-picker-shell';
      var upload = document.createElement('input'); upload.type = 'file'; upload.accept = 'image/*,video/*'; upload.className = 'media-picker';
      upload.setAttribute('aria-label', '上传图片或视频：' + displayKey(key) + '（会自动压缩并上传到图床）');
      uploadShell.appendChild(upload); row.appendChild(uploadShell);
    }
    if (key === 'photo_thumb' && path[0] === 'photos') {
      // 缩略图不再单独上传：留空时前端直接用照片地址，避免相册里出现两个上传卡片。
      var thumbHint = document.createElement('span'); thumbHint.className = 'field-hint ownership-hint';
      thumbHint.textContent = '自动使用「照片地址」；视频请在此填写图片封面地址，避免把视频地址当图片显示。';
      row.appendChild(thumbHint);
    }
    var photoCoordinate = (key === 'photo_lng' || key === 'photo_lat') && path[0] === 'photos';
    var isCoordinatePair = key === 'coords' && Array.isArray(value) && value.length === 2;
    if (photoCoordinate && key === 'photo_lat') {
      input.hidden = true; row.classList.add('coordinate-field');
    }
    if (isCoordinatePair || (photoCoordinate && key === 'photo_lng')) {
      input.hidden = true; row.classList.add('coordinate-field');
      var picker = document.createElement('div'); picker.className = 'location-picker';
      var searchRow = document.createElement('div'); searchRow.className = 'location-search-row';
      var searchInput = document.createElement('input'); searchInput.type = 'search'; searchInput.className = 'field-input location-search-input'; searchInput.placeholder = '搜索地点，例如：北京市公园'; searchInput.setAttribute('aria-label', '搜索地点');
      var searchButton = makeButton('搜索地点', 'button button-small button-outline', searchLocations);
      searchRow.appendChild(searchInput); searchRow.appendChild(searchButton); picker.appendChild(searchRow);
      var resultsBox = document.createElement('div'); resultsBox.className = 'location-results'; resultsBox.hidden = true;
      var resultsHeader = document.createElement('div'); resultsHeader.className = 'location-results__header';
      var resultsTitle = document.createElement('span'); resultsTitle.textContent = '搜索结果';
      var collapseButton = makeButton('收起', 'location-results__toggle', function () {
        var collapsed = resultsBox.classList.toggle('is-collapsed');
        collapseButton.textContent = collapsed ? '展开' : '收起';
        collapseButton.setAttribute('aria-expanded', String(!collapsed));
        if (window.LGMomentumScroll && !collapsed && window.LGMomentumScroll.refresh) window.LGMomentumScroll.refresh(resultsScroller);
      });
      collapseButton.type = 'button'; collapseButton.setAttribute('aria-expanded', 'true');
      resultsHeader.appendChild(resultsTitle); resultsHeader.appendChild(collapseButton);
      resultsBox.appendChild(resultsHeader);
      var resultsScroller = document.createElement('div'); resultsScroller.className = 'location-results__scroller'; resultsScroller.setAttribute('tabindex', '0'); resultsScroller.setAttribute('aria-label', '地点搜索结果');
      resultsBox.appendChild(resultsScroller); picker.appendChild(resultsBox);
      if (window.LGMomentumScroll) window.LGMomentumScroll.attach(resultsScroller, { damping: 0.92, minVelocity: 0.02 });
      /* 能搜索就不用手填：这里只读显示当前地点，位置/城市/坐标由搜索结果自动写入。 */
      var current = document.createElement('p');
      current.className = 'location-current';
      (function () {
        var holder = getAtPath(state.content, path.slice(0, -1));
        var lng = null, lat = null, place = '';
        if (holder && typeof holder === 'object') {
          var pair = isCoordinatePair ? value : [holder.photo_lng, holder.photo_lat];
          lng = Number(pair && pair[0]);
          lat = Number(pair && pair[1]);
          place = String(holder.photo_location || holder.location || holder.label || '');
        }
        var bits = [];
        if (place) bits.push(place);
        if (holder && holder.city) bits.push(holder.city);
        bits.push(Number.isFinite(lng) && Number.isFinite(lat) ? '经度 ' + lng.toFixed(6) + '，纬度 ' + lat.toFixed(6) : '未设置坐标');
        current.textContent = bits.join(' · ');
      })();
      picker.appendChild(current);
      var hint = document.createElement('p'); hint.className = 'field-hint location-help'; hint.textContent = '直接搜索地点即可，位置、城市与坐标会自动填写，无需手动输入。'; picker.appendChild(hint);
      row.appendChild(picker);
      function searchLocations() {
        var keyword = searchInput.value.trim();
        if (keyword.length < 2) { showMessage($('editorMessage'), '请输入至少 2 个字的位置名称。', 'error'); return; }
        resultsBox.classList.remove('is-collapsed'); collapseButton.textContent = '收起'; collapseButton.setAttribute('aria-expanded', 'true');
        searchButton.disabled = true; searchButton.innerHTML = '<span class="spinner" aria-hidden="true"></span> 搜索中…'; resultsBox.hidden = false; resultsBox.setAttribute('role', 'status'); resultsBox.setAttribute('aria-live', 'polite'); resultsScroller.innerHTML = '<span class="spinner" aria-hidden="true"></span> 正在搜索高德地图…';
        var parentPath = path.slice(0, -1);
        function applyResults(results) {
          resultsScroller.replaceChildren();
          if (!results || !results.length) { resultsScroller.textContent = '没有找到带坐标的地点，请尝试更具体的关键词。'; return; }
          results.forEach(function (result) {
            var choose = makeButton('', 'location-result', function () {
              if (isCoordinatePair) setAtPath(state.content, path, [Number(result.lng), Number(result.lat)]);
              else {
                var photo = getAtPath(state.content, path.slice(0, -1));
                photo.photo_lng = Number(result.lng); photo.photo_lat = Number(result.lat);
              }
              var target = getAtPath(state.content, parentPath);
              if (target && typeof target === 'object' && !Array.isArray(target)) {
                if (Object.prototype.hasOwnProperty.call(target, 'city')) target.city = result.city || result.address || result.name;
                if (Object.prototype.hasOwnProperty.call(target, 'label')) target.label = result.name || result.address;
                if (Object.prototype.hasOwnProperty.call(target, 'location')) target.location = result.name || result.address;
                if (Object.prototype.hasOwnProperty.call(target, 'photo_location')) target.photo_location = result.name || result.address;
                if (Object.prototype.hasOwnProperty.call(target, 'address')) target.address = result.address || result.name;
                if (Object.prototype.hasOwnProperty.call(target, 'name') && !target.name) target.name = result.name;
              }
              // 就地刷新：整段 renderSection 会卸载并重建当前列表，
              // 导致正在编辑的条目被收起、滚动位置丢失（表现为“回到新建页面”）。
              refreshPickedLocation();
              refreshLocationSummaries();
              state.dirty = true; setDirty(true);
              resultsBox.classList.add('is-collapsed');
              collapseButton.textContent = '展开'; collapseButton.setAttribute('aria-expanded', 'false');
              showMessage($('editorMessage'), '已选择地点并写入坐标，请保存更改。', 'success');
            });
            var title = document.createElement('strong'); title.textContent = result.name || '未命名地点';
            var desc = document.createElement('span'); desc.textContent = [result.city, result.address].filter(Boolean).join(' · ');
            choose.appendChild(title); choose.appendChild(desc); resultsScroller.appendChild(choose);
          });
        }
        var placeLookup = request('/api/admin/place-search?q=' + encodeURIComponent(keyword), { headers: {} }).then(function (data) { return data.results || []; });
        placeLookup.then(function (results) {
          applyResults(results);
          if (!results.length) {
            resultsScroller.textContent = '高德没有返回可用坐标的地点。请尝试更具体的关键词，例如「北京市公园」。';
            showMessage($('editorMessage'), '未找到带坐标的地点；可以更换关键词后重试。', 'error');
          }
        }).catch(function (error) {
          var message = adminSearchDate.locationSearchError(error);
          resultsScroller.textContent = message;
          showMessage($('editorMessage'), message, 'error');
        }).then(function () { searchButton.disabled = false; searchButton.textContent = '搜索地点'; });
      }
      function refreshPickedLocation() {
        // parentPath 原来只在 searchLocations 里声明，这个函数在 addField 作用域下
        // 引用它会抛 ReferenceError，选完地点后 dirty 标记与成功提示都不会执行，
        // 表现为「保存更改」按钮一直是灰的。这里自己算一份。
        var parentPath = path.slice(0, -1);
        var host = $('editor');
        var holder = getAtPath(state.content, path.slice(0, -1));
        var pair = isCoordinatePair ? getAtPath(state.content, path) : [holder && holder.photo_lng, holder && holder.photo_lat];
        var lng = Number(pair && pair[0]), lat = Number(pair && pair[1]);
        if (current) {
          var bits = [];
          var place = String((holder && (holder.photo_location || holder.location || holder.label)) || '');
          if (place) bits.push(place);
          if (holder && holder.city) bits.push(holder.city);
          bits.push(Number.isFinite(lng) && Number.isFinite(lat) ? '经度 ' + lng.toFixed(6) + '，纬度 ' + lat.toFixed(6) : '未设置坐标');
          current.textContent = bits.join(' · ');
        }
        if (!host) return;
        // 同步只有搜索结果才会写入的兄弟字段，让用户立刻看到自动填好的城市/地点。
        host.querySelectorAll('input[data-path]').forEach(function (field) {
          var fieldPath;
          try { fieldPath = JSON.parse(field.dataset.path); } catch (_) { return; }
          if (!Array.isArray(fieldPath) || fieldPath.length !== parentPath.length + 1) return;
          var sameParent = parentPath.every(function (segment, index) { return String(segment) === String(fieldPath[index]); });
          if (!sameParent) return;
          var leaf = String(fieldPath[fieldPath.length - 1]);
          if (['city', 'label', 'location', 'photo_location', 'address', 'name'].indexOf(leaf) === -1) return;
          var next = getAtPath(state.content, fieldPath);
          if (next == null) return;
          if (field.value !== String(next)) field.value = String(next);
        });
      }
      searchInput.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); searchLocations(); } });
    }
    if (key === 'photo_date' || key === 'date' || key === 'siteStartTime') {
      input.addEventListener('input', function (event) {
        var today = adminSearchDate.localDateString(new Date());
        var validated = key === 'photo_date' ? adminSearchDate.validateShootingDate(input.value) : adminSearchDate.normalizeDateInput(input.value);
        if (validated === null || (input.value && !validated)) { input.setCustomValidity('请输入有效日期，格式为 YYYY-MM-DD。'); return; }
        input.setCustomValidity('');
        onFieldInput(event);
      });
      input.addEventListener('change', function () {
        var today = adminSearchDate.localDateString(new Date());
        var validated = key === 'photo_date' ? adminSearchDate.validateShootingDate(input.value) : adminSearchDate.normalizeDateInput(input.value);
        if (validated === null || (input.value && !validated)) { input.setCustomValidity(key === 'photo_date' ? '拍摄日期必须是有效日期，格式为 YYYY-MM-DD。' : '请输入有效日期，格式为 YYYY-MM-DD。'); input.reportValidity(); return; }
        input.setCustomValidity('');
        if (validated !== input.value) { input.value = validated; input.dispatchEvent(new Event('input', { bubbles: true })); }
      });
    } else {
      input.addEventListener('input', onFieldInput);
      input.addEventListener('change', onFieldInput);
    }
    parent.appendChild(row);
  }
  // 编号类字段由后台自动维护（新增条目时生成），不在表单里暴露给编辑者。
  // album_code 例外：它决定照片归属哪个相册，用下拉框选择而不是输入编号。
  var AUTO_FIELDS = { id: 1, code: 1, img_code: 1, parent_id: 1, timestamp: 1 };
  function isAutoField(key, path) {
    // 时间轴的发布时间、天气与天气图标全部由后台自动获取（当前时间 + 访客天气模块），
    // 不在后台表单里展示，也不给任何填写提示。
    if (path.length >= 2 && path[0] === 'timeline' && (key === 'date' || key === 'weather' || key === 'weatherIcon')) return true;
    // 文章的「天气」取自访客天气模块，不手填；「作者」保留展示但不允许手改。
    if (path.length >= 2 && path[0] === 'articles' && (key === 'weather' || key === 'weatherIcon')) return true;
    if (!Object.prototype.hasOwnProperty.call(AUTO_FIELDS, key)) return false;
    if (path.length < 2) return false;
    var root = path[0];
    return root === 'photos' || root === 'albums' || root === 'moments' || root === 'events' || root === 'timeline' || root === 'loveDays' || root === 'articles' || root === 'messages';
  }
  function addObjectFields(parent, object, path, depth) {
    /* 有坐标选择器的对象，位置/城市都由搜索结果自动写入，不再显示可手填输入框。 */
    var hasLocationPicker = object && typeof object === 'object'
      && (Object.prototype.hasOwnProperty.call(object, 'coords') || Object.prototype.hasOwnProperty.call(object, 'photo_lng'));

    // 清单（events）的完成时间存在 date 字段，但历史数据普遍没有这个键；
    // 编辑面板里补一个空字段，后台才能设置完成时间（留空则前台仍显示未填写）。
    if (path[0] === 'events' && path.length === 2 && !Object.prototype.hasOwnProperty.call(object, 'date')) {
      object.date = '';
    }
    // 时间轴的卡片类型（文字/图片/文字+图片）历史数据没有这个键；补上后编辑面板才会出现三选一，
    // 默认按正文里有没有图片来判断，保证与前台当前展示一致。
    if (path[0] === 'timeline' && path.length === 2) {
      if (!Object.prototype.hasOwnProperty.call(object, 'type')) {
        object.type = /<img\b/i.test(String(object.content || '')) ? 'text-image' : 'text';
      }
      // 视频条目需要独立的视频源、封面和时长；补空键让旧记录也能在后台补充视频。
      ['mediaUrl', 'thumbUrl', 'duration'].forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(object, key)) object[key] = '';
      });
    }
    // 老相册条目可能没有 isVideo；按视频扩展名补齐，后台才会显示视频徽标和预览。
    if (path[0] === 'photos' && path.length === 2) {
      if (!Object.prototype.hasOwnProperty.call(object, 'isVideo')) {
        object.isVideo = looksLikeVideoUrl(object.photo_url || object.photo_thumb || object.url);
      }
    }
    Object.keys(object).forEach(function (key) {
      // 纪念日设置里「已完成」和「坐标」没有实际用途，编辑界面不再暴露；
      // 数据层仍保留这两个键，兼容历史镜像/服务端同步。
      if (path[0] === 'loveDays' && path.length === 2 && (key === 'done' || key === 'coords')) return;
      // 活动缩略图不再单独设置：前台直接使用上传的图片（编辑时自动同步）。
      if (path[0] === 'events' && path.length === 2 && key === 'thumb') return;
      // 活动的图片地址只保留「图片地址」一个上传框：imgurl 是历史多图字段，
      // 前台仍会读取它，后台不再重复显示第二个同名的「图片地址」。
      if (path[0] === 'events' && path.length === 2 && key === 'imgurl') return;
      var value = object[key];
      // 站点设置里不再暴露两个日期字段：相恋时间与小世界起始日由数据文件配置，
      // 后台面板只保留文案类设置（数据键保留，避免影响首页倒计时与小世界天数）。
      // 文章音乐模块已下线：老数据里可能还留着 music 键，编辑界面不再展示。
      if (path[0] === 'articles' && path.length === 2 && key === 'music') return;
      if (path[0] === 'site' && /^(copyright|card[123]|deci[123]|maleAvatar|femaleAvatar|boyAvatar|girlAvatar)$/i.test(key)) return;
      if (isAutoField(key, path)) return;
      if (hasLocationPicker && (key === 'city' || key === 'location' || key === 'photo_location')) return;
      if (key === 'coords' && Array.isArray(value) && value.length === 2) {
        addField(parent, key, value, path.concat(key), depth);
      } else if (isScalar(value)) {
        addField(parent, key, value, path.concat(key), depth);
      } else if (Array.isArray(value)) {
        addArrayEditor(parent, key, value, path.concat(key), depth);
      } else if (isRecord(value)) {
        var group = document.createElement('details');
        group.className = 'object-group';
        group.open = depth < 1;
        var summary = document.createElement('summary');
        summary.textContent = displayKey(key);
        var count = document.createElement('span');
        count.className = 'field-hint';
        count.textContent = Object.keys(value).length + ' 个字段';
        summary.appendChild(count);
        group.appendChild(summary);
        var inner = document.createElement('div');
        inner.className = 'group-fields';
        addObjectFields(inner, value, path.concat(key), depth + 1);
        group.appendChild(inner);
        parent.appendChild(group);
      } else {
        addField(parent, key, String(value), path.concat(key), depth);
      }
    });
    // 文章按账号归属：另一位账号的文章整篇只读，避免编辑半天、保存时才被服务端拒绝。
    if (path[0] === 'articles' && path.length === 2 && isRecord(object)) {
      var ownerSide = articleOwnerSide(object);
      if (ownerSide && state.role && ownerSide !== roleSide(state.role)) {
        Array.prototype.forEach.call(parent.querySelectorAll('input, textarea, select, button'), function (node) {
          node.disabled = true;
        });
        var siteInfo = state.content && isRecord(state.content.site) ? state.content.site : {};
        var ownerName = String((ownerSide === 'girl' ? siteInfo.girl : siteInfo.boy) || '').trim()
          || (ownerSide === 'girl' ? (accountNames.girl || accountNames.yoren) : (accountNames.boy || accountNames.bing))
          || (ownerSide === 'girl' ? 'Girl' : 'Boy');
        var lockNote = document.createElement('p');
        lockNote.className = 'field-hint ownership-hint';
        lockNote.textContent = '这篇文章属于「' + ownerName + '」账号，当前登录账号只能查看，修改或删除会被拒绝。';
        parent.insertBefore(lockNote, parent.firstChild);
      }
    }
  }
  function makeButton(text, className, onClick, aria) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    if (aria) button.setAttribute('aria-label', aria);
    button.addEventListener('click', onClick);
    return button;
  }
  function addArrayEditor(parent, key, array, path) {
    var wrap = document.createElement('section');
    wrap.className = 'array-group';
    var head = document.createElement('div');
    head.className = 'array-heading';
    var title = document.createElement('div');
    title.className = 'array-title';
    title.textContent = displayKey(key);
    var count = document.createElement('span');
    count.className = 'count-pill';
    count.textContent = String(array.length);
    var add = makeButton('+ 添加条目', 'button button-small button-outline', function () {
      var template = rowDefaults[path[path.length - 1]];
      var next = template ? JSON.parse(JSON.stringify(template)) : (typeof array[0] === 'number' ? 0 : typeof array[0] === 'boolean' ? false : '');
      if (template && 'id' in next) next.id = Math.max(0, ...array.map(function (row) { return Number(row.id) || 0; })) + 1;
      if (template && 'code' in next) next.code = String(Date.now());
      if (template && 'timestamp' in next) next.timestamp = Math.floor(Date.now() / 1000);
      if (key === 'status') { next.role = state.role || 'boy'; next.updated_at = formatChinaTime(new Date()); }
      if (key === 'articles') next.author = authorNames[state.role] || state.role || '';
      array.push(next);
      setDirty(true);
      renderSection(state.active);
    });
    head.appendChild(title); head.appendChild(count); head.appendChild(add); wrap.appendChild(head);
    if (!array.length) {
      var empty = document.createElement('div'); empty.className = 'array-empty';
      var emptyTitle = document.createElement('strong'); emptyTitle.textContent = '当前栏目暂无条目';
      var emptyHint = document.createElement('span'); emptyHint.textContent = '点击右上角「添加条目」即可新增内容并编辑发布（例如发布文章或日常点滴）。';
      empty.appendChild(emptyTitle); empty.appendChild(emptyHint); wrap.appendChild(empty);
    }
    array.forEach(function (item, index) {
      // 每条内容都是一个可展开/收起的面板：条目多时只保留标题行，避免整页铺满输入框。
      var card = document.createElement('details'); card.className = 'array-item';
      // 多条目时默认全部收起：展开前两张卡片太占地方（用户反馈）。
      card.open = false;
      var lockDelete = false;
      if (key === 'status' && isOtherOwner(index)) {
        card.classList.add('owner-hidden');
        lockDelete = true;
      }
      var cardHead = document.createElement('summary'); cardHead.className = 'array-item-heading';
      var name = document.createElement('span'); name.className = 'array-item-name';
      var itemLabel = '第 ' + String(index + 1) + ' 项';
      name.textContent = isRecord(item) ? (item.title || item.name || item.text || item.city || itemLabel) : itemLabel;
      cardHead.appendChild(name);
      var articleOwner = key === 'articles' && isRecord(item) && item.author;
      var articleRole = articleOwner === 'Boy' || articleOwner === 'boy' || articleOwner === accountNames.boy || articleOwner === 'male' ? 'boy' : articleOwner === 'Girl' || articleOwner === 'girl' || articleOwner === accountNames.girl || articleOwner === 'female' ? 'girl' : null;
      var lockArticleDelete = !!(articleRole && state.role && articleRole !== state.role);
      var deleteButton = makeButton('删除', 'button button-remove', function (event) {
        // summary 里的按钮默认会连带触发折叠，删除前先掐掉。
        if (event) { event.preventDefault(); event.stopPropagation(); }
        array.splice(index, 1); setDirty(true); renderSection(state.active);
      }, '删除' + itemLabel);
      if (lockDelete) { deleteButton.disabled = true; deleteButton.title = '仅对应账号可删除此状态'; }
      if (lockArticleDelete) { deleteButton.disabled = true; deleteButton.title = '仅文章作者可删除此文章'; }
      cardHead.appendChild(deleteButton);
      card.appendChild(cardHead);
      if (isRecord(item)) addObjectFields(card, item, path.concat(index), 1);
      else if (Array.isArray(item)) addArrayEditor(card, key, item, path.concat(index));
      else addField(card, 'Value', item, path.concat(index), 1);
      wrap.appendChild(card);
    });
    parent.appendChild(wrap);
  }
  function getAtPath(root, path) { return path.reduce(function (obj, key) { return obj == null ? undefined : obj[key]; }, root); }
  function setAtPath(root, path, value) {
    if (!path.length) return;
    var target = path.slice(0, -1).reduce(function (obj, key) { return obj[key]; }, root);
    target[path[path.length - 1]] = value;
  }
  function onFieldInput(event) {
    var input = event.currentTarget;
    var path;
    try { path = JSON.parse(input.dataset.path); } catch (_) { return; }
    var old = getAtPath(state.content, path);
    var value;
    if (input.type === 'checkbox') value = input.checked;
    else if (input.dataset.valueType === 'number') value = input.value === '' ? 0 : Number(input.value);
    else if (input.dataset.valueType === 'null') value = input.value === '' ? null : input.value;
    else value = input.value;
    // datetime-local 只给到分钟，这里补回秒与时区，保持原有的 ISO 存储格式。
    if (input.dataset.valueFormat === 'iso-datetime' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
      value = value + ':00+08:00';
    }
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    if (value !== old) {
      setAtPath(state.content, path, value);
      if (path[0] === 'events' && path[path.length - 1] === 'image') {
        // 活动不再单独维护缩略图，图片地址就是缩略图来源。
        var eventRow = state.content.events[Number(path[1])];
        if (eventRow) eventRow.thumb = value;
      }
      if (path[0] === 'photos' && path[path.length - 1] === 'photo_url') {
        // 缩略图跟随照片地址，除非此前已经单独设置过。
        var photoRow = state.content.photos[Number(path[1])];
        if (photoRow && !photoRow.photo_thumb) photoRow.photo_thumb = value;
      }
      if (path[0] === 'status' && path[2] !== 'updated_at' && Number.isInteger(Number(path[1])) && isRecord(state.content.status[Number(path[1])])) state.content.status[Number(path[1])].updated_at = formatChinaTime(new Date());
      setDirty(true);
    }
  }
  function buildLiveMessagesPanel() {
    var panel = document.createElement('section'); panel.className = 'live-messages'; panel.id = 'liveMessagesPanel';
    var head = document.createElement('div'); head.className = 'live-messages__head';
    var title = document.createElement('h2'); title.textContent = '实时留言';
    var count = document.createElement('span'); count.className = 'count-pill'; count.id = 'liveMessagesCount';
    head.appendChild(title); head.appendChild(count);
    var refresh = makeButton('刷新留言', 'button button-small button-outline', function () { reloadOverviewLive().then(loadModeration); });
    head.appendChild(refresh);
    panel.appendChild(head);
    var hint = document.createElement('p'); hint.className = 'field-hint';
    hint.textContent = '这里显示访客在留言板发布的实时留言，可在这里隐藏或删除；访客新留言会直接出现在此列表。';
    panel.appendChild(hint);
    var list = document.createElement('div'); list.className = 'live-messages__list'; list.id = 'liveMessagesList';
    panel.appendChild(list);
    fillLiveMessages(panel);
    return panel;
  }
  var liveMessagesEmojiBound = false;
  function refreshLiveMessages() {
    // 表情清单只等一次：ready() 在清单已缓存时会同步回调，
    // 若在回调里再次调用 fillLiveMessages 就会形成无限递归。
    if (!window.LGEmoji || liveMessagesEmojiBound) return;
    liveMessagesEmojiBound = true;
    window.LGEmoji.load().then(function (mapping) {
      if (mapping && Object.keys(mapping).length) fillLiveMessages();
    });
  }
  function fillLiveMessages(panel) {
    if (!panel) panel = $('liveMessagesPanel');
    if (!panel) return;
    var list = panel.querySelector('#liveMessagesList');
    var count = panel.querySelector('#liveMessagesCount');
    var items = (state.live && state.live.messages) || [];
    if (count) count.textContent = String(items.length);
    list.replaceChildren();
    if (!items.length) {
      var empty = document.createElement('p'); empty.className = 'live-messages__empty';
      empty.textContent = '还没有访客留言。';
      list.appendChild(empty);
      return;
    }
    var hidden = new Set((state.live.hiddenIds || []).map(String));
    items.forEach(function (item) {
      var id = String(item.id);
      var isHidden = hidden.has(id);
      var card = document.createElement('div'); card.className = 'live-messages__item' + (isHidden ? ' is-hidden' : '');
      var meta = document.createElement('div'); meta.className = 'live-messages__meta';
      meta.textContent = [item.name || '匿名', item.city, item.pending ? '待审核' : (isHidden ? '已隐藏' : '已发布'), formatChinaMessageTime(item.created_at || item.timestamp)].filter(Boolean).join(' · ');
      var body = document.createElement('p'); body.className = 'live-messages__body';
      // 访客留言里存的是 :@(期待) 短码，后台也渲染成表情图片，而不是裸露的短码。
      if (window.LGEmoji) body.appendChild(window.LGEmoji.render(item.text || ''));
      else body.textContent = item.text || '';
      var actions = document.createElement('div'); actions.className = 'live-messages__actions';
      if (item.pending) {
        actions.appendChild(makeButton('通过', 'button button-small button-primary', function () { reviewMessage(item.id, 'approve'); }));
        actions.appendChild(makeButton('拒绝', 'button button-small button-outline', function () { reviewMessage(item.id, 'reject'); }));
      } else {
        actions.appendChild(makeButton(isHidden ? '取消隐藏' : '隐藏', 'button button-small button-outline', async function () {
          if (!await window.LGModal.confirm(isHidden ? '恢复显示这条留言？' : '隐藏后前台将不再显示这条留言，确认隐藏？')) return;
          messageAction(item.id, isHidden ? 'unhide' : 'hide');
        }));
      }
      actions.appendChild(makeButton('删除', 'button button-small button-outline button-remove', async function () {
        if (!await window.LGModal.confirm('删除后不可恢复，确认删除这条留言？')) return;
        messageAction(item.id, 'delete');
      }));
      card.appendChild(meta); card.appendChild(body); card.appendChild(actions); list.appendChild(card);
    });
    refreshLiveMessages();
  }
  /* 相册辅助接口：供 batch-upload / album-manager 共用，避免各处重复操作 state.content。 */
  function getAlbums() { return Array.isArray(state.content && state.content.albums) ? state.content.albums : []; }
  function getPhotos() { return Array.isArray(state.content && state.content.photos) ? state.content.photos : []; }
  function albumCode(album) { return String((album && album.code) || ''); }
  function albumTitle(album) { return String((album && (album.title || album.name)) || ''); }
  function createAlbum(opts) {
    opts = opts || {};
    if (!state.content) return null;
    if (!Array.isArray(state.content.albums)) state.content.albums = [];
    var album = {
      code: String(Date.now()),
      title: String(opts.title || '未命名相册'),
      date: String(opts.date || ''),
      description: '',
      cover: '',
      location: '',
      city: '',
      coords: [null, null],
      // 相册作者：不再手填，创建时自动取当前登录账号（谁的后台就是谁）。
      author: String(opts.author || authorNames[state.role] || state.role || '')
    };
    state.content.albums.push(album);
    setDirty(true);
    if (state.active === 'albums') renderSection('albums');
    return album;
  }
  function renameAlbum(album, title) {
    if (!album || !title) return;
    var target = getAlbums().filter(function (item) { return item === album || albumCode(item) && albumCode(item) === albumCode(album); })[0] || album;
    target.title = String(title);
    setDirty(true);
    if (state.active === 'albums') renderSection('albums');
  }
  function deleteAlbum(album) {
    if (!album) return;
    var code = albumCode(album);
    var albums = getAlbums();
    var index = albums.indexOf(album);
    if (index < 0) {
      for (var i = 0; i < albums.length; i += 1) { if (albumCode(albums[i]) === code) { index = i; break; } }
    }
    if (index >= 0) albums.splice(index, 1);
    // 删除相册时一并移除它下面的照片（图床原文件不动，只从内容列表移除）。
    // 以前只是清空 album_code，照片变成「无相册」继续留在「全部照片」里，
    // 看起来像相册没删干净。
    var allPhotos = getPhotos();
    for (var p = allPhotos.length - 1; p >= 0; p -= 1) {
      if (allPhotos[p] && String(allPhotos[p].album_code || '') === code) allPhotos.splice(p, 1);
    }
    setDirty(true);
    if (state.active === 'albums') renderSection('albums');
  }
  async function switchToAlbums() {
    if (!state.content) return;
    if (state.dirty && !await window.LGModal.confirm('有未保存的更改，切换栏目并继续编辑吗？')) return;
    state.active = 'albums';
    renderNav();
    renderSection('albums');
  }
  /* 修正照片归属：按「精确 code → 相册标题/名称 → 数字字符串当 1-based 序号」匹配。
   * 只有一个相册且旧值非空但无法匹配时，归到唯一相册；其余清空归属。 */
  function canonicalAlbumCode(raw) {
    var value = String(raw == null ? '' : raw).trim();
    if (!value) return '';
    var albums = getAlbums();
    for (var i = 0; i < albums.length; i += 1) if (albumCode(albums[i]) === value) return albumCode(albums[i]);
    for (var j = 0; j < albums.length; j += 1) if (albumTitle(albums[j]) === value) return albumCode(albums[j]);
    if (/^\d+$/.test(value)) {
      var index = Number(value) - 1;
      if (index >= 0 && index < albums.length) return albumCode(albums[index]);
    }
    if (albums.length === 1) return albumCode(albums[0]);
    return '';
  }
  function fixPhotoAlbumCodes() {
    var fixed = 0;
    getPhotos().forEach(function (photo) {
      if (!photo || typeof photo !== 'object') return;
      var canonical = canonicalAlbumCode(photo.album_code);
      if (String(photo.album_code || '') !== canonical) { photo.album_code = canonical; fixed += 1; }
    });
    setDirty(true);
    renderSection('albums');
    return fixed;
  }
  window.LGAdminAlbums = {
    getAlbums: getAlbums,
    getPhotos: getPhotos,
    createAlbum: createAlbum,
    renameAlbum: renameAlbum,
    deleteAlbum: deleteAlbum,
    switchToAlbums: switchToAlbums,
    canonicalAlbumCode: canonicalAlbumCode,
    fixPhotoAlbumCodes: fixPhotoAlbumCodes
  };

  function locationDistanceKm(location) {
    var boy = location.boy && location.boy.coords, girl = location.girl && location.girl.coords;
    if (!Array.isArray(boy) || !Array.isArray(girl) || boy.length !== 2 || girl.length !== 2) return null;
    var raw = boy.concat(girl);
    if (raw.some(function (value) { return value === null || value === undefined || value === ''; })) return null;
    var values = raw.map(Number);
    if (!values.every(Number.isFinite) || Math.abs(values[0]) > 180 || Math.abs(values[2]) > 180 || Math.abs(values[1]) > 90 || Math.abs(values[3]) > 90) return null;
    var radians = function (value) { return value * Math.PI / 180; };
    var dLat = radians(values[3] - values[1]), dLng = radians(values[2] - values[0]);
    var a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(values[1])) * Math.cos(radians(values[3])) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  // 「具体位置」摘要：城市 · 地点名 · 坐标，缺哪项就少显示哪项。
  function locationSummaryText(person) {
    if (!isRecord(person)) return '未设置（点下方「搜索地点」选择）';
    var parts = [];
    if (String(person.city || '').trim()) parts.push(String(person.city).trim());
    var place = String(person.label || person.location || person.address || '').trim();
    if (place && place !== parts[0]) parts.push(place);
    var pair = Array.isArray(person.coords) ? person.coords : null;
    if (pair && pair.length === 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1]))) {
      parts.push('(' + Number(pair[0]).toFixed(4) + ', ' + Number(pair[1]).toFixed(4) + ')');
    }
    return parts.length ? parts.join(' · ') : '未设置（点下方「搜索地点」选择）';
  }
  function refreshLocationSummaries() {
    var root = document.getElementById('editor');
    if (!root || !root.querySelectorAll) return;
    Array.prototype.forEach.call(root.querySelectorAll('[data-location-summary]'), function (node) {
      var owner = node.getAttribute('data-location-summary');
      var person = isRecord(state.content.location) ? state.content.location[owner] : null;
      node.textContent = '具体位置：' + locationSummaryText(person);
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-location-avatar]'), function (node) {
      var owner = node.getAttribute('data-location-avatar');
      var person = isRecord(state.content.location) ? state.content.location[owner] : null;
      var fallback = owner === 'boy' ? '/Style/img/avatar-boy.svg' : '/Style/img/avatar-girl.svg';
      var nextSrc = person && typeof person.avatar === 'string' && person.avatar.trim() ? person.avatar.trim() : fallback;
      if (node.getAttribute('src') !== nextSrc) node.src = nextSrc;
    });
  }
  function renderLocationPanel(editor, location) {
    var myOwner = state.role === 'girl' ? 'girl' : 'boy';
    var siteSettings = isRecord(state.content) && isRecord(state.content.site) ? state.content.site : {};
    ['boy', 'girl'].forEach(function (owner) {
      var editable = owner === myOwner;
      var defaultName = owner === 'boy' ? 'Boy' : 'Girl';
      // 对外展示的姓名统一来自「站点设置」的 site.boy / site.girl。
      // 位置板块不再重复维护第二份名字，避免两处输入框各改各的、页面新旧混用。
      var canonicalName = String(siteSettings[owner] || '').trim() || defaultName;
      var card = document.createElement('section'); card.className = 'location-person-card';
      var heading = document.createElement('h3'); heading.textContent = owner === 'boy' ? '男生位置' : '女生位置'; card.appendChild(heading);
      // 头像预览：上传后立即在这里看到效果，避免只改了一串地址却不知道换没换成功。
      var avatarPreview = document.createElement('img');
      avatarPreview.className = 'location-avatar-preview';
      avatarPreview.alt = (owner === 'boy' ? '男生' : '女生') + '头像';
      avatarPreview.setAttribute('data-location-avatar', owner);
      var previewAvatar = isRecord(location[owner]) && String(location[owner].avatar || '').trim();
      avatarPreview.src = previewAvatar || (owner === 'boy' ? '/Style/img/avatar-boy.svg' : '/Style/img/avatar-girl.svg');
      card.appendChild(avatarPreview);
      // 面板显示名字、头像链接与位置；城市手填框、距离数值等不露出。
      // 注意：对方的所在地只能只读展示，绝不能写入数据模型（后端会逐字段校验权限）。
      if (!editable) {
        var shown = isRecord(location[owner]) ? location[owner] : {};
        var nameRow = document.createElement('p'); nameRow.className = 'field-hint location-person-name';
        nameRow.textContent = canonicalName;
        card.appendChild(nameRow);
        var readonlyPlace = document.createElement('p');
        readonlyPlace.className = 'field-hint location-current-place';
        readonlyPlace.setAttribute('data-location-summary', owner);
        readonlyPlace.textContent = locationSummaryText(shown);
        card.appendChild(readonlyPlace);
        editor.appendChild(card);
        return;
      }
      var person = isRecord(location[owner]) ? location[owner] : (location[owner] = {});
      if (!Array.isArray(person.coords) || person.coords.length !== 2) person.coords = [null, null];
      // city / label 仍需存在，供高德搜索结果回填；但不渲染成手填输入框。
      ['city', 'label', 'avatar'].forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(person, key)) person[key] = '';
      });
      var ownNameRow = document.createElement('p'); ownNameRow.className = 'field-hint location-person-name';
      ownNameRow.textContent = canonicalName;
      card.appendChild(ownNameRow);
      // 头像链接支持直接填地址，也支持从本地上传（上传卡沿用后台统一的按钮样式）。
      // 前台导航栏、地图标记和情侣卡片读的都是这个字段，改完刷新页面即可全部生效。
      addField(card, 'avatar', person.avatar, ['location', owner, 'avatar'], 1);
      var placePreview = document.createElement('p');
      placePreview.className = 'field-hint location-current-place';
      placePreview.setAttribute('data-location-summary', owner);
      placePreview.textContent = locationSummaryText(person);
      card.appendChild(placePreview);
      addField(card, 'coords', person.coords, ['location', owner, 'coords'], 1);
      editor.appendChild(card);
    });
    editor.addEventListener('input', refreshLocationSummaries);
    editor.addEventListener('change', refreshLocationSummaries);
  }
  // 首页头像状态：只保留一个「当前状态」编辑入口，其余状态按时间倒序进「历史状态」卡片，
  // 默认收起、每页 8 条，避免同一个人出现多条互相打架的状态（也顺带修掉「状态 ID 必须唯一」）。
  var STATUS_PAGE_SIZE = 8;
  var statusHistoryPage = 0;
  var statusHistoryOpen = false;
  var STATUS_ROLE_ALIAS = { male: 'boy', female: 'girl' };
  function statusRoleOf(value) {
    var role = String(value || '').trim();
    return STATUS_ROLE_ALIAS[role] || role;
  }
  function statusOwnerRole() {
    var role = statusRoleOf(state.role);
    return role === 'girl' ? 'girl' : 'boy';
  }
  function statusTimeValue(row) {
    var value = row && (row.updated_at || row.updatedAt || row.timestamp);
    if (typeof value === 'number' && value > 0) return value < 1e12 ? value * 1000 : value;
    var parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  function statusTimeValue(row) {
    var value = row && (row.updated_at || row.updatedAt || row.timestamp);
    if (typeof value === 'number' && value > 0) return value < 1e12 ? value * 1000 : value;
    var parsed = Date.parse(String(value || '').replace(' ', 'T'));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  function currentStatusIndex() {
    var list = Array.isArray(state.content.status) ? state.content.status : [];
    var owner = statusOwnerRole();
    var found = -1;
    list.forEach(function (item, index) {
      if (!isRecord(item) || statusRoleOf(item.role) !== owner) return;
      // 当前状态 = 同角色里 updated_at 最新的一条，必须和前台头像的选取规则一致。
      if (found < 0 || statusTimeValue(item) > statusTimeValue(list[found])) found = index;
    });
    return found;
  }
  function nextStatusId() {
    var list = Array.isArray(state.content.status) ? state.content.status : [];
    var max = 0;
    list.forEach(function (item) {
      var n = Number(item && item.id);
      if (Number.isFinite(n) && n > max) max = n;
    });
    return Math.max(Date.now(), max + 1);
  }
  /* 保存前把「这次被覆盖掉的旧状态」留档到历史里，这样每次修改都能回看到之前写过什么。 */
  function archivePreviousStatus() {
    var list = Array.isArray(state.content.status) ? state.content.status : [];
    var previous = state.original && Array.isArray(state.original.status) ? state.original.status : [];
    var owner = statusOwnerRole();
    var currentIndex = currentStatusIndex();
    var current = currentIndex >= 0 ? list[currentIndex] : null;
    if (!current) return;
    var before = null;
    previous.forEach(function (item) { if (isRecord(item) && statusRoleOf(item.role) === owner) before = item; });
    if (!before) return;
    var oldText = String(before.text || '').trim();
    if (!oldText) return;
    if (oldText === String(current.text || '').trim()) return;
    list.push({
      id: nextStatusId(),
      role: owner,
      text: oldText,
      updated_at: String(before.updated_at || before.updatedAt || '') || formatChinaTime(new Date())
    });
  }
  function renderStatusPanel(editor) {
    if (!Array.isArray(state.content.status)) state.content.status = [];
    var list = state.content.status;
    var index = currentStatusIndex();
    if (index < 0) {
      // 还没有本人状态时先放一条空状态，用户输入后才会被标记为脏并保存。
      list.push({ id: Date.now(), role: statusOwnerRole(), text: '', updated_at: formatChinaTime(new Date()) });
      index = list.length - 1;
    }
    var current = list[index];

    var card = document.createElement('section');
    card.className = 'status-current';
    var title = document.createElement('h2');
    title.className = 'status-current__title';
    title.textContent = '当前状态';
    card.appendChild(title);
    var tip = document.createElement('p');
    tip.className = 'field-hint';
    tip.textContent = '这里只编辑一条状态：保存后主页头像气泡会显示这句话，1 小时内显示「在线」，超过 1 小时显示「N 小时前」，超过 24 小时显示「N 天前」。留空即不再显示状态文字。';
    card.appendChild(tip);
    addField(card, 'text', current.text || '', ['status', index, 'text'], 0);
    var meta = document.createElement('p');
    meta.className = 'status-current__meta';
    meta.textContent = '发布者：' + (accountNames[statusRoleOf(current.role)] || statusRoleOf(current.role) || '') + ' · 保存时自动刷新更新时间';
    card.appendChild(meta);
    editor.appendChild(card);

    var historyRows = [];
    list.forEach(function (item, i) {
      if (i !== index && isRecord(item)) historyRows.push({ row: item, index: i });
    });
    historyRows.sort(function (a, b) { return statusTimeValue(b.row) - statusTimeValue(a.row); });

    var history = document.createElement('details');
    history.className = 'status-history';
    history.open = statusHistoryOpen;
    history.addEventListener('toggle', function () { statusHistoryOpen = history.open; });
    var summary = document.createElement('summary');
    summary.className = 'status-history__summary';
    var label = document.createElement('span');
    label.textContent = '历史状态';
    summary.appendChild(label);
    var count = document.createElement('span');
    count.className = 'count-pill';
    count.textContent = String(historyRows.length);
    summary.appendChild(count);
    var note = document.createElement('span');
    note.className = 'field-hint';
    note.textContent = '默认收起 · 每页 ' + STATUS_PAGE_SIZE + ' 条 · 最新的排在前面';
    summary.appendChild(note);
    history.appendChild(summary);
    var body = document.createElement('div');
    body.className = 'status-history__body';
    history.appendChild(body);
    var pager = document.createElement('div');
    pager.className = 'status-history__pager';
    editor.appendChild(history);

    function paintHistory() {
      body.replaceChildren();
      pager.replaceChildren();
      if (!historyRows.length) {
        var empty = document.createElement('div');
        empty.className = 'array-empty';
        var emptyTitle = document.createElement('strong');
        emptyTitle.textContent = '还没有历史状态';
        var emptyHint = document.createElement('span');
        emptyHint.textContent = '每次修改当前状态，上一条会自动进入历史记录。';
        empty.appendChild(emptyTitle);
        empty.appendChild(emptyHint);
        body.appendChild(empty);
        return;
      }
      var totalPages = Math.max(1, Math.ceil(historyRows.length / STATUS_PAGE_SIZE));
      if (statusHistoryPage > totalPages - 1) statusHistoryPage = totalPages - 1;
      if (statusHistoryPage < 0) statusHistoryPage = 0;
      if (totalPages > 1) {
        var prevTop = makeButton('« 上一页', 'button button-small button-outline', function () {
          statusHistoryPage = Math.max(0, statusHistoryPage - 1);
          paintHistory();
        }, '上一页历史状态');
        prevTop.disabled = statusHistoryPage <= 0;
        pager.appendChild(prevTop);
        var infoTop = document.createElement('span');
        infoTop.className = 'status-history__page';
        infoTop.textContent = '第 ' + (statusHistoryPage + 1) + ' / ' + totalPages + ' 页';
        pager.appendChild(infoTop);
        var nextTop = makeButton('下一页 »', 'button button-small button-outline', function () {
          statusHistoryPage = Math.min(totalPages - 1, statusHistoryPage + 1);
          paintHistory();
        }, '下一页历史状态');
        nextTop.disabled = statusHistoryPage >= totalPages - 1;
        pager.appendChild(nextTop);
      }
      historyRows.slice(statusHistoryPage * STATUS_PAGE_SIZE, (statusHistoryPage + 1) * STATUS_PAGE_SIZE).forEach(function (entry) {
        var row = entry.row;
        var item = document.createElement('div');
        item.className = 'status-history__item';
        var time = document.createElement('span');
        time.className = 'status-history__time';
        time.textContent = String(row.updated_at || row.updatedAt || '') || '时间未知';
        item.appendChild(time);
        var text = document.createElement('span');
        text.className = 'status-history__text';
        text.textContent = String(row.text || '').trim() || '（空状态）';
        item.appendChild(text);
        var owner = document.createElement('span');
        owner.className = 'status-history__owner';
        owner.textContent = accountNames[statusRoleOf(row.role)] || statusRoleOf(row.role) || '';
        item.appendChild(owner);
        var mine = statusRoleOf(row.role) === statusOwnerRole();
        var remove = makeButton('删除', 'button button-remove', async function () {
          if (!mine) return;
          if (!await window.LGModal.confirm('删除这条历史状态？')) return;
          list.splice(entry.index, 1);
          setDirty(true);
          renderSection('status');
        }, '删除历史状态');
        if (!mine) { remove.disabled = true; remove.title = '仅对应账号可删除此状态'; }
        item.appendChild(remove);
        body.appendChild(item);
      });
      body.insertBefore(pager, body.firstChild);
    }
    paintHistory();
  }


  // 纪念日：直接按前台首页的橙/蓝渐变卡片渲染，点击卡片展开编辑表单。
  function loveDayInfo(row) {
    var raw = String(row && row.date || '').trim();
    var match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(raw);
    if (!match) return { days: NaN, month: 0, day: 0, time: '' };
    var month = Number(match[2]);
    var day = Number(match[3]);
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

  function syncLoveDayCard(index, row, refs) {
    var ref = refs[index];
    if (!ref || !isRecord(row)) return;
    var info = loveDayInfo(row);
    var future = info.days > 0;
    ref.card.className = 'admin-loveday-card ' + (future ? 'is-future' : 'is-past') + ' is-active';
    ref.sup.textContent = future ? '还有' : '已经';
    ref.title.textContent = row.title || '未命名纪念日';
    ref.dateLine.textContent = (row.annual ? '目标日：' : '起始日：') + (row.date || '未设置');
    ref.count.innerHTML = (Number.isFinite(info.days) ? String(Math.abs(info.days)) : '—') + '<span class="admin-loveday-unit">天</span>';
    if (row.annual && info.month) ref.sub.textContent = '阳历 ' + info.month + '月' + info.day + '日';
    else if (info.time) ref.sub.textContent = info.time + ' 开始';
    else ref.sub.textContent = row.note || (future ? '未来' : '已度过');
  }

  function renderLoveDaysPanel(editor) {
    var list = state.content.loveDays;
    if (!Array.isArray(list)) list = state.content.loveDays = [];
    state.ui = state.ui || {};
    var ui = state.ui.loveDays || (state.ui.loveDays = { editing: -1 });
    if (ui.editing >= list.length) ui.editing = -1;

    var intro = document.createElement('div');
    intro.className = 'section-intro';
    intro.textContent = '下面就是首页「纪念日」卡片的真实样式，点击任意一张即可展开编辑；改完保存会同步到前台。';
    editor.appendChild(intro);

    var toolbar = document.createElement('div');
    toolbar.className = 'section-toolbar';
    var addButton = makeButton('＋ 添加纪念日', 'button button-small button-primary', function () {
      var maxId = 0;
      list.forEach(function (row) { if (row && Number(row.id) > maxId) maxId = Number(row.id); });
      var today = new Date();
      var stamp = today.getFullYear() + '-' + ('0' + (today.getMonth() + 1)).slice(-2) + '-' + ('0' + today.getDate()).slice(-2);
      list.push({ id: maxId + 1, title: '新的纪念日', date: stamp, desc: '', note: '', annual: false });
      ui.editing = list.length - 1;
      setDirty(true);
      renderSection('loveDays');
    });
    toolbar.appendChild(addButton);
    var hint = document.createElement('span');
    hint.className = 'array-empty-hint';
    hint.textContent = '共 ' + list.length + ' 个纪念日';
    toolbar.appendChild(hint);
    editor.appendChild(toolbar);

    var refs = {};
    var grid = document.createElement('div');
    grid.className = 'admin-loveday-grid';
    list.forEach(function (row, index) {
      if (!isRecord(row)) return;
      var info = loveDayInfo(row);
      var future = info.days > 0;
      var annual = row.annual === true || row.annual === 1 || row.annual === '1';
      var card = document.createElement('div');
      card.className = 'admin-loveday-card ' + (future ? 'is-future' : 'is-past') + (ui.editing === index ? ' is-active' : '');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('title', '点击编辑：' + (row.title || '纪念日'));
      card.addEventListener('click', function () {
        ui.editing = ui.editing === index ? -1 : index;
        renderSection('loveDays');
      });
      card.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); card.click(); }
      });

      var sup = document.createElement('div');
      sup.className = 'admin-loveday-sup';
      sup.textContent = future ? '还有' : '已经';
      card.appendChild(sup);

      var content = document.createElement('div');
      content.className = 'admin-loveday-content';
      var left = document.createElement('div');
      left.className = 'admin-loveday-left';
      var iconBox = document.createElement('div');
      iconBox.className = 'admin-loveday-icon';
      iconBox.innerHTML = annual
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4V6h-2v7.6l5 3 1-1.7-4-2.5z"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-4.4-9.3-8.1C.9 9.7 2.4 6 6 6c2.2 0 3.6 1.3 4.4 2.6h3.2C14.4 7.3 15.8 6 18 6c3.6 0 5.1 3.7 3.3 6.9C19 16.6 12 21 12 21z"/></svg>';
      left.appendChild(iconBox);

      var copy = document.createElement('div');
      copy.className = 'admin-loveday-copy';
      var title = document.createElement('div');
      title.className = 'admin-loveday-title';
      title.textContent = row.title || '未命名纪念日';
      copy.appendChild(title);
      var dateLine = document.createElement('div');
      dateLine.className = 'admin-loveday-date';
      dateLine.textContent = (annual ? '目标日：' : '起始日：') + (row.date || '未设置');
      copy.appendChild(dateLine);
      if (row.desc) {
        var descLine = document.createElement('div');
        descLine.className = 'admin-loveday-date';
        descLine.textContent = row.desc;
        copy.appendChild(descLine);
      }
      left.appendChild(copy);
      content.appendChild(left);

      var right = document.createElement('div');
      right.className = 'admin-loveday-right';
      var count = document.createElement('div');
      count.className = 'admin-loveday-count';
      count.innerHTML = (Number.isFinite(info.days) ? String(Math.abs(info.days)) : '—') + '<span class="admin-loveday-unit">天</span>';
      right.appendChild(count);
      var sub = document.createElement('div');
      sub.className = 'admin-loveday-sub';
      if (annual && info.month) sub.textContent = '阳历 ' + info.month + '月' + info.day + '日';
      else if (info.time) sub.textContent = info.time + ' 开始';
      else sub.textContent = row.note || (future ? '未来' : '已度过');
      right.appendChild(sub);
      content.appendChild(right);

      card.appendChild(content);
      grid.appendChild(card);
      refs[index] = { card: card, sup: sup, title: title, dateLine: dateLine, count: count, sub: sub };
    });
    editor.appendChild(grid);

    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'array-empty';
      empty.innerHTML = '<strong>还没有纪念日</strong><span>点上面的「＋ 添加纪念日」新建一个。</span>';
      editor.appendChild(empty);
    }

    if (ui.editing >= 0 && isRecord(list[ui.editing])) {
      var panel = document.createElement('div');
      panel.className = 'admin-loveday-editor';
      var head = document.createElement('div');
      head.className = 'admin-loveday-editor-head';
      var heading = document.createElement('h3');
      heading.textContent = '编辑：' + (list[ui.editing].title || '未命名纪念日');
      head.appendChild(heading);
      var closeButton = makeButton('收起', 'button button-small button-outline', function () {
        ui.editing = -1;
        renderSection('loveDays');
      });
      var removeButton = makeButton('删除', 'button button-small button-remove', function () {
        var target = list[ui.editing];
        var label = (target && target.title) || '未命名纪念日';
        var ask = window.LGModal && typeof window.LGModal.confirm === 'function'
          ? window.LGModal.confirm('确定删除「' + label + '」吗？')
          : Promise.resolve(window.confirm('确定删除这个纪念日吗？'));
        ask.then(function (yes) {
          if (!yes) return;
          list.splice(ui.editing, 1);
          ui.editing = -1;
          setDirty(true);
          renderSection('loveDays');
        });
      });
      head.appendChild(closeButton);
      head.appendChild(removeButton);
      panel.appendChild(head);
      addObjectFields(panel, list[ui.editing], ['loveDays', ui.editing], 1);
      panel.addEventListener('input', function () { syncLoveDayCard(ui.editing, list[ui.editing], refs); });
      panel.addEventListener('change', function () { syncLoveDayCard(ui.editing, list[ui.editing], refs); });
      editor.appendChild(panel);
    }
  }

  /* 重建编辑器时保持滚动位置，避免保存/局部重建后页面跳回顶部。 */
  var renderedSection = null;
  function renderSection(sectionKey) {
    var same = renderedSection === sectionKey;
    var y = same ? (window.scrollY || window.pageYOffset || 0) : 0;
    renderedSection = sectionKey;
    renderSectionBody(sectionKey);
    if (same && y > 0 && Math.abs((window.scrollY || 0) - y) > 1) window.scrollTo(0, y);
  }
  function renderSectionBody(sectionKey) {
    if (sectionKey === 'events' && Array.isArray(state.content.events)) {
      state.content.events = state.content.events.map(function (item) {
        if (!isRecord(item)) return item;
        var event = Object.assign({ city: '', location: '', coords: [null, null] }, item);
        delete event.icon;
        return event;
      });
    }
    if (sectionKey === 'articles' && Array.isArray(state.content.articles)) {
      // 作者统一成站点昵称（Boy/Girl 角色名归一），打开栏目时即可在保存后落库。
      normalizeArticleAuthors(state.content.articles);
    }
    if (sectionKey === 'status' && Array.isArray(state.content.status)) {
      state.content.status = state.content.status.map(function (item) {
        if (!isRecord(item)) return item;
        var status = Object.assign({}, item);
        delete status.emoji;
        return status;
      });
    }
    var entry = sections.filter(function (s) { return s[0] === sectionKey; })[0];
    var editor = $('editor');
    editor.replaceChildren();
    if (!entry) { $('emptyState').hidden = false; return; }
    $('emptyState').hidden = true;
    $('breadcrumbSection').textContent = entry[1];
    $('sectionTitle').textContent = entry[1];
    $('sectionDescription').textContent = entry[2];
    if (sectionKey === 'messages') {
      // 留言的真实数据在 Messages Durable Object 里，下方静态列表恒为空，
      // 会让人误以为「上面有留言、下面 0 条」。这里只渲染实时留言面板。
      editor.appendChild(buildLiveMessagesPanel());
      return;
    }
    var value = state.content[sectionKey];
    if (sectionKey === 'status') {
      // 状态拆成「当前状态」+「历史状态」两张卡片，不再用通用数组编辑。
      renderStatusPanel(editor);
      return;
    }
    if (sectionKey === 'loveDays' && Array.isArray(value)) {
      // 纪念日改用与前台一致的卡片视图，点击卡片展开编辑。
      renderLoveDaysPanel(editor);
      return;
    }
    if (sectionKey === 'location' && isRecord(value)) {
      renderLocationPanel(editor, value);
    } else if (isRecord(value)) {
      var intro = document.createElement('div'); intro.className = 'section-intro';
      intro.textContent = '请编辑下方字段。所有更改会一并保存到共享文档：优先写入 Cloudflare 实时内容，再尽力同步 GitHub 备份。'; editor.appendChild(intro);
      addObjectFields(editor, value, [sectionKey], 0);
    } else if (Array.isArray(value)) {
      var managedSections = { moments: 1, events: 1, timeline: 1, articles: 1, messages: 1, loveDays: 1 };
      if (sectionKey === 'albums' && window.LGAlbumManager) {
        var photoToolbar = document.createElement('div'); photoToolbar.className = 'section-toolbar';
        var fixButton = makeButton('修正照片归属', 'button button-small button-outline', function () {
          var count = fixPhotoAlbumCodes();
          showMessage($('editorMessage'), '已修正 ' + count + ' 张照片的相册归属。', 'success');
        });
        fixButton.title = '把 photos 数组中的相册编号统一为当前相册规范编号';
        photoToolbar.appendChild(fixButton);
        editor.appendChild(photoToolbar);
        window.LGAlbumManager.mount(editor, {
          albums: Array.isArray(state.content.albums) ? state.content.albums : [],
          photos: Array.isArray(state.content.photos) ? state.content.photos : [],
          setDirty: setDirty,
          render: function () { renderSection('albums'); },
          displayKey: displayKey,
          makeButton: makeButton,
          canonicalAlbumCode: canonicalAlbumCode
        });
        return;
      } else if (managedSections[sectionKey] && window.LGManageList) {
        window.LGManageList.mount(editor, {
          key: sectionKey,
          title: entry[1],
          items: value,
          path: [sectionKey],
          rowDefaults: rowDefaults[sectionKey],
          state: state,
          render: function () { renderSection(sectionKey); },
          setDirty: setDirty,
          makeButton: makeButton,
          addObjectFields: addObjectFields,
          displayKey: displayKey,
          isRecord: isRecord,
          isOtherOwner: isOtherOwner,
          accountNames: accountNames,
          authorNames: authorNames,
          // 时间轴新建时自动补发布时间与天气，其余栏目沿用通用默认值。
          onCreateItem: sectionKey === 'timeline' ? onCreateTimelineItem : sectionKey === 'articles' ? onCreateArticleItem : null,
          // 文章作者不在表单里填写：新建时按登录身份取站点设置的男女昵称。
          resolveArticleAuthor: siteAuthorName,
          // 文章列表与编辑面板都显示作者，方便区分文章归属哪个账号。
          showAuthor: sectionKey === 'articles',
          // 留言只能来自前台访客，后台不允许凭空新建条目。
          allowCreate: sectionKey !== 'messages',
          emptyText: sectionKey === 'messages' ? '还没有访客留言。' : ''
        });
        return;
      }
      addArrayEditor(editor, sectionKey, value, [sectionKey]);
    } else if (isScalar(value)) {
      var single = document.createElement('div'); single.className = 'single-value';
      addField(single, 'Value', value, [sectionKey], 0); editor.appendChild(single);
    } else {
      var missing = document.createElement('div'); missing.className = 'empty-state compact';
      var h = document.createElement('h2'); h.textContent = '文档中还没有这个栏目';
      var p = document.createElement('p'); p.textContent = '创建设置对象或条目列表以开始编辑。';
      var buttons = document.createElement('div'); buttons.className = 'create-actions';
      var expectedRoot = rootDefaults[sectionKey];
      if (Array.isArray(expectedRoot)) {
        buttons.appendChild(makeButton('创建条目列表', 'button button-outline', function () { state.content[sectionKey] = JSON.parse(JSON.stringify(expectedRoot)); setDirty(true); renderSection(sectionKey); }));
      } else if (isRecord(expectedRoot)) {
        buttons.appendChild(makeButton('创建设置对象', 'button button-outline', function () { state.content[sectionKey] = JSON.parse(JSON.stringify(expectedRoot)); setDirty(true); renderSection(sectionKey); }));
      } else {
        var invalid = document.createElement('p'); invalid.textContent = '此栏目没有可用的结构模板，无法创建。'; buttons.appendChild(invalid);
      }
      missing.appendChild(h); missing.appendChild(p); missing.appendChild(buttons); editor.appendChild(missing);
    }
    updatePreview();
  }
  function renderNav() {
    var nav = $('sectionNav'); nav.replaceChildren();
    function makeNavButton(entry) {
      var button = document.createElement('button'); button.type = 'button';
      button.className = 'nav-item' + (state.active === entry[0] ? ' active' : '');
      button.title = entry[2];
      button.dataset.section = entry[0];
      var icon = document.createElement('span'); icon.className = 'nav-icon'; icon.textContent = entry[3];
      var title = document.createElement('span'); title.className = 'nav-label'; title.textContent = entry[1];
      var status = document.createElement('span'); status.className = 'nav-status';
      if (state.content && !Object.prototype.hasOwnProperty.call(state.content, entry[0])) status.textContent = '·';
      button.appendChild(icon); button.appendChild(title); button.appendChild(status);
      button.addEventListener('click', async function () {
        if (state.dirty && !await window.LGModal.confirm('有未保存的更改，切换栏目并继续编辑吗？')) return;
        state.active = entry[0]; renderNav(); renderSection(entry[0]); showMessage($('editorMessage'), '', '');
        closeMobileNav();
      });
      return button;
    }
    var grouped = {};
    navGroups.forEach(function (group) { group[1].forEach(function (key) { grouped[key] = group[0]; }); });
    var groupTitles = navGroups.map(function (group) { return group[0]; });
    var byTitle = {};
    sections.forEach(function (entry) {
      var title = grouped[entry[0]] || '其他';
      (byTitle[title] || (byTitle[title] = [])).push(entry);
    });
    groupTitles.push('其他');
    groupTitles.forEach(function (title) {
      var entries = byTitle[title] || [];
      if (!entries.length) return;
      var group = document.createElement('details'); group.className = 'nav-group'; group.open = true;
      var summary = document.createElement('summary'); summary.className = 'nav-group-title'; summary.textContent = title;
      var groupCount = document.createElement('span'); groupCount.className = 'count-pill'; groupCount.textContent = String(entries.length);
      summary.appendChild(groupCount); group.appendChild(summary);
      entries.forEach(function (entry) { group.appendChild(makeNavButton(entry)); });
      nav.appendChild(group);
    });
  }
  // 这些顶层键由别的栏目承担，不能作为「其他网站内容」单独露出：
  // milestones 只是 loveDays 的镜像（服务端 syncAdminAnniversaries 由 loveDays 生成），不在后台单独露出。
  // commentSettings 由右上角「设置」弹窗维护（评论审核 / 评论通知 / 留言审核），侧栏不再单独露出。
  var HIDDEN_ROOT_KEYS = { milestones: 1, moments: 1, commentSettings: 1 };
  function showWorkspace(data) {
    viewEpoch += 1;
    hideLoading();
    state.content = data.content && typeof data.content === 'object' ? data.content : {};
    // D1 里 site 板块可能还是空对象，先在草稿里补齐常用项，避免「网站设置」空白。
    if (state.content && isRecord(state.content.site)) {
      var siteDefaults = { boy: 'Boy', girl: 'Girl', title: 'LOVE NEST', logo: '陪伴是最长情的告白~',
        writing: 'Like Girl', startTime: '2026-01-01T09:00:00+08:00', siteStartTime: '2026-01-01' };
      Object.keys(siteDefaults).forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(state.content.site, key)) state.content.site[key] = siteDefaults[key];
      });
    }
    // 评论设置是对象板块：D1 迁移后可能是空对象，面板会看起来「全空」，这里补齐默认开关。
    if (!isRecord(state.content.commentSettings)) state.content.commentSettings = {};
    var commentDefaults = { enableComments: true, requireModeration: false, notification: false };
    Object.keys(commentDefaults).forEach(function (key) {
      if (state.content.commentSettings[key] === undefined) state.content.commentSettings[key] = commentDefaults[key];
    });
    Object.keys(state.content).forEach(function (key) {
      if (key === 'photos') return;
      if (HIDDEN_ROOT_KEYS[key]) return;
      if (knownSections.indexOf(key) < 0) { knownSections.push(key); sections.push([key, displayKey(key), '其他网站内容', '＋']); }
    });
    state.original = JSON.parse(JSON.stringify(state.content));
    state.sha = data.sha || null;
    state.role = data.role || state.role || 'admin';
    $('loginView').hidden = true;
    clearTurnstile();
    $('editorView').hidden = false;
    $('roleBadge').hidden = false; $('roleBadge').textContent = Object.prototype.hasOwnProperty.call(accountNames, state.role) ? accountNames[state.role] : '管理员';
    $('logoutButton').hidden = false;
    $('settingsButton').hidden = false;
    $('mobileNavToggle').hidden = false;
    $('sectionCount').textContent = String(sections.length);
    $('shaLabel').textContent = state.sha ? '版本 ' + state.sha.slice(0, 10) : '';
    $('documentStatus').innerHTML = '<span class="status-dot"></span> 文档已加载';
    state.active = sections[0][0]; setDirty(false);
    var draft = readDraft();
    if (draft && draft.content && typeof draft.content === 'object' && (!draft.sha || draft.sha === state.sha)) {
      state.content = draft.content;
      if (draft.active) state.active = draft.active;
      setDirty(true);
      showMessage($('editorMessage'), '已恢复上次未保存的草稿，请确认后保存。', 'info');
    }
    renderNav(); renderSection(state.active);
  }
  function showLoading(text) {
    var overlay = $('loadingOverlay');
    if (!overlay) return;
    var label = overlay.querySelector('.loading-text');
    if (label && text) label.textContent = text;
    overlay.hidden = false;
  }
  function hideLoading() {
    var overlay = $('loadingOverlay');
    if (overlay) overlay.hidden = true;
  }
  function setMobileNav(open) {
    var toggle = $('mobileNavToggle');
    // 移动端栏目面板改为 fixed 吸在顶栏下方；把当前顶栏高度写进 CSS 变量，
    // 页面滚到底部时展开也不会跑到文档顶部。
    var topbar = document.querySelector('.topbar');
    if (topbar) document.documentElement.style.setProperty('--lg-admin-topbar-h', Math.ceil(topbar.getBoundingClientRect().height) + 'px');
    $('editorView').classList.toggle('nav-open', !!open);
    if (toggle) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? '收起栏目' : '展开栏目');
    }
  }
  function closeMobileNav() { setMobileNav(false); }
  function loadContent() {
    var epoch = viewEpoch;
    showLoading('正在加载共享文档…');
    $('documentStatus').innerHTML = '<span class="spinner"></span> 正在加载共享文档…';
    return request('/api/admin/overview', { method: 'GET' }).then(function (data) {
      if (epoch !== viewEpoch) return data;
      state.live = data.live || {};
      showWorkspace(data);
      loadModeration();
      return data;
    }).catch(function (error) { if (epoch === viewEpoch) hideLoading(); throw error; });
  }
  function formatChinaMessageTime(value) {
    if (value === null || value === undefined || value === '') return '';
    var raw = typeof value === 'string' ? value.trim() : value;
    var ms;
    if (typeof raw === 'number' || /^-?\d+(?:\.\d+)?$/.test(raw)) {
      ms = Number(raw);
      if (!Number.isFinite(ms)) return '';
      if (Math.abs(ms) < 1e11) ms *= 1000;
    } else {
      ms = Date.parse(raw);
      if (!Number.isFinite(ms)) return '';
    }
    return new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'}).format(new Date(ms));
  }

  function renderModeration(data) {
    var checkbox = $('moderationEnabled');
    if (!checkbox) return;
    checkbox.checked = !!(data && data.moderationEnabled);
    var queue = $('moderationQueue');
    queue.replaceChildren();
    var items = (data && data.items) || [];
    var heading = document.createElement('p'); heading.className = 'captcha-hint'; heading.textContent = '共 ' + items.length + ' 条留言'; queue.appendChild(heading);
    if (!items.length) { var empty = document.createElement('p'); empty.className = 'captcha-hint'; empty.textContent = '暂无留言。'; queue.appendChild(empty); return; }
    var hidden = new Set((data.hiddenIds || []).map(String));
    items.forEach(function (item) {
      var card = document.createElement('div'); card.className = 'moderation-item';
      var meta = document.createElement('div'); meta.className = 'moderation-meta';
      meta.textContent = [item.name || '匿名', item.city, item.pending ? '待审核' : '已发布', hidden.has(String(item.id)) ? '已隐藏' : '', formatChinaMessageTime(item.created_at || item.timestamp)].filter(Boolean).join(' · ');
      var body = document.createElement('p'); body.className = 'moderation-body';
      if (window.LGEmoji) body.appendChild(window.LGEmoji.render(item.text || ''));
      else body.textContent = item.text || '';
      var actions = document.createElement('div'); actions.className = 'moderation-actions';
      if (item.pending) {
        actions.appendChild(makeButton('通过', 'button button-small button-primary', function () { reviewMessage(item.id, 'approve'); }));
        actions.appendChild(makeButton('拒绝', 'button button-small button-outline', function () { reviewMessage(item.id, 'reject'); }));
      } else {
        actions.appendChild(makeButton('删除', 'button button-small button-outline', function () { messageAction(item.id, 'delete'); }));
        actions.appendChild(makeButton(hidden.has(String(item.id)) ? '取消隐藏' : '隐藏', 'button button-small button-outline', function () { messageAction(item.id, hidden.has(String(item.id)) ? 'unhide' : 'hide'); }));
      }
      card.appendChild(meta); card.appendChild(body); card.appendChild(actions); queue.appendChild(card);
    });
  }
  function moderationLoading(text) {
    $('moderationMessage').innerHTML = '<span class="spinner" aria-hidden="true"></span> ' + text;
    $('moderationMessage').className = 'message';
  }
  var messageActionNotice = '';
  var messageActionNoticeTimer = null;
  function showMessageActionNotice(text, kind) {
    messageActionNotice = text && kind ? text : '';
    var notice = $('moderationMessage');
    if (notice && messageActionNotice) showMessage(notice, messageActionNotice, kind);
    if (messageActionNoticeTimer) clearTimeout(messageActionNoticeTimer);
    if (!messageActionNotice) return;
    messageActionNoticeTimer = setTimeout(function () {
      messageActionNotice = '';
      messageActionNoticeTimer = null;
      var el = $('moderationMessage');
      if (el) showMessage(el, '', '');
    }, 8000);
  }
  // 操作留言后重新拉取 overview 拿最新 live 状态：实时留言面板读的是
  // state.live 快照，只调 loadModeration() 不会更新它，界面就会停留在旧状态。
  function reloadOverviewLive() {
    var requestId = ++overviewLiveRequestId;
    var epoch = viewEpoch;
    return request('/api/admin/overview', { method: 'GET' }).then(function (data) {
      if (requestId === overviewLiveRequestId && epoch === viewEpoch) state.live = data.live || state.live;
      return data;
    });
  }
  function messageAction(id, action) {
    var epoch = viewEpoch;
    moderationLoading('正在处理…');
    request('/api/admin/messages/' + action, { method: 'POST', body: JSON.stringify({ id: id }) }).then(function () {
      if (epoch !== viewEpoch) return;
      // loadModeration() 会清空提示区，所以成功提示放在刷新完成之后。
      return reloadOverviewLive().then(loadModeration).then(function () {
        if (epoch !== viewEpoch) return;
        showMessageActionNotice(action === 'delete' ? '留言已删除。' : action === 'hide' ? '留言已隐藏。' : '留言已取消隐藏。', 'success');
      });
    }).catch(function (error) {
      if (epoch !== viewEpoch) return;
      var detail = error && error.message ? '：' + String(error.message).slice(0, 120) : '';
      showMessageActionNotice('处理失败，请重试。' + detail, 'error');
    });
  }
  function loadModeration() {
    if (!$('moderationEnabled')) return;
    var requestId = ++moderationRequestId;
    var epoch = viewEpoch;
    function isCurrent() { return requestId === moderationRequestId && epoch === viewEpoch; }
    moderationLoading('正在加载留言…');
    if ($('moderationRefresh')) $('moderationRefresh').disabled = true;
    return request('/api/admin/messages/config', { method: 'GET' }).then(function (config) {
      if (!isCurrent()) return null;
      $('moderationEnabled').checked = !!config.enabled;
      return Promise.all([request('/api/admin/messages/pending', { method: 'GET' }), request('/api/admin/messages/all', { method: 'GET' })]);
    }).then(function (results) {
      // 连续点刷新/审核时只接受最后一次请求的数据，旧响应不能覆盖新队列。
      if (!results || !isCurrent()) return;
      var data = results[1]; data.moderationEnabled = $('moderationEnabled').checked;
      data.items = (data.items || []).map(function (item) { var pending = (results[0].items || []).some(function (row) { return String(row.id) === String(item.id); }); return Object.assign({}, item, { pending: pending }); });
      data.hiddenIds = data.hiddenIds || [];
      var known = new Set(data.items.map(function (item) { return String(item.id); }));
      (state.live && state.live.messages || []).forEach(function (item) { if (!known.has(String(item.id))) { data.items.push(item); if (item.hidden && !data.hiddenIds.includes(String(item.id))) data.hiddenIds.push(String(item.id)); } });
      renderModeration(data);
      if (window.LGEmoji) window.LGEmoji.ready(function () { renderModeration(data); });
      showMessage($('moderationMessage'), '', '');
    }).catch(function (error) {
      if (!isCurrent()) return;
      var status = error && error.status ? '（HTTP ' + error.status + '）' : '';
      var detail = error && error.message ? String(error.message).slice(0, 120) : '';
      showMessage($('moderationMessage'), (error.status === 503 ? '留言服务暂不可用' : '读取留言数据失败') + status + (detail ? '：' + detail : '。'), 'error');
    }).then(function () {
      if (!isCurrent()) return;
      if ($('moderationRefresh')) $('moderationRefresh').disabled = false;
      fillLiveMessages();
    });
  }
  function reviewMessage(id, action) {
    var epoch = viewEpoch;
    moderationLoading('正在处理…');
    request('/api/admin/messages/review', { method: 'POST', body: JSON.stringify({ id: id, action: action }) }).then(function () {
      if (epoch !== viewEpoch) return;
      reloadOverviewLive().then(loadModeration).then(function () {
        if (epoch !== viewEpoch) return;
        showMessageActionNotice(action === 'approve' ? '留言已公开。' : '留言已拒绝并删除。', 'success');
      });
    }).catch(function (error) {
      if (epoch !== viewEpoch) return;
      var detail = error && error.message ? '：' + String(error.message).slice(0, 120) : '';
      showMessageActionNotice('处理失败，请重试。' + detail, 'error');
    });
  }
  if ($('moderationSave')) $('moderationSave').addEventListener('click', function () {
    var button = $('moderationSave');
    if (button.disabled) return;
    button.disabled = true;
    button.innerHTML = '<span class="spinner" aria-hidden="true"></span> 正在保存…';
    moderationLoading('正在保存审核设置…');
    request('/api/admin/messages/config', { method: 'PUT', body: JSON.stringify({ enabled: $('moderationEnabled').checked }) }).then(function (config) {
      if (!config || config.ok !== true || typeof config.enabled !== 'boolean') {
        var invalid = new Error('审核设置保存后校验失败');
        invalid.data = { error: '审核设置保存后校验失败', detail: '服务没有返回已保存的审核状态' };
        throw invalid;
      }
      // 和留言操作一样：提示必须放在 loadModeration() 之后，否则会被其清空。
      return loadModeration().then(function () {
        showMessageActionNotice(config.enabled ? '留言审核已开启。' : '留言审核已关闭，新留言将立即公开。', 'success');
      });
    }).catch(function (error) { showMessageActionNotice('保存失败。' + describeError(error), 'error'); }).then(function () { button.disabled = false; button.textContent = '保存设置'; });
  });
  if ($('moderationRefresh')) $('moderationRefresh').addEventListener('click', loadModeration);
  var turnstileToken = null;
  var turnstileWidget = null;
  var turnstileRequestId = 0;
  var turnstileRequired = true;
  var loginPending = false;
  function syncLoginControls() {
    $('loginSubmit').disabled = loginPending || (turnstileRequired && !turnstileToken);
    $('passwordInput').disabled = loginPending;
    $('roleSelect').disabled = loginPending;
    Array.prototype.forEach.call(document.querySelectorAll('.role-choice'), function (button) { button.disabled = loginPending; });
  }
  function clearTurnstile() {
    turnstileRequestId++;
    turnstileToken = null;
    turnstileRequired = true;
    if (turnstileWidget !== null && window.turnstile && typeof window.turnstile.remove === 'function') {
      try { window.turnstile.remove(turnstileWidget); } catch (_) { /* widget already disposed */ }
    }
    turnstileWidget = null;
    $('captchaStatus').textContent = '';
    syncLoginControls();
  }
  function waitForTurnstile() {
    return new Promise(function (resolve, reject) {
      var attempts = 0;
      (function check() {
        if (window.turnstile && typeof window.turnstile.render === 'function') return resolve(window.turnstile);
        if (++attempts >= 150) return reject(new Error('Turnstile unavailable'));
        setTimeout(check, 100);
      })();
    });
  }
  function refreshTurnstile() {
    if (loginPending || $('loginView').hidden) return;
    clearTurnstile();
    var requestId = turnstileRequestId;
    $('captchaStatus').textContent = '正在加载安全验证…';
    syncLoginControls();
    request('/api/admin/captcha', { method: 'GET', cache: 'no-store' }).then(function (data) {
      if (requestId !== turnstileRequestId) return;
      if (data && data.provider === 'none' && !data.siteKey) {
        turnstileRequired = false;
        turnstileToken = null;
        $('captchaStatus').textContent = '未启用 Turnstile，使用账号密码登录。';
        return;
      }
      if (!data || typeof data.siteKey !== 'string' || !data.siteKey) throw new Error('Turnstile unavailable');
      return waitForTurnstile().then(function (api) {
        if (requestId !== turnstileRequestId) return;
        turnstileWidget = api.render('#turnstileWidget', {
          sitekey: data.siteKey,
          action: data.action || 'admin_login',
          theme: 'light',
          size: 'flexible',
          language: 'zh-cn',
          appearance: 'always',
          callback: function (token) {
            if (requestId !== turnstileRequestId) return;
            turnstileToken = typeof token === 'string' ? token : '';
            $('captchaStatus').textContent = turnstileToken ? '安全验证已完成。' : '请完成上方安全验证。';
            syncLoginControls();
          },
          'expired-callback': function () {
            if (requestId !== turnstileRequestId) return;
            turnstileToken = null;
            $('captchaStatus').textContent = '安全验证已过期，请重新完成验证。';
            syncLoginControls();
          },
          'timeout-callback': function () {
            if (requestId !== turnstileRequestId) return;
            turnstileToken = null;
            $('captchaStatus').textContent = '安全验证超时，请重新完成验证。';
            syncLoginControls();
          },
          'error-callback': function () {
            if (requestId !== turnstileRequestId) return;
            turnstileToken = null;
            $('captchaStatus').textContent = '安全验证出错，请稍后重试。';
            syncLoginControls();
          }
        });
        if (turnstileWidget === undefined || turnstileWidget === null) throw new Error('Turnstile unavailable');
        $('captchaStatus').textContent = '请完成上方安全验证。';
      });
    }).catch(function (error) {
      if (requestId !== turnstileRequestId) return;
      turnstileWidget = null;
      $('captchaStatus').textContent = error && error.status === 503 ? '人机验证服务未配置，请联系管理员。' : '无法加载安全验证，请检查网络后刷新重试。';
    }).then(function () {
      if (requestId !== turnstileRequestId) return;
      syncLoginControls();
    });
  }
  function showLogin(message) {
    viewEpoch += 1;
    hideLoading();
    $('loginView').hidden = false;
    $('roleBadge').hidden = true;
    $('logoutButton').hidden = true;
    $('settingsButton').hidden = true;
    $('mobileNavToggle').hidden = true;
    showMessage($('loginMessage'), message, message ? 'error' : '');
    refreshTurnstile();
  }
  function onLogin(event) {
    event.preventDefault();
    if (loginPending || (turnstileRequired && !turnstileToken) || $('loginView').hidden) return;
    var body = JSON.stringify({ role: $('roleSelect').value, password: $('passwordInput').value, turnstileToken: turnstileToken });
    loginPending = true;
    turnstileToken = null;
    if (turnstileWidget !== null && window.turnstile && typeof window.turnstile.reset === 'function') {
      try { window.turnstile.reset(turnstileWidget); } catch (_) { /* widget already disposed */ }
    }
    syncLoginControls();
    $('loginSubmitLabel').textContent = '正在登录…';
    showLoading('正在登录…');
    showMessage($('loginMessage'), '', '');
    request('/api/admin/login', { method: 'POST', body: body })
      .then(function (data) {
        $('passwordInput').value = '';
        state.role = data.role;
        return loadContent().catch(function (error) { showMessage($('loginMessage'), '无法加载文档。' + describeError(error), 'error'); });
      })
      .catch(function (error) { showMessage($('loginMessage'), describeError(error), 'error'); })
      .then(function () {
        loginPending = false;
        $('loginSubmitLabel').textContent = '登录';
        if (!$('loginView').hidden) { hideLoading(); refreshTurnstile(); }
        else syncLoginControls();
      });
  }
  function discardDraft() {
    if (!state.original) return;
    state.content = JSON.parse(JSON.stringify(state.original)); setDirty(false); clearDraft(); renderNav(); renderSection(state.active);
    showMessage($('editorMessage'), '已放弃草稿。', 'success');
  }
  /* 拍摄日期允许留空，留空时按「默认今天」落库，避免前台显示空白日期。 */
  function fillBlankPhotoDates(content) {
    if (!content || !Array.isArray(content.photos)) return content;
    var today = adminSearchDate.localDateString(new Date());
    content.photos.forEach(function (photo) {
      if (!photo || typeof photo !== 'object') return;
      if (!String(photo.photo_date || '').trim()) photo.photo_date = today;
    });
    return content;
  }
  /* 服务端校验要求 15 个顶层板块齐全、类型正确；坐标全空用 null 表示「未设置」，
     否则 [null,null] 会被当成非法坐标，报 Invalid content schema。 */
  function normalizeContentForSave(content) {
    if (!content || typeof content !== 'object') return;
    var roots = ['site', 'location', 'status', 'moments', 'albums', 'photos', 'messages', 'events', 'milestones',
      'commentSettings', 'timeline', 'articles', 'loveDays'];
    roots.forEach(function (key) {
      if (isRecord(content[key])) return;
      if (Array.isArray(content[key]) || ['status', 'moments', 'albums', 'photos', 'messages', 'events', 'milestones', 'timeline', 'articles', 'loveDays'].indexOf(key) >= 0) {
        if (!Array.isArray(content[key])) content[key] = [];
      } else content[key] = {};
    });
    Object.keys(content).forEach(function (key) { if (roots.indexOf(key) < 0) delete content[key]; });
    // 头像不再作为「网站设置」字段：只由「位置」里各自上传的头像决定，缺省用本地图片。
    ['maleAvatar', 'femaleAvatar', 'boyAvatar', 'girlAvatar'].forEach(function (key) { delete content.site[key]; });
    // 行内残留的 undefined 会被服务端判定为非法值；保存前统一剔除。
    ['loveDays', 'milestones', 'events', 'timeline'].forEach(function (key) {
      (Array.isArray(content[key]) ? content[key] : []).forEach(function (row) {
        if (!isRecord(row)) return;
        Object.keys(row).forEach(function (field) { if (row[field] === undefined) delete row[field]; });
        if (key === 'loveDays' && row.done === undefined) row.done = true;
      });
    });
    ['boy', 'girl'].forEach(function (owner) {
      var place = content.location[owner];
      if (isRecord(place) && Array.isArray(place.coords) && place.coords.length === 2
          && place.coords.every(function (v) { return v === null || v === undefined || v === ''; })) {
        place.coords = null;
      }
    });
  }
  function save() {
    if (!state.dirty || state.pending) return;
    var invalidStatusTime = document.querySelector('[data-status-updated-at="true"]:invalid');
    if (invalidStatusTime) { invalidStatusTime.reportValidity(); invalidStatusTime.focus(); return; }
    fillBlankPhotoDates(state.content);
    normalizeContentForSave(state.content);
    archivePreviousStatus();
    setPending(true); showMessage($('editorMessage'), '', '');
    var prepareVideos = (window.LGMediaCompression && typeof window.LGMediaCompression.enrichTimelineVideos === 'function')
      ? window.LGMediaCompression.enrichTimelineVideos(state.content)
      : Promise.resolve(0);
    showMessage($('editorMessage'), '正在自动获取视频封面与时长…', '');
    prepareVideos.catch(function () { return 0; }).then(function () {
      return request('/api/admin/content', { method: 'PUT', body: JSON.stringify({ content: state.content, sha: state.sha }) });
    })
      .then(function (data) {
        if (data.content && typeof data.content === 'object') state.content = data.content;
        state.sha = data.sha || state.sha;
        state.original = JSON.parse(JSON.stringify(state.content));
        renderNav(); renderSection(state.active);
        $('shaLabel').textContent = state.sha ? '版本 ' + state.sha.slice(0, 10) : '';
        $('documentStatus').innerHTML = '<span class="status-dot"></span> 已保存到 D1 实时内容' + (data.githubSynced ? '，GitHub 已同步' : '，GitHub 同步待处理');
        setDirty(false);
        clearDraft();
        var commit = data.commitSha ? ' (' + data.commitSha.slice(0, 10) + ')' : '';
        showMessage($('editorMessage'), '内容已保存到 D1，公开 API 将立即读取；' + (data.githubSynced ? 'GitHub 已同步' : 'GitHub 同步未确认，静态页面资源仍由 Workers Builds 更新') + commit + '。', 'success');
      })
      .catch(function (error) {
        if (error.status === 409) {
          $('conflictCopy').textContent = '你编辑期间，有人保存了新版本。本地草稿已保留，未被修改。';
          if (typeof $('conflictDialog').showModal === 'function') $('conflictDialog').showModal();
          else showMessage($('editorMessage'), '保存冲突：本地草稿已保留。可以继续编辑，或重新加载最新版本。', 'error');
        } else if (error.status === 401) {
          showMessage($('editorMessage'), '登录已过期。本地草稿已保留，请重新登录后保存。', 'error');
          if ($('loginView').hidden) showLogin('登录已过期，请重新登录。');
        } else showMessage($('editorMessage'), describeError(error) + (error.data && error.data.error ? '（' + error.data.error + '）' : '') + ' 本地草稿仍保留在当前页面，请勿刷新。', 'error');
      })
      .then(function () { setPending(false); });
  }
  function logout() {
    viewEpoch += 1;
    request('/api/admin/logout', { method: 'POST', body: '{}' }).catch(function () {}).then(function () {
      state.content = null; state.original = null; state.sha = null; state.active = null; setDirty(false); clearDraft();
      $('editorView').hidden = true;
      $('settingsButton').hidden = true;
      $('mobileNavToggle').hidden = true;
      closeMobileNav();
      showLogin();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('.role-choice'), function (button) {
    button.addEventListener('click', function () {
      $('roleSelect').value = button.dataset.role;
      Array.prototype.forEach.call(document.querySelectorAll('.role-choice'), function (choice) { choice.classList.toggle('selected', choice === button); });
    });
  });
  $('loginForm').addEventListener('submit', onLogin);
  /* 未保存草稿自动存到 sessionStorage：既能防止误关丢失，也不必再弹浏览器原生的
   * 「系统可能不会保存您所做的更改」确认框（该框无法定制样式）。 */
  var DRAFT_KEY = 'lg_admin_draft';
  function persistDraft() {
    try {
      // 只在有未保存更改时写入；清理由 clearDraft() 显式执行，避免登录加载时误删草稿。
      if (!state.dirty || !state.content) return;
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ sha: state.sha, active: state.active, content: state.content }));
    } catch (_) { /* 隐私模式等场景忽略 */ }
  }
  function readDraft() {
    try {
      var raw = window.sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && parsed.content ? parsed : null;
    } catch (_) { return null; }
  }
  function clearDraft() { try { window.sessionStorage.removeItem(DRAFT_KEY); } catch (_) {} }
  window.addEventListener('pagehide', persistDraft);
  function confirmLeave(message) {
    if (!state.dirty) return Promise.resolve(true);
    if (window.LGModal && typeof window.LGModal.confirm === 'function') {
      return window.LGModal.confirm({ title: '还有未保存的更改', description: message || '离开后这些修改会丢失，是否继续？', confirmText: '仍然离开', cancelText: '留在此页' });
    }
    return Promise.resolve(true);
  }
  $('adminBackButton').addEventListener('click', function () {
    confirmLeave('返回上一页后，这些修改会保留在本标签页的草稿里，但不会自动保存。').then(function (ok) {
      if (!ok) return;
      persistDraft();
      if (window.history.length > 1) window.history.back();
      else window.location.href = '/admin/';
    });
  });
  // 顶部右侧的「回首页」是一个普通链接（与主站胶囊按钮同款房子图标），
  // 离开前如果还有未保存的修改，用自绘确认框拦一下。
  var homeButton = $('adminHomeButton');
  if (homeButton) {
    homeButton.addEventListener('click', function (event) {
      if (!state.dirty) return;
      event.preventDefault();
      var href = homeButton.getAttribute('href') || '/index.php';
      confirmLeave('回到网站首页后，未保存的修改会保留在草稿里，但不会自动保存。').then(function (ok) {
        if (!ok) return;
        persistDraft();
        window.location.href = href;
      });
    });
  }
  $('saveButton').addEventListener('click', save);
  $('resetButton').addEventListener('click', discardDraft);
  $('logoutButton').addEventListener('click', logout);
  $('settingsButton').addEventListener('click', function () {
    var dialog = $('settingsDialog');
    if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
    else if (dialog) dialog.setAttribute('open', '');
  });
  function formatCommentTime(ms) {
    var n = Number(ms); if (!n) return '';
    try { return new Intl.DateTimeFormat('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).format(new Date(n)); } catch (e) { return ''; }
  }
  function loadCommentReviews() {
    var box = $('commentReviewList'); if (!box) return;
    var requestId = ++commentReviewRequestId;
    var epoch = viewEpoch;
    box.textContent = '加载中…';
    request('/api/admin/comments/pending', { method: 'GET' }).then(function (data) {
      if (requestId !== commentReviewRequestId || epoch !== viewEpoch) return;
      var items = (data && data.items) || [];
      box.replaceChildren();
      if (!items.length) { box.textContent = '暂无待审核评论'; return; }
      items.forEach(function (item) {
        var row = document.createElement('div'); row.className = 'moderation-row';
        var body = document.createElement('div'); body.style.cssText = 'min-width:0;flex:1;font-size:12px';
        var who = document.createElement('strong'); who.textContent = item.name || '匿名';
        var meta = document.createElement('div'); meta.className = 'captcha-hint';
        meta.textContent = (item.target_type || '') + '/' + (item.target_id || '') + ' · ' + formatCommentTime(item.created_at);
        var text = document.createElement('div'); text.textContent = item.text || '';
        body.append(who, meta, text);
        var actions = document.createElement('div'); actions.className = 'moderation-actions';
        actions.appendChild(makeButton('通过', 'button button-small button-primary', function () { reviewComment(item.id, 'approve'); }));
        actions.appendChild(makeButton('拒绝', 'button button-small button-outline', function () { reviewComment(item.id, 'reject'); }));
        row.append(body, actions); box.appendChild(row);
      });
    }).catch(function (error) {
      if (requestId !== commentReviewRequestId || epoch !== viewEpoch) return;
      showMessage($('commentReviewMessage'), '加载失败：' + describeError(error), 'error');
    });
  }
  function reviewComment(id, action) {
    var epoch = viewEpoch;
    showMessage($('commentReviewMessage'), '正在处理…', '');
    request('/api/admin/comments/review', { method: 'POST', body: JSON.stringify({ id: id, action: action }) }).then(function () {
      if (epoch !== viewEpoch) return;
      showMessage($('commentReviewMessage'), action === 'approve' ? '评论已通过并发布。' : '评论已拒绝。', 'success');
      loadCommentReviews();
    }).catch(function (error) {
      if (epoch === viewEpoch) showMessage($('commentReviewMessage'), '处理失败：' + describeError(error), 'error');
    });
  }
  function loadNotifySettings() {
    var requestId = ++notifySettingsRequestId;
    var epoch = viewEpoch;
    request('/api/admin/notify', { method: 'GET' }).then(function (data) {
      if (requestId !== notifySettingsRequestId || epoch !== viewEpoch) return;
      $('notifyEnabled').checked = !!(data && data.enabled);
      $('notifyTo').value = (data && data.to) || '';
      $('notifyFrom').value = (data && data.from) || '';
    }).catch(function (error) {
      if (requestId === notifySettingsRequestId && epoch === viewEpoch) showMessage($('notifyMessage'), '加载失败：' + describeError(error), 'error');
    });
  }
  $('settingsButton').addEventListener('click', function () {
    loadCommentReviews();
    loadNotifySettings();
    loadMediaStorageSettings();
  });
  // 图床设置：mode=builtin 走站点内置存储（R2 / Hugging Face），mode=imgbed 用
  // 后台保存的图床域名、API 与令牌。令牌只写不读，页面不回显明文。
  function syncMediaStorageMode() {
    var modeEl = $('mediaStorageMode');
    var fields = $('mediaImgbedFields');
    if (!modeEl || !fields) return;
    fields.hidden = modeEl.value !== 'imgbed';
  }
  function fillMediaStorageSettings(data) {
    data = data || {};
    var modeEl = $('mediaStorageMode');
    var tokenEl = $('mediaImgbedToken');
    var statusEl = $('mediaStorageStatus');
    var saveButton = $('mediaStorageSave');
    var mode = data.mode === 'imgbed' ? 'imgbed' : 'builtin';
    var builtinOption = modeEl.querySelector('option[value="builtin"]');
    if (builtinOption) builtinOption.disabled = !data.builtinAvailable;
    modeEl.value = mode;
    $('mediaImgbedOrigin').value = data.origin || '';
    $('mediaImgbedApi').value = data.apiUrl || '';
    tokenEl.value = '';
    tokenEl.placeholder = mode === 'imgbed' && data.hasToken ? '已安全保存，留空表示沿用现有令牌' : '粘贴 ImgBed 上传 API Token（imgbed_...）';
    saveButton.disabled = !data.storageAvailable;
    syncMediaStorageMode();
    if (!data.storageAvailable) statusEl.textContent = '后台数据库暂不可用，暂时无法保存图床设置。';
    else if (mode === 'builtin') statusEl.textContent = data.builtinAvailable ? '当前使用站点内置存储（R2 / Hugging Face）上传通道。' : '站点内置上传通道未配置；可切换为独立 ImgBed 图床并填写域名、API 和令牌。';
    else if (data.hasToken) statusEl.textContent = '当前使用独立 ImgBed；令牌已加密保存，页面不会读取或显示原文。';
    else statusEl.textContent = '当前使用独立 ImgBed，但已保存的令牌不可用，请重新填写令牌。';
  }
  function loadMediaStorageSettings() {
    if (!$('mediaStorageMode')) return;
    var requestId = ++mediaSettingsRequestId;
    var epoch = viewEpoch;
    var saveButton = $('mediaStorageSave');
    saveButton.disabled = true;
    $('mediaStorageStatus').textContent = '正在读取图床设置…';
    request('/api/admin/media-settings', { method: 'GET' }).then(function (data) {
      if (requestId !== mediaSettingsRequestId || epoch !== viewEpoch) return;
      fillMediaStorageSettings(data);
    }).catch(function (error) {
      if (requestId !== mediaSettingsRequestId || epoch !== viewEpoch) return;
      $('mediaStorageStatus').textContent = '读取失败，请重新打开设置面板或稍后再试。';
      showMessage($('mediaStorageMessage'), '读取失败：' + ((error && error.data && error.data.error) || describeError(error)), 'error');
    });
  }
  if ($('mediaStorageMode')) {
    $('mediaStorageMode').addEventListener('change', function () {
      syncMediaStorageMode();
      showMessage($('mediaStorageMessage'), '', '');
    });
    $('mediaStorageSave').addEventListener('click', function () {
      var button = $('mediaStorageSave');
      if (button.disabled) return;
      var payload;
      if ($('mediaStorageMode').value === 'imgbed') {
        payload = { mode: 'imgbed', origin: $('mediaImgbedOrigin').value.trim(), apiUrl: $('mediaImgbedApi').value.trim() };
        if ($('mediaImgbedToken').value.trim()) payload.token = $('mediaImgbedToken').value.trim();
      } else {
        payload = { mode: 'builtin' };
      }
      var epoch = viewEpoch;
      var requestId = ++mediaSettingsRequestId;
      button.disabled = true;
      showMessage($('mediaStorageMessage'), '正在保存图床设置…', '');
      request('/api/admin/media-settings', { method: 'PUT', body: JSON.stringify(payload) }).then(function (data) {
        if (requestId !== mediaSettingsRequestId || epoch !== viewEpoch) return;
        fillMediaStorageSettings(data);
        showMessage($('mediaStorageMessage'), data.mode === 'imgbed' ? '图床设置已保存，后续上传将使用新的图床。' : '已保存，后续上传将使用站点内置存储。', 'success');
      }).catch(function (error) {
        if (requestId !== mediaSettingsRequestId || epoch !== viewEpoch) return;
        button.disabled = false;
        showMessage($('mediaStorageMessage'), '保存失败：' + ((error && error.data && error.data.error) || describeError(error)), 'error');
      });
    });
  }
  if ($('notifySave')) $('notifySave').addEventListener('click', function () {
    var button = $('notifySave'); if (button.disabled) return;
    button.disabled = true;
    notifySettingsRequestId += 1;
    var epoch = viewEpoch;
    request('/api/admin/notify', { method: 'PUT', body: JSON.stringify({ enabled: $('notifyEnabled').checked, to: $('notifyTo').value.trim(), from: $('notifyFrom').value.trim() }) }).then(function () {
      if (epoch === viewEpoch) showMessage($('notifyMessage'), '通知设置已保存。', 'success');
    }).catch(function (error) { if (epoch === viewEpoch) showMessage($('notifyMessage'), '保存失败：' + describeError(error), 'error'); }).then(function () { button.disabled = false; });
  });
  if ($('notifyTest')) $('notifyTest').addEventListener('click', function () {
    var button = $('notifyTest'); if (button.disabled) return;
    button.disabled = true; button.textContent = '发送中…';
    request('/api/admin/notify/test', { method: 'POST' }).then(function (data) {
      showMessage($('notifyMessage'), '测试邮件已发送，请到收件箱查收。', 'success');
    }).catch(function (error) { showMessage($('notifyMessage'), '发送失败：' + describeError(error), 'error'); }).then(function () { button.disabled = false; button.textContent = '发送测试邮件'; });
  });

  $('settingsClose').addEventListener('click', function () {
    var dialog = $('settingsDialog');
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  });
  $('mobileNavToggle').addEventListener('click', function () {
    setMobileNav(!$('editorView').classList.contains('nav-open'));
  });
  $('githubTokenSave').addEventListener('click', function () {
    var button = $('githubTokenSave');
    if (button.disabled) return;
    var input = $('githubTokenInput');
    var message = $('githubTokenMessage');
    var token = input.value.trim();
    if (!token) { showMessage(message, '请先粘贴新的 GitHub 令牌。', 'error'); return; }
    button.disabled = true;
    button.innerHTML = '<span class="spinner" aria-hidden="true"></span> 正在更新…';
    showMessage(message, '正在验证并更新令牌…', 'info');
    request('/api/admin/github-token', { method: 'PUT', body: JSON.stringify({ token: token }) }).then(function (data) {
      input.value = '';
      showMessage(message, '令牌已更新，新内容读写将立即使用它。', 'success');
    }).catch(function (error) { showMessage(message, '更新失败。' + describeError(error), 'error'); }).then(function () { button.disabled = false; button.textContent = '更新令牌'; });
  });
  $('closeConflict').addEventListener('click', function () { $('conflictDialog').close(); });
  $('loadLatest').addEventListener('click', function () {
    var epoch = viewEpoch;
    $('conflictDialog').close();
    showLoading('正在加载最新版本…');
    $('documentStatus').innerHTML = '<span class="spinner"></span> 正在加载最新版本…';
    request('/api/admin/content', { method: 'GET' }).then(function (data) {
      if (epoch !== viewEpoch) return;
      showWorkspace(data); showMessage($('editorMessage'), '已加载最新版本，并替换此前的本地草稿。', 'success');
    })
      .catch(function (error) { if (epoch === viewEpoch) { hideLoading(); showMessage($('editorMessage'), '无法加载最新版本。' + describeError(error) + ' 本地草稿已保留。', 'error'); } });
  });
  loadContent().catch(function (error) {
    showLogin(error.status === 401 ? '' : '无法加载文档。' + describeError(error));
  });
}());
