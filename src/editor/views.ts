// Vues de nœuds : images (redimensionnement, rognage, rotation, légende),
// champs (valeur calculée), tableaux (attributs de style sur <table>).

import { formulaErrors, formulaText, type FormulaCell, type FormulaGrid, type FormulaHere } from '../format/formula'
import { fieldToken } from '../format/fields'
import { activeVariant, hiddenBy } from '../format/display'
import type { Tags, Variant } from '../format/types'
import { adjustCss, contourWrap, floatSide, REFLECTION_MASK } from '../format/picture'
import { contourShape, outlinePoints } from './contour'
import { displayScale } from '../layout/scale'
import { closeHistory } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { NodeSelection, Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { TableMap, TableView } from 'prosemirror-tables'
import { Decoration, DecorationSet, type EditorView, type NodeView, type ViewMutationRecord } from 'prosemirror-view'
import { cssColor } from '../format/color'
import { fieldValue, type FieldContext } from '../format/fields'
import type { Crop, FieldName, PictureAdjust } from '../format/types'
import { tableDOMAttrs } from './schema'
import { showPicture } from './transparent'
import { addFigureToShapes } from './shapes'
import { applyInnerBreaks } from '../layout/pages'

// --- images ---------------------------------------------------------------

export interface FigureHooks {
  /** Texte de l'interface (traduit). */
  label: (key: 'imageMissing' | 'imageExternal' | 'imageLoad' | 'imageLoadFailed' | 'captionPlaceholder' | 'imageBroken', params?: Record<string, string>) => string
  /** Charge une image externe et renvoie son URI data:, à la demande de l'utilisateur. */
  fetchImage: (url: string) => Promise<string>
  /** Facteur de zoom de la page (pour convertir les déplacements de la souris). */
  zoom: () => number
}

const PT_PER_PX = 0.75

export class FigureView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private frame: HTMLElement
  private inner: HTMLElement
  private img: HTMLImageElement
  private placeholder: HTMLElement
  /** L'image montrée (et sa couleur transparente) : on ne la recharge que si elle change. */
  private shownSrc = ''
  private shownKey = ''
  private natural: { w: number; h: number } | null = null
  private resizing = false
  /** Rognage à la souris (comme dans les traitements de texte habituels). */
  private cropping = false
  private cropUi: HTMLElement | null = null
  private cropOff: (() => void) | null = null
  /** Habillage rapproché : le contour est recalculé quand la figure change de taille. */
  private shapeObs: ResizeObserver | null = null
  /** Reflet : une copie retournée du cadre, qui s'efface vers le bas. */
  private reflect: HTMLElement | null = null
  /** Modifier les points d'habillage : le calque, les points en cours (avant d'être écrits). */
  private wrapUi: HTMLElement | null = null
  private wrapOff: (() => void) | null = null
  private editPoints: [number, number][] | null = null

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    private hooks: FigureHooks,
  ) {
    this.dom = document.createElement('figure')
    this.dom.className = 'fp-figure'
    this.frame = document.createElement('div')
    this.frame.className = 'fp-figure__frame'
    this.frame.contentEditable = 'false'
    this.inner = document.createElement('div')
    this.inner.className = 'fp-figure__inner'
    this.img = document.createElement('img')
    this.img.draggable = false
    this.img.addEventListener('load', () => {
      this.natural = { w: this.img.naturalWidth || 1, h: this.img.naturalHeight || 1 }
      this.dom.classList.remove('is-broken')
      this.layout()
    })
    this.img.addEventListener('error', () => {
      if (this.img.getAttribute('src')) this.dom.classList.add('is-broken')
    })
    this.placeholder = document.createElement('div')
    this.placeholder.className = 'fp-figure__placeholder'
    this.inner.append(this.img)
    this.frame.append(this.inner, this.placeholder)
    for (const corner of ['nw', 'ne', 'sw', 'se', 'e', 'w']) {
      const h = document.createElement('span')
      h.className = `fp-figure__handle fp-figure__handle--${corner}`
      h.dataset.handle = corner
      h.addEventListener('pointerdown', (e) => this.startResize(e, corner))
      this.frame.append(h)
    }
    this.frame.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).dataset.handle) return
      if ((e.target as HTMLElement).closest('button')) return
      e.preventDefault()
      const pos = this.getPos()
      if (pos === undefined) return
      // Maj+clic avec des formes choisies : l'image les rejoint (elle devient libre).
      if ((e.shiftKey || e.ctrlKey || e.metaKey) && addFigureToShapes(this.view, pos)) return
      this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)))
      this.view.focus()
    })
    this.contentDOM = document.createElement('figcaption')
    this.dom.append(this.frame, this.contentDOM)
    // Rogner : demandé par le ruban ou le menu contextuel (événement sur la figure).
    this.dom.addEventListener('fp-crop', () => (this.cropping ? this.endCrop() : this.startCrop()))
    // Modifier les points d'habillage (menu Habillage).
    this.dom.addEventListener('fp-wrap-edit', () => (this.wrapUi ? this.endWrapEdit() : this.startWrapEdit()))
    this.render()
  }

  // --- rogner à la souris -----------------------------------------------------
  //
  // L'image entière apparaît, atténuée, et la partie gardée est encadrée de
  // poignées noires : tirer une poignée rogne ce côté, tirer l'intérieur
  // déplace l'image sous le cadre. L'image garde son échelle : la partie
  // gardée rétrécit ou grandit à l'écran. Entrée, Échap ou un clic ailleurs
  // terminent ; chaque geste est une étape annulable.

  private cropOf(): Crop {
    return { top: 0, right: 0, bottom: 0, left: 0, ...(this.node.attrs.crop ?? {}) }
  }

  startCrop(): void {
    if (this.cropping || !this.natural || this.dom.dataset.kind !== 'data') return
    this.cropping = true
    this.dom.classList.add('is-cropping')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this.endCrop()
      }
    }
    const onDown = (e: PointerEvent) => {
      if (!this.frame.contains(e.target as Node)) this.endCrop()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    this.cropOff = () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
    this.drawCrop()
  }

  endCrop(): void {
    if (!this.cropping) return
    this.cropping = false
    this.dom.classList.remove('is-cropping')
    this.cropOff?.()
    this.cropOff = null
    this.cropUi?.remove()
    this.cropUi = null
    this.view.focus()
  }

  /** Le calque de rognage : l'image entière (atténuée), la partie gardée et ses poignées. */
  private drawCrop(): void {
    this.cropUi?.remove()
    if (!this.cropping) return
    const c = this.cropOf()
    const fw = 1 - (c.left + c.right) / 100
    const fh = 1 - (c.top + c.bottom) / 100
    // Taille de la partie gardée, en pixels de mise en page (sans le zoom).
    const W = this.frame.offsetWidth
    const H = this.frame.offsetHeight
    const FW = W / fw
    const FH = H / fh
    const ui = document.createElement('div')
    ui.className = 'fp-cropper'
    ui.style.width = `${FW}px`
    ui.style.height = `${FH}px`
    ui.style.left = `${(-c.left / 100) * FW}px`
    ui.style.top = `${(-c.top / 100) * FH}px`
    const ghost = document.createElement('img')
    ghost.className = 'fp-cropper__ghost'
    ghost.src = this.img.src
    ghost.draggable = false
    ghost.alt = ''
    const win = document.createElement('div')
    win.className = 'fp-cropper__window'
    // La partie gardée montre l'image en pleine lumière, et suit les poignées.
    win.style.backgroundImage = `url(${JSON.stringify(this.img.src)})`
    win.style.backgroundSize = `${FW}px ${FH}px`
    const place = (k: Crop) => {
      win.style.left = `${k.left}%`
      win.style.top = `${k.top}%`
      win.style.width = `${100 - k.left - k.right}%`
      win.style.height = `${100 - k.top - k.bottom}%`
      win.style.backgroundPosition = `${(-k.left / 100) * FW}px ${(-k.top / 100) * FH}px`
    }
    place(c)
    for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      const el = document.createElement('span')
      el.className = `fp-cropper__handle fp-cropper__handle--${h}`
      el.dataset.crop = h
      el.addEventListener('pointerdown', (e) => this.dragCrop(e, h, FW, FH, place))
      win.append(el)
    }
    win.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).dataset.crop) return
      this.dragCrop(e, 'move', FW, FH, place)
    })
    ui.append(ghost, win)
    this.frame.append(ui)
    this.cropUi = ui
  }

  private dragCrop(e: PointerEvent, h: string, FW: number, FH: number, place: (k: Crop) => void): void {
    e.preventDefault()
    e.stopPropagation()
    const zoom = this.hooks.zoom() || 1
    const start = this.cropOf()
    const x0 = e.clientX
    const y0 = e.clientY
    const target = e.target as HTMLElement
    target.setPointerCapture?.(e.pointerId)
    let next = { ...start }
    const MAX = 95
    const clamp = (v: number, other: number) => Math.max(0, Math.min(MAX - other, v))
    const move = (ev: PointerEvent) => {
      const dx = ((ev.clientX - x0) / zoom / FW) * 100
      const dy = ((ev.clientY - y0) / zoom / FH) * 100
      const k = { ...start }
      if (h === 'move') {
        // Déplacer l'image sous le cadre : la taille gardée ne change pas.
        const sx = Math.max(-start.left, Math.min(start.right, dx))
        const sy = Math.max(-start.top, Math.min(start.bottom, dy))
        k.left = start.left + sx
        k.right = start.right - sx
        k.top = start.top + sy
        k.bottom = start.bottom - sy
      } else {
        if (h.includes('w')) k.left = clamp(start.left + dx, start.right)
        if (h.includes('e')) k.right = clamp(start.right - dx, start.left)
        if (h.includes('n')) k.top = clamp(start.top + dy, start.bottom)
        if (h.includes('s')) k.bottom = clamp(start.bottom - dy, start.top)
      }
      next = k
      place(k)
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      this.commitCrop(start, next)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  /** Enregistre le rognage : l'image garde son échelle, le cadre suit la partie gardée. */
  private commitCrop(before: Crop, after: Crop): void {
    const r = (v: number) => Math.round(v * 100) / 100
    const k = { top: r(after.top), right: r(after.right), bottom: r(after.bottom), left: r(after.left) }
    if (k.top === before.top && k.right === before.right && k.bottom === before.bottom && k.left === before.left) return
    const pos = this.getPos()
    if (pos === undefined) return
    const node = this.view.state.doc.nodeAt(pos)
    if (!node) return
    const a = node.attrs
    const fw0 = 1 - (before.left + before.right) / 100
    const fh0 = 1 - (before.top + before.bottom) / 100
    const fw1 = 1 - (k.left + k.right) / 100
    const fh1 = 1 - (k.top + k.bottom) / 100
    const shownW = (a.width as number) || this.frame.offsetWidth * PT_PER_PX
    const width = Math.max(4, Math.round(((shownW * fw1) / fw0) * 2) / 2)
    const height = a.height ? Math.max(4, Math.round((((a.height as number) * fh1) / fh0) * 2) / 2) : 0
    const none = !k.top && !k.right && !k.bottom && !k.left
    const tr = this.view.state.tr.setNodeMarkup(pos, null, { ...a, crop: none ? null : k, width, height })
    // Chaque geste est une étape d'annulation à part.
    closeHistory(tr)
    this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
  }

  private render(): void {
    const a = this.node.attrs
    this.dom.dataset.align = a.align
    this.dom.dataset.wrap = a.wrap
    this.dom.dataset.side = floatSide(a.wrap, a.align) ?? ''
    this.dom.classList.toggle('is-empty-caption', this.node.content.size === 0)
    this.contentDOM.dataset.placeholder = this.hooks.label('captionPlaceholder')
    const src = a.src as string
    const kind = src.startsWith('data:') ? 'data' : /^https?:/i.test(src) ? 'external' : 'missing'
    this.dom.dataset.kind = kind
    this.placeholder.replaceChildren()
    if (kind === 'data') {
      // Couleur transparente : la copie recalculée s'affiche dès qu'elle est prête.
      const hex = (a.adjust as PictureAdjust | null)?.transparent ?? ''
      if (this.shownSrc !== src || this.shownKey !== hex) {
        if (this.shownSrc !== src) this.natural = null
        this.shownSrc = src
        this.shownKey = hex
        if (hex) this.img.removeAttribute('src')
        showPicture(this.img, src, hex)
      }
    } else {
      this.shownSrc = ''
      this.img.removeAttribute('src')
      this.natural = null
      if (kind === 'external') {
        let host = src
        try {
          host = new URL(src).host
        } catch {
          /* adresse gardée telle quelle */
        }
        const text = document.createElement('p')
        text.textContent = this.hooks.label('imageExternal', { host })
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'fp-btn fp-btn--small'
        btn.textContent = this.hooks.label('imageLoad')
        btn.addEventListener('click', () => void this.loadExternal(src, btn))
        this.placeholder.append(text, btn)
      } else {
        const text = document.createElement('p')
        text.textContent = this.hooks.label('imageMissing', { id: src.replace(/^asset:/, '') })
        this.placeholder.append(text)
      }
    }
    this.img.alt = a.alt
    this.frame.style.borderColor = a.border ? cssColor(a.border) : ''
    this.frame.classList.toggle('has-border', !!a.border)
    this.layout()
  }

  private async loadExternal(url: string, btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true
    try {
      const data = await this.hooks.fetchImage(url)
      const pos = this.getPos()
      if (pos === undefined) return
      const node = this.view.state.doc.nodeAt(pos)
      if (!node || node.attrs.src !== url) return
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, src: data, assetId: null }))
    } catch {
      btn.disabled = false
      btn.textContent = this.hooks.label('imageLoadFailed')
    }
  }

  /** Taille et rognage : le cadre a les proportions de l'image rognée (et tournée). */
  private layout(): void {
    const a = this.node.attrs
    const crop: Crop = a.crop ?? { top: 0, right: 0, bottom: 0, left: 0 }
    const fw = 1 - (crop.left + crop.right) / 100
    const fh = 1 - (crop.top + crop.bottom) / 100
    const quarter = a.rotate === 90 || a.rotate === 270
    const nat = this.natural
    this.frame.style.width = a.width ? `${a.width}pt` : nat ? `${Math.min(nat.w * fw * PT_PER_PX, 2000)}pt` : ''
    if (nat) {
      const ratio = (nat.w * fw) / (nat.h * fh) // largeur / hauteur de l'image rognée
      const shown = a.height && a.width ? a.width / a.height : quarter ? 1 / ratio : ratio
      this.frame.style.aspectRatio = String(shown)
      this.inner.style.width = quarter ? `${100 / shown}%` : '100%'
      this.inner.style.height = quarter ? `${100 * shown}%` : '100%'
    } else {
      this.frame.style.aspectRatio = ''
      this.inner.style.width = this.inner.style.height = ''
    }
    const sx = a.flip === 'h' || a.flip === 'hv' ? -1 : 1
    const sy = a.flip === 'v' || a.flip === 'hv' ? -1 : 1
    this.inner.style.transform = `translate(-50%, -50%) rotate(${a.rotate || 0}deg) scale(${sx}, ${sy})`
    this.img.style.width = `${100 / fw}%`
    this.img.style.height = `${100 / fh}%`
    this.img.style.left = `${(-crop.left / fw)}%`
    this.img.style.top = `${(-crop.top / fh)}%`
    // Retouches (couleurs, transparence, ombre, halo, bords adoucis) : sur le cadre, qui découpe l'image rognée.
    const fx = adjustCss(a.adjust as PictureAdjust | null, cssColor)
    for (const k of ['filter', 'opacity', 'mask-image', '-webkit-mask-image', 'mask-composite', '-webkit-mask-composite']) this.frame.style.setProperty(k, fx[k] ?? '')
    this.drawReflection((a.adjust as PictureAdjust | null)?.reflection ?? 0)
    this.updateShape()
  }

  /** Reflet : la copie du cadre (rognage, rotation, retouches compris), retournée, coupée à `pct` % de sa hauteur. */
  private drawReflection(pct: number): void {
    const ratio = parseFloat(this.frame.style.aspectRatio)
    if (!pct || !ratio) {
      this.reflect?.remove()
      this.reflect = null
      return
    }
    if (!this.reflect) {
      this.reflect = document.createElement('div')
      this.reflect.className = 'fp-figure__reflect'
      this.reflect.contentEditable = 'false'
      this.reflect.setAttribute('aria-hidden', 'true')
      this.reflect.style.setProperty('mask-image', REFLECTION_MASK)
      this.reflect.style.setProperty('-webkit-mask-image', REFLECTION_MASK)
      this.frame.after(this.reflect)
    }
    const copy = this.frame.cloneNode(true) as HTMLElement
    copy.className = 'fp-figure__mirror' + (this.frame.classList.contains('has-border') ? ' has-border' : '')
    for (const el of Array.from(copy.querySelectorAll('[data-handle], .fp-figure__placeholder, .fp-cropper'))) el.remove()
    copy.style.width = '100%'
    copy.style.maxWidth = 'none'
    this.reflect.replaceChildren(copy)
    this.reflect.style.width = this.frame.style.width
    this.reflect.style.aspectRatio = String(ratio / (pct / 100))
  }

  /** Habillage rapproché ou au travers : le texte suit le contour (sinon, la boîte de l'image). */
  private updateShape(): void {
    if (!contourWrap(this.node.attrs.wrap)) {
      this.shapeObs?.disconnect()
      this.shapeObs = null
      this.dom.style.shapeOutside = ''
      return
    }
    if (!this.shapeObs) {
      this.shapeObs = new ResizeObserver(() => this.drawShape())
      this.shapeObs.observe(this.dom)
    }
    requestAnimationFrame(() => this.drawShape())
  }

  private drawShape(): void {
    const a = this.node.attrs
    const side = floatSide(a.wrap, a.align)
    if (!contourWrap(a.wrap) || !side || !this.dom.isConnected) return
    const scale = displayScale(this.dom)
    const fr = this.frame.getBoundingClientRect()
    const dr = this.dom.getBoundingClientRect()
    const cs = getComputedStyle(this.dom)
    const m = (v: string) => parseFloat(v) || 0
    const shape = contourShape({
      img: this.img,
      frameW: fr.width / scale,
      frameH: fr.height / scale,
      offX: (fr.left - dr.left) / scale + m(cs.marginLeft),
      offY: (fr.top - dr.top) / scale + m(cs.marginTop),
      boxW: dr.width / scale + m(cs.marginLeft) + m(cs.marginRight),
      boxH: dr.height / scale + m(cs.marginTop) + m(cs.marginBottom),
      side,
      crop: a.crop,
      rotate: a.rotate,
      flip: a.flip,
      points: this.editPoints ?? (a.wrapPoints as [number, number][] | null),
    })
    this.dom.style.shapeOutside = shape ?? ''
  }

  // --- points d'habillage ----------------------------------------------------
  //
  // Le contour que suit le texte, en points qu'on tire à la souris. Tirer un
  // point le déplace ; cliquer sur un côté ajoute un point ; double-cliquer un
  // point le retire (trois au moins). Entrée, Échap ou un clic ailleurs terminent.
  // Chaque geste est une étape annulable.

  private wrapPointsNow(): [number, number][] {
    const a = this.node.attrs
    const saved = a.wrapPoints as [number, number][] | null
    if (saved && saved.length >= 3) return saved.map((p) => [p[0], p[1]])
    const fr = this.frame.getBoundingClientRect()
    return outlinePoints({ img: this.img, frameW: fr.width || 100, frameH: fr.height || 100, crop: a.crop, rotate: a.rotate, flip: a.flip })
  }

  startWrapEdit(): void {
    if (this.wrapUi || !contourWrap(this.node.attrs.wrap)) return
    this.editPoints = null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this.endWrapEdit()
      }
    }
    const onDown = (e: PointerEvent) => {
      if (!this.wrapUi?.contains(e.target as Node)) this.endWrapEdit()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    this.wrapOff = () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
    this.dom.classList.add('is-wrap-editing')
    this.wrapUi = document.createElement('div')
    this.wrapUi.className = 'fp-wrapedit'
    this.wrapUi.contentEditable = 'false'
    // À côté du cadre (qui coupe ce qui dépasse) : les points du bord se prennent en entier.
    this.frame.after(this.wrapUi)
    this.drawWrapEdit(this.wrapPointsNow())
  }

  endWrapEdit(): void {
    if (!this.wrapUi) return
    this.wrapOff?.()
    this.wrapOff = null
    this.wrapUi.remove()
    this.wrapUi = null
    this.editPoints = null
    this.dom.classList.remove('is-wrap-editing')
    this.view.focus()
  }

  private commitWrapPoints(points: [number, number][]): void {
    const pos = this.getPos()
    if (pos === undefined) return
    const r = (v: number) => Math.round(Math.min(1.5, Math.max(-0.5, v)) * 1000) / 1000
    const tr = this.view.state.tr.setNodeMarkup(pos, null, { ...this.node.attrs, wrapPoints: points.map(([x, y]) => [r(x), r(y)]) })
    closeHistory(tr)
    this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
  }

  /** Le polygone et ses points, sur le cadre (repère : 0 à 1 de sa largeur et de sa hauteur). */
  private drawWrapEdit(points: [number, number][]): void {
    const ui = this.wrapUi
    if (!ui) return
    // Le calque couvre exactement le cadre (repère : la figure, en position relative pendant la modification).
    Object.assign(ui.style, { left: `${this.frame.offsetLeft}px`, top: `${this.frame.offsetTop}px`, width: `${this.frame.offsetWidth}px`, height: `${this.frame.offsetHeight}px` })
    const NS = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', '0 0 1 1')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('class', 'fp-wrapedit__svg')
    const poly = document.createElementNS(NS, 'polygon')
    poly.setAttribute('points', points.map((p) => p.join(',')).join(' '))
    poly.setAttribute('class', 'fp-wrapedit__poly')
    svg.append(poly)
    // Chaque côté : une bande plus large, où un clic ajoute un point.
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length]
      const edge = document.createElementNS(NS, 'line')
      edge.setAttribute('x1', String(p[0]))
      edge.setAttribute('y1', String(p[1]))
      edge.setAttribute('x2', String(q[0]))
      edge.setAttribute('y2', String(q[1]))
      edge.setAttribute('class', 'fp-wrapedit__edge')
      edge.dataset.edge = String(i)
      edge.addEventListener('pointerdown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const at = this.framePoint(e)
        const next = [...points.slice(0, i + 1), at, ...points.slice(i + 1)]
        this.dragWrapPoint(e, next, i + 1)
      })
      svg.append(edge)
    })
    const dots = points.map((p, i) => {
      const dot = document.createElement('span')
      dot.className = 'fp-wrapedit__pt'
      dot.dataset.point = String(i)
      dot.style.left = `${p[0] * 100}%`
      dot.style.top = `${p[1] * 100}%`
      dot.addEventListener('pointerdown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.dragWrapPoint(e, points.map((x) => [x[0], x[1]]), i)
      })
      dot.addEventListener('dblclick', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (points.length <= 3) return
        this.commitWrapPoints(points.filter((_, k) => k !== i))
      })
      return dot
    })
    ui.replaceChildren(svg, ...dots)
  }

  /** Un point du cadre sous le pointeur (0 à 1, un peu au-delà permis). */
  private framePoint(e: PointerEvent): [number, number] {
    const r = this.frame.getBoundingClientRect()
    const c = (v: number) => Math.min(1.5, Math.max(-0.5, v))
    return [c((e.clientX - r.left) / (r.width || 1)), c((e.clientY - r.top) / (r.height || 1))]
  }

  private dragWrapPoint(e: PointerEvent, points: [number, number][], i: number): void {
    const target = e.target as Element
    target.setPointerCapture?.(e.pointerId)
    let moved = false
    const move = (ev: PointerEvent) => {
      moved = true
      points[i] = this.framePoint(ev)
      this.editPoints = points
      this.drawWrapEdit(points)
      this.drawShape()
    }
    const up = () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      this.editPoints = null
      // Un clic sur un côté sans tirer ajoute quand même le point.
      if (moved || points.length !== ((this.node.attrs.wrapPoints as unknown[] | null)?.length ?? -1)) this.commitWrapPoints(points)
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
  }

  private startResize(e: PointerEvent, corner: string): void {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const rect = this.frame.getBoundingClientRect()
    const zoom = this.hooks.zoom() || 1
    const startW = rect.width / zoom
    const startH = rect.height / zoom
    const dir = corner.includes('w') ? -1 : 1
    const free = e.shiftKey
    const maxW = (this.view.dom.clientWidth || startW) * 1.0
    this.resizing = true
    this.dom.classList.add('is-resizing')
    const target = e.target as HTMLElement
    target.setPointerCapture?.(e.pointerId)
    let w = startW
    let hgt = startH
    const move = (ev: PointerEvent) => {
      w = Math.max(16, Math.min(maxW, startW + (dir * (ev.clientX - startX)) / zoom))
      if (free && corner.length === 2) hgt = Math.max(16, startH + ((corner.includes('n') ? -1 : 1) * (ev.clientY - startY)) / zoom)
      else hgt = (w * startH) / startW
      this.frame.style.width = `${w}px`
      if (free) this.frame.style.aspectRatio = String(w / hgt)
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      this.resizing = false
      this.dom.classList.remove('is-resizing')
      const pos = this.getPos()
      if (pos === undefined) return
      const node = this.view.state.doc.nodeAt(pos)
      if (!node) return
      const width = Math.round(w * PT_PER_PX * 2) / 2
      const height = free ? Math.round(hgt * PT_PER_PX * 2) / 2 : 0
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, width, height }))
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    if (!this.resizing) this.render()
    // En cours de rognage : le calque suit le nouveau cadre.
    if (this.cropping) requestAnimationFrame(() => this.drawCrop())
    // Points d'habillage : le calque suit les points écrits ; plus d'habillage rapproché, il se ferme.
    if (this.wrapUi) {
      if (!contourWrap(node.attrs.wrap)) this.endWrapEdit()
      else this.drawWrapEdit(this.wrapPointsNow())
    }
    return true
  }

  destroy(): void {
    this.endCrop()
    this.endWrapEdit()
    this.shapeObs?.disconnect()
  }

  selectNode(): void {
    this.dom.classList.add('is-selected')
  }

  deselectNode(): void {
    this.dom.classList.remove('is-selected')
    this.endCrop()
  }

  stopEvent(e: Event): boolean {
    const t = e.target as HTMLElement
    return !!t.closest?.('.fp-figure__handle, .fp-figure__placeholder button, .fp-cropper, .fp-wrapedit')
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    // Seules les modifications de la légende intéressent l'éditeur.
    if (m.type === 'selection') return false
    return !this.contentDOM.contains(m.target as Node) || m.target === this.contentDOM && m.type === 'attributes'
  }
}

