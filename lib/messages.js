import { fail, json } from './auth.js';

const PAGE_SIZE = 10;
const positiveId = id => Number.isSafeInteger(id) && id > 0;

// Keep existing guestbook rows intact when adding moderation.
const schema = [
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, body TEXT NOT NULL,
    createdAt INTEGER NOT NULL, bodyHash BLOB NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS messages_time ON messages(createdAt)',
  `CREATE TABLE IF NOT EXISTS message_meta (
    messageId INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    hidden INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
    reply TEXT NOT NULL DEFAULT '', repliedAt INTEGER
  )`
];

export async function query(db, ...statements) {
  const results = await db.batch([...schema.map(sql => db.prepare(sql)), ...statements]);
  if (results.some(r => !r.success)) throw new Error('D1 unavailable');
  return results.at(-1).results;
}

const joined = `SELECT m.id, m.name, m.body, m.createdAt,
  coalesce(a.hidden, 0) AS hidden, coalesce(a.pinned, 0) AS pinned,
  coalesce(a.reply, '') AS reply, a.repliedAt
  FROM messages m LEFT JOIN message_meta a ON m.id=a.messageId`;

function message(row, admin) {
  const { id, name, body, createdAt, hidden, pinned, reply, repliedAt } = row;
  const data = { id, name, body, createdAt };
  if (admin) data.hidden = Boolean(hidden);
  if (admin || pinned) data.pinned = Boolean(pinned);
  if (admin || reply) Object.assign(data, { reply, repliedAt });
  return data;
}

export async function listMessages(db, before, admin = false) {
  if (before !== undefined && !positiveId(before)) fail(400, '分页参数无效，请刷新。');
  // Public order is pinned first, then newest. Use the same tuple for the cursor.
  const sql = admin
    ? `${joined} WHERE m.id < ? ORDER BY m.id DESC LIMIT ?`
    : `SELECT * FROM (${joined}) WHERE hidden=0 AND (pinned,id) <
       (coalesce((SELECT pinned FROM message_meta WHERE messageId=?),0),?)
       ORDER BY pinned DESC, id DESC LIMIT ?`;
  const args = admin ? [before ?? Number.MAX_SAFE_INTEGER] : [before ?? null, before ?? Number.MAX_SAFE_INTEGER];
  const firstPage = !admin && before === undefined;
  const stmt = firstPage
    ? db.prepare(`SELECT * FROM (${joined}) WHERE hidden=0 ORDER BY pinned DESC,id DESC LIMIT ?`).bind(PAGE_SIZE+1)
    : db.prepare(sql).bind(...args, PAGE_SIZE+1);
  const rows = await query(db, stmt);
  return json({
    messages: rows.slice(0, PAGE_SIZE).map(row => message(row, admin)),
    nextBefore: rows.length > PAGE_SIZE ? rows[PAGE_SIZE-1].id : null
  });
}

export async function moderate(db, data) {
  if (data.action === 'listMessages') return listMessages(db, data.before, true);
  if (!positiveId(data.id)) fail(400, '请指定一条留言。');
  if (data.action === 'deleteMessage') {
    const rows = await query(db,
      db.prepare('DELETE FROM message_meta WHERE messageId=?').bind(data.id),
      db.prepare('DELETE FROM messages WHERE id=? RETURNING id').bind(data.id));
    if (!rows.length) fail(404, '留言不存在。');
    return json({ ok: true });
  }
  if (data.action !== 'updateMessage') fail(400, '不支持此操作。');
  const fields = [], values = [];
  for (const field of ['hidden', 'pinned']) {
    if (!(field in data)) continue;
    if (typeof data[field] !== 'boolean') fail(400, '请选择有效状态。');
    fields.push(field);
    values.push(Number(data[field]));
  }
  if ('reply' in data) {
    if (typeof data.reply !== 'string' || [...data.reply].length > 1000 || /[\0\p{Cs}]/u.test(data.reply)) {
      fail(400, '回复最多 1000 字。');
    }
    const reply = data.reply.trim();
    fields.push('reply', 'repliedAt');
    values.push(reply, reply ? Date.now() : null);
  }
  if (!fields.length) fail(400, '请选择要更新的内容。');
  const [result] = await query(db,
    db.prepare(`INSERT INTO message_meta (messageId,${fields.join(',')})
      SELECT id,${fields.map(() => '?').join(',')} FROM messages WHERE id=?
      ON CONFLICT(messageId) DO UPDATE SET ${fields.map(f => f + '=excluded.' + f).join(',')}`)
      .bind(...values, data.id),
    db.prepare(joined + ' WHERE m.id=?').bind(data.id));
  if (!result) fail(404, '留言不存在。');
  return json({ message: message(result, true) });
}
