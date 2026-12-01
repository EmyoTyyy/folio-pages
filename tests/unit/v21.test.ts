// @vitest-environment jsdom
// 0.21 : formules de tableau, infobulles des liens, rechercher par mise en forme et
// caractères spéciaux, texte ↔ tableau, zones de texte liées (format, éditeur, .docx).

import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { strFromU8, unzipSync } from 'fflate'
import { loadDocument } from '../../src/format/load'
import { toCompact } from '../../src/format/compact'
import { docToPM, pmToDoc } from '../../src/editor/convert'
import { computeFormulas, evaluate, formatNumber, gridOfTable, parseCellNumber, FormulaError } from '../../src/format/formula'
import { parseFieldToken, fieldToken } from '../../src/format/fields'
import { findMatches, replaceAll, setQuery, type FindQuery } from '../../src/editor/find'
import { findPlugin } from '../../src/editor/find'
import { tableToText, textToTable } from '../../src/editor/tables'
import { exportDocx } from '../../src/docx/export'
import { importDocx } from '../../src/docx/import'
import { blocksToMarkdown } from '../../src/format/markdown-out'
import type { Block, FolioDoc } from '../../src/format/types'

const NOW = '2026-01-01T00:00:00.000Z'
function load(v: Record<string, unknown>): FolioDoc {
  const r = loadDocument({ format: 'folio/doc', version: 1, ...v }, { now: NOW })
  if (!r.ok) throw new Error('refusé')
  return r.doc
}
const throughEditor = (d: FolioDoc) => load(JSON.parse(JSON.stringify(pmToDoc(docToPM(d), { id: d.id, created: d.meta.created, modified: d.meta.modified }))))
const F = (expr: string, format = '') => ({ type: 'field', name: 'formula', expr, format })
const cell = (x: unknown) => (typeof x === 'string' ? x : { content: [x] })

describe('formules : les nombres des cellules', () => {
  it('écritures françaises et anglaises, monnaies, pourcentages, négatifs', () => {
    expect(parseCellNumber('1 234,56 €', 'fr')).toBe(1234.56)
    expect(parseCellNumber('1.234', 'fr')).toBe(1234)
    expect(parseCellNumber('12,5 %', 'fr')).toBe(12.5)
    expect(parseCellNumber('(8)', 'fr')).toBe(-8)
    expect(parseCellNumber('−3', 'fr')).toBe(-3)
    expect(parseCellNumber('1,234.5', 'en')).toBe(1234.5)
    expect(parseCellNumber('1,234', 'en')).toBe(1234)
    expect(parseCellNumber('Total', 'fr')).toBe(null)
    expect(parseCellNumber('', 'fr')).toBe(null)
  })
})