// --- champs -----------------------------------------------------------------

export type FieldContextProvider = (doc: PMNode) => Omit<FieldContext, 'page' | 'pages'> & { pageAt?: (pos: number) => number; pages?: number }

/** Rafraîchit les champs ({{page}} après une nouvelle coupure en pages…). */
export const refreshFields = (view: { state: EditorState; dispatch: (tr: import('prosemirror-state').Transaction) => void }) =>
  view.dispatch(view.state.tr.setMeta(fieldsKey, true).setMeta('addToHistory', false))

export const fieldsKey = new PluginKey<DecorationSet>('folio-fields')

/** Valeurs des champs, portées par des décorations : la vue du champ les affiche. */
export function fieldsPlugin(context: FieldContextProvider): Plugin<DecorationSet> {
  const build = (state: EditorState): DecorationSet => {
    const ctx = context(state.doc)
    const decos: Decoration[] = []
    // Formules de tableau : la cellule (grille, ligne, colonne) de chacune, calculée avec son tableau.
    const lang = (state.doc.attrs.lang as string) || 'fr'
    const formulaAt = new Map<number, FormulaHere>()
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'table') {
        tableFormulas(node, pos, lang, formulaAt)
        return true
      }
      if (node.type.name !== 'field') return true
      const value =
        node.attrs.name === 'formula'
          ? formulaText(node.attrs.expr as string, node.attrs.format as string, formulaAt.get(pos) ?? { grid: null, row: 0, col: 0, lang }, lang, formulaErrors(lang))
          : fieldValue(node.attrs.name as FieldName, node.attrs.format, {
              ...ctx,
              page: ctx.pageAt ? ctx.pageAt(pos) : 1,
              pages: ctx.pages ?? 1,
            })
      decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-value': value }, { value }))
      return false
    })
    return DecorationSet.create(state.doc, decos)
  }
  return new Plugin<DecorationSet>({
    key: fieldsKey,
    state: {
      init: (_c, state) => build(state),
      apply: (tr, set, _old, state) => (tr.docChanged || tr.getMeta(fieldsKey) ? build(state) : set),
    },
    props: {
      decorations: (state) => fieldsKey.getState(state),
      nodeViews: {
        field: (node, _view, _getPos, decorations) => new FieldView(node, decorations),
      },
    },
  })
}

