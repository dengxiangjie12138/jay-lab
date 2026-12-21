import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { onRequest } from '../functions/api/messages.js'

// D1 runs prepared statements in batch order against the same database.
function guestbook(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  const DB = {
    prepare(sql) {
      return { sql, values: [], bind(...values) { return { sql, values } } }
    },
    async batch(statements) {
      return statements.map(({ sql, values }) => ({
        success: true, results: sqlite.prepare(sql).all(...values)
      }))
    }
  }
  return async (data, query = '', origin = 'http://localhost') => {
    const init = data === undefined ? {} : {
      method: 'POST', headers: {origin, 'content-type':'application/json'}, body: JSON.stringify(data)
    }
    const request = new Request('http://localhost/api/messages' + query, init)
    const res = await onRequest({request, env:{ DB }})
    assert.equal(res.headers.get('cache-control'), 'no-store')
    return {status:res.status, ...await res.json()}
  }
}

test('公开读取、匿名发布和重复内容限制', async t => {
  const api = guestbook(t)
  assert.deepEqual(await api(), {status:200, messages:[], nextBefore:null})
  const body = '第一条留言 👋'
  const { message } = await api({body})
  assert.equal(message.name, '匿名访客')
  assert.equal(message.body, body)
  assert.deepEqual(Object.keys(message).sort(), ['body','createdAt','id','name'])
  assert.equal((await api({body, name:'小林'})).status, 429)
  assert.deepEqual((await api()).messages, [message])
})

test('昵称与正文校验、来源校验和隐藏字段', async t => {
  const api = guestbook(t)
  const body = '测试'
  assert.equal((await api({body}, '', 'https://example.org')).status,403)
  for (const input of [{body:' '},{body:'a'.repeat(501)},{body, name:'名'.repeat(21)},{body, website:'spam'}]) {
    assert.equal((await api(input)).status,400)
  }
  assert.equal((await api({body:'🍎'.repeat(500)})).status,201)
  assert.equal((await api(undefined, '?before=-1')).status,400)
})

test('首次请求可写、全站频率上限与翻页', async t => {
  const api = guestbook(t)
  for (let n=1; n<=12; n++) {
    assert.equal((await api({body: String(n), name:'小林'})).status,201)
  }
  assert.equal((await api({body:'第十三条'})).status,429)
  const first = await api()
  assert.equal(first.messages.length,10)
  const rest = await api(undefined, '?before='+first.nextBefore)
  assert.deepEqual(rest.messages.map(m=>m.id),[2,1])
  assert.equal(rest.nextBefore,null)
})
