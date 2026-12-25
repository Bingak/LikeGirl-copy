/**
 * 站点实时内容的 D1 分板块存储（绑定 env.DB，数据库 likegirl-content）。
 *
 * 早期所有板块（网站设置、相册、留言、清单、点滴…）都塞在一个
 * `site-content` 大 JSON 里，后来又拆成 KV 的 content:<section> 多个键。
 * 现在统一存到 D1：
 *
 *   content(section, value, updated_at)  -> 每个板块一行，value 是该板块的 JSON
 *   content_meta(key, value)            -> 元数据行，本模块固定使用 key='content:meta'
 *
 * 13 个顶层板块各占一行，读写都按板块进行，不再有聚合键，也不再回落 KV。
 * 这样后台改一条小数据只更新对应行，排查时也能直接看到某一块到底存在哪。
 */

export const SECTION_KEYS = [
  'site', 'location', 'status', 'moments', 'albums', 'photos', 'messages',
  'events', 'milestones', 'commentSettings', 'timeline',
  'articles', 'loveDays',
];

const SECTION_PREFIX = 'content:';
const INDEX_KEY = 'content:index';
const META_KEY = 'content:meta';
const LEGACY_CONTENT_KEY = 'site-content';
const LEGACY_META_KEY = 'site-content-meta';
const INDEX_VERSION = 2;

export const sectionKey = (section) => SECTION_PREFIX + section;
export const contentIndexKey = () => INDEX_KEY;
export const contentMetaKey = () => META_KEY;
export const legacyContentKey = () => LEGACY_CONTENT_KEY;
export const legacyMetaKey = () => LEGACY_META_KEY;

/**
 * 兼容旧调用：现在内容统一在 D1 的 env.DB 里，这里直接返回 DB 绑定（没有则 null）。
 * 注意返回值不再是 KV 对象，调用方应使用下面的 read/write 系列函数。
 */
export function contentKv(env) {
  return env?.DB || null;
}

const parse = (value) => {
  if (value == null) return null;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
};

/**
 * 读取整份内容。返回 null 表示「没有可用内容」，调用方应回落到构建快照。
 * 读取 SELECT section, value FROM content；任何一行的 JSON 解析失败都跳过，
 * 不会让整站白屏；没有任何有效行时返回 null。不查 KV，也没有聚合键回落。
 */
export async function readContent(env) {
  if (!env?.DB) return null;

  let rows;
  try {
    const result = await env.DB.prepare('SELECT section, value FROM content').all();
    rows = Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
  } catch { return null; }

  const content = {};
  for (const row of rows) {
    if (!row || !SECTION_KEYS.includes(row.section)) continue;
    if (typeof row.value !== 'string') continue;
    let value;
    // 只有 JSON 真正非法时才跳过；合法 JSON（含 null）按原样保留。
    try { value = JSON.parse(row.value); } catch { continue; }
    content[row.section] = value;
  }
  return Object.keys(content).length ? content : null;
}

/**
 * 按板块写入 D1。任何一次写入失败都会抛出，让上层返回 503 而不是假装成功。
 * 逐板块 await，方便测试用只实现 prepare()->bind()->run() 的 DB mock。
 * 返回 { sections: written, updatedAt }，当前调用方（git-admin.js）忽略返回值。
 */
export async function writeContent(env, content) {
  if (!env?.DB) throw new Error('Content storage is not configured');
  const source = content && typeof content === 'object' ? content : {};
  const written = [];
  const updatedAt = new Date().toISOString();
  const sql = 'INSERT INTO content (section,value,updated_at) VALUES (?,?,?) ON CONFLICT(section) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at';
  for (const key of SECTION_KEYS) {
    if (!Object.hasOwn(source, key)) continue;
    await env.DB.prepare(sql)
      .bind(key, JSON.stringify(source[key]), updatedAt)
      .run();
    written.push(key);
  }
  return { sections: written, updatedAt };
}

/**
 * 读取元数据。D1 中固定使用 key='content:meta'（与 contentMetaKey() 一致），
 * 不读取旧 KV 的 site-content-meta，也不做多键尝试。
 */
export async function readContentMeta(env) {
  if (!env?.DB) return null;
  let value;
  try {
    const stmt = env.DB.prepare('SELECT value FROM content_meta WHERE key = ?').bind(META_KEY);
    if (typeof stmt.all === 'function') {
      const result = await stmt.all();
      const rows = Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
      value = rows[0]?.value;
    } else if (typeof stmt.first === 'function') {
      const result = await stmt.first();
      value = result && typeof result === 'object' ? result.value : result;
    }
  } catch { return null; }
  const meta = parse(value);
  return meta && typeof meta === 'object' ? meta : null;
}

/** 元数据写入同样使用 UPSERT，key 固定为 'content:meta'。 */
export async function writeContentMeta(env, meta) {
  if (!env?.DB) throw new Error('Content storage is not configured');
  const sql = 'INSERT INTO content_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value';
  await env.DB.prepare(sql).bind(META_KEY, JSON.stringify(meta ?? null)).run();
}

/**
 * D1 里没有旧的聚合键，无需清理；保留导出以免调用方（git-admin.js）报错。
 */
export async function dropLegacyContent(env) {
  return;
}