class FieldView implements NodeView {
  dom: HTMLElement
  constructor(
    private node: PMNode,
    decorations: readonly Decoration[],
  ) {
    this.dom = document.createElement('span')
    this.dom.className = 'fp-field'
    this.dom.contentEditable = 'false'
    this.render(decorations)
  }
  private render(decorations: readonly Decoration[]): void {
    const d = decorations.find((x) => (x.spec as { value?: string }).value !== undefined)
    const value = d ? (d.spec as { value: string }).value : ''
    this.dom.dataset.field = this.node.attrs.name
    this.dom.textContent = value || `{{${this.node.attrs.name}}}`
    this.dom.classList.toggle('is-empty', !value)
    this.dom.classList.toggle('is-error', this.node.attrs.name === 'formula' && value.startsWith('!'))
    this.dom.title = fieldToken({ name: this.node.attrs.name as FieldName, format: this.node.attrs.format as string, expr: this.node.attrs.expr as string })
  }
  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.render(decorations)
    return true
  }
  selectNode(): void {
    this.dom.classList.add('is-selected')
  }
  deselectNode(): void {
    this.dom.classList.remove('is-selected')
  }
  ignoreMutation(): boolean {
    return true
  }
}

/**
 * Les formules d'un tableau de l'éditeur : la grille (cellules fusionnées comprises,
 * d'après TableMap) et la place de chaque champ « formula » qu'il contient.
 */
