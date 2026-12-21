import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { makeOwner } from '../lib/auth.js';
import { onRequest as admin } from '../functions/api/admin.js';
import { onRequest as messages } from '../functions/api/messages.js';

const key = () => randomBytes(32).toString('hex');

// Invoke the Pages handlers directly. Each test owns its in-memory database.
async function setup(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const DB = {
    prepare(sql) {
      return { sql, args: [], bind(...args) { return { sql, args }; } };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(({ sql, args }) => ({
          success: true, results: sqlite.prepare(sql).all(...args)
        }));
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
  async function call(data, { cookie, status = 200, host = 'https://localhost', origin = host,
    guest = false, query = '', type = 'application/json' } = {}) {
    const headers = new Headers();
    if (cookie) headers.set('cookie', cookie);
    if (origin) headers.set('origin', origin);
    if (data !== undefined) headers.set('content-type', type);
    const request = new Request(host + (guest ? '/api/messages' : '/api/admin') + query, {
      method: data === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(data)
    });
    const res = await (guest ? messages : admin)({ request, env: { DB } });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.has('access-control-allow-origin'), false);
    const body = await res.json();
    assert.equal(res.status, status, body.error);
    if (status >= 400) assert.equal(typeof body.error, 'string');
    const setCookie = res.headers.get('set-cookie');
    return { body, setCookie, cookie: setCookie?.split(';')[0] };
  }
  const login = { action: 'login', username: 'test-owner', password: key() };
  // Exercise the real schema initializer, then seed a synthetic account.
  await call(login, { status: 503 });
  sqlite.exec('DELETE FROM admin_attempts');
  sqlite.prepare('INSERT INTO admin_owner (id,account,salt,verifier) VALUES (1,?,?,?)')
    .run(...await makeOwner(login.username, login.password));
  const session = async cookie => (await call(undefined, { cookie })).body.authenticated;
  const signIn = async () => (await call(login)).cookie;
  const send = async body => (await call({ body }, { guest: true, status: 201 })).body.message;
  const list = async before => (await call(undefined, { guest: true, query: before ? '?before=' + before : '' })).body;
  return { sqlite, call, login, session, signIn, send, list };
}

test('登录签发安全 Cookie，再登录替换旧会话，退出和过期后均失效', async t => {
  const { sqlite, call, login, session, signIn } = await setup(t);
  assert.equal(await session(), false);
  await call({ ...login, username: 'someone-else' }, { status: 401 });
  const first = await call(login);
  assert.deepEqual(first.body, { authenticated: true });
  assert.match(first.cookie, /^__Host-jay=[0-9a-f]{64}$/);
  for (const flag of ['Path=/', 'HttpOnly', 'SameSite=Strict', 'Secure', 'Max-Age=604800']) {
    assert.ok(first.setCookie.split('; ').includes(flag));
  }
  assert.equal(await session('unrelated=x; ' + first.cookie), true);
  const second = await call(login, { cookie: first.cookie });
  assert.equal(await session(first.cookie), false);
  assert.equal(await session(second.cookie), true);
  const out = await call({ action: 'logout' }, { cookie: second.cookie });
  assert.match(out.setCookie, /Max-Age=0/);
  assert.equal(await session(second.cookie), false);
  const expired = await signIn();
  sqlite.exec('UPDATE admin_sessions SET expires=0');
  assert.equal(await session(expired), false);
});

test('连续错误登录触发限流，窗口过期后正常登录并清除计数', async t => {
  const { sqlite, call, login } = await setup(t);
  const invalid = { ...login, password: key() };
  for (let i = 0; i < 8; i++) await call(invalid, { status: 401 });
  await call(invalid, { status: 429 });
  await call(login, { status: 429 });
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM admin_sessions').get().n, 0);
  sqlite.exec('UPDATE admin_attempts SET expires=0');
  await call(login);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM admin_attempts').get().n, 0);
});

test('未登录不可管理，登录后仍拦截跨站、缺少来源、预览站点和非 JSON 请求', async t => {
  const { call, signIn, session } = await setup(t);
  for (const action of ['listPosts','savePost','deletePost','listMessages','updateMessage','deleteMessage']) {
    await call({ action, id: 1 }, { status: 401 });
  }
  const cookie = await signIn();
  for (const options of [{ origin: null }, { origin: 'https://example.org' }, { host: 'https://preview.example.org' }, { query: '?x=1' }]) {
    await call({ action: 'logout' }, { cookie, status: 403, ...options });
  }
  await call({ action: 'logout' }, { cookie, status: 415, type: 'text/plain' });
  assert.equal(await session(cookie), true);
});

test('数据库重新配置站长账号后所有旧会话自动失效', async t => {
  const { sqlite, login, signIn, session } = await setup(t);
  const cookie = await signIn();
  const other = await signIn();
  assert.equal(await session(other), true);
  sqlite.prepare('UPDATE admin_owner SET account=?,salt=?,verifier=? WHERE id=1')
    .run(...await makeOwner(login.username, login.password));
  assert.equal(await session(cookie), false);
  assert.equal(await session(other), false);
  assert.equal(await session(await signIn()), true);
});

test('公开留言仅展示有效置顶和回复，隐藏、恢复、清空回复与删除同步到前后台', async t => {
  const { call, signIn, send, list } = await setup(t);
  const cookie = await signIn();
  const original = await send('测试留言');
  const { id } = original;
  const update = async fields => (await call({ action: 'updateMessage', id, ...fields }, { cookie })).body.message;
  const inbox = async () => (await call({ action: 'listMessages' }, { cookie })).body.messages;
  assert.deepEqual(Object.keys(original).sort(), ['body','createdAt','id','name']);
  assert.deepEqual((await list()).messages, [original]);
  const [initial] = await inbox();
  assert.deepEqual(Object.keys(initial).sort(), ['body','createdAt','hidden','id','name','pinned','repliedAt','reply']);
  assert.equal(initial.hidden, false);
  assert.equal(initial.pinned, false);
  for (const fields of [{}, { hidden: 1 }, { pinned: 'yes' }, { reply: '字'.repeat(1001) }]) {
    await call({ action: 'updateMessage', id, ...fields }, { cookie, status: 400 });
  }
  assert.deepEqual(await inbox(), [initial]);
  assert.equal((await update({ pinned: true })).pinned, true);
  const { reply, repliedAt } = await update({ reply: '谢谢！' });
  assert.equal(reply, '谢谢！');
  assert.ok(Number.isSafeInteger(repliedAt) && repliedAt >= original.createdAt);
  const visible = { ...original, pinned: true, reply, repliedAt };
  assert.deepEqual((await list()).messages, [visible]);
  await update({ hidden: true });
  assert.deepEqual((await list()).messages, []);
  assert.deepEqual(await inbox(), [{ ...visible, hidden: true }]);
  await update({ hidden: false });
  assert.deepEqual((await list()).messages, [visible]);
  await update({ pinned: false, reply: '' });
  assert.deepEqual((await list()).messages, [original]);
  assert.deepEqual(await inbox(), [initial]);
  const result = await call({ action: 'deleteMessage', id }, { cookie });
  assert.deepEqual(result.body, { ok: true });
  assert.deepEqual((await list()).messages, []);
  assert.deepEqual(await inbox(), []);
  await call({ action: 'updateMessage', id, hidden: false }, { cookie, status: 404 });
  await call({ action: 'deleteMessage', id }, { cookie, status: 404 });
});

test('置顶旧留言后前后台翻页不重复或遗漏，隐藏记录仅在后台出现', async t => {
  const { call, signIn, send, list, sqlite } = await setup(t);
  const cookie = await signIn();
  const ids = [];
  for (let n = 1; n <= 24; n++) {
    if (n === 13) sqlite.exec('UPDATE messages SET createdAt=createdAt-61000');
    ids.push((await send('第 ' + n + ' 条')).id);
  }
  await call({ action: 'updateMessage', id: 1, pinned: true }, { cookie });
  await call({ action: 'updateMessage', id: 8, hidden: true }, { cookie });
  async function collect(read) {
    const rows = [];
    let before;
    do {
      const page = await read(before);
      rows.push(...page.messages.map(m => m.id));
      before = page.nextBefore;
      assert.ok(before === null || (before === rows.at(-1) && page.messages.length > 0));
      assert.ok(rows.length <= ids.length);
    } while (before !== null);
    return rows;
  }
  const visible = await collect(list);
  assert.deepEqual(visible, [1, ...ids.slice(1).reverse().filter(id => id !== 8)]);
  for (let id = 2; id <= 12; id++) {
    await call({ action: 'updateMessage', id, pinned: true }, { cookie });
  }
  assert.deepEqual(await collect(list), [
    ...ids.slice(0, 12).reverse().filter(id => id !== 8), ...ids.slice(12).reverse()
  ]);
  const all = await collect(async before =>
    (await call({ action: 'listMessages', before }, { cookie })).body);
  assert.deepEqual(all, ids.reverse());
});
