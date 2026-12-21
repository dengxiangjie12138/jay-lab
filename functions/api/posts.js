import { handleError, listPosts, queryId } from '../../lib/posts.js';

export async function onRequest({ request, env }) {
  try {
    return await listPosts(env?.DB, queryId(request, 'before'));
  } catch (error) {
    return handleError(error);
  }
}
