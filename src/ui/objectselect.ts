// Accueil → Sélectionner → Sélectionner les objets : un mode où l'on prend les
// formes et les images libres à la souris, même celles derrière le texte. Un
// rectangle tiré sur la page choisit tous les objets qu'il contient entièrement ;
// Ctrl+A les prend tous. Échap (ou la même commande) revient au texte.

import { NodeSelection, TextSelection } from 'prosemirror-state'
import type { FolioApp } from '../app'
import { allShapes, shapesKey, shapeView } from '../editor/shapes'
import { t } from '../i18n/i18n'
import { toast } from './dialog'
import { h } from './dom'

let active: { stop: () => void } | null = null

export const selectingObjects = (): boolean => !!active

/** Choisit ces formes (par identifiant) ; aucune : le curseur revient au texte, là où il était. */
function choose(app: FolioApp, ids: string[]): void {
  const view = app.view
  const all = allShapes(view.state.doc).filter((s) => ids.includes(s.data.id))
  const tr = view.state.tr
  if (!all.length) {
    const sel = view.state.selection
    if (sel instanceof NodeSelection && sel.node.type.name === 'shape') tr.setSelection(TextSelection.near(view.state.doc.resolve(sel.from)))
    view.dispatch(tr.setMeta(shapesKey, { multi: [], grabbed: null }))
    return
  }
  tr.setSelection(NodeSelection.create(view.state.doc, all[0].pos))
  view.dispatch(tr.setMeta(shapesKey, { multi: all.map((s) => s.data.id), grabbed: all[0].data.id }))
  view.focus()
}

/** Les objets entièrement dans le rectangle (coordonnées de l'écran). */
function inside(app: FolioApp, r: { l: number; t: number; r: number; b: number }): string[] {
  const out: string[] = []
  for (const s of allShapes(app.view.state.doc)) {
    if (s.data.hidden) continue
    const box = shapeView(s.data.id)?.box.getBoundingClientRect()
    if (box && box.width + box.height > 0 && box.left >= r.l - 1 && box.right <= r.r + 1 && box.top >= r.t - 1 && box.bottom <= r.b + 1) out.push(s.data.id)
  }
  return out
}

export function toggleSelectObjects(app: FolioApp, on = !active): void {
  if (!on) {
    active?.stop()
    return
  }
  if (active || app.reading) return
  const page = app.view.dom.closest('.fp-page') as HTMLElement | null
  const area = page ?? (app.view.dom as HTMLElement)
  document.body.classList.add('fp-select-objects')
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    // Une forme : elle se prend comme d'habitude (Maj ajoute). Hors de la page : rien.
    if (target.closest('.fp-shape__box') || !area.contains(target)) return
    e.preventDefault()
    e.stopPropagation()
    const [x0, y0] = [e.clientX, e.clientY]
    const band = h('div', { class: 'fp-marquee', 'aria-hidden': 'true' })
    document.body.append(band)
    const rect = (x: number, y: number) => ({ l: Math.min(x0, x), t: Math.min(y0, y), r: Math.max(x0, x), b: Math.max(y0, y) })
    const move = (ev: PointerEvent) => {
      const r = rect(ev.clientX, ev.clientY)
      Object.assign(band.style, { left: `${r.l}px`, top: `${r.t}px`, width: `${r.r - r.l}px`, height: `${r.b - r.t}px` })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      band.remove()
      const r = rect(ev.clientX, ev.clientY)
      // Un simple clic dans le vide : plus rien de choisi.
      choose(app, r.r - r.l < 3 && r.b - r.t < 3 ? [] : inside(app, r))
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      stop()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !(e.target as HTMLElement).closest?.('input, textarea')) {
      e.preventDefault()
      e.stopPropagation()
      choose(app, allShapes(app.view.state.doc).filter((s) => !s.data.hidden).map((s) => s.data.id))
    }
  }
  const stop = () => {
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('keydown', key, true)
    document.body.classList.remove('fp-select-objects')
    active = null
    app.notifyUi()
  }
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('keydown', key, true)
  active = { stop }
  toast(t('select.objectsHint'), { kind: 'info', timeout: 7000 })
  app.notifyUi()
}
