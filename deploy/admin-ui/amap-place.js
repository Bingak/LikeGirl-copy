/* Browser-side AMap place search.
 *
 * The Worker cannot call restapi.amap.com with the Web-platform key (it answers
 * USERKEY_PLAT_NOMATCH), so location search runs in the browser through the
 * AMap JS API with the same web key + security code the map already uses.
 */
(function () {
  'use strict';

  var JS_API_URL = 'https://webapi.amap.com/maps?v=2.0';
  var PLUGINS = ['AMap.PlaceSearch', 'AMap.AutoComplete', 'AMap.Geocoder'];
  var loadPromise = null;

  /* 统一的错误对象：带上 code，后台就能把「脚本没加载出来」和「真的断网」
   * 区分开，而不是一律提示「网络连接失败」。 */
  function amapError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function loadSecurityConfig() {
    if (window.__LG_AMAP_CONFIG_PROMISE) return window.__LG_AMAP_CONFIG_PROMISE;
    window.__LG_AMAP_CONFIG_PROMISE = fetch('/api/admin/amap-sdk?format=json', { credentials: 'same-origin' })
      .then(function (response) {
        if (response.status === 401) throw amapError('unauthorized', '登录已过期，请重新登录后再搜索地点。');
        if (response.status === 503) throw amapError('not-configured', '高德地图密钥未配置，请联系管理员在 Worker 中设置 AMAP_WEB_KEY。');
        if (!response.ok) throw amapError('amap-config', '高德地图服务暂时不可用。');
        return response.json();
      })
      .then(function (config) {
        if (!config || !config.webKey || !config.securityJsCode) throw amapError('not-configured', '高德地图密钥未配置。');
        /* AMap reads this global before the SDK script is evaluated. */
        window._AMapSecurityConfig = Object.assign({}, window._AMapSecurityConfig, { securityJsCode: config.securityJsCode });
        window.__AMAP_WEB_KEY = config.webKey;
        return { key: config.webKey };
      })
      .catch(function (error) {
        window.__LG_AMAP_CONFIG_PROMISE = null;
        throw error;
      });
    return window.__LG_AMAP_CONFIG_PROMISE;
  }

  /* 站点自带的 AMap 2.0 打包文件（前台地图就是用这一份，已确认可用）。
   * 后台优先加载它，避免直接注入 webapi.amap.com 脚本时被广告拦截器或
   * 第三方 Cookie 策略挡住；只有它也失败时才回退到官方 CDN。 */
  var SDK_URL = '/assets/js/lg-map-sdk.js';
  var AMAP_WAIT_MS = 8000;
  var AMAP_POLL_MS = 120;

  function injectScript(src, marker) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-lg-amap="' + marker + '"]');
      if (existing) { resolve(); return; }
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.dataset.lgAmap = marker;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(amapError('amap-script', '脚本加载失败：' + src)); };
      script.onabort = script.onerror;
      document.head.appendChild(script);
    });
  }

  /* AMap 的模块是异步装配的，onload 之后 window.AMap 可能还要等一小会儿。 */
  function waitForAmap() {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function poll() {
        if (window.AMap) { resolve(window.AMap); return; }
        if (Date.now() - started >= AMAP_WAIT_MS) {
          reject(amapError('amap-script', '高德地图脚本加载失败，请检查网络或广告拦截插件后刷新页面重试。'));
          return;
        }
        window.setTimeout(poll, AMAP_POLL_MS);
      })();
    });
  }

  function loadSdk() {
    if (window.AMap) return Promise.resolve(window.AMap);
    if (loadPromise) return loadPromise;
    loadPromise = loadSecurityConfig().then(function (config) {
      window.__AMAP_WEB_KEY = config.key;
      window.LGMAP_CONFIG = Object.assign({}, window.LGMAP_CONFIG, { amapKey: config.key, mapEnabled: true });
      return injectScript(SDK_URL, 'sdk')
        .then(waitForAmap)
        .catch(function () {
          return injectScript(JS_API_URL + '&key=' + encodeURIComponent(config.key) + '&plugin=' + encodeURIComponent(PLUGINS.join(',')), 'jsapi')
            .then(waitForAmap);
        });
    }).catch(function (error) { loadPromise = null; throw error; });
    return loadPromise;
  }

  function loadPlugins(AMap) {
    /* v2.0 不会因为 URL 上的 plugin= 参数就注册服务类，必须显式 AMap.plugin。
     * 站点自带的打包 SDK 只导出 AMap.plugin，插件代码仍需从 webapi.amap.com
     * 再拉一次；这里给这次远程加载加上超时与失败兜底，避免一直等待或报模糊错误。 */
    if (AMap.PlaceSearch && AMap.AutoComplete) return Promise.resolve(AMap);
    return new Promise(function (resolve, reject) {
      function fail() { reject(amapError('amap-plugin', '高德地图插件加载失败，请刷新页面后重试。')); }
      if (typeof AMap.plugin !== 'function') { fail(); return; }
      var timer = window.setTimeout(fail, AMAP_WAIT_MS);
      var done = false;
      try {
        AMap.plugin(PLUGINS, function () {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          if (AMap.PlaceSearch) resolve(AMap);
          else fail();
        });
      } catch (error) {
        if (!done) { done = true; window.clearTimeout(timer); }
        reject(error);
      }
    });
  }

  function readLocation(location) {
    if (!location) return null;
    var lng = typeof location.getLng === 'function' ? location.getLng() : null;
    var lat = typeof location.getLat === 'function' ? location.getLat() : null;
    if (Number.isFinite(lng) && Number.isFinite(lat)) return [lng, lat];
    /* AutoComplete 的 tip.location 有时是 "114.53,36.62" 这样的字符串。 */
    var parts = String(location).split(',');
    if (parts.length === 2) {
      lng = Number(parts[0]); lat = Number(parts[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) return [lng, lat];
    }
    return null;
  }

  function normalize(poiList) {
    var out = [];
    (poiList || []).forEach(function (poi) {
      var pair = readLocation(poi && poi.location);
      if (!pair) return;
      var city = poi.cityname || poi.pname || poi.adname || poi.district || '';
      var address = poi.address || poi.pname || poi.district || '';
      out.push({
        name: String(poi.name || '').slice(0, 100),
        address: String(address).slice(0, 160),
        city: String(city).slice(0, 60),
        lng: pair[0],
        lat: pair[1]
      });
    });
    return out.slice(0, 8);
  }

  function searchPlaces(AMap, keyword) {
    return new Promise(function (resolve, reject) {
      var service;
      try {
        service = new AMap.PlaceSearch({ pageSize: 8, pageIndex: 1, extensions: 'base' });
        service.search(keyword, function (status, result) {
          if (status === 'complete' && result && result.poiList) return resolve(normalize(result.poiList.pois));
          if (status === 'no_data') return resolve([]);
          if (status === 'error') {
            var info = String((result && (result.info || result.message)) || '');
            if (/INVALID_USER|USERKEY|INVALID_USER_SCODE|SERVICE_NOT_AVAILABLE/i.test(info)) {
              return reject(amapError('amap-key', '高德密钥无效或未开通 Web 服务（' + info + '），请检查密钥配置。'));
            }
            return reject(amapError('amap-query', info || '高德地点搜索失败，请稍后重试。'));
          }
          resolve([]);
        });
      } catch (error) { reject(error); }
    });
  }

  function search(keyword, city) {
    var text = String(keyword || '').trim();
    if (text.length < 2 || text.length > 80) return Promise.reject(amapError('invalid-keyword', '请输入 2–80 个字符的位置名称。'));
    var url = '/api/admin/place-search?q=' + encodeURIComponent(text);
    if (city) url += '&city=' + encodeURIComponent(String(city).slice(0, 40));
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (response.status === 401) throw amapError('unauthorized', '登录已过期，请重新登录后再搜索地点。');
        if (response.status === 503) throw amapError('not-configured', data.error || '服务端未配置高德 Web 服务 Key');
        if (!response.ok) {
          var err = amapError(response.status >= 500 ? 'search-unavailable' : 'search-invalid', data.error || '搜索服务暂不可用');
          err.status = response.status;
          throw err;
        }
        return Array.isArray(data.results) ? data.results : [];
      });
    }).catch(function (error) {
      if (error && error.status >= 500) {
        /* Rare fallback only when the Worker/upstream is unavailable. */
        return loadSdk().then(function (AMap) {
          return loadPlugins(AMap).then(function () { return searchPlaces(AMap, text); });
        }).catch(function () { throw amapError('search-unavailable', '搜索服务暂不可用，请稍后重试。'); });
      }
      if (error && error.code) throw error;
      throw amapError('network', '网络连接失败，请检查网络后重试。');
    });
  }

  window.LGAmapPlace = { search: search, loadSdk: loadSdk };
})();
