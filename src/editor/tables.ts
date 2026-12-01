// Tableaux et images : trouver l'objet courant, changer ses attributs, trier.

import { Fragment, type Node as PMNode, type NodeRange } from 'prosemirror-model'
import { NodeSelection, TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { TableMap } from 'prosemirror-tables'
import { schema } from './schema'

const n = schema.nodes

/** Tableau qui contient la sélection, et sa position. */
export function tableAt(state: EditorState): { node: PMNode; pos: number } | null {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === n.table) return { node: $from.node(d), pos: $from.before(d) }
  if (state.selection instanceof NodeSelection && state.selection.node.type === n.table) return { node: state.selection.node, pos: state.selection.from }
  return null
}

export function setTableAttrs(attrs: Record<string, unknown>): Command {
  return (state, dispatch) => {
    const t = tableAt(state)
    if (!t) return false
    dispatch?.(state.tr.setNodeMarkup(t.pos, null, { ...t.node.attrs, ...attrs }))
    return true
  }
}

/** Image sélectionnée (ou dont la légende contient le curseur). */
export function figureAt(state: EditorState): { node: PMNode; pos: number } | null {
  const sel = state.selection
  if (sel instanceof NodeSelection && sel.node.type === n.figure) return { node: sel.node, pos: sel.from }
  const { $from } = sel
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === n.figure) return { node: $from.node(d), pos: $from.before(d) }
  return null
}

export function setFigureAttrs(attrs: Record<string, unknown>): Command {
  return (state, dispatch) => {
    const f = figureAt(state)
    if (!f) return false
    if (dispatch) {
      const tr = state.tr.setNodeMarkup(f.pos, null, { ...f.node.attrs, ...attrs })
      // Garder l'image sélectionnée après la modification.
      if (state.selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, f.pos))
      dispatch(tr)
    }
    return true
  }
}

const collator = () => new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Trie les lignes du tableau (sauf la ligne d'en-tête) selon la colonne du
 * curseur. Impossible s'il y a des cellules fusionnées : renvoie false.
 */
export function sortTable(dir: 1 | -1): Command {
  return (state, dispatch) => {
    const t = tableAt(state)
    if (!t) return false
    const map = TableMap.get(t.node)
    // Colonne du curseur.
    const { $from } = state.selection
    let cellPos = -1
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d)
      if (node.type === n.table_cell || node.type === n.table_header) {
        cellPos = $from.before(d) - t.pos - 1
        break
      }
    }
    if (cellPos < 0) return false
    const col = map.colCount(cellPos)
    let merged = false
    t.node.descendants((node) => {
      if (node.type === n.table_cell || node.type === n.table_header) {
        if (node.attrs.colspan > 1 || node.attrs.rowspan > 1) merged = true
        return false
      }
      return true
    })
    if (merged) return false
    const rows: PMNode[] = []
    t.node.forEach((r) => rows.push(r))
    const head = rows[0] && rows[0].firstChild?.type === n.table_header ? [rows[0]] : []
    const body = rows.slice(head.length)
    if (body.length < 2) return true
    const key = (r: PMNode) => (r.childCount > col ? r.child(col).textContent.trim() : '')
    const c = collator()
    const sorted = [...body].sort((a, b) => {
      const ka = key(a)
      const kb = key(b)
      // Les cellules vides vont à la fin, quel que soit le sens.
      if (!ka && kb) return 1
      if (ka && !kb) return -1
      const na = Number(ka.replace(/\s/g, '').replace(',', '.'))
      const nb = Number(kb.replace(/\s/g, '').replace(',', '.'))
      if (Number.isFinite(na) && Number.isFinite(nb) && ka && kb) return (na - nb) * dir
      return c.compare(ka, kb) * dir
    })
    if (dispatch) {
      const table = t.node.type.create(t.node.attrs, [...head, ...sorted], t.node.marks)
      dispatch(state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, table).scrollIntoView())
    }
    return true
  }
}

