const PAGE_SIZE = 10;
const MAX_BYTES = 8192;
const PRODUCTION = 'https://jay12138.pages.dev';
const FIELDS = 'id, name, body, createdAt';

function json(data, status = 200) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (status === 405) headers.Allow = 'GET, POST';
  return Response.json(data, { status, headers });
}

function fail(status, error) {
  throw json({ error }, status);
}

// D1 executes the schema checks and the query together, including on first use.
async function query(db, statement) {
  const [, , result] = await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, body TEXT NOT NULL,
      createdAt INTEGER NOT NULL, bodyHash BLOB NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS messages_time ON messages(createdAt)'),
    statement
  ]);
  if (!result.success) throw new Error('D1 unavailable');
  return result.results;
}

async function list(db, params) {
  const before = params.get('before');
  if ([...params].length !== (before === null ? 0 : 1) ||
      (before !== null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))))) {
    fail(400, '分页参数无效，请刷新页面。');
  }
  const rows = await query(db, db.prepare(`SELECT ${FIELDS} FROM messages
    WHERE id < ? ORDER BY id DESC LIMIT ?`).bind(
    before === null ? Number.MAX_SAFE_INTEGER : Number(before), PAGE_SIZE + 1
  ));
  return json({
    messages: rows.slice(0, PAGE_SIZE),
    nextBefore: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1].id : null
  });
}

async function readForm(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, '请使用网页上的留言表单提交。');
  }
  if (Number(request.headers.get('content-length')) > MAX_BYTES) fail(413, '提交内容过大。');
  if (!request.body) fail(400, '请填写留言内容。');
  // Bound the actual stream as Content-Length can be absent.
  const bytes = new Uint8Array(MAX_BYTES);
  let size = 0;
  for await (const chunk of request.body) {
    if (size + chunk.length > MAX_BYTES) fail(413, '提交内容过大。');
    bytes.set(chunk, size);
    size += chunk.length;
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    fail(400, '留言格式有误，请重试。');
  }
  if (!data || typeof data.body !== 'string' || Object.keys(data).some(key =>
    !['name', 'body', 'website'].includes(key) || typeof data[key] !== 'string'
  ) || data.website) fail(400, '留言格式有误，请检查后重试。');

  const name = (data.name || '').trim().normalize() || '匿名访客';
  const body = data.body.replace(/\r\n?/g, '\n').trim().normalize();
  const invalid = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Bidi_Control}\p{Cs}]/u;
  const blank = /^[\s\p{Default_Ignorable_Code_Point}\p{M}]*$/u;
  if (blank.test(name) || /[\t\n\u2028\u2029]/.test(name) || [...name].length > 20) {
    fail(400, '昵称请使用不超过 20 个字符的单行文字。');
  }
  if (blank.test(body) || [...body].length > 500) fail(400, '请填写 1 至 500 个字符的留言。');
  if (invalid.test(name) || invalid.test(body)) fail(400, '请移除不支持的控制字符。');
  if (/https?:\/\/|www\./i.test(name) || (body.match(/https?:\/\/(?:www\.)?|www\./gi) || []).length > 1) {
    fail(400, '昵称中请勿填写网址，每条留言最多包含一个链接。');
  }
  return { name, body };
}

async function post(db, request, url) {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    ['http:', 'https:'].includes(url.protocol);
  if ((url.origin !== PRODUCTION && !local) || request.headers.get('origin') !== url.origin) {
    fail(403, '请在本站的留言页面提交。');
  }
  if (url.search) fail(400, '留言地址无效，请刷新页面。');
  const { name, body } = await readForm(request);
  const normalized = body.normalize('NFKC').toLowerCase().replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, '');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized)));
  const now = Date.now();
  // One guarded insert for both limits. No IP addresses or client identifiers.
  const [message] = await query(db, db.prepare(`INSERT INTO messages (name, body, createdAt, bodyHash)
    SELECT ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM messages WHERE createdAt > ? AND bodyHash = ?)
      AND (SELECT count(*) FROM messages WHERE createdAt > ?) < 12
    RETURNING ${FIELDS}`).bind(name, body, now, hash, now - 600000, hash, now - 60000));
  if (!message) fail(429, '请勿重复留言。如提交过于频繁，请稍后再试。');
  return json({ message }, 201);
}

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    if (origin !== null && origin !== url.origin) fail(403, '请从本站访问留言板。');
    if (!['GET', 'POST'].includes(request.method)) fail(405, '不支持此请求方式。');
    if (!env?.DB) fail(503, '留言板暂未连接，请稍后再试。');
    if (request.method === 'GET') return await list(env.DB, url.searchParams);
    return await post(env.DB, request, url);
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: '留言板暂时不可用，请稍后再试。' }, 503);
  }
}
