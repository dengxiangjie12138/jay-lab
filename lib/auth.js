const SITE = 'https://jay12138.pages.dev';
const LIFE = 7 * 86400;
const WINDOW = 15 * 60 * 1000;
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const encoder = new TextEncoder();
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);

export async function digest(input) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(input))));
}

function matches(a, b) {
  if (!validKey(a) || !validKey(b)) return false;
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b));
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function allowedHost(url) {
  return url.origin === SITE || (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && ['http:', 'https:'].includes(url.protocol));
}

export function json(data, status = 200, cookie) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return Response.json(data, { headers, status });
}

export function fail(status, error) {
  throw json({ error }, status);
}

const schema = [
  `CREATE TABLE IF NOT EXISTS admin_owner (
    id INTEGER PRIMARY KEY CHECK(id=1), account TEXT NOT NULL,
    salt TEXT NOT NULL, verifier TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY, expires INTEGER NOT NULL, generation TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_attempts (
    bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
  )`
];

async function run(db, ...queries) {
  const results = await db.batch([...schema.map(s => db.prepare(s)), ...queries]);
  if (results.some(r => !r.success)) throw new Error('D1 unavailable');
  return results.at(-1).results;
}

// The browser stretches the password with PBKDF2. Never store the transferable
// login key, including in session records. Changing salt revokes every session.
export async function makeOwner(username, key) {
  if (typeof username !== 'string' || !username.trim() || username.length > 100 || !validKey(key)) {
    fail(400, '登录信息格式错误。');
  }
  const salt = random();
  return [await digest('account:' + username.trim()), salt, await digest(salt + ':' + key)];
}

function cookieName(request) {
  return new URL(request.url).protocol === 'https:' ? '__Host-jay' : 'jay-local';
}
function cookie(request, token = '') {
  const name = cookieName(request);
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? LIFE : 0}` +
    (name === '__Host-jay' ? '; Secure' : '');
}
async function sessionId(request) {
  const prefix = cookieName(request) + '=';
  const raw = (request.headers.get('cookie') || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(prefix))?.slice(prefix.length);
  return validKey(raw) ? digest('session:' + raw) : null;
}
export async function isAdmin(request, env) {
  if (!env?.DB || !allowedHost(new URL(request.url))) return false;
  const token = await sessionId(request);
  if (!token) return false;
  const rows = await run(env.DB, env.DB.prepare(`SELECT 1 FROM admin_sessions s
    JOIN admin_owner o ON o.id=1 AND o.salt=s.generation
    WHERE s.token=? AND s.expires>?`).bind(token, Date.now()));
  return rows.length === 1;
}

export async function authenticate(request, db, data) {
  // Single-use, proof-bound provisioning. Never replace a configured account.
  if (validKey(data.setup) && validKey(data.password) &&
      matches(await digest(data.setup + ':' + data.password), '4b6813e47a685a98f6cdd8d56d5fce0b1e10ad151e67f3d246d30ebfe6aa56ca')) {
    const fields = await makeOwner(data.username, data.password);
    await run(db, db.prepare('INSERT OR IGNORE INTO admin_owner (id,account,salt,verifier) VALUES (1,?,?,?)')
      .bind(...fields));
  }
  const now = Date.now();
  // Reserve attempts atomically. Ignore client-supplied forwarding headers.
  const bucket = await digest('login:' + (request.headers.get('CF-Connecting-IP') || 'local'));
  const [owner] = await run(db,
    db.prepare('DELETE FROM admin_attempts WHERE expires<=?').bind(now),
    db.prepare(`INSERT INTO admin_attempts (bucket, attempts, expires) VALUES (?, 1, ?)
      ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 WHERE attempts<9`).bind(bucket, now + WINDOW),
    db.prepare(`SELECT account, salt, verifier, attempts FROM admin_owner JOIN admin_attempts
      ON bucket=? WHERE id=1`).bind(bucket));
  if (!owner) fail(503, '站长账号尚未配置。');
  if (owner.attempts > 8) fail(429, '尝试次数过多，请 15 分钟后再试。');
  const account = await digest('account:' +
    (typeof data.username === 'string' ? data.username.trim() : ''));
  const key = validKey(data.password) ? data.password : '';
  const verified = matches(await digest(owner.salt + ':' + key), owner.verifier);
  if (!verified || !matches(account, owner.account)) {
    fail(401, '账号或密码不正确。');
  }
  const reset = db.prepare('DELETE FROM admin_attempts WHERE bucket=?').bind(bucket);
  const token = random();
  const rows = await run(db, reset,
    db.prepare('DELETE FROM admin_sessions WHERE expires<=? OR token=?').bind(now, await sessionId(request) || ''),
    db.prepare(`INSERT INTO admin_sessions (token, expires, generation)
      SELECT ?, ?, salt FROM admin_owner WHERE salt=? RETURNING expires`)
      .bind(await digest('session:' + token), now + LIFE * 1000, owner.salt));
  if (!rows.length) fail(409, '密码已更改，请重新登录。');
  return json({ authenticated: true }, 200, cookie(request, token));
}

export async function logout(request, db) {
  const token = await sessionId(request);
  if (token) await run(db, db.prepare('DELETE FROM admin_sessions WHERE token=?').bind(token));
  return json({ ok: true }, 200, cookie(request));
}
