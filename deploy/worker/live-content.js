import { normalizeContent } from './content-schema.js';
import { readContent } from './content-store.js';
import { chineseCityName } from './city-name.js';

const CONTRACT_FIELDS = ['site','location','status','moments','albums','photos','messages','events','milestones','commentSettings','timeline','articles','loveDays'];
const SITE_FIELDS = new Set(['title','name','subtitle','description','keywords','url','domain','logo','favicon','avatar','boy','girl','loveStart','love_start','anniversary','theme','background','copyright','Copyright','card1','card2','card3','deci1','deci2','deci3','icp','beian','startTime','start_time','startTimeStr','language','author','version','siteStartTime','startDate']);
const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
function sameDay(a, b) { return !!a && !!b && a === b; }
function canonicalDay(row) {
  const src = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const desc = src.desc || src.note || src.description || '';
  return { id: src.id || 0, title: src.title || src.name || '', date: src.date || '',
    desc, note: src.note || desc, annual: !!(src.annual ?? /每年/.test(String(desc))),
    done: src.done ?? true, city: src.city || '', coords: coords(src) };
}
function mergeLoveDays(content) {
  const days = list(content.loveDays).map(canonicalDay);
  for (const raw of list(content.milestones)) {
    const day = canonicalDay(raw); const match = days.find(existing =>
      (existing.title && existing.title === day.title) || (existing.date && existing.date === day.date) ||
      (day.date && new RegExp(`${day.date.slice(5,7).replace(/^0/,'')}(月|/|-)`).test(`${existing.title} ${existing.note} ${existing.desc}`)));
    if (!match) { days.push(day); continue; }
    for (const key of ['desc','note','done','annual','city','coords']) if (!match[key] && day[key]) match[key] = day[key];
  }
  return days.map((day, index) => ({ ...day, id: day.id || index + 1 }));
}
function canonicalAlbumCode(value, albums) {
  const text = String(value ?? '').trim(); if (!text) return '';
  const byCode = albums.find(a => String(a.code ?? a.id ?? '') === text);
  if (byCode) return String(byCode.code ?? byCode.id);
  const byTitle = albums.find(a => String(a.title ?? a.name ?? '').trim() === text);
  if (byTitle) return String(byTitle.code ?? byTitle.id);
  if (/^\d+$/.test(text) && albums[Number(text) - 1]) return String(albums[Number(text) - 1].code ?? albums[Number(text) - 1].id);
  return albums.length === 1 ? String(albums[0].code ?? albums[0].id) : '';
}
function repairAlbums(albums, photos) { return photos.map(p => { const row = { ...p }; const code = canonicalAlbumCode(p.album_code ?? p.album_id, albums); if (code) row.album_code = code; else delete row.album_code; delete row.album_id; return row; }); }
function parse(value) { if (typeof value !== 'string') return value; try { return JSON.parse(value); } catch { return value; } }
function list(value) {
  value = parse(value);
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') for (const key of ['data','items','albums','events','messages','moments','milestones','photos']) if (key in value) return list(value[key]);
  return [];
}
function coords(row) { let value = parse(row?.coords); if ((!Array.isArray(value) || value.length !== 2 || value.some(v => v == null || v === '')) && row?.lng != null && row?.lat != null) value = [row.lng,row.lat]; return value; }
function stripHtml(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/<(script|style|iframe|object|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, '').replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos);/gi, (entity, code) => {
    const named = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
    if (named[code]) return named[code];
    const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2),16) : Number(code.slice(1));
    return Number.isFinite(n) ? String.fromCodePoint(Math.min(n,0x10ffff)) : entity;
  });
}
function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key,item]) => [key, key.toLowerCase()==='texthtml' && typeof item==='string' ? escapeHtml(stripHtml(item)) : sanitize(item)]));
}
function escapeHtml(value) { return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;'); }
function message(row) {
  const msg = {...row}; msg.text ??= '';
  if (msg.isAnon || msg.is_anon) { msg.name='匿名'; msg.avatar=''; }
  msg.name ??= ''; msg.avatar ??= ''; msg.timeStr ??= msg.time_str ?? ''; msg.timestamp ??= 0; msg.like_count ??= 0;
  msg.isAnon ??= !!msg.is_anon; msg.parent_id ??= null; msg.reply_to_id ??= null; msg.badge ??= {type:'',level:0,label:''}; msg.replyCount ??= 0;
  // Old records may carry pinyin cities from Cloudflare edge geo ("Beijing").
  // Normalize on read so the message board and homepage cards show Chinese.
  if (msg.city) msg.city = chineseCityName(msg.city);
  const out = sanitize(msg); out.textHtml = escapeHtml(String(out.text)).replace(/\r?\n/g,'<br>'); return out;
}
function displayName(value, fallback) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name || fallback;
}
/* 站点设置里的两位主角姓名是公开页面的唯一姓名来源；旧数据里 location.boy.name
   常保留着默认的 Boy，不能让它覆盖后台已经改好的 site.boy / site.girl。 */