function tableFormulas(table: PMNode, tablePos: number, lang: string, out: Map<number, FormulaHere>): void {
  let found = false
  table.descendants((n) => {
    if (found) return false
    if (n.type.name === 'field' && n.attrs.name === 'formula') found = true
    return !found
  })
  if (!found) return
  const map = TableMap.get(table)
  const cells: FormulaCell[][] = []
  const ids: number[][] = []
  const fields: { pos: number; row: number; col: number }[] = []
  const seen = new Map<number, FormulaCell>()
  for (let r = 0; r < map.height; r++) {
    cells[r] = []
    ids[r] = []
    for (let c = 0; c < map.width; c++) {
      const off = map.map[r * map.width + c]
      ids[r][c] = off
      let v = seen.get(off)
      if (!v) {
        const cell = table.nodeAt(off)!
        let f: PMNode | null = null
        cell.descendants((n) => {
          if (!f && n.type.name === 'field' && n.attrs.name === 'formula') f = n
          return !f
        })
        const formula = f as PMNode | null
        v = formula ? { expr: formula.attrs.expr as string, format: formula.attrs.format as string } : { text: cell.textContent }
        seen.set(off, v)
        // Toutes les formules de la cellule (la première décide de la valeur de la cellule pour les autres).
        cell.descendants((n, p) => {
          if (n.type.name === 'field' && n.attrs.name === 'formula') fields.push({ pos: tablePos + 1 + off + 1 + p, row: r, col: c })
          return true
        })
      }
      cells[r][c] = v
    }
  }
  const grid: FormulaGrid = { cells, ids }
  for (const f of fields) out.set(f.pos, { grid, row: f.row, col: f.col, lang })
}

