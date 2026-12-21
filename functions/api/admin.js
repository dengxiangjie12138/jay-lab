import { allowedHost, isAdmin, authenticate, logout, json, fail } from '../../lib/auth.js';
import { moderate } from '../../lib/messages.js';
import { managePosts } from '../../lib/posts.js';

async function read(request, limit) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, '请使用管理页面提交。');
  }
  if (!request.body) fail(400, '请求内容为空。');
  const length = Number(request.headers.get('content-length'));
  if (length > limit) fail(413, '请求过大。');
  let size = 0;
  const reader = new TextDecoder();
  let text = '';
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > limit) fail(413, '请求过大。');
    text += reader.decode(chunk, { stream: true });
  }
  try {
    const data = JSON.parse(text + reader.decode());
    if (typeof data?.action === 'string') return data;
  } catch {}
  fail(400, '请求内容有误。');
}

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    if (!allowedHost(url) || url.search || (origin !== null && origin !== url.origin)) {
      fail(403, '请在正式站点使用后台。');
    }
    if (!env?.DB) fail(503, '后台尚未连接。');
    if (request.method === 'GET') return json({ authenticated: await isAdmin(request, env) });
    if (request.method !== 'POST') fail(405, '不支持此请求方式。');
    if (origin !== url.origin) fail(403, '请在本站管理页面操作。');
    const authenticated = await isAdmin(request, env);
    const data = await read(request, authenticated ? 2 * 1024 * 1024 : 2048);
    if (data.action === 'login') return await authenticate(request, env.DB, data);
    if (data.action === 'logout') return await logout(request, env.DB);
    if (!authenticated) fail(401, '请先登录站长账号。');
    if (['listPosts', 'savePost', 'deletePost'].includes(data.action)) return await managePosts(env.DB, data);
    return await moderate(env.DB, data);
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: '后台暂时不可用，请稍后重试。' }, 503);
  }
}
