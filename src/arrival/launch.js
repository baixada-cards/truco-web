import './film.css'
import { navigateGameMenu } from '../lib/game-navigation'

const translations = {
  en: { name: 'The Arrival', call: 'TRUCO!', raise: 'SIX!', fold: 'I fold.', title: 'THE SOLUTION',
    skip: 'Skip', pause: 'Pause', play: 'Play', mute: 'Mute', unmute: 'Unmute' },
  'pt-BR': { name: 'A chegada', call: 'TRUCO!', raise: 'SEIS!', fold: 'Corro.', title: 'A SOLUÇÃO',
    skip: 'Pular', pause: 'Pausar', play: 'Reproduzir', mute: 'Silenciar', unmute: 'Ativar som' },
  es: { name: 'La llegada', call: '¡TRUCO!', raise: '¡SEIS!', fold: 'Me retiro.', title: 'LA SOLUCIÓN',
    skip: 'Saltar', pause: 'Pausar', play: 'Reproducir', mute: 'Silenciar', unmute: 'Activar sonido' },
}

export function playArrival() {
  if (document.querySelector('#arrival')) return
  const words = translations[document.documentElement.lang] || translations.en
  const dialog = document.createElement('dialog')
  dialog.id = 'arrival'
  dialog.setAttribute('aria-label', words.name)
  dialog.innerHTML = `
    <button class="film"><canvas></canvas><span aria-hidden="true">▶</span></button>
    <button class="speaker"><svg viewBox="0 0 24 24" width="23" height="23"
      fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
      <path d="M3 9H7L12 5V19L7 15H3Z"/><path class="waves"/></svg></button>
    <button class="skip" autofocus></button>`
  const skip = dialog.querySelector('.skip')
  skip.textContent = words.skip + ' ›'
  const audio = new Audio()
  audio.hidden = true
  dialog.append(audio)
  const cleanup = new AbortController()
  const options = { signal: cleanup.signal }
  const timer = setTimeout(close, 10000)
  function close() {
    if (cleanup.signal.aborted) return
    clearTimeout(timer)
    cleanup.abort()
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    dialog.close()
    dialog.remove()
  }
  skip.onclick = close
  // Keep the same Escape press from also dismissing the settings drawer.
  dialog.onkeydown = event => {
    navigateGameMenu(dialog, event)
    event.stopPropagation()
  }
  dialog.oncancel = close
  window.addEventListener('pagehide', close, options)
  document.body.append(dialog)
  dialog.showModal()
  import('./player.js').then(({ present }) => {
    if (!cleanup.signal.aborted) {
      return present(dialog, audio, words, close, options, () => clearTimeout(timer))
    }
  }).catch(close)
  return close
}
