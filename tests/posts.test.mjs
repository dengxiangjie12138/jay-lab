import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getPhoto, managePosts } from '../lib/posts.js';
import { onRequest as publicPosts } from '../functions/api/posts.js';

// A 1 × 1 black JPEG.
const prefix = 'data:image/jpeg;base64,';
const image = prefix + '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5/ooooA//2Q==';
const draft = { action: 'savePost', status: 'draft', body: '内容', photos: [] };
const published = { ...draft, status: 'published' };
const ref = ({ id, version }) => ({ id, version });

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  const DB = {
    prepare(sql) {
      return { sql, args: [], bind(...args) { return { sql, args }; } };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(({ sql: query, args }) => ({
          success: true, results: sql.prepare(query).all(...args)
        }));
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const admin = async (data, status = 200) => {
    const res = await managePosts(DB, data);
    const result = await res.json();
    assert.equal(res.status, status, result.error);
    if (status >= 400) assert.equal(typeof result.error, 'string');
    return result;
  };
  const get = (query = '', method = 'GET') => publicPosts({
    request: new Request('http://localhost/api/posts' + query, { method }), env: { DB }
  });
  return { DB, sql, admin, get };
}

test('草稿仅管理员可见，公开后可读，编辑保留发布时间，撤稿立即隐藏', async t => {
  const { DB, get, admin } = setup(t);
  const { post } = await admin({ ...draft, title: '测试', body: '', photos: [image] }, 201);
  assert.equal(post.publishedAt, null);
  assert.equal(post.version, 1);
  assert.deepEqual((await admin({ action: 'listPosts' })).posts, [post]);
  assert.deepEqual(await (await get()).json(), { posts: [], nextBefore: null });
  assert.equal(await getPhoto(DB, post.photos[0]), null);
  assert.deepEqual(Buffer.from(await getPhoto(DB, post.photos[0], true)), Buffer.from(image.slice(prefix.length), 'base64'));
  const { post: visible } = await admin({ ...published, ...ref(post), photos: post.photos });
  assert.equal(visible.version, 2);
  assert.ok(visible.publishedAt >= post.createdAt);
  assert.deepEqual((await (await get()).json()).posts, [visible]);
  assert.deepEqual(Object.keys(visible).sort(), ['body','createdAt','id','photos','publishedAt','status','title','updatedAt','version']);
  const { post: edited } = await admin({ ...published, ...ref(visible), body: '修订', photos: post.photos });
  assert.equal(edited.publishedAt, visible.publishedAt);
  const { post: hidden } = await admin({ ...draft, ...ref(edited), photos: post.photos });
  assert.equal(hidden.publishedAt, null);
  assert.equal(await getPhoto(DB, post.photos[0]), null);
  assert.deepEqual((await (await get()).json()).posts, []);
});

test('照片不能跨文章使用，版本冲突不会增删图片，替换和删除清理旧图片', async t => {
  const { DB, admin, sql } = setup(t);
  const { post: a } = await admin({ ...published, photos: [image, image, image] }, 201);
  const { post: b } = await admin({ ...draft, photos: [image] }, 201);
  const [x, y, z] = a.photos;
  await admin({ ...published, ...ref(a), photos: b.photos }, 409);
  await admin({ ...published, ...ref(a), photos: [x, x] }, 400);
  assert.deepEqual((await admin({ action: 'listPosts' })).posts, [b, a]);
  const { post: newer } = await admin({ ...published, ...ref(a), photos: [z, image, x] });
  assert.deepEqual([newer.photos[0], newer.photos[2]], [z, x]);
  assert.ok(newer.photos[1] > b.photos[0]);
  assert.equal(await getPhoto(DB, y, true), null);
  await admin({ ...draft, ...ref(a), photos: [image] }, 409);
  await admin({ action: 'deletePost', ...ref(a) }, 409);
  assert.deepEqual((await admin({ action: 'listPosts' })).posts, [b, newer]);
  assert.deepEqual(await admin({ action: 'deletePost', ...ref(newer) }), { ok: true });
  assert.deepEqual(sql.prepare('SELECT id FROM post_photos').all().map(r => r.id), b.photos);
});

test('写图失败回滚整次修改', async t => {
  const { admin, sql } = setup(t);
  const { post } = await admin({ ...draft, photos: [image] }, 201);
  sql.exec("CREATE TRIGGER full BEFORE INSERT ON post_photos BEGIN SELECT RAISE(ABORT, 'full'); END");
  await admin({ ...published, ...ref(post), photos: [image] }, 503);
  assert.deepEqual((await admin({ action: 'listPosts' })).posts, [post]);
});

test('同时保存同一版本只能有一个成功，未成功的写入不会产生孤立图片', async t => {
  const { admin, sql, DB } = setup(t);
  const { post } = await admin(draft, 201);
  const responses = await Promise.all(['A', 'B'].map(title => managePosts(DB, {
    ...published, ...ref(post), title, photos: [image]
  })));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const saved = await responses.find(r => r.ok).json();
  assert.deepEqual((await admin({ action: 'listPosts' })).posts, [saved.post]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM post_photos').get().n, 1);
});

test('三张 400 KiB 照片各自存储，文章列表不包含二进制内容', async t => {
  const { admin, get, DB } = setup(t);
  const jpeg = Buffer.from(image.slice(prefix.length), 'base64');
  const parts = [jpeg.subarray(0, 2)];
  // Add legal JPEG comment segments before the original image data.
  for (let left = 400 * 1024 - jpeg.length; left > 0;) {
    const segment = Buffer.alloc(Math.min(left, 60000));
    segment.writeUInt16BE(0xfffe);
    segment.writeUInt16BE(segment.length - 2, 2);
    parts.push(segment);
    left -= segment.length;
  }
  parts.push(jpeg.subarray(2));
  const url = prefix + Buffer.concat(parts).toString('base64');
  const { post } = await admin({ ...published, photos: [url, url, url] }, 201);
  assert.equal(new Set(post.photos).size, 3);
  for (const id of post.photos) assert.equal((await getPhoto(DB, id)).length, 400 * 1024);
  assert.ok((await (await get()).text()).length < 1000);
});

test('按发布时刻和编号翻页，晚发布的旧草稿靠前，同毫秒及新插入文章均不影响游标', async t => {
  const { admin, get, sql } = setup(t);
  const { post } = await admin(draft, 201);
  for (let i = 0; i < 12; i++) await admin(published, 201);
  sql.exec('UPDATE posts SET publishedAt = 100 WHERE publishedAt IS NOT NULL');
  await admin({ ...published, ...ref(post) });
  const first = await (await get()).json();
  assert.deepEqual(first.posts.map(p => p.id), [1,13,12,11,10,9,8,7,6,5]);
  assert.equal(first.nextBefore, 5);
  await admin(published, 201);
  const page = await (await get('?before=5')).json();
  assert.deepEqual(page.posts.map(p => p.id), [4,3,2]);
  assert.equal(page.nextBefore, null);
  assert.deepEqual((await admin({ action: 'listPosts', before: 5 })).posts.map(p => p.id), [4,3,2,1]);
});

test('字段、图片格式、正文和查询参数边界', async t => {
  const { admin, get } = setup(t);
  for (const invalid of [
    { status: 'other' }, { title: '字'.repeat(101) }, { body: 'a'.repeat(20001) },
    { body: '  ' }, { body: 1 }, { photos: [image, image, image, image] }, { photos: [1] },
    { photos: [prefix + 'bm90IGEganBlZw=='] }, { photos: [prefix + '!'] }, { photos: [null] },
    { photos: ['data:image/png;base64,aaaa'] }, { id: 1 }, { version: 2 }, { id: -1, version: 1 }
  ]) await admin({ ...draft, ...invalid }, 400);
  await admin({ ...draft, photos: [prefix + Buffer.alloc(400 * 1024 + 1).toString('base64')] }, 413);
  await admin({ ...draft, title: '文'.repeat(100), body: '🌟'.repeat(20000) }, 201);
  for (const query of ['?before=1&before=2','?id=1','?before=0','?before=1.0','?before=9007199254740992']) {
    assert.equal((await get(query)).status, 400);
  }
  assert.equal((await get('', 'POST')).status, 405);
  assert.equal((await get()).headers.get('cache-control'), 'no-store');
  assert.equal((await publicPosts({ request: new Request('https://example.org/api/posts'), env: {} })).status, 503);
});

test('公开图片地址不可读取草稿，发布可读，撤稿不走缓存', async t => {
  const { onRequest } = await import('../functions/api/photo.js');
  const { DB, admin } = setup(t);
  const { post } = await admin({ ...draft, photos: [image] }, 201);
  const photo = (query = '?id=' + post.photos[0]) => onRequest({
    request: new Request('http://localhost/api/photo' + query), env: { DB }
  });
  assert.equal((await photo('?id=1&id=2')).status, 400);
  assert.equal((await photo('')).status, 400);
  assert.equal((await photo()).status, 404);
  const { post: visible } = await admin({ ...published, ...ref(post), photos: post.photos });
  const result = await photo();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(image.slice(prefix.length), 'base64'));
  await admin({ ...draft, ...ref(visible), photos: post.photos });
  assert.equal((await photo()).status, 404);
});
