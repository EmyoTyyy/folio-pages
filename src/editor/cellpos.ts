// Alignement des cellules (Disposition du tableau → Alignement) : les neuf places
// (haut, milieu, bas × gauche, centre, droite), et une place personnalisée en %
// ([x, y] : 0 0 en haut à gauche). La place personnalisée se mesure à l'affichage :
// l'espace libre de la cellule (sa ligne peut être plus haute, sa colonne plus large
// que le texte) est réparti avant et après le texte, par des marges intérieures
// posées en décorations (un style mis à la main serait défait par l'éditeur).

import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { textOnly } from './display'
import { CellSelection } from 'prosemirror-tables'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { schema } from './schema'

const n = schema.nodes
const isCell = (node: PMNode) => node.type === n.table_cell || node.type === n.table_header

export type HAlign = 'left' | 'center' | 'right'
export type VAlign = 'top' | 'middle' | 'bottom'

/** Les cellules choisies : la sélection de cellules, ou celle du curseur. */
export function selectedCells(state: EditorState): { pos: number; node: PMNode }[] {
  const sel = state.selection
  if (sel instanceof CellSelection) {
    const out: { pos: number; node: PMNode }[] = []
    sel.forEachCell((node, pos) => void out.push({ pos, node }))
    return out
  }
  const { $from } = sel
  for (let d = $from.depth; d > 0; d--) if (isCell($from.node(d))) return [{ pos: $from.before(d), node: $from.node(d) }]
  return []
}

/** L'alignement de la (première) cellule choisie. */
export function cellAlignAt(state: EditorState): { h: HAlign; v: VAlign; position: [number, number] | null } | null {
  const c = selectedCells(state)[0]
  if (!c) return null
  let h: HAlign = 'left'
  c.node.descendants((x) => {
    if (x.isTextblock) {
      const a = x.attrs.align as string | null
      h = a === 'center' || a === 'right' ? a : 'left'
      return false
    }
    return true
  })
  const v = (c.node.attrs.valign as VAlign | null) ?? 'top'
  return { h, v, position: (c.node.attrs.position as [number, number] | null) ?? null }
}

/** Une des neuf places : l'alignement vertical de la cellule et celui de ses paragraphes. */
export function setCellAlign(h: HAlign, v: VAlign): Command {
  return (state, dispatch) => {
    const cells = selectedCells(state)
    if (!cells.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const c of cells) {
        tr.setNodeMarkup(c.pos, null, { ...c.node.attrs, valign: v === 'top' ? null : v, position: null })
        c.node.descendants((x, p) => {
          if (x.type === n.paragraph || x.type === n.heading) tr.setNodeMarkup(c.pos + 1 + p, null, { ...x.attrs, align: h === 'left' ? null : h })
          return !x.isTextblock
        })
      }
      dispatch(tr)
    }
    return true
  }
}

/** Une place personnalisée, en % (null : la retirer). */
export function setCellPosition(position: [number, number] | null): Command {
  return (state, dispatch) => {
    const cells = selectedCells(state)
    if (!cells.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const c of cells) {
        tr.setNodeMarkup(c.pos, null, { ...c.node.attrs, position, ...(position ? { valign: null } : {}) })
        // Le texte se place d'un bloc : ses lignes, alignées à gauche entre elles.
        if (position)
          c.node.descendants((x, p) => {
            if ((x.type === n.paragraph || x.type === n.heading) && x.attrs.align) tr.setNodeMarkup(c.pos + 1 + p, null, { ...x.attrs, align: null })
            return !x.isTextblock
          })
      }
      dispatch(tr)
    }
    return true
  }
}

// --- la place personnalisée, à l'affichage -------------------------------------------------

/** Marges intérieures ajoutées (px de mise en page), par position de cellule. */
type Pads = Map<number, { top: number; left: number }>
const key = new PluginKey<{ pads: Pads; decos: DecorationSet; any: boolean }>('folio-cell-position')