/** Ligne d'en-tête : la première ligne du tableau devient (ou cesse d'être) une ligne d'en-tête. */
export const toggleFirstRowHeader: Command = (state, dispatch) => {
  const t = tableAt(state)
  if (!t || !t.node.firstChild) return false
  if (dispatch) {
    const first = t.node.firstChild
    const isHeader = first.childCount > 0 && Array.from({ length: first.childCount }, (_, i) => first.child(i)).every((c) => c.type === n.table_header)
    const type = isHeader ? n.table_cell : n.table_header
    const tr = state.tr
    let pos = t.pos + 2 // dans la première ligne
    first.forEach((cell) => {
      tr.setNodeMarkup(pos, type, cell.attrs)
      pos += cell.nodeSize
    })
    dispatch(tr)
  }
  return true
}

// --- formules ---------------------------------------------------------------------

/** Le champ formule sélectionné (clic dessus), ou null. */
export function formulaAt(state: EditorState): { node: PMNode; pos: number } | null {
  const sel = state.selection
  if (sel instanceof NodeSelection && sel.node.type === n.field && sel.node.attrs.name === 'formula') return { node: sel.node, pos: sel.from }
  return null
}

/** Une formule à la place de la sélection (ou la formule sélectionnée, modifiée). */
export function insertFormula(expr: string, format: string): Command {
  return (state, dispatch) => {
    const here = formulaAt(state)
    if (here) {
      if (dispatch) dispatch(state.tr.setNodeMarkup(here.pos, null, { ...here.node.attrs, expr, format }))
      return true
    }
    const { $from } = state.selection
    if (!$from.parent.inlineContent || $from.parent.type === n.code_block) return false
    if (dispatch) {
      const marks = state.storedMarks ?? $from.marks()
      dispatch(state.tr.replaceSelectionWith(n.field.create({ name: 'formula', format, expr }, null, marks), false).scrollIntoView())
    }
    return true
  }
}

/** La formule la plus probable pour la cellule du curseur : la somme des nombres au-dessus, sinon à gauche. */
export function suggestFormula(state: EditorState): string {
  const t = tableAt(state)
  if (!t) return 'SUM(ABOVE)'
  const { $from } = state.selection
  let cellPos = -1
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type === n.table_cell || node.type === n.table_header) {
      cellPos = $from.before(d) - t.pos - 1
      break
    }
  }
  if (cellPos < 0) return 'SUM(ABOVE)'
  const map = TableMap.get(t.node)
  const rect = map.findCell(cellPos)
  const numeric = (off: number) => /\d/.test(t.node.nodeAt(off)?.textContent ?? '')
  for (let r = 0; r < rect.top; r++) if (numeric(map.map[r * map.width + rect.left])) return 'SUM(ABOVE)'
  for (let c = 0; c < rect.left; c++) if (numeric(map.map[rect.top * map.width + c])) return 'SUM(LEFT)'
  return 'SUM(ABOVE)'
}

// --- convertir texte ↔ tableau ------------------------------------------------------------

export type CellSeparator = 'tab' | 'semicolon' | 'comma' | 'paragraph' | string

const sepChar = (s: CellSeparator): string | null => (s === 'tab' ? '\t' : s === 'semicolon' ? ';' : s === 'comma' ? ',' : s === 'paragraph' ? null : s.slice(0, 1) || '\t')

/** Le contenu en ligne d'un paragraphe coupé à chaque séparateur (mise en forme gardée). */
function splitInline(block: PMNode, sep: string): Fragment[] {
  const parts: PMNode[][] = [[]]
  block.forEach((child) => {
    if (!child.isText || !child.text!.includes(sep)) {
      parts[parts.length - 1].push(child)
      return
    }
    child.text!.split(sep).forEach((piece, i) => {
      if (i > 0) parts.push([])
      if (piece) parts[parts.length - 1].push(schema.text(piece, child.marks))
    })
  })
  return parts.map((p) => Fragment.from(p))
}

