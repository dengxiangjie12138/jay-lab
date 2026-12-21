(() => {
  'use strict'
  const toggle = document.querySelector('#toggle')
  const nav = document.querySelector('#navigation')
  function setMenu(open) {
    nav.classList.toggle('show', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', open ? '收起导航' : '展开导航')
  }
  toggle.addEventListener('click', () => {
    const open = !nav.classList.contains('show')
    setMenu(open)
    if (open) nav.querySelector('a').focus({ preventScroll: true })
  })
  document.addEventListener('click', e => {
    if (!toggle.contains(e.target)) setMenu(false)
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('show')) {
      setMenu(false)
      toggle.focus()
    }
  })
  document.addEventListener('focusin', e => {
    if (!e.target.closest('.bar')) setMenu(false)
  })
})()
