// Plan du document : les titres, dans l'ordre, avec leur niveau et leur position.

import { activeVariant, hiddenBy } from '../format/display'
import type { Tags, Variant } from '../format/types'
import type { Node as PMNode } from 'prosemirror-model'

export interface OutlineItem {
  level: number
  text: string
  pos: number
}

/** Titres du document (au premier niveau et dans les citations et colonnes). */
export function outline(doc: PMNode, maxLevel = 6): OutlineItem[] {
  const out: OutlineItem[] = []
  // Les titres cachés par la variante choisie ne figurent pas dans le plan.
  const variant = activeVariant(doc.attrs.variants as Variant[], doc.attrs.variant as string | null)
  // Ni ceux d'une partie repliée (comme à l'affichage et dans les exports).
  const folded = new Set<number>()
  let foldLevel = Infinity
  doc.forEach((node, pos) => {
    const heading = node.type.name === 'heading'
    if (heading && node.attrs.level <= foldLevel) foldLevel = Infinity
    if (foldLevel < Infinity) folded.add(pos)
    else if (heading && node.attrs.folded) foldLevel = node.attrs.level
  })
  doc.descendants((node, pos) => {
    if (folded.has(pos) || hiddenBy(variant, node.attrs.tags as Tags | null | undefined)) return false
    if (node.type.name === 'heading') {
      if (node.attrs.level <= maxLevel) out.push({ level: node.attrs.level, text: node.textContent.trim(), pos })
      return false
    }
    // Pas de titres dans les tableaux, les listes ou les légendes pour le plan.
    return ['doc', 'blockquote', 'callout', 'columns'].includes(node.type.name)
  })
  return out
}

/** Titre qui contient (ou précède) une position. */
export function currentHeading(items: OutlineItem[], pos: number): number {
  let found = -1
  for (let i = 0; i < items.length; i++) {
    if (items[i].pos <= pos) found = i
    else break
  }
  return found
}
