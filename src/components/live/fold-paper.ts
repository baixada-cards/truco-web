export type PaperSound = (opening: boolean, from: number, duration: number) => (() => void) | undefined

// The real sheet remains in flow for layout and accessible interaction.
// Four clipped faces share its typography, card art and measured dimensions.
function piece(parent: HTMLElement, name: string) {
  const el = document.createElement('div')
  el.className = name
  parent.append(el)
  return el
}

function ease(t: number, lo: number, hi: number) {
  const u = Math.max(0, Math.min(1, (t - lo) / (hi - lo)))
  return u * u * (3 - 2 * u)
}

export function foldPaper(
  layer: HTMLElement, tab: HTMLElement, progress: { current: number },
  opening: boolean, duration: number, finish: () => void, playPaper: PaperSound,
) {
  const from = progress.current, to = Number(opening)
  if (!duration || from === to) {
    progress.current = to
    finish()
    return
  }
  const paper = layer.querySelector<HTMLElement>('.sg3-paper')!
  const packet = tab.querySelector<HTMLElement>('.sg3-packet')!
  const rect = paper.getBoundingClientRect(), dest = packet.getBoundingClientRect()
  const scale = tab.getBoundingClientRect().width / tab.offsetWidth
  const sw = packet.offsetWidth, sh = packet.offsetHeight
  const stage = piece(layer, 'sg3-flight')
  stage.inert = true
  stage.setAttribute('aria-hidden', 'true')
  const { width: w, height: h } = rect
  const origin = layer.getBoundingClientRect()
  Object.assign(stage.style, { width: w + 'px', height: h + 'px', top: rect.top - origin.top + layer.scrollTop + 'px', left: rect.left - origin.left + 'px' })
  const rows = [0, 1].map(y => {
    const row = piece(stage, 'sg3-crease sg3-row-' + y)
    const faces = [0, 1].map(x => {
      const leaf = piece(row, 'sg3-leaf sg3-col-' + x)
      const front = piece(leaf, 'sg3-front')
      const copy = paper.cloneNode(true) as HTMLElement
      copy.removeAttribute('id')
      copy.removeAttribute('data-testid')
      Object.assign(copy.style, { width: w + 'px', height: h + 'px', left: -x * w / 2 + 'px', top: -y * h / 2 + 'px' })
      front.append(copy)
      const back = piece(leaf, 'sg3-back')
      return { leaf, front, back }
    })
    return { row, faces }
  })
  layer.classList.add('sg3-moving')
  const dx = dest.left + dest.width / 2 - rect.left - w / 2
  const dy = dest.top + dest.height / 2 - rect.top - h / 2
  const stop = playPaper(opening, from, duration)
  const start = performance.now()
  let raf: number
  function frame(now: number) {
    const p = from + (opening ? 1 : -1) * Math.min(Math.abs(to - from), Math.max(0, now - start) / duration)
    progress.current = p
    const lift = ease(p, .12, .65), vertical = ease(p, .27, .7), horizontal = ease(p, .53, 1)
    const arc = Math.sin(Math.PI * lift)
    const sx = 2 * sw * scale / w, sy = 2 * sh * scale / h
    const grow = ease(p, .12, .86)
    // Slide the packet clear of the deck before handing it to the overlay.
    const slide = 43 * ease(p, .024, .135) * (1 - ease(p, .135, .39)) - 2 * Math.sin(Math.PI * ease(p, 0, .045))
    const x = dx * (1 - lift), y = dy * (1 - lift) - 44 * arc + slide * scale
    stage.style.transform = `translate(${x}px,${y}px)
      rotate(${-6 * (1 - lift) - 5 * arc}deg)
      scale(${sx + (1 - sx) * grow},${sy + (1 - sy) * grow})
      translate(${(1 - horizontal) * w / 4}px,${(1 - vertical) * h / 4}px) perspective(1450px)`
    rows[1].row.style.transform = `rotateX(${179.85 * (1 - vertical)}deg)`
    for (const { faces } of rows) {
      faces[1].leaf.style.transform = `rotateY(${-179.85 * (1 - horizontal)}deg)`
      faces[1].front.style.opacity = String(1 - .34 * Math.sin(Math.PI * horizontal))
      faces[1].back.style.filter = `brightness(${1 - .24 * Math.sin(Math.PI * vertical)})`
    }
    stage.style.setProperty('--cast', String(Math.sin(Math.PI * horizontal)))
    layer.style.setProperty('--shade', String(ease(p, .05, .78)))
    packet.style.translate = '0 ' + slide + 'px'
    tab.style.visibility = p < .135 ? 'visible' : 'hidden'
    stage.style.opacity = String(ease(p, .115, .135))
    if (Math.abs(to - p) > .00001) raf = requestAnimationFrame(frame)
    else finish()
  }
  frame(start)
  return () => {
    stop?.()
    cancelAnimationFrame(raf)
    stage.remove()
    layer.classList.remove('sg3-moving')
    layer.style.removeProperty('--shade')
    tab.style.removeProperty('visibility')
    packet.style.removeProperty('translate')
  }
}
