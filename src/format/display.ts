// Documents personnalisables : étiquettes sur les blocs, variantes qui montrent
// ou cachent les blocs étiquetés, blocs repliables, titres repliés, blocs à
// révéler. Ce module est pur (format Folio) : l'éditeur, les exports et les
// tests s'en servent.
//
//   - Étiquette : un nom (« corrigé ») ou un nom et une valeur (« priorité » = 2),
//     sur un paragraphe, un titre, un élément de liste ou un encadré.
//   - Variante : un nom (« Élève ») et des règles « nom » ou « nom=valeur » ; la
//     variante choisie cache les blocs qui portent une étiquette visée.
//   - Les exports et l'impression suivent l'affichage : `displayedDoc`.

import type { Block, FolioDoc, ListItem, Tags, Variant } from './types'

export const TAG_LIMITS = { perBlock: 20, name: 40, value: 80, variants: 20, rules: 40 }
/** Nom d'étiquette : pas de « = » (il sépare le nom de la valeur), pas de caractère de contrôle. */
export const TAG_NAME = /^[^\s=\u0000-\u001f][^=\u0000-\u001f]{0,39}$/u
/** Nom d'étiquette tel qu'écrit dans le fichier : des espaces autour sont tolérés (ils sont retirés). */
export const TAG_KEY = /^\s*[^\s=\u0000-\u001f][^=\u0000-\u001f]{0,47}$/u

/** Comparaison des noms et valeurs : sans casse ni espaces autour. */
const fold = (s: string): string => s.trim().toLocaleLowerCase()

/** Étiquettes validées : noms bornés, valeurs en texte (true : sans valeur). */
export function cleanTags(raw: unknown): Tags | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Tags = {}
  let n = 0
  for (const [k0, v] of Object.entries(raw as Record<string, unknown>)) {
    const k = k0.replace(/\s+/g, ' ').trim()
    if (!TAG_NAME.test(k) || n >= TAG_LIMITS.perBlock) continue
    if (v === true || v === '' || v === null) out[k] = true
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v)
    else if (typeof v === 'string') out[k] = v.replace(/\s+/g, ' ').trim().slice(0, TAG_LIMITS.value) || true
    else continue
    n++
  }
  return n ? out : undefined
}

/** Une règle de variante : « nom » ou « nom=valeur » (espaces tolérés). */
export function cleanRule(s: string): string | null {
  const i = s.indexOf('=')
  const name = (i < 0 ? s : s.slice(0, i)).replace(/\s+/g, ' ').trim()
  if (!TAG_NAME.test(name)) return null
  if (i < 0) return name
  const value = s.slice(i + 1).replace(/\s+/g, ' ').trim().slice(0, TAG_LIMITS.value)
  return value ? `${name}=${value}` : name
}

/** Variantes validées : noms uniques, règles bornées. */
export function cleanVariants(raw: unknown): Variant[] {
  if (!Array.isArray(raw)) return []
  const out: Variant[] = []
  const seen = new Set<string>()
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue
    const name = String((v as Record<string, unknown>).name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!name || seen.has(fold(name))) continue
    const rules = Array.isArray((v as Record<string, unknown>).hide) ? ((v as Record<string, unknown>).hide as unknown[]) : []
    const hide = [...new Set(rules.map((r) => (typeof r === 'string' ? cleanRule(r) : null)).filter((r): r is string => !!r))].slice(0, TAG_LIMITS.rules)
    seen.add(fold(name))
    out.push({ name, hide })
    if (out.length >= TAG_LIMITS.variants) break
  }
  return out
}

/** La variante choisie (son nom doit exister), ou null. */
export function activeVariant(variants: Variant[] | undefined | null, name: string | undefined | null): Variant | null {
  if (!name || !variants?.length) return null
  return variants.find((v) => fold(v.name) === fold(name)) ?? null
}

/** La règle touche-t-elle ces étiquettes ? « nom » : l'étiquette est là ; « nom=valeur » : avec cette valeur. */
export function ruleMatches(rule: string, tags: Tags | null | undefined): boolean {
  if (!tags) return false
  const i = rule.indexOf('=')
  const name = fold(i < 0 ? rule : rule.slice(0, i))
  for (const [k, v] of Object.entries(tags)) {
    if (fold(k) !== name) continue
    if (i < 0) return true
    return v !== true && fold(v) === fold(rule.slice(i + 1))
  }
  return false
}

/** Ces étiquettes sont-elles cachées par la variante ? */
export const hiddenBy = (variant: Variant | null, tags: Tags | null | undefined): boolean => !!variant && !!tags && variant.hide.some((r) => ruleMatches(r, tags))