/** Les blocs de texte de la sélection : paragraphes (et titres), éléments de liste (leur paragraphe). */
function selectedTextblocks(state: EditorState): { range: NodeRange; blocks: PMNode[] } | null {
  const { $from, $to } = state.selection
  const hosts = [n.doc, n.blockquote, n.columns, n.callout]
  const range = $from.blockRange($to, (node) => hosts.includes(node.type))
  if (!range) return null
  const blocks: PMNode[] = []
  for (let i = range.startIndex; i < range.endIndex; i++) {
    const b = range.parent.child(i)
    if (b.isTextblock && b.type !== n.code_block) blocks.push(b)
    else if (b.type === n.bullet_list || b.type === n.ordered_list || b.type === n.check_list) b.descendants((x) => (x.type === n.paragraph ? (blocks.push(x), false) : true))
    else return null
  }
  return blocks.length ? { range, blocks } : null
}

/**
 * Convertir le texte en tableau : chaque paragraphe (ou élément de liste) devient
 * une ligne, coupée en cellules à chaque séparateur ; « paragraphe » : chaque
 * paragraphe est une cellule, `columns` par ligne. La première ligne peut être l'en-tête.
 */
export function textToTable(sep: CellSeparator, opts: { columns?: number; header?: boolean } = {}): Command {
  return (state, dispatch) => {
    const sel = selectedTextblocks(state)
    if (!sel) return false
    const ch = sepChar(sep)
    let rows: Fragment[][]
    if (ch === null) {
      const cols = Math.max(1, Math.min(30, opts.columns ?? 1))
      rows = []
      sel.blocks.forEach((b, i) => {
        if (i % cols === 0) rows.push([])
        rows[rows.length - 1].push(b.content)
      })
    } else rows = sel.blocks.map((b) => splitInline(b, ch))
    const width = Math.min(30, Math.max(opts.columns ?? 0, ...rows.map((r) => r.length)))
    if (rows.length > 500) return false
    const header = opts.header ?? false
    const table = n.table.create(
      null,
      rows.map((r, i) =>
        n.table_row.create(
          null,
          Array.from({ length: width }, (_, c) => (header && i === 0 ? n.table_header : n.table_cell).create(null, n.paragraph.create(null, r[c] ?? Fragment.empty))),
        ),
      ),
    )
    if (dispatch) {
      const tr = state.tr.replaceWith(sel.range.start, sel.range.end, table)
      tr.setSelection(TextSelection.near(tr.doc.resolve(sel.range.start + 4)))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/** Convertir le tableau du curseur en texte : une ligne par paragraphe, les cellules séparées (tabulation…). */
export function tableToText(sep: CellSeparator): Command {
  return (state, dispatch) => {
    const t = tableAt(state)
    if (!t) return false
    const ch = sepChar(sep)
    const out: PMNode[] = []
    t.node.forEach((row) => {
      const cells: Fragment[] = []
      row.forEach((cell) => {
        // Les paragraphes d'une cellule : réunis, séparés d'une espace (ou chacun le sien avec « paragraphe »).
        const parts: PMNode[] = []
        cell.descendants((x) => {
          if (!x.isTextblock) return true
          if (ch === null) out.push(n.paragraph.create(null, x.content))
          else {
            if (parts.length) parts.push(schema.text(' '))
            x.forEach((c) => void parts.push(c))
          }
          return false
        })
        cells.push(Fragment.from(parts))
      })
      if (ch === null) return
      const items: PMNode[] = []
      cells.forEach((c, i) => {
        if (i > 0) items.push(schema.text(ch))
        c.forEach((x: PMNode) => void items.push(x))
      })
      out.push(n.paragraph.create(null, items))
    })
    if (dispatch) {
      const tr = state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, out)
      tr.setSelection(TextSelection.near(tr.doc.resolve(t.pos + 1)))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}