function canonicalNames(site, loc) {
  loc = loc || {};
  return {
    boy: displayName(site?.boy, displayName(site?.maleName, displayName(loc.boy?.name, 'Boy'))),
    girl: displayName(site?.girl, displayName(site?.femaleName, displayName(loc.girl?.name, 'Girl'))),
  };
}
function syncDefaultCopyright(site, names) {
  const current = typeof site.copyright === 'string' ? site.copyright.trim() : '';
  // 版权文案默认由两位主角姓名生成：旧版固定文案或旧姓名生成的文案都随后台 site.boy / site.girl 实时更新。
  if (!current || /^2026 .+ & .+ 版权所有$/.test(current)) {
    site.copyright = `2026 ${names.boy} & ${names.girl} 版权所有`;
  }
}
function locationProjection(content, names) {
  const loc = clone(content.location || {}); loc.boy ||= {}; loc.girl ||= {};
  names = names || canonicalNames(content.site, loc);
  loc.boy.name = names.boy;
  loc.girl.name = names.girl;
  const items = [loc.boy,loc.girl].filter(p=>p.coords).map(p=>({name:p.name||'',city:p.city||p.label||'',label:p.city||p.label||'',coords:p.coords,avatar:p.avatar||''}));
  let distanceKm = null; const a=coords(loc.boy), b=coords(loc.girl);
  if (a?.length===2 && b?.length===2) { const rad=Math.PI/180, lat1=Number(a[1])*rad,lat2=Number(b[1])*rad,dlon=(Number(b[0])-Number(a[0]))*rad,dlat=lat2-lat1,x=Math.sin(dlat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dlon/2)**2; if ([...a,...b].every(v=>Number.isFinite(Number(v)))) distanceKm=Math.round(6371*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x))*10)/10; }
  // Order matters: index 0 is the boy (left), index 1 the girl (right).
  loc.distanceKm=distanceKm; loc.lovers=items; return loc;
}
function imageList(value) {
  if (Array.isArray(value)) return value.filter(v => typeof v === 'string' && v.trim());
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed || trimmed === '0') return [];
  return trimmed.split(/[,，\s]+/).filter(Boolean);
}
function firstImage(...candidates) {
  for (const candidate of candidates) {
    const list = imageList(candidate);
    if (list.length) return list[0];
    if (typeof candidate === 'string' && candidate.trim() && candidate.trim() !== '0') return candidate.trim();
  }
  return '';
}
function firstStill(...candidates) {
  for (const candidate of candidates) {
    for (const url of imageList(candidate)) {
      if (!isVideoUrl(url)) return url;
    }
    if (typeof candidate === 'string') {
      const url = candidate.trim();
      if (url && url !== '0' && !isVideoUrl(url)) return url;
    }
  }
  return '';
}
function albumFallback(photos) {
  for (const p of photos) {
    const cover = photoCover(p) || firstStill(p.thumb, p.thumbUrl, p.photo_thumb, p.photo_url, p.url);
    if (cover) return cover;
  }
  return '';
}
function mapAlbum(a, photos) { const code=String(a.code??a.id??''); const own=photos.filter(p=>String(p.album_code??p.album_id??code)===code); const count=own.length; const fallback=albumFallback(own); const cover=firstStill(a.cover, a.image, a.thumb)||fallback; const name=String(a.title??a.name??''); return {name,title:name,city:a.city??a.location??'',coords:coords(a),image:cover,thumb:cover,date:a.date??'',desc:a.description??a.desc??'',author:albumAuthor(a),code,count,photoCount:count}; }
/* 相册作者：后台可写字符串或 {name,avatar}，老数据留空时交给前台用站点属主兜底。 */
function albumAuthor(a) {
  const raw = a.author ?? a.owner ?? null;
  if (raw && typeof raw === 'object') return { name: String(raw.name ?? ''), avatar: String(raw.avatar ?? raw.image ?? '') };
  const name = typeof raw === 'string' ? raw.trim() : '';
  return name ? { name, avatar: String(a.author_avatar ?? a.authorAvatar ?? '') } : null;
}
function mapEvent(e) { const picture=firstImage(e.image, e.thumb, e.imgurl); return {id:e.id??0,name:e.name??e.eventname??'',done:!!e.done,date:e.date??'',city:e.city??'',image:picture,thumb:picture,coords:coords(e),icon:e.icon??0,imgurl:e.imgurl??''}; }
const VIDEO_EXT=/\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
const IMAGE_EXT=/\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
function cleanPath(value){ return String(value??'').trim().split(/[?#]/)[0]; }
function isVideoUrl(value){ return VIDEO_EXT.test(cleanPath(value)); }
function isImageUrl(value){ return IMAGE_EXT.test(cleanPath(value)); }
function photoIsVideo(p){
  const flag=p.isVideo??p.is_video??p.photo_type??p.type;
  return flag===true||flag===1||flag==='1'||String(flag).toLowerCase()==='video'
    ||isVideoUrl(p.photo_url||p.video_url||p.url||p.mediaUrl||p.photo_thumb);
}
function photoVideoUrl(p){ return p.photo_url||p.video_url||p.url||p.mediaUrl||(isVideoUrl(p.photo_thumb)?p.photo_thumb:''); }
function photoCover(p){
  const candidates=[p.VideoCover,p.video_cover,p.thumbUrl,p.thumb,p.photo_thumb];
  const still=candidates.find(url=>url&&isImageUrl(url));
  if(still) return still;
  return candidates.find(url=>url&&!isVideoUrl(url))||'';
}
function detailPhoto(p,i) {
  const video=photoIsVideo(p);
  const url=photoVideoUrl(p)||p.photo_url||p.url||'';
  const cover=video?photoCover(p):'';
  const duration=video?String(p.video_duration??p.duration??p.photo_duration??''):'';
  return {id:p.id??i+1,photo_text:p.photo_text??p.title??'',photo_url:url,photo_thumb:cover||p.photo_thumb||p.thumb||p.url||'',photo_date:p.photo_date??p.date??'',photo_location:p.photo_location??p.location??'',isVideo:video,photo_type:video?1:0,VideoCover:cover,video_cover:cover,thumbUrl:cover,video_duration:duration,duration,photo_lat:p.photo_lat??p.lat??null,photo_lng:p.photo_lng??p.lng??null};
}
function photoList(album, photos, defaultAuthor) { const videos=photos.filter(p=>p.isVideo).length,total=photos.length,author=typeof album.author==='string'?album.author.trim():album.author; return {code:200,msg:'ok',data:{album:{title:album.title??album.name??'',date:album.date??'',location:album.location??'',desc:album.description??album.desc??'',cover:album.cover??'',author:author||defaultAuthor||'Boy'},photos,counts:{total,image:total-videos,video:videos},pagination:{page:1,per_page:Math.max(20,total),total,total_pages:1,has_more:false}}}; }

/** Produce API_DATA-compatible public projections from runtime site content. */
export function projectContent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || CONTRACT_FIELDS.some(key=>!(key in input))) throw new TypeError('site-content must contain every contract field');
  const content=normalizeContent(clone(input));
  const site=content.site||{};
  const names=canonicalNames(site, content.location);
  site.boy=names.boy;
  site.girl=names.girl;
  if (site.copyright == null || site.copyright === '') site.copyright=site.Copyright || '2026 Boy & Girl 版权所有';
  syncDefaultCopyright(site, names);
  delete site.Copyright;
  content.site=Object.fromEntries(Object.entries(site).filter(([key])=>SITE_FIELDS.has(key)));
  content.location=locationProjection(content, names);
  for (const key of ['status','moments','albums','events','milestones','timeline','photos']) content[key]=list(content[key]);
  content.loveDays = mergeLoveDays(content);
  content.milestones = content.loveDays.map(day => ({ id:day.id, title:day.title, date:day.date, desc:day.desc, done:day.done, annual:day.annual, city:day.city, coords:day.coords }));
  content.photos = repairAlbums(content.albums, content.photos);
  content.moments=content.moments.map(m=>({...m,coords:coords(m)}));
  content.events=content.events.map(e=>({...e,name:e.name??e.eventname??'',done:!!e.done,coords:coords(e)}));
  content.milestones=content.milestones.map(m=>({...m,done:m.done??true,coords:coords(m)}));
  content.loveDays=content.loveDays.map(d=>({...d,done:d.done??true,coords:coords(d)}));
  const photos=content.photos;
  content.albums=content.albums.map(a=>{const own=photos.filter(p=>String(p.album_code??p.album_id??a.code??a.id??'')===String(a.code??a.id??'')); const fallback=albumFallback(own); const cover=firstStill(a.cover, a.image, a.thumb)||fallback; return {...a,name:a.name??a.title??'',title:a.title??a.name??'',cover,thumb:cover,image:cover,photoCount:own.length,count:own.length};});
  content.events=content.events.map(e=>{const picture=firstImage(e.image, e.thumb, e.imgurl); return {...e,name:e.name??e.eventname??'',done:!!e.done,image:picture,thumb:picture};});
  content.milestones=content.milestones.map(m=>({...m,done:m.done??true}));
  const approved=list(content.messages).filter(m=>!m.pending).map(message), replies={};
  for (const m of approved) if (m.parent_id!=null) (replies[String(m.parent_id)] ||= []).push(m);
  const roots=approved.filter(m=>m.parent_id==null).sort((a,b)=>String(b.timestamp).padStart(16,'0').localeCompare(String(a.timestamp).padStart(16,'0')));
  for (const m of approved) m.replyCount=(replies[String(m.id)]||[]).length;
  content.messages=roots.slice(0,8);
  content.commentSettings=Object.fromEntries(Object.entries(content.commentSettings||{}).filter(([k])=>['enableComments','requireModeration','notification'].includes(k)));
  const projectedContent=sanitize(content);
  const allMessages=approved.map(m=>sanitize(m));
  const albums=content.albums.map(a=>mapAlbum(a,photos)); const events=content.events.map(mapEvent),moments=content.moments,milestones=content.loveDays.map(d=>({...d,name:d.title}));
  const mapMessages=roots.map(m=>({...m,coords:coords(m)}));
  // 地图「留言模式」只展示留言，不再混入已下线的足迹板块。
  const mapFootprints=mapMessages;
  const mapConfig={title:content.site.title||'LOVE NEST',version:'2.2.10',enabled:true,provider:'amap',apiKey:''};
  const lovers=content.location.lovers, startDate=content.site.startTime||content.site.siteStartTime||'';
  const out={'site-content':projectedContent,'map_config':mapConfig,'map_albums':{albums},'map_events':{events},'map_messages':{messages:mapMessages},'map_moments':{moments},'map_milestones':{milestones},'map_lovers':{lovers,loveStartDate:startDate,milestones},'map_footprints':{footprints:mapFootprints},timeline:{code:200,data:content.timeline},moments,'messages-list-all':{code:200,msg:'查询成功',data:{items:allMessages,pagination:{page:1,limit:Math.max(50,allMessages.length),total:allMessages.length,has_more:false}}},map_all:{config:mapConfig,lovers,loveStartDate:startDate,milestones,footprints:mapFootprints,events,albums,messages:mapMessages,moments}};
  for (const a of content.albums) { const code=String(a.code??a.id??''), detail=photos.filter(p=>String(p.album_code??p.album_id??code)===code).map(detailPhoto); out[`photos_${code}_p1`]=photoList(a,detail,names.boy); out[`map_album_photos_${code}`]={photos:detail.map(p=>({id:p.id,url:p.photo_url,thumb:p.photo_thumb,date:p.photo_date,location:p.photo_location,coords:p.photo_lng!=null&&p.photo_lat!=null?[p.photo_lng,p.photo_lat]:null,isVideo:p.isVideo,photo_type:p.photo_type,VideoCover:p.VideoCover,video_duration:p.video_duration})),code}; }
  for (const m of roots) out[`replies_${m.id}`]={code:200,msg:'查询成功',data:{parent:m,replies:replies[String(m.id)]||[],count:(replies[String(m.id)]||[]).length}};
  for (const [key,value] of Object.entries(out)) out[key]=sanitize(value);
  return out;
}

/** KV-first runtime projection; malformed/unavailable KV safely falls back to generated data. */
export function mergeLiveMessages(data, stored) {
  const hiddenIds = new Set((Array.isArray(stored?.hiddenIds) ? stored.hiddenIds : []).map(String));
  const live = (Array.isArray(stored?.items) ? stored.items : [])
    .filter((item) => !item.pending && !item.hidden && !hiddenIds.has(String(item.id)))
    .map((item) => {
      const longitude = Number(item.lng ?? item.longitude);
      const latitude = Number(item.lat ?? item.latitude);
      const hasCoords = Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90;
      const normalized = { ...item };
      if (hasCoords) normalized.coords = [longitude, latitude];
      normalized.time = item.time || item.timeStr || (item.timestamp ? new Date(Number(item.timestamp)).toISOString() : '');
      normalized.spec = {
        id: item.id || '', parentId: item.parent_id || null, name: item.name || '访客',
        avatar: item.avatar || '', image: item.avatar || '', qq: item.qq || '', city: item.city || '', address: item.city || '',
        text: item.text || '', description: item.text || '', time: normalized.time, createTime: normalized.time,
        os: item.os || '', browser: item.browser || '', longitude: hasCoords ? longitude : null, latitude: hasCoords ? latitude : null,
      };
      return normalized;
    });
  const staticMessages = data['map_messages']?.messages || data['map_all']?.messages || [];
  const ids = new Set(live.map((item) => String(item.id)));
  const messages = [...staticMessages.filter((item) => !ids.has(String(item.id))), ...live];
  // 「留言模式」的标记就是带坐标的留言；足迹板块已下线。
  const mapFootprints = messages.filter((item) => item.coords || (Array.isArray(item.spec?.coords) && item.spec.coords.length === 2) || (item.spec?.longitude != null && item.spec?.latitude != null && Number.isFinite(Number(item.spec.longitude)) && Number.isFinite(Number(item.spec.latitude))));
  const mapAll = { ...(data['map_all'] || {}), messages, footprints: mapFootprints };
  const staticAll = data['messages-list-all']?.data?.items || data['site-content']?.messages || [];
  const allIds = new Set(live.map((item) => String(item.id)));
  const allMessages = [...staticAll.filter((item) => !allIds.has(String(item.id))), ...live];
  const siteContent = data['site-content'] || {};
  const roots = allMessages.filter((item) => item.parent_id == null && !item.pending && !item.hidden && !hiddenIds.has(String(item.id)));
  const total = allMessages.filter((item) => !item.pending && !item.hidden && !hiddenIds.has(String(item.id))).length;
  return {
    ...data,
    'messages-list-all': { ...(data['messages-list-all'] || {}), data: { ...(data['messages-list-all']?.data || {}), items: allMessages, pagination: { ...(data['messages-list-all']?.data?.pagination || {}), total } } },
    'site-content': { ...siteContent, messages: roots.slice(0, 8), stats: { ...(siteContent.stats || {}), messages: { ...(siteContent.stats?.messages || {}), total } } },
    map_messages: { ...(data['map_messages'] || {}), messages },
    map_footprints: { ...(data['map_footprints'] || {}), footprints: mapFootprints },
    map_all: mapAll,
  };
}

// 注意：84 条测试数据（API_DATA 快照）绝不能再被当作站点内容返回；
// D1 为空或不可用时只返回空结构，避免历史测试数据再次泄漏到线上。
function emptySource() {
  return {
    site: {}, location: {}, commentSettings: {},
    status: [], moments: [], albums: [], photos: [], messages: [], events: [],
    milestones: [], timeline: [], articles: [], loveDays: [],
  };
}

export async function liveData(env) {
  try {
    // 分板块存储（content:<section>）；老数据仍兼容 site-content 聚合键。
    const parsed = await readContent(env);
    const source = { ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    const empty = emptySource();
    for (const key of Object.keys(empty)) if (!(key in source)) source[key] = empty[key];
    return projectContent(source);
  } catch (_) {
    return projectContent(emptySource());
  }
}