// --- tableaux -----------------------------------------------------------------

/** Vue de tableau de prosemirror-tables, avec les attributs de style du tableau. */
export class FolioTableView extends TableView {
  constructor(node: PMNode, cellMinWidth: number) {
    super(node, cellMinWidth)
    this.apply(node)
  }
  override update(node: PMNode): boolean {
    if (!super.update(node)) return false
    this.apply(node)
    return true
  }
  private apply(node: PMNode): void {
    const attrs = tableDOMAttrs(node.attrs)
    // L'attribut style appartient au redimensionnement des colonnes : on n'y touche que par variable.
    for (const name of ['data-table-style', 'data-align', 'data-first-column', 'data-row-height']) this.table.removeAttribute(name)
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') this.table.classList.add(...v.split(' '))
      else if (k !== 'style') this.table.setAttribute(k, v)
    }
    if (node.attrs.border) this.table.style.setProperty('--fp-table-border', cssColor(node.attrs.border))
    else this.table.style.removeProperty('--fp-table-border')
    if (node.attrs.rowHeight) this.table.style.setProperty('--fp-row-height', `${node.attrs.rowHeight}pt`)
    else this.table.style.removeProperty('--fp-row-height')
    this.dom.dataset.align = node.attrs.align ?? ''
  }
}

