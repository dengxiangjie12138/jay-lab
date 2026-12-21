(() => {
  'use strict'
  const hero = document.querySelector('[data-carousel]')
  const slides = [...hero.querySelectorAll('.slide')]
  if (slides.length < 2) return
  const controls = hero.querySelector('.slide-controls')
  const buttons = [...controls.querySelectorAll('.slide-index button:not(.rotation)')]
  const play = controls.querySelector('.rotation')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let paused = motion.matches
  let current = 0
  let timer
  let start

  function schedule() {
    clearTimeout(timer)
    if (!paused && !document.hidden) timer = setTimeout(() => show(current + 1), 7000)
  }

  function setPaused(value) {
    paused = value
    play.classList.toggle('paused', value)
    play.setAttribute('aria-label', value ? '自动轮播' : '暂停轮播')
    schedule()
  }

  function show(index) {
    current = (index + slides.length) % slides.length
    slides.forEach((slide, i) => {
      const active = current === i
      slide.classList.toggle('is-current', active)
      slide.inert = !active
      slide.setAttribute('aria-hidden', String(!active))
      if (active) buttons[i].setAttribute('aria-current', 'true')
      else buttons[i].removeAttribute('aria-current')
    })
    schedule()
  }

  function choose(index) {
    setPaused(true)
    show(index)
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => choose(i)))
  controls.querySelector('.previous').onclick = () => choose(current - 1)
  controls.querySelector('.next').onclick = () => choose(current + 1)
  play.onclick = () => setPaused(!paused)
  hero.addEventListener('focusin', event => {
    if (event.target !== play) setPaused(true)
  })
  hero.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const focusedSlide = event.target.closest('.slide')
    choose(current + (event.key === 'ArrowLeft' ? -1 : 1))
    if (focusedSlide) slides[current].querySelector('a').focus({preventScroll:true})
    else if (buttons.includes(event.target)) buttons[current].focus({preventScroll:true})
  })
  hero.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null
  }, {passive:true})
  hero.addEventListener('touchend', event => {
    if (!start) return
    const end = event.changedTouches[0]
    const dx = end.clientX - start.clientX
    const dy = end.clientY - start.clientY
    if (Math.abs(dx) > Math.max(52, Math.abs(dy) * 1.5)) choose(current + (dx < 0 ? 1 : -1))
    start = null
  }, {passive:true})
  motion.addEventListener('change', () => setPaused(motion.matches))
  document.addEventListener('visibilitychange', schedule)
  controls.hidden = false
  setPaused(paused)
})()
