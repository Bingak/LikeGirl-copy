/* Canonical editor document compatibility normalizer. Public API shaping remains in live-content.js. */
export const ROOT_KEYS = ['site', 'location', 'status', 'moments', 'albums', 'photos', 'messages', 'events', 'milestones', 'commentSettings', 'timeline', 'articles', 'loveDays'];
export const CONTENT_SCHEMA = {
  version: 1,
  aliases: { site: { copyright: ['Copyright'] }, events: { name: ['eventname'] }, photos: { album_code: ['album_id'] } },
  roots: { site: 'object', location: 'object', status: 'array', moments: 'array', albums: 'array', photos: 'array', messages: 'array', events: 'array', milestones: 'array', commentSettings: 'object', timeline: 'array', articles: 'array', loveDays: 'array' }
};
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const asList = value => Array.isArray(value) ? value : [];
const nonEmpty = (...values) => values.find(value => value !== undefined && value !== null && value !== '');
function normalizePhoto(row) {
  const photo = { ...row };
  if (photo.album_code == null || photo.album_code === '') {
    if (photo.album_id != null && photo.album_id !== '') photo.album_code = photo.album_id;
  }
  if ((photo.photo_lng == null || photo.photo_lat == null) && Array.isArray(photo.coords) && photo.coords.length === 2) {
    photo.photo_lng ??= photo.coords[0]; photo.photo_lat ??= photo.coords[1];
  }
  return photo;
}
export function normalizeContent(input) {
  if (!record(input)) throw new TypeError('site-content must be an object');
  const content = { ...input };
  for (const [key, shape] of Object.entries(CONTENT_SCHEMA.roots)) {
    const value = content[key];
    const valid = Array.isArray(shape) ? shape.some(type => type === 'array' ? Array.isArray(value) : record(value)) : shape === 'array' ? Array.isArray(value) : record(value);
    if (!valid) continue; // Keep validator responsible for rejecting invalid root contracts.
  }
  content.site = { ...(record(input.site) ? input.site : {}) };
  content.site.copyright = nonEmpty(content.site.copyright, content.site.Copyright, '2026 Boy & Girl 版权所有');
  delete content.site.Copyright;
  content.events = asList(input.events).map(row => {
    if (!record(row)) return row;
    const event = { city: '', location: '', coords: [null, null], ...row, name: nonEmpty(row.name, row.eventname, '') };
    delete event.icon;
    if (event.imgurl === '0' || event.imgurl === '') event.imgurl = [];
    return event;
  });
  content.status = asList(input.status).map(row => {
    if (!record(row)) return row;
    const status = { ...row };
    delete status.emoji;
    return status;
  });
  content.photos = asList(input.photos).map(row => record(row) ? normalizePhoto(row) : row);
  content.messages = asList(input.messages).map(row => {
    if (!record(row)) return row;
    const message = { ...row };
    if (!message.timeStr && !message.time_str && Number.isFinite(Number(message.timestamp)) && Number(message.timestamp) > 0) {
      const timestamp = Number(message.timestamp);
      const millis = timestamp < 1e12 ? timestamp * 1000 : timestamp;
      if (millis >= -8640000000000000 && millis <= 8640000000000000) {
        try { message.timeStr = new Date(millis).toISOString(); } catch { /* preserve invalid legacy timestamps */ }
      }
    }
    return message;
  });
  return content;
}