function decorate(state: EditorState, pads: Pads): { decos: DecorationSet; any: boolean } {
  const decos: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (!isCell(node)) return node.type.name !== 'table_row' ? !node.isTextblock : true
    const p = node.attrs.position ? pads.get(pos) : null
    if (node.attrs.position) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'fp-cell-pos', ...(p ? { style: `--fp-cell-dx:${p.left.toFixed(1)}px;--fp-cell-dy:${p.top.toFixed(1)}px` } : {}) }))
    return false
  })
  return { decos: DecorationSet.create(state.doc, decos), any: decos.length > 0 }
}

function measure(view: EditorView): Pads | null {
  const cur = key.getState(view.state)?.pads ?? new Map()
  const next: Pads = new Map()
  let changed = false
  view.state.doc.descendants((node, pos) => {
    if (!isCell(node)) return !node.isTextblock
    const pct = node.attrs.position as [number, number] | null
    if (!pct) return false
    const td = view.nodeDOM(pos) as HTMLElement | null
    if (!td || !td.getClientRects().length) return false
    const r = td.getBoundingClientRect()
    const scale = td.offsetWidth ? r.width / td.offsetWidth : 1
    const range = document.createRange()
    range.selectNodeContents(td)
    const rects = Array.from(range.getClientRects()).filter((x) => x.width > 0.5 && x.height > 0.5 && x.left >= r.left - 1 && x.right <= r.right + 1)
    if (!rects.length) return false
    const textW = (Math.max(...rects.map((x) => x.right)) - Math.min(...rects.map((x) => x.left))) / scale
    const textH = (Math.max(...rects.map((x) => x.bottom)) - Math.min(...rects.map((x) => x.top))) / scale
    const cs = getComputedStyle(td)
    const had = cur.get(pos) ?? { top: 0, left: 0 }
    // L'espace libre, sans les marges déjà ajoutées.
    const baseT = parseFloat(cs.paddingTop) - had.top
    const baseL = parseFloat(cs.paddingLeft) - had.left
    const freeH = Math.max(0, td.clientHeight - baseT - parseFloat(cs.paddingBottom) - textH)
    const freeW = Math.max(0, td.clientWidth - baseL - parseFloat(cs.paddingRight) - textW)
    const p = { top: Math.round(((freeH * pct[1]) / 100) * 10) / 10, left: Math.round(((freeW * pct[0]) / 100) * 10) / 10 }
    next.set(pos, p)
    if (Math.abs(p.top - had.top) > 0.6 || Math.abs(p.left - had.left) > 0.6) changed = true
    return false
  })
  if (next.size !== cur.size) changed = true
  return changed ? next : null
}

function mapPads(pads: Pads, tr: Transaction): Pads {
  const moved: Pads = new Map()
  for (const [pos, p] of pads) {
    const r = tr.mapping.mapResult(pos)
    if (!r.deleted) moved.set(r.pos, p)
  }
  return moved
}

export function cellPositionPlugin(): Plugin {
  return new Plugin({
    key,
    state: {
      init: (_c, state) => ({ pads: new Map(), ...decorate(state, new Map()) }),
      apply: (tr, prev, _old, state) => {
        const pads = tr.getMeta(key) as Pads | undefined
        if (pads) return { pads, ...decorate(state, pads) }
        if (!tr.docChanged) return prev
        // La frappe : rien à recalculer, les décorations suivent.
        if (textOnly(tr)) return { ...prev, decos: prev.decos.map(tr.mapping, tr.doc), pads: mapPads(prev.pads, tr) }
        // Les marges suivent leurs cellules ; la mesure suivante les corrige.
        const moved = mapPads(prev.pads, tr)
        return { pads: moved, ...decorate(state, moved) }
      },
    },
    props: { decorations: (state) => key.getState(state)?.decos ?? null },
    view: (view) => {
      let frame = 0
      const run = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          const pads = measure(view)
          if (pads) view.dispatch(view.state.tr.setMeta(key, pads).setMeta('addToHistory', false))
        })
      }
      run()
      return {
        update: (v, prev) => {
          if (v.state.doc !== prev.doc && key.getState(v.state)?.any) run()
        },
        destroy: () => cancelAnimationFrame(frame),
      }
    },
  })
}