/** Tous les noms d'étiquettes du document (et leurs valeurs), pour les menus et le tri. */
export function tagCatalog(blocks: Block[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (tags: Tags | undefined) => {
    if (!tags) return
    for (const [k, v] of Object.entries(tags)) {
      const key = [...out.keys()].find((x) => fold(x) === fold(k)) ?? k
      if (!out.has(key)) out.set(key, new Set())
      if (v !== true) out.get(key)!.add(v)
    }
  }
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.type === 'paragraph' || b.type === 'heading' || b.type === 'callout') add(b.tags)
      if (b.type === 'list') b.items.forEach((it) => add(it.tags))
      if (b.type === 'quote' || b.type === 'callout' || b.type === 'columns') walk(b.blocks)
      if (b.type === 'table') b.rows.forEach((r) => r.forEach((c) => walk(c.blocks)))
    }
  }
  walk(blocks)
  return out
}

/**
 * Comparaison de deux valeurs pour trier : nombres en nombres, dates (AAAA-MM-JJ
 * ou JJ/MM/AAAA) en dates, le reste en texte (sans casse ni accents). Une
 * valeur absente va à la fin, dans les deux sens.
 */
export function compareValues(a: string | null, b: string | null, coll: Intl.Collator): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  const ka = sortKey(a)
  const kb = sortKey(b)
  if (typeof ka === 'number' && typeof kb === 'number') return ka - kb
  if (typeof ka === 'number') return -1
  if (typeof kb === 'number') return 1
  return coll.compare(a, b)
}

function sortKey(s: string): number | string {
  const t = s.trim()
  if (/^[-+]?\d+(?:[.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'))
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 + 1e7
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]) / 864e5 + 1e7
  return t
}

/** La valeur d'une étiquette (« » si elle est sans valeur), ou null si absente. */
export function tagValue(tags: Tags | null | undefined, name: string): string | null {
  if (!tags) return null
  for (const [k, v] of Object.entries(tags)) if (fold(k) === fold(name)) return v === true ? '' : v
  return null
}

// --- le document tel qu'affiché (exports, impression) ---------------------------

const blank = (): Block => ({ type: 'paragraph', content: [] })

/**
 * Les blocs tels qu'affichés : sans ceux de la variante cachés, sans ce qui suit
 * un titre replié (jusqu'au titre suivant de même niveau ou plus haut), un bloc
 * repliable fermé réduit à son titre, un bloc à révéler vidé (ses lignes
 * restent, en blanc : la place pour répondre).
 */
export function displayedBlocks(blocks: Block[], variant: Variant | null, top = true): Block[] {
  const out: Block[] = []
  let foldLevel = Infinity
  for (const b of blocks) {
    if (top && b.type === 'heading' && b.level <= foldLevel) foldLevel = Infinity
    if (top && foldLevel < Infinity) continue
    if ((b.type === 'paragraph' || b.type === 'heading' || b.type === 'callout') && hiddenBy(variant, b.tags)) continue
    switch (b.type) {
      case 'heading': {
        // Le repli est appliqué : le titre part sans lui.
        const { folded, ...rest } = b
        out.push(rest)
        if (top && folded) foldLevel = b.level
        break
      }
      case 'list': {
        // Un élément caché emporte ses sous-éléments (les niveaux plus profonds qui le suivent).
        const items: ListItem[] = []
        let under = Infinity
        for (const it of b.items) {
          if (it.level <= under) under = Infinity
          if (under < Infinity) continue
          if (hiddenBy(variant, it.tags)) under = it.level
          else items.push(it)
        }
        if (items.length) out.push({ ...b, items })
        break
      }
      case 'callout': {
        // Appliqués eux aussi : le bloc part tel qu'il se voit, sans ses réglages.
        const { fold, reveal, ...box } = b
        if (reveal) out.push({ ...box, blocks: b.blocks.map(blank) })
        else if (fold === 'closed') out.push({ ...box, blocks: [] })
        else out.push({ ...box, blocks: displayedBlocks(b.blocks, variant, false) })
        break
      }
      case 'quote':
      case 'columns':
        out.push({ ...b, blocks: displayedBlocks(b.blocks, variant, false) } as Block)
        break
      case 'table':
        out.push({ ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: displayedBlocks(c.blocks, variant, false) }))) })
        break
      default:
        out.push(b)
    }
  }
  return out
}

/** Y a-t-il quelque chose à cacher ? (sinon le document part tel quel) */
function hasDisplayState(doc: FolioDoc): boolean {
  if (activeVariant(doc.variants, doc.variant)) return true
  return JSON.stringify(doc.blocks).search(/"(folded|reveal)":true|"fold":"closed"/) >= 0
}

/** Le document tel qu'affiché (une copie si quelque chose change), documents secondaires compris. */
export function displayedDoc(doc: FolioDoc): FolioDoc {
  const docs = doc.documents?.map(displayedDoc)
  const changedDocs = !!docs && docs.some((d, i) => d !== doc.documents![i])
  if (!hasDisplayState(doc) && !changedDocs) return doc
  const variant = activeVariant(doc.variants, doc.variant)
  return { ...doc, blocks: hasDisplayState(doc) ? displayedBlocks(doc.blocks, variant) : doc.blocks, ...(docs ? { documents: docs } : {}) }
}
