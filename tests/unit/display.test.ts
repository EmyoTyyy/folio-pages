// @vitest-environment jsdom
// Documents personnalisables (0.20) : étiquettes, variantes, titres repliés, blocs
// repliables et à révéler, tri par étiquette. Le format (validation, forme compacte,
// éditeur), le document tel qu'affiché (exports), et les commandes de l'éditeur.

import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { strFromU8, unzipSync } from 'fflate'
import { loadDocument } from '../../src/format/load'
import { toCompact } from '../../src/format/compact'
import { docToPM, pmToDoc } from '../../src/editor/convert'
import { compareValues, displayedDoc, ruleMatches, tagCatalog } from '../../src/format/display'
import { editTags, hiddenAt, setVariant, sortNodes, toggleFold } from '../../src/editor/display'
import { sortParagraphs } from '../../src/editor/commands'
import { exportDocx } from '../../src/docx/export'
import { buildSchema } from '../../src/format/schema'
import type { Block, FolioDoc } from '../../src/format/types'

const NOW = '2026-01-01T00:00:00.000Z'

function load(v: Record<string, unknown>): FolioDoc {
  const r = loadDocument({ format: 'folio/doc', version: 1, ...v }, { now: NOW })
  if (!r.ok) throw new Error('refusé')
  return r.doc
}
const throughEditor = (d: FolioDoc) => load(JSON.parse(JSON.stringify(pmToDoc(docToPM(d), { id: d.id, created: d.meta.created, modified: d.meta.modified }))))
const texts = (blocks: Block[]): string[] =>
  blocks.flatMap((b) => {
    if (b.type === 'paragraph' || b.type === 'heading') return [b.content.map((r) => ('text' in r ? r.text : '')).join('')]
    if (b.type === 'list') return b.items.map((it) => it.content.map((r) => ('text' in r ? r.text : '')).join(''))
    if (b.type === 'callout') return [`[${b.title ?? ''}]`, ...texts(b.blocks)]
    return []
  })

const SAMPLE = {
  variants: [
    { name: 'Élève', hide: ['corrigé'] },
    { name: 'Débutant', hide: ['niveau=3'] },
  ],
  variant: 'Élève',
  blocks: [
    { type: 'heading', text: 'Exercice 1', folded: true },
    'Énoncé 1',
    { type: 'heading', level: 2, text: 'Sous-partie' },
    'Dans la partie repliée',
    { type: 'heading', text: 'Exercice 2' },
    'Énoncé 2',
    { type: 'paragraph', text: 'Solution 2', tags: { corrigé: true } },
    { type: 'list', items: [{ text: 'Facile', tags: { niveau: 1 } }, { text: 'Difficile', tags: { niveau: '3', corrigé: true } }, { text: 'Sous-élément', level: 1 }, 'Normal'] },
    { type: 'callout', title: 'Détails', fold: 'closed', text: 'Caché quand fermé' },
    { type: 'callout', kind: 'tip', title: 'Réponse', reveal: true, blocks: ['Ligne 1', 'Ligne 2'] },
    { type: 'callout', title: 'Corrigé complet', tags: { corrigé: true }, text: 'Tout' },
  ],
}

