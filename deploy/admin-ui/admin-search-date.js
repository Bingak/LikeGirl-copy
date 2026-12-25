(function (root) {
  'use strict';
  var helpers = {
    normalizeDateInput: function (value) {
      if (typeof value !== 'string') return '';
      var match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
      if (!match) return '';
      var parts = match[1].split('-').map(Number);
      var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
      return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2] ? match[1] : '';
    },
    // 拍摄日期允许留空，也允许晚于今天（例如计划的拍摄），只校验是否为有效日期。
    validateShootingDate: function (value) {
      if (value === '') return '';
      return this.normalizeDateInput(value) || null;
    },
    localDateString: function (date) {
      var year = date.getFullYear();
      var month = String(date.getMonth() + 1).padStart(2, '0');
      var day = String(date.getDate()).padStart(2, '0');
      return year + '-' + month + '-' + day;
    },
    locationSearchError: function (error) {
      if (!error) return '位置搜索遇到未知错误，请稍后重试。';
      // 浏览器端高德 JS API 抛出的错误带 code，先把它们翻译成人话，
      // 否则一律落到「网络连接失败」会误导排查方向。
      if (error.code === 'invalid-keyword') return '请输入 2–80 个字符的位置名称。';
      if (error.code === 'unauthorized') return '登录已过期，请重新登录后再搜索地点。';
      if (error.code === 'not-configured') return error.message || '服务端未配置高德 Web 服务 Key。请在 Worker 中设置 AMAP_WEB_SERVICE_KEY。';
      if (error.code === 'amap-script') return '高德地图脚本加载失败，请检查网络或广告拦截插件后刷新页面重试。';
      if (error.code === 'amap-plugin') return '高德地图插件加载失败，请刷新页面后重试。';
      if (error.code === 'amap-key') return error.message || '高德密钥无效或未开通 Web 服务，请检查密钥配置。';
      if (error.code === 'amap-query') return error.message || '高德地点搜索失败，请稍后重试。';
      if (error.status === 400) return '搜索关键词无效，请输入 2–80 个字符后重试。';
      if (error.status === 401) return '登录已过期，请重新登录后搜索地点。';
      if (error.status === 429) return '位置搜索次数过多，请稍后重试。';
      if (error.status === 503) return '服务端未配置高德 Web 服务 Key。请在 Worker 中设置 AMAP_WEB_SERVICE_KEY。';
      if (error.status === 502) return '高德地点服务暂时不可用，请稍后重试或检查服务端 Key。';
      if (!error.status) return '网络连接失败，无法访问地点搜索服务，请检查网络后重试。';
      return '地点搜索失败（HTTP ' + error.status + '），请稍后重试。';
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
  else root.AdminSearchDate = helpers;
})(typeof window !== 'undefined' ? window : globalThis);
