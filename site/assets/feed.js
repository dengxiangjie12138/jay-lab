(() => {
  'use strict'
  const byId = id => document.getElementById(id)
  const list = byId('post-list')
  const status = byId('feed-status')
  const empty = byId('empty-posts')
  const local = byId('local-feed')
  const refresh = byId('refresh-posts')
  const retry = byId('retry-posts')
  const more = byId('more-posts')
  let before = null
  let loading = false

  if (location.protocol === 'file:') {
    local.hidden = false
    return
  }

  const viewer = byId('photo-viewer')
  const large = byId('viewer-image')
  const state = byId('viewer-state')
  const previous = byId('prev-photo')
  const next = byId('next-photo')
  const photoUrl = id => '/api/photo?id=' + id
  let gallery = []
  let current = 0
  let touchStart

  function showPhoto(index) {
    current = (index + gallery.length) % gallery.length
    previous.hidden = next.hidden = gallery.length === 1
    byId('viewer-count').textContent = (current + 1) + ' / ' + gallery.length
    large.hidden = true
    state.textContent = '正在加载图片…'
    large.alt = '动态配图 ' + (current + 1)
    large.src = photoUrl(gallery[current])
    if (!viewer.open) viewer.showModal()
  }

  large.onload = () => {
    state.textContent = ''
    large.hidden = false
  }
  large.onerror = () => { state.textContent = '图片暂时无法显示。' }
  previous.onclick = () => showPhoto(current - 1)
  next.onclick = () => showPhoto(current + 1)
  byId('close-photo').onclick = () => viewer.close()
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close()
  })
  viewer.addEventListener('keydown', event => {
    if (gallery.length < 2) return
    if (event.key === 'ArrowLeft') showPhoto(current - 1)
    if (event.key === 'ArrowRight') showPhoto(current + 1)
  })
  viewer.addEventListener('touchstart', event => {
    touchStart = event.touches.length === 1 ? event.touches[0] : null
  }, { passive: true })
  viewer.addEventListener('touchend', event => {
    if (!touchStart || gallery.length < 2) return
    const end = event.changedTouches[0]
    const dx = end.clientX - touchStart.clientX
    const dy = end.clientY - touchStart.clientY
    if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) showPhoto(current + (dx < 0 ? 1 : -1))
    touchStart = null
  })

  function renderPhotos(photos) {
    const grid = document.createElement('div')
    grid.className = 'post-photos'
    grid.dataset.count = photos.length
    photos.forEach((id, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label', '查看大图，第 ' + (index + 1) + ' 张，共 ' + photos.length + ' 张')
      button.setAttribute('aria-haspopup', 'dialog')
      const image = document.createElement('img')
      image.alt = '动态配图 ' + (index + 1)
      image.loading = 'lazy'
      image.decoding = 'async'
      image.onerror = () => {
        button.className = 'photo-error'
        button.textContent = '点击重试'
      }
      image.src = photoUrl(id)
      button.append(image)
      button.onclick = () => {
        gallery = photos
        showPhoto(index)
      }
      grid.append(button)
    })
    return grid
  }

  function renderBody(content, post) {
    const text = document.createElement('p')
    text.className = 'post-body'
    text.textContent = post.body
    content.append(text)
    if (post.body.length <= 600 && post.body.split('\n').length <= 12) return
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'read-post'
    text.id = 'post-body-' + post.id
    toggle.setAttribute('aria-controls', text.id)
    function expand(open) {
      text.classList.toggle('collapsed', !open)
      toggle.setAttribute('aria-expanded', String(open))
      toggle.textContent = open ? '收起全文 ↑' : '展开全文 ↓'
    }
    expand(false)
    toggle.onclick = () => {
      const wasOpen = toggle.getAttribute('aria-expanded') === 'true'
      expand(!wasOpen)
      if (wasOpen) content.scrollIntoView({ block: 'start' })
    }
    content.append(toggle)
  }

  const twoDigits = n => String(n).padStart(2, '0')
  function renderPost(post) {
    const article = document.createElement('article')
    article.dataset.id = post.id
    const time = document.createElement('time')
    const date = new Date(post.publishedAt)
    time.dateTime = date.toISOString()
    time.textContent = [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('.')
    const hour = document.createElement('span')
    hour.textContent = twoDigits(date.getHours()) + ':' + twoDigits(date.getMinutes())
    time.append(hour)
    const content = document.createElement('div')
    content.className = 'post-content'
    if (post.title) {
      const heading = document.createElement('h2')
      heading.textContent = post.title
      content.append(heading)
    }
    if (post.body.trim()) renderBody(content, post)
    const photos = post.photos.filter(id => Number.isSafeInteger(id) && id > 0).slice(0, 3)
    if (photos.length) content.append(renderPhotos(photos))
    article.append(time, content)
    return article
  }

  async function load(append = false) {
    if (loading || (append && before === null)) return
    loading = refresh.disabled = true
    retry.hidden = more.hidden = empty.hidden = local.hidden = true
    status.textContent = '正在加载动态…'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const url = append ? '/api/posts?before=' + before : '/api/posts'
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' })
      if (!response.headers.get('content-type')?.includes('application/json') &&
          ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
        local.hidden = false
        status.textContent = ''
        return
      }
      if (!response.ok) throw new Error()
      const page = await response.json()
      const posts = page.posts.filter(post => post.status === 'published').map(renderPost)
      if (append) list.append(...posts)
      else list.replaceChildren(...posts)
      before = page.nextBefore
      more.hidden = !Number.isSafeInteger(before) || before <= 0
      empty.hidden = list.childElementCount > 0
      status.textContent = ''
    } catch {
      status.textContent = controller.signal.aborted ? '加载超时，请再试一次。' : '暂时无法加载动态，请稍后重试。'
      retry.hidden = false
      retry.onclick = () => load(append)
    } finally {
      clearTimeout(timer)
      loading = refresh.disabled = false
    }
  }

  refresh.hidden = false
  refresh.onclick = () => load()
  more.onclick = () => load(true)
  load()
})()