describe('formules : le calcul', () => {
  const grid = gridOfTable(
    [
      ['Article', 'Prix', 'Qté'],
      ['Pain', '2,50', '2'],
      ['Lait', '1,20', '3'],
      ['Total', '', ''],
    ].map((row) => row.map((t) => ({ blocks: [{ type: 'paragraph', content: t ? [{ text: t }] : [] }] as Block[], colspan: 1, rowspan: 1 }))),
  )
  const at = (row: number, col: number, lang = 'fr') => ({ grid, row, col, lang })

  it('plages ABOVE, LEFT ; références A1, B2:C3 ; fonctions ; opérateurs', () => {
    expect(evaluate('SUM(ABOVE)', at(3, 1))).toBeCloseTo(3.7)
    expect(evaluate('=SOMME(DESSUS)', at(3, 2))).toBe(5)
    expect(evaluate('B2*C2+B3*C3', at(3, 1))).toBeCloseTo(8.6)
    expect(evaluate('AVERAGE(B2:B3)', at(3, 1))).toBeCloseTo(1.85)
    expect(evaluate('COUNT(A1:C3)', at(3, 1))).toBe(4)
    expect(evaluate('MAX(C2:C3)-MIN(C2:C3)', at(3, 1))).toBe(1)
    expect(evaluate('ROUND(10/3;2)', at(0, 0))).toBe(3.33)
    expect(evaluate('IF(C3>C2;1;0)', at(3, 1))).toBe(1)
    expect(evaluate('2^3+50%', at(0, 0))).toBe(8.5)
    expect(evaluate('2,5*2', at(0, 0))).toBe(5)
    expect(evaluate('ROUND(2.567, 1)', at(0, 0, 'en'))).toBe(2.6)
  })

  it('erreurs : syntaxe, division par zéro, référence hors du tableau, cercle', () => {
    expect(() => evaluate('SUM(', at(0, 0))).toThrow(FormulaError)
    expect(() => evaluate('1/0', at(0, 0))).toThrow('divide')
    expect(() => evaluate('Z99', at(0, 0))).toThrow('ref')
    const loop = gridOfTable([[{ blocks: [{ type: 'paragraph', content: [F('B1') as never] }], colspan: 1, rowspan: 1 }, { blocks: [{ type: 'paragraph', content: [F('A1') as never] }], colspan: 1, rowspan: 1 }]])
    expect(() => evaluate('A1', { grid: loop, row: 0, col: 1, lang: 'fr' })).toThrow('loop')
  })

  it('format du nombre : décimales, milliers, texte autour, langue', () => {
    expect(formatNumber(1234.5, '# ##0,00 €', 'fr')).toBe('1 234,50 €')
    expect(formatNumber(3.14159, '0,00', 'fr')).toBe('3,14')
    expect(formatNumber(1234.5, '#,##0.00', 'en')).toBe('1,234.50')
    expect(formatNumber(0.5, '', 'fr')).toBe('0,5')
    expect(formatNumber(12, '0 %', 'fr')).toBe('12 %')
  })

  it('« {{=SUM(ABOVE) # 0,00}} » : lu, écrit ; le format, la forme compacte et l’éditeur gardent la formule', () => {
    expect(parseFieldToken('=SUM(ABOVE) # 0,00')).toEqual({ name: 'formula', format: '0,00', expr: 'SUM(ABOVE)' })
    expect(fieldToken({ name: 'formula', format: '0,00', expr: 'SUM(ABOVE)' })).toBe('{{=SUM(ABOVE) # 0,00}}')
    const d = load({ blocks: [{ type: 'table', rows: [['10'], ['32'], [cell(F('SUM(ABOVE)', '0'))]] }] })
    expect(load(JSON.parse(JSON.stringify(toCompact(d)))).blocks).toEqual(d.blocks)
    expect(throughEditor(d).blocks).toEqual(d.blocks)
    expect(load({ blocks: [{ content: [{ type: 'field', name: 'formula' }] }] }).blocks[0]).toEqual({ type: 'paragraph', content: [] })
  })

  it('pour les exports : chaque formule reçoit son résultat ; le .docx a le champ « = » et le relit', async () => {
    const d = load({ meta: { lang: 'fr' }, blocks: [{ type: 'table', rows: [['Prix'], ['2,50'], ['1,20'], [cell(F('SUM(ABOVE)', '0,00 €'))]] }] })
    const done = computeFormulas(d)
    expect(JSON.stringify(done)).toContain('"result":"3,70 €"')
    expect(JSON.stringify(d)).not.toContain('result')
    const out = await exportDocx(d)
    const xml = strFromU8(unzipSync(out.bytes)['word/document.xml'])
    expect(xml).toContain('= SUM(ABOVE) \\# &quot;0,00 €&quot;')
    expect(xml).toContain('3,70 €')
    const back = importDocx(out.bytes).doc as unknown as FolioDoc
    expect(JSON.stringify(back.blocks)).toContain('"expr":"SUM(ABOVE)"')
    expect(JSON.stringify(back.blocks)).toContain('"format":"0,00 €"')
    expect(JSON.stringify(back.blocks)).not.toContain('3,70')
  })
})

describe('infobulle des liens', () => {
  const d = () => load({ blocks: [{ content: [{ text: 'Folio', link: 'https://example.org', linkTip: '  La   page du projet ' }, { text: ' fin' }, { text: 'x', linkTip: 'sans lien' }] }] })

  it('gardée avec un lien seulement, nettoyée ; forme compacte, éditeur', () => {
    const doc = d()
    expect(doc.blocks[0]).toMatchObject({ content: [{ text: 'Folio', link: 'https://example.org', linkTip: 'La page du projet' }, { text: ' finx' }] })
    expect(load(JSON.parse(JSON.stringify(toCompact(doc)))).blocks).toEqual(doc.blocks)
    expect(throughEditor(doc).blocks).toEqual(doc.blocks)
  })

  it('.docx (w:tooltip), Markdown (titre du lien)', async () => {
    const out = await exportDocx(d())
    const files = unzipSync(out.bytes)
    expect(strFromU8(files['word/document.xml'])).toContain('w:tooltip="La page du projet"')
    expect(strFromU8(files['word/_rels/document.xml.rels'])).not.toContain('__folio-tip')
    expect(strFromU8(files['word/_rels/document.xml.rels'])).toContain('Target="https://example.org"')
    const back = importDocx(out.bytes).doc as unknown as FolioDoc
    expect(JSON.stringify(back.blocks)).toContain('"linkTip":"La page du projet"')
    expect(blocksToMarkdown(d().blocks)).toContain('[Folio](https://example.org "La page du projet")')
  })
})

