const PAGE_SIZE = 10;
const PHOTO_LIMIT = 400 * 1024;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

const schema = [
  `CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft','published')),
    version INTEGER NOT NULL DEFAULT 1,
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, publishedAt INTEGER,
    writeToken TEXT NOT NULL UNIQUE
  )`,
  'CREATE INDEX IF NOT EXISTS posts_publication ON posts(status, publishedAt, id)',
  `CREATE TABLE IF NOT EXISTS post_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    postId INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, jpeg BLOB NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS post_photos_order ON post_photos(postId, position)'
];

// Fetch ordered IDs only. Image bytes never travel with an article list.
const selectPosts = `SELECT id, title, body, status, version, createdAt, updatedAt, publishedAt,
  (SELECT json_group_array(id) FROM (
    SELECT id FROM post_photos WHERE postId = p.id ORDER BY position
  )) AS photos FROM posts AS p`;

async function batch(db, statements) {
  const results = await db.batch([...schema.map(sql => db.prepare(sql)), ...statements]);
  if (results.some(r => !r.success)) throw new Error('D1 unavailable');
  return results.at(-1).results;
}

export function reply(data, status = 200) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (status === 405) headers.Allow = 'GET';
  return Response.json(data, { status, headers });
}

function fail(status, error) {
  throw reply({ error }, status);
}

export function handleError(error) {
  return error instanceof Response ? error : reply({ error: '文章服务暂时不可用，请稍后再试。' }, 503);
}

const positiveInt = n => Number.isSafeInteger(n) && n > 0;

export function queryId(request, key) {
  if (request.method !== 'GET') fail(405, '此地址仅支持读取。');
  const params = new URL(request.url).searchParams;
  const raw = params.get(key);
  if (key === 'before' && !params.toString()) return undefined;
  if ([...params].length !== 1 || !/^[1-9]\d*$/.test(raw) || !positiveInt(Number(raw))) {
    fail(400, '请求参数无效，请刷新页面。');
  }
  return Number(raw);
}

function article(row) {
  return { ...row, photos: JSON.parse(row.photos) };
}

export async function listPosts(db, before, includeDrafts = false) {
  if (before !== undefined && !positiveInt(before)) fail(400, '分页参数无效。');
  let rows;
  if (includeDrafts) {
    rows = await batch(db, [db.prepare(`${selectPosts} WHERE id < ? ORDER BY id DESC LIMIT ?`)
      .bind(before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1)]);
  } else {
    // An older draft may be published today. Resolve the ID to its publication
    // tuple in this same snapshot; id breaks ties within a millisecond.
    const cursor = before === undefined ? '' : `AND (publishedAt, id) <
      (SELECT publishedAt, id FROM posts WHERE id = ? AND status = 'published')`;
    const args = before === undefined ? [] : [before];
    rows = await batch(db, [db.prepare(`${selectPosts} WHERE status = 'published' ${cursor}
      ORDER BY publishedAt DESC, id DESC LIMIT ?`).bind(...args, PAGE_SIZE + 1)]);
  }
  return reply({
    posts: rows.slice(0, PAGE_SIZE).map(article),
    nextBefore: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1].id : null
  });
}

export async function getPhoto(db, id, includeDrafts = false) {
  const filter = includeDrafts ? '' : "AND p.status = 'published'";
  const [row] = await batch(db, [db.prepare(`SELECT f.jpeg FROM post_photos f
    JOIN posts p ON p.id = f.postId WHERE f.id = ? ${filter}`).bind(id)]);
  return row ? new Uint8Array(row.jpeg) : null;
}

// Check JPEG framing, nonzero dimensions and a scan before accepting a data URL.
function isJpeg(bytes) {
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return false;
  let frame = false;
  for (let i = 2; i + 4 < bytes.length - 2;) {
    if (bytes[i++] !== 255) return false;
    while (bytes[i] === 255) i++;
    const marker = bytes[i++];
    const size = bytes[i] * 256 + bytes[i + 1];
    if (size < 2 || i + size >= bytes.length - 2) return false;
    if (marker >= 0xc0 && marker <= 0xc3) {
      frame = size >= 11 && (bytes[i + 3] || bytes[i + 4]) && (bytes[i + 5] || bytes[i + 6]);
    }
    if (marker === 0xda) return Boolean(frame) && size >= 8;
    i += size;
  }
  return false;
}

function decodePhoto(value) {
  if (positiveInt(value)) return value;
  if (typeof value !== 'string' || !value.startsWith(JPEG_PREFIX)) fail(400, '请上传 JPEG 图片。');
  const encoded = value.slice(JPEG_PREFIX.length);
  if (encoded.length > Math.ceil(PHOTO_LIMIT / 3) * 4) fail(413, '每张图片最大为 400 KiB。');
  let binary;
  try {
    binary = atob(encoded);
  } catch {
    fail(400, '图片编码无效，请重新选择。');
  }
  if (binary.length > PHOTO_LIMIT) fail(413, '每张图片最大为 400 KiB。');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  if (btoa(binary) !== encoded || !isJpeg(bytes)) fail(400, '图片格式无效，请重新选择 JPEG 图片。');
  return bytes;
}

function checkVersion({ id, version }) {
  if (!positiveInt(id) || !positiveInt(version)) fail(400, '请提供正确的文章编号和版本。');
}

async function save(db, data) {
  const { id, version, title = '', body, status, photos } = data;
  const edit = id !== undefined;
  if (edit || version !== undefined) checkVersion(data);
  if (status !== 'draft' && status !== 'published') fail(400, '请选择草稿或发布。');
  if (typeof title !== 'string' || title.length > 200 || [...title].length > 100 || /[\r\n\0\p{Cs}]/u.test(title)) {
    fail(400, '标题须为不超过 100 个字符的单行文字。');
  }
  if (typeof body !== 'string' || body.length > 40000 || [...body].length > 20000 || /[\0\p{Cs}]/u.test(body)) {
    fail(400, '正文须为不超过 20000 个字符的文字。');
  }
  if (!Array.isArray(photos) || photos.length > 3) fail(400, '请提供图片列表，最多 3 张。');
  if (!photos.length && /^[\s\p{Default_Ignorable_Code_Point}]*$/u.test(body)) {
    fail(400, '请填写正文或添加图片。');
  }
  const images = photos.map(decodePhoto);
  const keep = images.filter(positiveInt);
  if ((!edit && keep.length) || new Set(keep).size !== keep.length) fail(400, '图片编号无效或重复。');

  const now = Date.now();
  const published = status === 'published' ? now : null;
  const token = crypto.randomUUID();
  const ids = keep.map(() => '?').join(',');
  const statements = [];
  // Every photo mutation depends on this write's fresh token. A lost version
  // race or a foreign image ID leaves the entire batch without a matching row.
  const target = '(SELECT id FROM posts WHERE writeToken = ?)';
  if (edit) {
    const ownership = keep.length ? `AND (SELECT count(*) FROM post_photos
      WHERE postId = posts.id AND id IN (${ids})) = ${keep.length}` : '';
    statements.push(db.prepare(`UPDATE posts SET title = ?, body = ?, status = ?, updatedAt = ?,
      publishedAt = CASE WHEN ? IS NULL THEN NULL ELSE coalesce(publishedAt, ?) END,
      version = version + 1, writeToken = ? WHERE id = ? AND version = ? ${ownership}`)
      .bind(title.trim(), body, status, now, published, published, token, id, version, ...keep));
    const removed = keep.length ? `AND id NOT IN (${ids})` : '';
    statements.push(db.prepare(`DELETE FROM post_photos WHERE postId = ${target} ${removed}`)
      .bind(token, ...keep));
  } else {
    statements.push(db.prepare(`INSERT INTO posts (title,body,status,createdAt,updatedAt,publishedAt,writeToken)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(title.trim(), body, status, now, now, published, token));
  }
  images.forEach((image, position) => {
    statements.push(positiveInt(image)
      ? db.prepare(`UPDATE post_photos SET position = ? WHERE postId = ${target} AND id = ?`)
        .bind(position, token, image)
      : db.prepare('INSERT INTO post_photos (postId, position, jpeg) SELECT id, ?, ? FROM posts WHERE writeToken = ?')
        .bind(position, image, token));
  });
  statements.push(db.prepare(`${selectPosts} WHERE writeToken = ?`).bind(token));
  const [row] = await batch(db, statements);
  if (!row) fail(409, '文章已更改、删除或图片已失效，请刷新后重试。');
  return reply({ post: article(row) }, edit ? 200 : 201);
}

export async function managePosts(db, data) {
  try {
    if (!db) fail(503, '文章服务暂未连接。');
    if (data?.action === 'listPosts') return await listPosts(db, data.before, true);
    if (data?.action === 'savePost') return await save(db, data);
    if (data?.action === 'deletePost') {
      checkVersion(data);
      const rows = await batch(db, [db.prepare('DELETE FROM posts WHERE id = ? AND version = ? RETURNING id')
        .bind(data.id, data.version)]);
      if (!rows.length) fail(409, '文章已更改或删除，请刷新后重试。');
      return reply({ ok: true });
    }
    fail(400, '不支持此文章操作。');
  } catch (error) {
    return handleError(error);
  }
}
