// Alignement personnalisé des cellules ([x %, y %]) : les autres formats n'ont que
// neuf places (haut, milieu, bas × gauche, centre, droite). Pour les exports, la
// plus proche : l'alignement vertical de la cellule, celui de ses paragraphes.

import type { Block, FolioDoc, TableCell } from './types'

const third = (v: number): 0 | 1 | 2 => (v < 100 / 3 ? 0 : v < 200 / 3 ? 1 : 2)

function nearest(cell: TableCell): TableCell {
  if (!cell.position) return cell
  const [x, y] = cell.position
  const { position, ...rest } = cell
  void position
  const v = (['top', 'middle', 'bottom'] as const)[third(y)]
  const h = (['left', 'center', 'right'] as const)[third(x)]
  return {
    ...rest,
    ...(v !== 'top' ? { valign: v } : {}),
    blocks: rest.blocks.map((b) => (b.type === 'paragraph' || b.type === 'heading' ? ({ ...b, ...(h !== 'left' ? { align: h } : {}) } as Block) : b)),
  }
}

function inBlocks(blocks: Block[]): Block[] {
  return blocks.map((b) => {
    if (b.type === 'table') return { ...b, rows: b.rows.map((r) => r.map((c) => nearest({ ...c, blocks: inBlocks(c.blocks) }))) }
    if (b.type === 'quote' || b.type === 'callout' || b.type === 'columns') return { ...b, blocks: inBlocks(b.blocks) } as Block
    return b
  })
}

/** Le document avec, pour chaque cellule à position personnalisée, la place la plus proche (même objet sinon). */
export function nearestCellAlign(doc: FolioDoc): FolioDoc {
  const docs = doc.documents?.map(nearestCellAlign)
  if (!JSON.stringify(doc.blocks).includes('"position":[') && !(docs && docs.some((d, i) => d !== doc.documents![i]))) return doc
  return { ...doc, blocks: inBlocks(doc.blocks), ...(docs ? { documents: docs } : {}) }
}