describe('le format', () => {
  it('se lit, borné : étiquettes, variantes, titres repliés, blocs repliables et à révéler', () => {
    const d = load({
      ...SAMPLE,
      variants: [...SAMPLE.variants, { name: 'élève', hide: ['x'] }, { name: '  ', hide: [] }, { name: 'Règles', hide: ['ok', '=mauvais', 'nom = valeur ', 'a\u0000b'] }],
      blocks: [
        { type: 'paragraph', text: 'x', tags: { priorité: 2, fait: true, ' espaces ': ' v ', 'a=b': 1, vide: '' } },
        { type: 'callout', fold: 'collapsed', reveal: 'oui', text: 'y' },
        ...SAMPLE.blocks,
      ],
    })
    expect(d.variants).toEqual([
      { name: 'Élève', hide: ['corrigé'] },
      { name: 'Débutant', hide: ['niveau=3'] },
      { name: 'Règles', hide: ['ok', 'nom=valeur'] },
    ])
    expect(d.variant).toBe('Élève')
    expect(d.blocks[0]).toMatchObject({ tags: { priorité: '2', fait: true, espaces: 'v', vide: true } })
    expect((d.blocks[0] as { tags: object }).tags).not.toHaveProperty('a=b')
    expect(d.blocks[1]).toMatchObject({ type: 'callout', fold: 'closed' })
    expect(d.blocks[1]).not.toHaveProperty('reveal')
    expect(d.blocks[2]).toMatchObject({ type: 'heading', folded: true })
  })

  it('une variante choisie qui n’existe pas est oubliée ; un style ne porte pas d’étiquettes', () => {
    const d = load({ variants: [{ name: 'A', hide: ['x'] }], variant: 'B', styles: { normal: { tags: { x: true }, align: 'center' } }, blocks: ['a'] })
    expect(d.variant).toBeUndefined()
    expect(d.styles.normal).not.toHaveProperty('tags')
  })

  it('forme compacte et éditeur : aller-retour exact ; le schéma JSON décrit les nouveaux champs', () => {
    const d = load(SAMPLE)
    expect(load(JSON.parse(JSON.stringify(toCompact(d))))).toMatchObject({ blocks: d.blocks, variants: d.variants, variant: d.variant })
    const back = throughEditor(d)
    expect(back.blocks).toEqual(d.blocks)
    expect(back.variants).toEqual(d.variants)
    expect(back.variant).toBe('Élève')
    const schema = JSON.stringify(buildSchema())
    for (const k of ['"tags"', '"folded"', '"fold"', '"reveal"', '"variants"', '"variant"']) expect(schema).toContain(k)
  })

  it('le catalogue des étiquettes (pour les menus et le tri)', () => {
    const cat = tagCatalog(load(SAMPLE).blocks)
    expect([...cat.keys()].sort()).toEqual(['corrigé', 'niveau'])
    expect([...cat.get('niveau')!].sort()).toEqual(['1', '3'])
  })
})

describe('règles et tri', () => {
  it('« nom » et « nom=valeur », sans casse ni espaces', () => {
    expect(ruleMatches('Corrigé', { corrigé: true })).toBe(true)
    expect(ruleMatches('niveau=3', { Niveau: ' 3' })).toBe(true)
    expect(ruleMatches('niveau=3', { Niveau: '3' })).toBe(true)
    expect(ruleMatches('niveau=3', { niveau: true })).toBe(false)
    expect(ruleMatches('niveau', null)).toBe(false)
  })

  it('valeurs : nombres, dates (deux écritures), texte ; une valeur absente à la fin', () => {
    const coll = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
    const sorted = ['10', '9', '2,5', 'abc', null, '2026-03-01', '01/02/2026', 'Été'].sort((a, b) => compareValues(a, b, coll))
    expect(sorted).toEqual(['2,5', '9', '10', '01/02/2026', '2026-03-01', 'abc', 'Été', null])
  })

  it('le tri est stable (regrouper) et garde les blocs sans étiquette à la fin, dans les deux sens', () => {
    const pm = docToPM(load({ blocks: [{ type: 'paragraph', text: 'a', tags: { g: 'B' } }, { type: 'paragraph', text: 'b' }, { type: 'paragraph', text: 'c', tags: { g: 'A' } }, { type: 'paragraph', text: 'd', tags: { g: 'B' } }] }))
    const nodes: import('prosemirror-model').Node[] = []
    pm.forEach((n) => void nodes.push(n))
    expect(sortNodes(nodes, 'g', false).map((n) => n.textContent)).toEqual(['c', 'a', 'd', 'b'])
    expect(sortNodes(nodes, 'g', true).map((n) => n.textContent)).toEqual(['a', 'd', 'c', 'b'])
  })
})

describe('le document tel qu’affiché (exports, impression)', () => {
  it('variante, titre replié, bloc fermé, bloc à révéler', () => {
    const shown = displayedDoc(load(SAMPLE))
    expect(texts(shown.blocks)).toEqual([
      'Exercice 1', // replié : sa partie (sous-titres compris) disparaît, jusqu'au titre de même niveau
      'Exercice 2',
      'Énoncé 2',
      // « Solution 2 » : corrigé, caché par « Élève »
      'Facile',
      // « Difficile » est caché, et son sous-élément avec lui
      'Normal',
      '[Détails]', // fermé : le titre seul
      '[Réponse]', // à révéler : des lignes vides à la place
      '',
      '',
      // « Corrigé complet » : encadré étiqueté, caché
    ])
  })

  it('une autre variante, ou aucune ; rien à cacher : le même objet', () => {
    const d = load({ ...SAMPLE, variant: 'Débutant' })
    expect(texts(displayedDoc(d).blocks)).toContain('Solution 2')
    expect(texts(displayedDoc(d).blocks)).not.toContain('Difficile')
    const plain = load({ blocks: ['a', { type: 'paragraph', text: 'b', tags: { x: true } }], variants: [{ name: 'V', hide: ['x'] }] })
    expect(displayedDoc(plain)).toBe(plain)
  })

  it('les documents secondaires aussi', () => {
    const d = load({ blocks: ['Principal'], documents: [{ key: 'b', meta: { title: 'B' }, variants: [{ name: 'V', hide: ['x'] }], variant: 'V', blocks: ['garde', { type: 'paragraph', text: 'cache', tags: { x: true } }] }] })
    expect(texts(displayedDoc(d).documents![0].blocks)).toEqual(['garde'])
  })

  it('.docx : un bloc fermé part avec son titre seul ; un bloc à révéler, en blanc', async () => {
    const d = load({ blocks: [{ type: 'callout', title: 'Détails', fold: 'closed', text: 'SECRET-FERME' }, { type: 'callout', title: 'Réponse', reveal: true, text: 'SECRET-REPONSE' }, 'Fin'] })
    const xml = strFromU8(unzipSync((await exportDocx(displayedDoc(d))).bytes)['word/document.xml'])
    expect(xml).toContain('Détails')
    expect(xml).toContain('Réponse')
    expect(xml).not.toContain('SECRET')
  })
})

