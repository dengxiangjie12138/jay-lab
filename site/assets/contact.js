(() => {
  'use strict'
  const byId = id => document.getElementById(id)
  const form = byId('message-form')
  const name = byId('message-name')
  const body = byId('message-body')
  const website = byId('message-website')
  const submit = form.querySelector('button[type="submit"]')
  const label = submit.querySelector('span')
  const count = byId('message-count')
  const status = byId('message-status')
  const list = byId('message-list')
  const listStatus = byId('list-status')
  const empty = byId('empty-messages')
  const more = byId('more-messages')
  const refresh = byId('refresh-messages')
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  const canPost = location.origin === 'https://jay12138.pages.dev' ||
    (local && ['http:', 'https:'].includes(location.protocol))
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
  const unavailable = '留言服务尚未连接，暂时无法留言。'
  let before = null
  let connected = false
  let busy = false

  function feedback(text, kind = 'error') {
    status.textContent = text
    status.dataset.kind = kind
  }

  function updateCount() {
    count.textContent = [...body.value.normalize()].length + ' / 500'
  }

  // Serialize reads and writes so a late refresh cannot overwrite a new message.
  function setBusy(action) {
    busy = Boolean(action)
    const sending = action === 'send'
    name.readOnly = body.readOnly = sending
    label.textContent = sending ? '发布中…' : '公开留言'
    submit.disabled = busy || !canPost || !connected
    refresh.disabled = more.disabled = busy
    more.hidden = before === null
  }

  async function request(path, data) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const options = { signal: controller.signal, cache: 'no-store' }
      if (data) {
        options.method = 'POST'
        options.headers = { 'Content-Type': 'application/json' }
        options.body = JSON.stringify(data)
      }
      const response = await fetch('/api/messages' + path, options)
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(unavailable)
      }
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || unavailable)
      return result
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(data ? '发布超时，请先刷新列表确认留言是否已发布。' : '加载超时，请重试。')
      }
      if (error instanceof TypeError) throw new Error('网络连接失败，请检查网络后重试。')
      if (error instanceof SyntaxError) throw new Error(unavailable)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  function renderMessage(message) {
    const article = document.createElement('article')
    const header = document.createElement('header')
    const author = document.createElement('h3')
    const time = document.createElement('time')
    const text = document.createElement('p')
    const date = new Date(message.createdAt)
    author.textContent = message.name
    time.dateTime = date.toISOString()
    time.textContent = dateFormat.format(date)
    text.textContent = message.body
    header.append(author, time)
    article.append(header, text)
    if (message.pinned) {
      article.dataset.pinned = 'true'
      const badge = document.createElement('span')
      badge.className = 'pin-label'
      badge.textContent = '置顶'
      author.append(badge)
    }
    if (message.reply) {
      const reply = document.createElement('div')
      const by = document.createElement('strong')
      const content = document.createElement('p')
      reply.className = 'owner-reply'
      by.textContent = 'Jay · 站长回复'
      content.textContent = message.reply
      reply.append(by, content)
      article.append(reply)
    }
    return article
  }

  async function load(append = false) {
    if (busy || (append && before === null)) return
    setBusy('load')
    listStatus.textContent = '正在加载留言…'
    try {
      const page = await request(append ? '?before=' + before : '')
      if (!Array.isArray(page?.messages)) throw new Error(unavailable)
      const articles = page.messages.map(renderMessage)
      if (append) list.append(...articles)
      else list.replaceChildren(...articles)
      before = page.nextBefore ?? null
      empty.hidden = list.childElementCount !== 0
      listStatus.textContent = ''
      if (canPost && !connected) feedback('')
      connected = true
    } catch (error) {
      listStatus.textContent = error.message
      connected = false
      if (canPost) feedback('暂时无法发布，请刷新留言列表后重试。')
    } finally {
      setBusy()
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (busy || !canPost || !connected) return
    const data = { name: name.value.trim().normalize(), body: body.value.trim().normalize(), website: website.value }
    if ([...data.name].length > 20) {
      name.focus()
      return feedback('昵称最多 20 个字符。')
    }
    if (!data.body || [...data.body].length > 500) {
      body.focus()
      return feedback('请填写 1 至 500 个字符的留言。')
    }
    setBusy('send')
    feedback('')
    try {
      const { message } = await request('', data)
      list.insertBefore(renderMessage(message), list.querySelector('article:not([data-pinned])'))
      empty.hidden = true
      body.value = ''
      updateCount()
      feedback('留言已公开发布。', 'success')
    } catch (error) {
      feedback(error.message)
    } finally {
      setBusy()
    }
  })

  body.addEventListener('input', updateCount)
  updateCount()
  setBusy()
  if (location.protocol === 'file:') {
    refresh.disabled = true
    listStatus.textContent = '本地文件预览无法加载留言。'
    feedback('请打开正式网站后留言。')
    return
  }
  if (!canPost) feedback('当前为只读预览，请前往 jay12138.pages.dev 留言。')
  more.addEventListener('click', () => load(true))
  refresh.addEventListener('click', () => load())
  load()
})()
