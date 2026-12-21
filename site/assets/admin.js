(() => {
  'use strict'
  const byId = id => document.getElementById(id)
  const login = byId('login-screen')
  const dashboard = byId('dashboard')
  const title = byId('post-title')
  const body = byId('post-body')
  const files = byId('post-photos')
  const lists = {
    posts: { action: 'listPosts', list: byId('post-list'), render: postCard },
    messages: { action: 'listMessages', list: byId('message-list'), render: messageCard }
  }
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
  // Keep unfinished work in this page only. Explicit logout clears it.
  const replies = new Map()
  let editing = null
  let photos = []
  let active = 'posts'
  let busy = false
  let dismiss

  function el(tag, text, className) {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    if (className) node.className = className
    return node
  }

  function button(action, label, handler, className) {
    const control = el('button', label, className)
    control.type = 'button'
    control.dataset.action = action
    if (handler) control.addEventListener('click', handler)
    return control
  }

  function timestamp(ms) {
    const time = el('time', date.format(ms))
    time.dateTime = new Date(ms).toISOString()
    return time
  }

  function feedback(text = '', kind = '') {
    clearTimeout(dismiss)
    const target = dashboard.hidden ? 'login' : 'admin'
    const status = byId(target + '-status')
    status.textContent = text
    status.dataset.kind = kind
    if (target === 'admin' && text && kind !== 'pending') {
      dismiss = setTimeout(() => { status.textContent = '' }, kind === 'error' ? 8500 : 3500)
    }
  }

  function lock(value) {
    busy = value
    for (const control of document.querySelectorAll('button')) control.disabled = value
    for (const field of document.querySelectorAll('input:not([type=file]), textarea')) field.readOnly = value
    files.disabled = value || photos.length >= 3
  }

  async function request(data) {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), 45000)
    try {
      const options = { cache: 'no-store', credentials: 'same-origin', signal: stop.signal, redirect: 'error' }
      if (data) {
        options.method = 'POST'
        options.headers = { 'Content-Type': 'application/json' }
        options.body = JSON.stringify(data)
      }
      const result = await fetch('/api/admin', options)
      if (!result.headers.get('content-type')?.includes('application/json')) throw new Error('管理服务暂时无法连接。')
      const payload = await result.json()
      if (!result.ok) {
        // An expired session also has a smaller request limit. A photo upload
        // can hit that limit before the API has read the requested action.
        if (result.status === 413 && data?.action === 'savePost' && !(await request()).authenticated) {
          throw Object.assign(new Error('登录已过期。'), { status: 401 })
        }
        const error = new Error(payload.error || '请求失败，请稍后重试。')
        error.status = result.status
        throw error
      }
      return payload
    } catch (error) {
      if (stop.signal.aborted) throw new Error('请求超时，请刷新列表确认本次操作结果。')
      if (error instanceof TypeError || error instanceof SyntaxError) throw new Error('连接失败，请检查网络后重试。')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async function run(work, pending = '') {
    if (busy) return
    lock(true)
    feedback(pending, 'pending')
    try {
      await work()
    } catch (error) {
      if (error.status === 401 && !dashboard.hidden) {
        showLogin('登录已过期，请重新登录。未保存的内容仍保留在此页。')
      } else {
        feedback(error.message || '操作未完成，请稍后重试。', 'error')
      }
    } finally {
      lock(false)
    }
  }

  function showPassword(show) {
    byId('password').type = show ? 'text' : 'password'
    byId('show-password').setAttribute('aria-pressed', String(show))
    byId('show-password').setAttribute('aria-label', show ? '隐藏密码' : '显示密码')
  }

  function showLogin(note = '') {
    byId('login-form').reset()
    showPassword(false)
    byId('admin-status').textContent = ''
    dashboard.hidden = true
    for (const key of Object.keys(lists)) {
      const state = lists[key]
      state.list.replaceChildren()
      state.before = null
      state.loaded = false
      byId('more-' + key).hidden = true
    }
    login.hidden = false
    document.title = '站长登录 · Jay Lab'
    feedback(note)
    window.scrollTo(0, 0)
  }

  async function enter() {
    byId('login-form').reset()
    showPassword(false)
    login.hidden = true
    dashboard.hidden = false
    document.title = '站点管理 · Jay Lab'
    window.scrollTo(0, 0)
    selectTab(active)
    await load(active)
  }

  async function derive(value) {
    if (!window.crypto?.subtle || !window.deriveAdminKey) throw new Error('请通过安全连接打开管理页，并刷新后重试。')
    return window.deriveAdminKey(value)
  }

  byId('show-password').addEventListener('click', () => showPassword(byId('password').type === 'password'))
  byId('login-form').addEventListener('submit', event => {
    event.preventDefault()
    run(async () => {
      const username = byId('username').value.trim()
      const password = await derive(byId('password').value)
      byId('password').value = ''
      showPassword(false)
      const result = await request({ action: 'login', username, password })
      if (!result.authenticated) throw new Error('登录失败，请重试。')
      await enter()
    }, '正在登录…')
  })

  byId('logout').addEventListener('click', () => {
    if (hasChanges() && !confirm('退出将丢弃未保存的动态或回复，确定退出吗？')) return
    run(async () => {
      const result = await request({ action: 'logout' })
      if (!result.ok) throw new Error('退出失败，请稍后重试。')
      replies.clear()
      editor()
      active = 'posts'
      showLogin('已退出登录。')
    }, '正在退出…')
  })

  function selectTab(key) {
    active = key
    for (const name of Object.keys(lists)) {
      const tab = byId('tab-' + name)
      tab.setAttribute('aria-selected', String(name === key))
      tab.tabIndex = name === key ? 0 : -1
      byId(name + '-panel').hidden = name !== key
    }
  }

  for (const key of Object.keys(lists)) {
    const tab = byId('tab-' + key)
    tab.addEventListener('click', async event => {
      feedback()
      selectTab(key)
      if (!lists[key].loaded) await run(() => load(key))
      if (event.detail === 0 && !dashboard.hidden) tab.focus()
    })
    tab.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
      if (!keys.includes(event.key)) return
      event.preventDefault()
      const other = key === 'posts' ? 'messages' : 'posts'
      const dest = event.key === 'Home' ? 'posts' : event.key === 'End' ? 'messages' : other
      byId('tab-' + dest).click()
    })
    byId('refresh-' + key).addEventListener('click', () => run(() => load(key)))
    byId('more-' + key).addEventListener('click', () => run(() => load(key, true)))
  }

  function emptyState(key) {
    const state = lists[key]
    const empty = byId('empty-' + key)
    empty.textContent = key === 'posts' ? '还没有动态' : '还没有留言'
    empty.hidden = Boolean(state.list.childElementCount || state.before)
    byId('more-' + key).hidden = !state.before
  }

  async function load(key, append = false) {
    const state = lists[key]
    const params = { action: state.action }
    if (append) params.before = state.before
    const empty = byId('empty-' + key)
    if (!state.list.childElementCount) {
      empty.textContent = '正在加载…'
      empty.hidden = false
    }
    try {
      const data = await request(params)
      const cards = data[key].map(state.render)
      if (append) state.list.append(...cards)
      else state.list.replaceChildren(...cards)
      state.before = data.nextBefore
      state.loaded = true
      emptyState(key)
      feedback()
    } catch (error) {
      if (!state.list.childElementCount) empty.textContent = '加载失败，请点击刷新。'
      throw error
    }
  }

  function counter(field, output, max) {
    const length = [...field.value].length
    output.textContent = length + ' / ' + max
    output.classList.toggle('over', length > max)
    field.setAttribute('aria-invalid', String(length > max))
    return length <= max
  }

  function updateCounts() {
    const ok = counter(title, byId('title-count'), 100)
    return counter(body, byId('body-count'), 20000) && ok
  }
  title.addEventListener('input', updateCounts)
  body.addEventListener('input', updateCounts)
  title.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      body.focus()
    }
  })

  function changedPost() {
    const previous = editing?.photos || []
    return title.value !== (editing?.title || '') || body.value !== (editing?.body || '') ||
      photos.length !== previous.length || photos.some((photo, i) => photo !== previous[i])
  }

  function hasChanges() {
    return changedPost() || [...replies.values()].some(item => item.text !== item.initial)
  }
  window.addEventListener('beforeunload', event => {
    if (!hasChanges()) return
    event.preventDefault()
    event.returnValue = true
  })

  function editor(post = null) {
    editing = post
    title.value = post?.title || ''
    body.value = post?.body || ''
    photos = [...(post?.photos || [])]
    byId('editor-heading').textContent = post ? '编辑动态' : '发布动态'
    byId('cancel-edit').hidden = !post
    const published = post?.status === 'published'
    byId('publish').textContent = published ? '更新动态' : '发布动态'
    byId('save-draft').textContent = published ? '转为草稿' : '存为草稿'
    byId('editor-notice').hidden = !published
    byId('editor-notice').textContent = published ? '转为草稿后，这条动态将不再公开显示。' : ''
    preview()
    updateCounts()
  }

  function openEditor(post) {
    if (changedPost() && !confirm('要放弃当前未保存的修改吗？')) return
    feedback()
    editor(post)
    byId('post-form').scrollIntoView({ block: 'nearest' })
    title.focus()
  }
  byId('cancel-edit').addEventListener('click', () => openEditor(null))

  function image(photo, index) {
    const img = el('img')
    img.alt = '配图 ' + (index + 1)
    if (Number.isSafeInteger(photo) && photo > 0) img.src = '/api/photo?id=' + photo
    else if (typeof photo === 'string' && photo.startsWith('data:image/jpeg;base64,')) img.src = photo
    return img
  }

  function preview() {
    const list = byId('photo-list')
    list.replaceChildren()
    photos.forEach((photo, index) => {
      const item = el('div', undefined, 'preview')
      const remove = button('remove-photo', '×', () => {
        photos.splice(index, 1)
        preview()
      })
      remove.setAttribute('aria-label', '移除配图 ' + (index + 1))
      item.append(image(photo, index), remove)
      list.append(item)
    })
    files.disabled = busy || photos.length >= 3
  }

  // Re-encode the pixels locally. Neither EXIF nor the original file is sent.
  async function jpeg(file) {
    if (!/^image\/(jpeg|png|webp|gif|avif)$/i.test(file.type)) throw new Error('请选择支持的照片格式。')
    const url = URL.createObjectURL(file)
    const img = new Image()
    const canvas = el('canvas')
    try {
      img.src = url
      try { await img.decode() } catch { throw new Error('图片无法读取，请换一张重试。') }
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw new Error('浏览器无法处理图片，请更换浏览器。')
      let scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight))
      for (let step = 0; step < 7; step++, scale *= 0.74) {
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        for (const quality of [0.91, 0.81, 0.7]) {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
          if (!blob || blob.type !== 'image/jpeg' || blob.size > 400 * 1024) continue
          return await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.onerror = () => reject(new Error('无法生成预览，请重新选择照片。'))
            reader.readAsDataURL(blob)
          })
        }
      }
      throw new Error('图片压缩失败，请使用尺寸更小的照片。')
    } finally {
      URL.revokeObjectURL(url)
      canvas.width = canvas.height = 0
    }
  }

  files.addEventListener('change', () => {
    const selected = [...files.files]
    files.value = ''
    if (!selected.length) return
    if (photos.length + selected.length > 3) return feedback('每条动态最多添加 3 张图片。', 'error')
    run(async () => {
      const converted = []
      for (const file of selected) converted.push(await jpeg(file))
      photos.push(...converted)
      preview()
      feedback()
    }, '正在压缩图片…')
  })

  byId('post-form').addEventListener('submit', event => {
    event.preventDefault()
    if (!updateCounts()) return feedback('标题最多 100 字，正文最多 20000 字。', 'error')
    if (!photos.length && !body.value.trim()) return feedback('请填写正文或添加图片。', 'error')
    const status = event.submitter?.id === 'publish' ? 'published' : 'draft'
    const params = { action: 'savePost', title: title.value, body: body.value, status, photos }
    if (editing) Object.assign(params, { id: editing.id, version: editing.version })
    run(async () => {
      let result
      try {
        result = await request(params)
      } catch (error) {
        if (error.status === 409) {
          byId('editor-notice').textContent = '这条动态已有变化。请保留你的修改，刷新列表并重新打开最新版本后再编辑。'
          byId('editor-notice').hidden = false
        }
        throw error
      }
      const card = postCard(result.post)
      const list = lists.posts.list
      const old = [...list.children].find(row => row.dataset.id === String(result.post.id))
      if (old) old.replaceWith(card)
      else if (!editing) list.prepend(card)
      editor()
      emptyState('posts')
      feedback(status === 'draft' ? '草稿已保存。' : params.id ? '动态已更新并公开。' : '动态已发布。')
    }, '正在保存…')
  })

  function postCard(post) {
    const card = el('article')
    card.dataset.id = post.id
    const meta = el('div', undefined, 'meta')
    const draft = post.status === 'draft'
    meta.append(el('span', draft ? '草稿' : '已发布', draft ? 'badge draft' : 'badge'), timestamp(post.updatedAt))
    card.append(meta)
    if (post.title) card.append(el('h3', post.title))
    if (post.body) card.append(el('p', post.body))
    if (post.photos.length) {
      const strip = el('div', undefined, 'thumbs')
      strip.append(...post.photos.map(image))
      card.append(strip)
    }
    const tools = el('div', undefined, 'tools')
    tools.append(button('edit', '编辑', () => openEditor(post)))
    tools.append(button('delete-post', '删除', () => {
      if (!confirm('永久删除这条动态及其配图？此操作无法撤销。')) return
      run(async () => {
        const data = await request({ action: 'deletePost', id: post.id, version: post.version })
        if (!data.ok) throw new Error('删除未完成，请刷新列表。')
        if (editing?.id === post.id) editor()
        card.remove()
        emptyState('posts')
        feedback('动态已删除。')
      }, '正在删除…')
    }, 'danger'))
    card.append(tools)
    return card
  }

  function replyEditor(card, message, update) {
    const draft = replies.get(message.id)
    const form = el('form', undefined, 'reply-edit')
    const label = el('label', '站长回复')
    const count = el('output')
    const heading = el('div', undefined, 'field')
    heading.append(label, count)
    const field = el('textarea')
    field.id = 'reply-' + message.id
    label.htmlFor = field.id
    field.rows = 3
    field.value = draft.text
    field.placeholder = '写下回复…'
    counter(field, count, 1000)
    field.addEventListener('input', () => {
      draft.text = field.value
      counter(field, count, 1000)
    })
    const tools = el('div', undefined, 'tools')
    const save = button('save-reply', '保存回复')
    save.type = 'submit'
    tools.append(save, button('cancel-reply', '取消', () => {
      if (draft.text !== draft.initial && !confirm('放弃未保存的回复吗？')) return
      replies.delete(message.id)
      card.replaceWith(messageCard(message))
    }))
    if (message.reply) {
      tools.append(button('clear-reply', '清空回复', () => update({ reply: '' }, '已清空回复。'), 'danger'))
    }
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (!counter(field, count, 1000)) return feedback('回复最多 1000 字。', 'error')
      const reply = field.value.trim()
      if (!reply && !message.reply) return feedback('请先填写回复内容。', 'error')
      update({ reply }, reply ? '回复已保存。' : '已清空回复。')
    })
    form.append(heading, field, tools)
    return form
  }

  function messageCard(message) {
    const { id, name, hidden, pinned, reply } = message
    const card = el('article')
    card.dataset.id = id
    const meta = el('div', undefined, 'meta')
    meta.append(el('h3', name))
    if (pinned) meta.append(el('span', '已置顶', 'badge pinned'))
    if (hidden) meta.append(el('span', '已隐藏', 'badge hidden'))
    meta.append(timestamp(message.createdAt))
    card.append(meta, el('p', message.body))
    if (reply) {
      const quote = el('div', undefined, 'reply')
      quote.append(el('strong', '站长回复'), el('p', reply))
      card.append(quote)
    }

    const update = (patch, note) => run(async () => {
      const data = await request({ action: 'updateMessage', id, ...patch })
      if ('reply' in patch) replies.delete(id)
      card.replaceWith(messageCard(data.message))
      feedback(note)
    }, '正在保存…')

    const tools = el('div', undefined, 'tools')
    tools.append(
      button('pin', pinned ? '取消置顶' : '置顶', () => update({ pinned: !pinned }, pinned ? '已取消置顶。' : '留言已置顶。')),
      button('hide', hidden ? '取消隐藏' : '隐藏', () => update({ hidden: !hidden }, hidden ? '留言已恢复显示。' : '留言已隐藏。')),
      button('reply', reply ? '编辑回复' : '回复', () => {
        if (!replies.has(id)) {
          replies.set(id, { text: reply || '', initial: reply || '' })
          card.append(replyEditor(card, message, update))
        }
        card.querySelector('textarea').focus()
      }),
      button('delete-message', '删除', () => {
        if (!confirm('永久删除这条留言和站长回复？此操作无法撤销。')) return
        run(async () => {
          const data = await request({ action: 'deleteMessage', id })
          if (!data.ok) throw new Error('删除未完成，请刷新列表。')
          replies.delete(id)
          card.remove()
          emptyState('messages')
          feedback('留言已删除。')
        }, '正在删除…')
      }, 'danger')
    )
    card.append(tools)
    if (replies.has(id)) card.append(replyEditor(card, message, update))
    return card
  }

  function checkSession() {
    run(async () => {
      const data = await request()
      if (data.authenticated) await enter()
      else showLogin()
    })
  }
  window.addEventListener('pageshow', event => {
    if (event.persisted) checkSession()
  })
  checkSession()
})()
