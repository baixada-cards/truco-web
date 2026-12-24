import { renderer } from './renderer.js'

const sources = {
  town: '/arrival/town.webp',
  room: '/arrival/suit.webp',
  player: '/arrival/player.webp',
  dante: '/arrival/dante.webp',
  wood: '/brand/rich-walnut.webp',
}

export async function present(dialog, audio, words, close, options, started) {
  const { signal } = options
  const canvas = dialog.querySelector('canvas')
  const toggle = dialog.querySelector('.film')
  const speaker = dialog.querySelector('.speaker')
  const resume = toggle.querySelector('span')
  const art = {}
  let request, previous = -1
  let paused = false
  let ready = false
  let silent = false
  let elapsed = 0
  let origin = 0
  let lastAdvance = 0

  try {
    const pref = JSON.parse(localStorage.getItem('truco-live-sound-settings-v1') || '{}')
    audio.volume = pref.soundVolume || pref.soundLastAudibleVolume || .78
    audio.muted = pref.soundEnabled === false || pref.soundVolume === 0
  } catch { /* Defaults also work without browser storage. */ }

  function controls() {
    resume.hidden = !paused
    toggle.setAttribute('aria-label', paused ? words.play : words.pause)
    speaker.setAttribute('aria-label', audio.muted ? words.unmute : words.mute)
    speaker.querySelector('.waves').setAttribute('d', audio.muted
      ? 'M16 9L22 15M22 9L16 15' : 'M15 8Q19 12 15 16M18 5Q25 12 18 19')
  }

  // Keep playback independent of frame rate. If audio is unavailable, the
  // animation continues on a monotonic clock from the last displayed frame.
  function withoutAudio(error) {
    if (silent || signal.aborted) return
    silent = true
    audio.pause()
    // Browsers may require a gesture before starting audible playback.
    audio.muted = true
    speaker.hidden = error?.name !== 'NotAllowedError'
    controls()
    origin = performance.now() - elapsed * 1000
  }
  function tick(now) {
    if (paused || signal.aborted) return
    if (!silent && audio.currentTime > elapsed) lastAdvance = now
    if (!silent && now - lastAdvance > 1800) withoutAudio()
    elapsed = silent ? (now - origin) / 1000 : audio.currentTime
    if (elapsed >= 20 || audio.ended) return close()
    if (elapsed - previous >= 1 / 32) {
      draw(elapsed)
      previous = elapsed
    }
    request = requestAnimationFrame(tick)
  }
  function start() {
    lastAdvance = performance.now()
    origin = lastAdvance - elapsed * 1000
    if (!silent) audio.play().catch(error => {
      if (!paused && error.name !== 'AbortError') withoutAudio(error)
    })
    request = requestAnimationFrame(tick)
  }
  function pause(value) {
    paused = value
    if (paused) {
      cancelAnimationFrame(request)
      audio.pause()
    } else if (ready) start()
    controls()
  }
  function resize() {
    const { width, height } = canvas.getBoundingClientRect()
    const scale = Math.min(devicePixelRatio, 1688 / Math.max(width, height))
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    draw(elapsed)
  }

  controls()
  toggle.onclick = () => pause(!paused)
  speaker.onclick = () => {
    audio.muted = !audio.muted
    if (silent && !audio.muted) {
      audio.currentTime = elapsed
      silent = false
      if (!paused) {
        cancelAnimationFrame(request)
        start()
      }
    }
    controls()
  }
  audio.addEventListener('ended', close, options)
  signal.addEventListener('abort', () => cancelAnimationFrame(request), { once: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause(true)
  }, options)
  // A normal media request uses byte ranges, which bypass our offline cache.
  // Fetch the short track whole so the browser can seek within a local blob.
  async function loadSound() {
    try {
      const response = await fetch('/arrival/foley.m4a', { signal })
      if (!response.ok) return withoutAudio()
      const track = await response.blob()
      if (signal.aborted) return
      const url = URL.createObjectURL(track)
      signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
      audio.src = url
    } catch { withoutAudio() }
  }
  const images = Object.entries(sources).map(async ([key, url]) => {
    const image = new Image()
    image.src = url
    await image.decode()
    art[key] = image
  })
  await Promise.all([...images, loadSound()])
  if (signal.aborted) return
  const draw = renderer(canvas, words, art)
  resize()
  window.addEventListener('resize', resize, options)
  ready = true
  started()
  if (document.hidden) pause(true)
  if (!paused) start()
}