describe('rechercher : mise en forme et caractères spéciaux', () => {
  const doc = docToPM(
    load({
      blocks: [
        { type: 'heading', text: 'Titre 2024' },
        { content: [{ text: 'Un ' }, { text: 'mot', bold: true }, { text: ' et un ' }, { text: 'autre', bold: true, italic: true }, { text: '\tfin 7' }] },
      ],
    }),
  )
  const q = (o: Partial<FindQuery>): FindQuery => ({ text: '', regex: false, caseSensitive: false, wholeWord: false, ...o })
  const texts = (o: Partial<FindQuery>) => findMatches(doc, q(o)).matches.map((m) => doc.textBetween(m.from, m.to))

  it('sans texte, chaque passage mis en forme ; avec texte, seulement s’il l’a', () => {
    expect(texts({ format: { bold: true } })).toEqual(['mot', 'autre'])
    expect(texts({ format: { bold: true, italic: true } })).toEqual(['autre'])
    expect(texts({ text: 'mot', format: { italic: true } })).toEqual([])
    expect(texts({ format: { style: 'heading1' } })).toEqual(['Titre 2024'])
  })

  it('^t, ^#, ^$, ^w, ^^ (hors expressions régulières)', () => {
    expect(texts({ text: '^tfin' })).toEqual(['\tfin'])
    expect(texts({ text: '^#^#^#^#' })).toEqual(['2024'])
    expect(texts({ text: 'Un^w^$' })).toEqual(['Un m', 'un a'])
    expect(texts({ text: '^#' })).toEqual(['2', '0', '2', '4', '7'])
    expect(texts({ text: 'a^^b' })).toEqual([])
  })

  it('remplacer : caractères spéciaux et mise en forme ; vide avec un format : seul le format change', () => {
    let state = EditorState.create({ doc, plugins: [findPlugin()] })
    const run = (cmd: (s: EditorState, d: (tr: import('prosemirror-state').Transaction) => void) => boolean) => cmd(state, (tr) => (state = state.apply(tr)))
    run(setQuery(q({ text: 'fin', replaceFormat: { bold: true } })))
    run(replaceAll(''))
    const p = state.doc.child(1)
    let bold = ''
    p.forEach((c) => {
      if (c.marks.some((m) => m.type.name === 'bold')) bold += c.text
    })
    expect(bold).toBe('motautrefin')
    expect(p.textContent).toContain('fin 7')
    run(setQuery(q({ text: 'Un' })))
    run(replaceAll('^&^tdeux'))
    expect(state.doc.child(1).textContent.startsWith('Un\tdeux')).toBe(true)
    run(setQuery(q({ text: '7' })))
    run(replaceAll('sept^lhuit'))
    let breaks = 0
    state.doc.child(1).forEach((c) => void (c.type.name === 'hard_break' && breaks++))
    expect(breaks).toBe(1)
  })
})