describe('l’éditeur', () => {
  const stateOf = (d: FolioDoc) => EditorState.create({ doc: docToPM(d) })
  const run = (s: EditorState, cmd: (s: EditorState, d: (tr: import('prosemirror-state').Transaction) => void) => boolean) => {
    let next = s
    const ok = cmd(s, (tr) => (next = s.apply(tr)))
    return { ok, next }
  }

  it('replier un titre : hors de l’historique ; le curseur caché revient au titre', () => {
    const s0 = stateOf(load({ blocks: [{ type: 'heading', text: 'T' }, 'dedans', { type: 'heading', text: 'U' }] }))
    const inPara = s0.doc.child(0).nodeSize + 2
    const s1 = s0.apply(s0.tr.setSelection(TextSelection.create(s0.doc, inPara)))
    let tr: import('prosemirror-state').Transaction | null = null
    toggleFold(0)(s1, (t) => (tr = t))
    expect(tr!.getMeta('addToHistory')).toBe(false)
    expect(tr!.getMeta('fp-display')).toBe(true)
    const s2 = s1.apply(tr!)
    expect(s2.doc.child(0).attrs.folded).toBe(true)
    expect(hiddenAt(s2.doc, inPara)).toBe(true)
    expect(hiddenAt(s2.doc, s2.selection.from)).toBe(false)
    // Le titre suivant (même niveau) n'est pas caché.
    expect(hiddenAt(s2.doc, s2.doc.child(0).nodeSize + s2.doc.child(1).nodeSize + 1)).toBe(false)
  })

  it('choisir une variante ; une variante inconnue est refusée', () => {
    const s0 = stateOf(load({ ...SAMPLE, variant: undefined }))
    expect(run(s0, setVariant('Inconnue')).ok).toBe(false)
    const { next } = run(s0, setVariant('élève'))
    expect(next.doc.attrs.variant).toBe('Élève')
    expect(run(next, setVariant(null)).next.doc.attrs.variant).toBe(null)
  })

  it('étiqueter : ajouter, changer la valeur (même nom, autre casse), retirer', () => {
    const s0 = stateOf(load({ blocks: ['a', 'b'] }))
    const p2 = s0.doc.child(0).nodeSize
    let { next } = run(s0, editTags([0, p2], { Fait: true, priorité: '2' }))
    expect(next.doc.child(1).attrs.tags).toEqual({ Fait: true, priorité: '2' })
    next = run(next, editTags([0], { fait: null, Priorité: '1' })).next
    expect(next.doc.child(0).attrs.tags).toEqual({ Priorité: '1' })
    next = run(next, editTags([0], { Priorité: null })).next
    expect(next.doc.child(0).attrs.tags).toBe(null)
  })

  it('trier une liste par étiquette (nombres) depuis le curseur', () => {
    const s0 = stateOf(load({ blocks: [{ type: 'list', items: [{ text: 'trois', tags: { n: 3 } }, { text: 'sans' }, { text: 'un', tags: { n: 1 } }, { text: 'deux', tags: { n: '2' } }] }] }))
    const s1 = s0.apply(s0.tr.setSelection(TextSelection.create(s0.doc, 3)))
    const { ok, next } = run(s1, sortParagraphs(false, 'fr', 'n'))
    expect(ok).toBe(true)
    const items: string[] = []
    next.doc.child(0).forEach((li) => void items.push(li.textContent))
    expect(items).toEqual(['un', 'deux', 'trois', 'sans'])
  })
})
