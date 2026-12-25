// Public weather reads only published couple coordinates or Cloudflare's coarse
// request geo. Visitor coordinates are never persisted or sent to another API.
import { chineseCityName } from './city-name.js';
const labels = [[0,'晴','100'],[1,'晴间多云','101'],[2,'多云','102'],[3,'阴','104'],[45,'雾','501'],[48,'雾','501'],[51,'毛毛雨','303'],[53,'毛毛雨','303'],[55,'毛毛雨','303'],[61,'小雨','305'],[63,'中雨','306'],[65,'大雨','307'],[71,'小雪','400'],[73,'中雪','401'],[75,'大雪','402'],[80,'阵雨','300'],[81,'阵雨','300'],[82,'强阵雨','301'],[95,'雷雨','302']];
const weatherCodes = new Map(labels.map(([n, label, icon]) => [n, {desc: label, icon}]));
const winds = ['北','东北','东','东南','南','西南','西','西北'];
const limits = [1,6,12,20,29,39,50,62,75,89,103,118];

function coordinate(value) {
  if (value === null || value === undefined || value === '') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

export async function weatherPayload(location, query, cache, cf = null, extra = null) {
  const slot = query.get('slot');
  let person;
  let points;
  let city;
  if (slot === 'visitor') {
    const clientLat = coordinate(extra?.lat ?? query.get('lat'));
    const clientLon = coordinate(extra?.lng ?? query.get('lng') ?? query.get('lon'));
    const edgeLat = coordinate(cf?.latitude), edgeLon = coordinate(cf?.longitude);
    const hasClient = Number.isFinite(clientLat) && Number.isFinite(clientLon) && Math.abs(clientLat) <= 90 && Math.abs(clientLon) <= 180;
    const hasEdge = Number.isFinite(edgeLat) && Number.isFinite(edgeLon) && Math.abs(edgeLat) <= 90 && Math.abs(edgeLon) <= 180;
    if (!hasClient && !hasEdge) {
      return {code: 204, msg: '当前网络未提供位置天气', data: null};
    }
    points = hasClient ? [clientLon, clientLat] : [edgeLon, edgeLat];
    // Edge geo returns pinyin ("Handan"); show Chinese in the Chinese UI.
    city = chineseCityName((query.get('city') || (hasClient ? '' : (cf?.city || cf?.region)) || cf?.country || '当前位置').trim());
  } else {
    const role = slot === '2' || slot === 'girl' ? 'girl' : 'boy';
    person = location?.[role];
    points = person?.coords;
    city = person?.city || person?.label || '';
    if (!Array.isArray(points) || points.length !== 2) return {code: 204, msg: '未配置天气地点', data: null};
  }
  if (!Array.isArray(points) || points.length !== 2 || !points.every(Number.isFinite) || Math.abs(points[0]) > 180 || Math.abs(points[1]) > 90) {
    return {code: 204, msg: '未配置天气地点', data: null};
  }
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({longitude: points[0], latitude: points[1], timezone:'Asia/Shanghai', current:'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_direction_10m,wind_speed_10m,visibility'});
  const cacheKey = url.href + '|v3';
  const key = new Request(cacheKey);
  try {
    let row, source = 'open-meteo';
    let cached = cache && await cache.match(key).catch(() => null);
    if (cached) {
      try { ({current: row} = await cached.json()); } catch { cached = null; }
    }
    if (!row) {
      const providers = [
        async () => {
          const upstream = await fetch(url, {redirect:'follow'});
          if (!upstream.ok) throw new Error('weather provider error');
          const payload = await upstream.json();
          if (!payload?.current || !Number.isFinite(payload.current.temperature_2m)) throw new Error('invalid weather');
          return payload.current;
        },
        async () => {
          const fallback = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
          fallback.search = new URLSearchParams({lat:String(points[1]), lon:String(points[0])});
          const alternate = await fetch(fallback, {headers:{'User-Agent':'LikeGirl weather module (https://github.com/)'}, redirect:'follow'});
          if (!alternate.ok) throw new Error('weather fallback error');
          const payload = await alternate.json();
          const instant = payload?.properties?.timeseries?.[0];
          const details = instant?.data?.instant?.details;
          if (!details || !Number.isFinite(details.air_temperature)) throw new Error('invalid fallback weather');
          const symbol = instant.data.next_1_hours?.summary?.symbol_code || '';
          const code = /thunder/.test(symbol) ? 95 : /snow/.test(symbol) ? 73 : /rain|sleet/.test(symbol) ? 61 : /fog/.test(symbol) ? 45 : /cloud/.test(symbol) ? 2 : 0;
          source = 'met-no';
          // met.no reports visibility in metres, matching Open-Meteo's raw unit.
          const visMetres = Number(details.visibility);
          return {temperature_2m:details.air_temperature, apparent_temperature:details.feels_like_temperature, relative_humidity_2m:details.relative_humidity, weather_code:code, wind_direction_10m:details.wind_from_direction, wind_speed_10m:details.wind_speed, visibility:Number.isFinite(visMetres) ? visMetres : undefined, time:instant.time};
        },
        async () => {
          // wttr.in is a small public fallback that works without an API key.
          const endpoint = new URL('https://wttr.in/' + points[1] + ',' + points[0]);
          endpoint.search = new URLSearchParams({format:'j1', lang:'zh'});
          const alternate = await fetch(endpoint, {redirect:'follow'});
          if (!alternate.ok) throw new Error('weather fallback error');
          const payload = await alternate.json();
          const current = payload?.current_condition?.[0];
          if (!current || !Number.isFinite(Number(current.temp_C))) throw new Error('invalid fallback weather');
          const code = Number(current.weatherCode) || 0;
          source = 'wttr.in';
          // wttr.in exposes visibility in kilometres; convert to metres for parity.
          const visKm = Number(current.visibility);
          return {temperature_2m:Number(current.temp_C), apparent_temperature:Number(current.FeelsLikeC), relative_humidity_2m:Number(current.humidity), weather_code:code > 99 ? 0 : code, wind_direction_10m:0, wind_speed_10m:Number(current.windspeedKmph) / 3.6, visibility:Number.isFinite(visKm) ? visKm * 1000 : undefined, time:current.localObsDateTime};
        },
      ];
      for (const provider of providers) {
        try {
          row = await provider();
          if (row && Number.isFinite(row.temperature_2m)) break;
        } catch { /* try the next independent provider */ }
      }
      if (row && cache) {
        const maxAge = slot === 'visitor' ? 60 : 300;
        await cache.put(key, Response.json({current: row}, {headers:{'Cache-Control':`public, max-age=${maxAge}`}})).catch(() => {});
      }
    }
    if (!row || !Number.isFinite(row.temperature_2m)) return {code:503, msg:'暂时无法获取实时天气', data:null};
    const wind = Number.isFinite(row.wind_speed_10m) ? limits.findIndex(n => row.wind_speed_10m < n) : -1;
    // Every provider now reports visibility in metres, so a single conversion
    // here yields kilometres for the UI.
    const visMetres = Number(row.visibility);
    const vis = Number.isFinite(visMetres) && visMetres > 0 ? Math.round(visMetres / 100) / 10 : null;
    return {code: 200, data: { city, temp: row.temperature_2m, feelsLike: row.apparent_temperature, humidity: row.relative_humidity_2m, vis, windDir: Number.isFinite(row.wind_direction_10m) ? winds[Math.round(row.wind_direction_10m / 45)%8] + '风' : '', windScale: Number.isFinite(row.wind_speed_10m) ? String(wind < 0 ? 12 : wind) : '', obsTime: row.time, source, ...(weatherCodes.get(row.weather_code) || {desc:'天气', icon:'999'}) }};
  } catch {
    return {code:503, msg:'暂时无法获取实时天气', data:null};
  }
}