describe('texte ↔ tableau', () => {
  const stateOf = (blocks: unknown[]) => {
    const s = EditorState.create({ doc: docToPM(load({ blocks })) })
    return s.apply(s.tr.setSelection(TextSelection.create(s.doc, 1, s.doc.content.size - 1)))
  }
  const run = (s: EditorState, cmd: (s: EditorState, d: (tr: import('prosemirror-state').Transaction) => void) => boolean) => {
    let next = s
    const ok = cmd(s, (tr) => (next = s.apply(tr)))
    return { ok, next }
  }

  it('par tabulations : une ligne par paragraphe, mise en forme gardée ; en-tête ; puis retour au texte', () => {
    const s = stateOf([{ content: [{ text: 'Nom\t' }, { text: 'Âge', bold: true }] }, 'Ada\t36', 'Alan'])
    const { ok, next } = run(s, textToTable('tab', { header: true }))
    expect(ok).toBe(true)
    const t = pmToDoc(next.doc, { id: 'x', created: NOW, modified: NOW }).blocks[0] as Extract<Block, { type: 'table' }>
    expect(t.type).toBe('table')
    expect(t.header).toBe(true)
    expect(t.rows.map((r) => r.map((c) => JSON.stringify(c.blocks)))).toHaveLength(3)
    expect(JSON.stringify(t.rows[0][1].blocks)).toContain('"bold":true')
    expect(JSON.stringify(t.rows[2][1].blocks)).not.toContain('text')
    const inTable = next.apply(next.tr.setSelection(TextSelection.create(next.doc, 4)))
    const back = run(inTable, tableToText(';')).next
    const paras: string[] = []
    back.doc.forEach((n) => void paras.push(n.textContent))
    expect(paras).toEqual(['Nom;Âge', 'Ada;36', 'Alan;'])
  })

  it('par paragraphes, en colonnes ; une liste aussi', () => {
    const { next } = run(stateOf(['a', 'b', 'c', 'd', 'e']), textToTable('paragraph', { columns: 2 }))
    const t = pmToDoc(next.doc, { id: 'x', created: NOW, modified: NOW }).blocks[0] as Extract<Block, { type: 'table' }>
    expect(t.rows.length).toBe(3)
    expect(t.rows[0].length).toBe(2)
    const list = run(stateOf([{ type: 'list', items: ['x;1', 'y;2'] }]), textToTable('semicolon')).next
    expect(list.doc.child(0).type.name).toBe('table')
    expect(list.doc.child(0).childCount).toBe(2)
  })
})

describe('zones de texte liées', () => {
  const box = (id: string, more: Record<string, unknown> = {}) => ({ type: 'shape', shape: 'textBox', id, x: 0, y: 0, width: 100, height: 40, ...more })

  it('liens vérifiés : cible inconnue, image, deux précédentes, boucle ; le texte d’une suivante rejoint la première', () => {
    const d = load({
      blocks: [
        {
          content: [
            box('a', { next: 'b', text: 'Début' }),
            box('b', { text: 'Suite' }),
            box('c', { next: 'zz' }),
            box('d', { next: 'b' }),
            box('e', { next: 'f' }),
            box('f', { next: 'e' }),
            { type: 'shape', shape: 'picture', id: 'p', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', x: 0, y: 0, width: 10, height: 10 },
            box('g', { next: 'p' }),
            'Texte',
          ],
        },
      ],
    })
    const shapes = (d.blocks[0] as unknown as { content: Record<string, unknown>[] }).content.filter((x) => x.type === 'shape')
    const by = (id: string) => shapes.find((s) => s.id === id)!
    expect(by('a').next).toBe('b')
    expect(JSON.stringify(by('a').blocks)).toContain('Suite')
    expect(by('b').blocks).toBeUndefined()
    expect(by('c').next).toBeUndefined()
    expect(by('d').next).toBeUndefined()
    expect([by('e').next, by('f').next].filter(Boolean)).toHaveLength(1)
    expect(by('g').next).toBeUndefined()
    expect(throughEditor(d).blocks).toEqual(d.blocks)
    expect(load(JSON.parse(JSON.stringify(toCompact(d)))).blocks).toEqual(d.blocks)
  })

  it('.docx : wps:txbx id, wps:linkedTxbx, relus en chaîne', async () => {
    const d = load({ blocks: [{ content: [box('a', { next: 'b', text: 'Un long texte qui continue' }), box('b', { next: 'c', y: 60 }), box('c', { y: 120 }), 'Texte'] }] })
    const out = await exportDocx(d)
    const xml = strFromU8(unzipSync(out.bytes)['word/document.xml'])
    expect(xml).toMatch(/<wps:txbx id="1">/)
    expect(xml).toContain('<wps:linkedTxbx id="1" seq="1"/>')
    expect(xml).toContain('<wps:linkedTxbx id="1" seq="2"/>')
    const back = load(importDocx(out.bytes).doc as unknown as Record<string, unknown>)
    const shapes = (back.blocks[0] as unknown as { content: Record<string, unknown>[] }).content.filter((x) => x.type === 'shape')
    expect(shapes).toHaveLength(3)
    const first = shapes.find((s) => JSON.stringify(s.blocks ?? '').includes('continue'))!
    const second = shapes.find((s) => s.id === first.next)!
    expect(second).toBeTruthy()
    expect(second.next).toBeTruthy()
    expect(shapes.find((s) => s.id === second.next)).toBeTruthy()
  })
})
