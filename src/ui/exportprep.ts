// Avant un export : ce que l'éditeur calcule à l'affichage et que les autres
// formats ne savent pas décrire.
// - Couleur transparente : l'image recalculée (PNG avec sa transparence) remplace
//   l'originale dans la copie exportée.
// - Position fixe sur la page : une page web, un livre numérique ou du Markdown
//   n'ont pas de pages ; la forme se place depuis son paragraphe, là où elle se voit.
// - Le document tel qu'affiché : sans les blocs cachés par la variante choisie,
//   sans ce qui suit un titre replié, blocs repliables fermés réduits à leur
//   titre, blocs à révéler laissés en blanc (format/display.ts).

import type { FolioApp } from '../app'
import { fixedOffsets } from '../editor/shapes'
import { keyedPng } from '../editor/transparent'
import { displayedDoc } from '../format/display'
import { computeFormulas } from '../format/formula'
import { nearestCellAlign } from '../format/cells'
import type { FolioDoc } from '../format/types'

type Raw = Record<string, unknown>

/** Chaque objet du document (blocs, contenus, en-têtes, formes de groupes…), en profondeur. */
function walk(v: unknown, fn: (o: Raw) => void): void {
  if (Array.isArray(v)) for (const x of v) walk(x, fn)
  else if (v && typeof v === 'object') {
    fn(v as Raw)
    for (const x of Object.values(v as Raw)) if (x && typeof x === 'object') walk(x, fn)
  }
}

/** Les images à couleur transparente reçoivent leur version recalculée (une ressource de plus). */
export async function bakeTransparent(doc: FolioDoc): Promise<FolioDoc> {
  const keyed = (o: Raw) => typeof (o.adjust as Raw | undefined)?.transparent === 'string' && (o.type === 'image' || (o.type === 'shape' && o.shape === 'picture')) && typeof o.src === 'string'
  const found = (d: FolioDoc) => {
    const list: Raw[] = []
    for (const part of [d.blocks, d.headers, d.footers, d.documents ?? []]) walk(part, (o) => keyed(o) && list.push(o))
    return list
  }
  if (!found(doc).length) return doc
  const out: FolioDoc = JSON.parse(JSON.stringify(doc))
  const copies = found(out)
  const made = new Map<string, string>()
  for (const o of copies) {
    const src = o.src as string
    const adj = o.adjust as Raw
    const hex = adj.transparent as string
    const id = src.startsWith('asset:') ? src.slice(6) : null
    const uri = id !== null ? out.assets[id] : src
    if (!uri?.startsWith('data:')) continue
    const key = `${id ?? src.slice(-40)}|${hex}`
    let ref = made.get(key)
    if (!ref) {
      const r = await keyedPng(uri, hex)
      if (!r) continue
      let k = `${id ?? 'img'}-key${hex.slice(1)}`
      while (k in out.assets) k += 'x'
      out.assets[k] = r.uri
      ref = `asset:${k}`
      made.set(key, ref)
    }
    o.src = ref
    delete adj.transparent
    if (!Object.keys(adj).length) delete o.adjust
  }
  return out
}

/** Les formes à position fixe se placent depuis leur paragraphe (formats sans pages), d'après l'affichage. */
export function unfixShapes(app: FolioApp, doc: FolioDoc): FolioDoc {
  const offsets = fixedOffsets(app.view)
  walk(doc.blocks, (o) => {
    if (o.type !== 'shape' || o.fixed !== true) return
    o.y = Math.round(((o.y as number) - (offsets.get(o.id as string) ?? 0)) * 10) / 10
    delete o.fixed
  })
  return doc
}

/** Le document à exporter : `pages` (le format a des pages : .docx, .odt) garde les positions fixes. */
export async function exportDoc(app: FolioApp, pages: boolean): Promise<FolioDoc> {
  // getDoc() donne une copie neuve : on peut la modifier.
  const doc = await bakeTransparent(nearestCellAlign(computeFormulas(displayedDoc(app.getDoc()))))
  return pages ? doc : unfixShapes(app, doc)
}
