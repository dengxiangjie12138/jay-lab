import { isAdmin } from '../../lib/auth.js';
import { getPhoto, handleError, queryId, reply } from '../../lib/posts.js';

export async function onRequest({ request, env }) {
  try {
    const id = queryId(request, 'id');
    let bytes = await getPhoto(env?.DB, id);
    if (!bytes && await isAdmin(request, env)) bytes = await getPhoto(env.DB, id, true);
    if (!bytes) return reply({ error: '找不到这张图片。' }, 404);
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin'
      }
    });
  } catch (error) {
    return handleError(error);
  }
}