/** La légende vide reste visible quand le curseur y est (sinon on n'y verrait pas ce qu'on tape). */
export function captionFocusPlugin(): Plugin {
  return new Plugin({
    props: {
      decorations: (state) => {
        const { $from } = state.selection
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === 'figure') {
            const pos = $from.before(d)
            return DecorationSet.create(state.doc, [Decoration.node(pos, pos + $from.node(d).nodeSize, { class: 'is-editing-caption' })])
          }
        }
        return null
      },
    },
  })
}

// --- table des matières -------------------------------------------------------

export interface TocEntry {
  level: number
  text: string
  pos: number
  page: string | null
}

export const tocKey = new PluginKey<DecorationSet>('folio-toc')

/** Entrées de chaque table des matières, portées par des décorations (comme les champs). */
export function tocPlugin(pageOf: (pos: number) => string | null, onJump: (pos: number) => void, labels: () => { empty: string; untitled: string }): Plugin<DecorationSet> {
  const build = (state: EditorState): DecorationSet => {
    const decos: Decoration[] = []
    let headings: { level: number; text: string; pos: number }[] | null = null
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'toc') return node.type.name === 'doc' || node.type.name === 'blockquote' || node.type.name === 'callout' || node.type.name === 'columns'
      headings ??= collectHeadings(state)
      const levels = node.attrs.levels as number
      const entries: TocEntry[] = headings.filter((h) => h.level <= levels).map((h) => ({ ...h, page: pageOf(h.pos) }))
      decos.push(Decoration.node(pos, pos + node.nodeSize, {}, { entries }))
      return false
    })
    return DecorationSet.create(state.doc, decos)
  }
  return new Plugin<DecorationSet>({
    key: tocKey,
    state: {
      init: (_c, state) => build(state),
      apply: (tr, set, _old, state) => (tr.docChanged || tr.getMeta(fieldsKey) || tr.getMeta(tocKey) ? build(state) : set),
    },
    props: {
      decorations: (state) => tocKey.getState(state),
      nodeViews: { toc: (node, _view, _getPos, decorations) => new TocView(node, decorations, onJump, labels) },
    },
  })
}

function collectHeadings(state: EditorState) {
  const out: { level: number; text: string; pos: number }[] = []
  // Les titres cachés par la variante choisie n'y figurent pas (la table suit l'affichage).
  const variant = activeVariant(state.doc.attrs.variants as Variant[], state.doc.attrs.variant as string | null)
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      if (!hiddenBy(variant, node.attrs.tags as Tags | null)) out.push({ level: node.attrs.level, text: node.textContent.trim(), pos })
      return false
    }
    if (node.type.name === 'callout' && hiddenBy(variant, node.attrs.tags as Tags | null)) return false
    return ['doc', 'blockquote', 'callout', 'columns'].includes(node.type.name)
  })
  return out
}

class TocView implements NodeView {
  dom: HTMLElement
  /** Les entrées affichées : leur position suit chaque frappe, leur rendu seulement quand il change. */
  private entries: TocEntry[] = []
  private drawn = ''
  private drawnShape = ''
  private drawnBreaks = ''
  constructor(
    private node: PMNode,
    decorations: readonly Decoration[],
    private onJump: (pos: number) => void,
    private labels: () => { empty: string; untitled: string },
  ) {
    this.dom = document.createElement('nav')
    this.dom.className = 'fp-toc'
    this.dom.contentEditable = 'false'
    this.dom.addEventListener('mousedown', (ev) => {
      if ((ev.target as HTMLElement).closest('a')) ev.preventDefault()
    })
    this.dom.addEventListener('click', (ev) => {
      const a = (ev.target as HTMLElement).closest<HTMLElement>('a[data-i]')
      if (!a) return
      ev.preventDefault()
      const e = this.entries[Number(a.dataset.i)]
      if (e) this.onJump(e.pos)
    })
    this.render(decorations)
  }
  private render(decorations: readonly Decoration[]): void {
    const d = decorations.find((x) => (x.spec as { entries?: TocEntry[] }).entries)
    const entries = d ? (d.spec as { entries: TocEntry[] }).entries : []
    this.entries = entries
    const breaks: unknown = (decorations.find((x) => (x.spec as { innerBreaks?: unknown }).innerBreaks)?.spec as { innerBreaks?: unknown } | undefined)?.innerBreaks
    // Sans les positions : taper ailleurs dans le document ne redessine pas la table.
    const sig = JSON.stringify([this.node.attrs.levels, this.node.attrs.title, entries.map((e) => [e.level, e.text, e.page]), breaks, this.labels()])
    if (sig === this.drawn) {
      // Même rendu : seules les positions suivent (la vue côte à côte s'en sert).
      this.dom.querySelectorAll<HTMLElement>('a[data-i]').forEach((a) => {
        const pos = String(entries[Number(a.dataset.i)]?.pos ?? '')
        if (a.dataset.pos !== pos) a.dataset.pos = pos
      })
      return
    }
    // Même structure (on tape dans un titre) : on change le texte des seules entrées touchées,
    // sans reconstruire la table (ce qui ferait recalculer toute la suite de la page).
    const shape = JSON.stringify([this.node.attrs.levels, this.node.attrs.title, entries.map((e) => e.level), this.labels()])
    const links = this.dom.querySelectorAll<HTMLElement>('a[data-i]')
    if (shape === this.drawnShape && links.length === entries.length) {
      // Les intercalaires de page (table sur plusieurs pages) sont remplacés seuls.
      if (JSON.stringify(breaks) !== this.drawnBreaks) {
        this.drawnBreaks = JSON.stringify(breaks)
        this.dom.querySelectorAll('.fp-spacer--inner').forEach((x) => x.remove())
        applyInnerBreaks(this.dom, decorations)
      }
      this.drawn = sig
      links.forEach((a, i) => {
        const e = entries[i]
        const text = a.querySelector('.fp-toc__text')
        const page = a.querySelector('.fp-toc__page')
        const label = e.text || this.labels().untitled
        if (text && text.textContent !== label) text.textContent = label
        if (page && page.textContent !== (e.page ?? '')) page.textContent = e.page ?? ''
        if (a.dataset.pos !== String(e.pos)) a.dataset.pos = String(e.pos)
      })
      return
    }
    this.drawn = sig
    this.drawnShape = shape
    this.drawnBreaks = JSON.stringify(breaks)
    this.dom.dataset.levels = String(this.node.attrs.levels)
    this.dom.replaceChildren()
    if (this.node.attrs.title) {
      const title = document.createElement('p')
      title.className = 'fp-toc__title'
      title.dataset.row = ''
      title.textContent = this.node.attrs.title
      this.dom.append(title)
    }
    if (!entries.length) {
      const p = document.createElement('p')
      p.className = 'fp-toc__empty'
      p.textContent = this.labels().empty
      this.dom.append(p)
      return
    }
    const list = document.createElement('ol')
    list.className = 'fp-toc__list'
    entries.forEach((e, i) => {
      const li = document.createElement('li')
      li.className = 'fp-toc__entry'
      li.dataset.level = String(e.level)
      const a = document.createElement('a')
      a.href = '#'
      a.dataset.i = String(i)
      a.dataset.pos = String(e.pos)
      const text = document.createElement('span')
      text.className = 'fp-toc__text'
      text.textContent = e.text || this.labels().untitled
      const dots = document.createElement('span')
      dots.className = 'fp-toc__dots'
      const page = document.createElement('span')
      page.className = 'fp-toc__page'
      page.textContent = e.page ?? ''
      a.append(text, dots, page)
      li.dataset.row = ''
      li.append(a)
      list.append(li)
    })
    this.dom.append(list)
    applyInnerBreaks(this.dom, decorations)
  }
  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.render(decorations)
    return true
  }
  selectNode(): void {
    this.dom.classList.add('is-selected')
  }
  deselectNode(): void {
    this.dom.classList.remove('is-selected')
  }
  stopEvent(e: Event): boolean {
    // Les liens de la table sont à elle ; un clic ailleurs sélectionne la table.
    return (e.type === 'click' || e.type === 'mousedown') && !!(e.target as HTMLElement).closest?.('a')
  }
  ignoreMutation(): boolean {
    return true
  }
}
