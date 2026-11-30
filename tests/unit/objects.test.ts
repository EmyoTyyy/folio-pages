// @vitest-environment jsdom
// Objets (0.19) : position fixe sur la page, image rognée selon une forme, points
// d'habillage, couleur transparente, formes dans les en-têtes. Le format (validation,
// forme compacte, schéma), l'éditeur (aller-retour), et le .docx (écrit et relu).

import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { loadDocument } from '../../src/format/load'
import { toCompact } from '../../src/format/compact'
import { docToPM, pmToDoc } from '../../src/editor/convert'
import { exportDocx } from '../../src/docx/export'
import { importDocx } from '../../src/docx/import'
import { keyPixels, KEY_TOLERANCE } from '../../src/editor/transparent'
import { buildSchema } from '../../src/format/schema'
import type { FolioDoc } from '../../src/format/types'

const NOW = '2026-01-01T00:00:00.000Z'
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function load(v: Record<string, unknown>): FolioDoc {
  const r = loadDocument({ format: 'folio/doc', version: 1, ...v }, { now: NOW })
  if (!r.ok) throw new Error('refusé')
  return r.doc
}
const throughEditor = (d: FolioDoc) => load(JSON.parse(JSON.stringify(pmToDoc(docToPM(d), { id: d.id, created: d.meta.created, modified: d.meta.modified }))))
const shapesOf = (d: FolioDoc) => (d.blocks[0] as unknown as { content: Record<string, unknown>[] }).content.filter((x) => x.type === 'shape')

const SAMPLE = {
  assets: { a: PNG },
  blocks: [
    {
      content: [
        { type: 'shape', shape: 'rect', id: 'f', x: 10, y: 300, width: 80, height: 40, fixed: true },
        { type: 'shape', shape: 'picture', id: 'p', src: 'asset:a', x: 120, y: 0, width: 60, height: 60, clip: 'ellipse', adjust: { transparent: '#FFFFFF' } },
        'Texte',
      ],
    },
    { type: 'image', src: 'asset:a', width: 120, wrap: 'tight', align: 'left', wrapPoints: [[0, 0], [1, 0], [0.5, 1]], adjust: { transparent: '#00ff00' } },
  ],
}

describe('le format', () => {
  it('se lit, borné : position fixe, rognage selon une forme, points d’habillage, couleur transparente', () => {
    const d = load(SAMPLE)
    const [f, p] = shapesOf(d)
    expect(f.fixed).toBe(true)
    expect(p).toMatchObject({ clip: 'ellipse', adjust: { transparent: '#ffffff' } })
    expect(d.blocks[1]).toMatchObject({ wrapPoints: [[0, 0], [1, 0], [0.5, 1]], adjust: { transparent: '#00ff00' } })
  })

  it('les valeurs qui n’ont pas de sens sont écartées', () => {
    const d = load({
      blocks: [
        {
          content: [
            // Dans le texte : pas de position fixe. Un trait ne rogne pas une image ; un rectangle, c'est sans rognage.
            { type: 'shape', shape: 'rect', x: 0, y: 0, width: 10, height: 10, wrap: 'inline', fixed: true },
            { type: 'shape', shape: 'picture', src: PNG, x: 0, y: 0, width: 10, height: 10, clip: 'line' },
            { type: 'shape', shape: 'picture', src: PNG, x: 0, y: 0, width: 10, height: 10, clip: 'rect', adjust: { transparent: 'accent1' } },
            { type: 'shape', shape: 'group', x: 0, y: 0, children: [{ type: 'shape', shape: 'rect', x: 0, y: 0, width: 5, height: 5, fixed: true }] },
          ],
        },
        // Des points pour un habillage carré : sans objet. Deux points : pas un contour.
        { type: 'image', src: PNG, width: 50, wrap: 'left', wrapPoints: [[0, 0], [1, 0], [1, 1]] },
        { type: 'image', src: PNG, width: 50, wrap: 'tight', wrapPoints: [[0, 0], [1, 1], ['x', 2]] },
      ],
    })
    const s = shapesOf(d)
    expect(s[0].fixed).toBeUndefined()
    expect(s[1].clip).toBeUndefined()
    expect(s[2].clip).toBeUndefined()
    expect(s[2].adjust).toBeUndefined()
    expect((s[3].children as Record<string, unknown>[])[0].fixed).toBeUndefined()
    expect(d.blocks[1]).not.toHaveProperty('wrapPoints')
    expect(d.blocks[2]).not.toHaveProperty('wrapPoints')
  })

  it('forme compacte et éditeur : aller-retour exact ; le schéma JSON décrit les nouveaux champs', () => {
    const d = load(SAMPLE)
    expect(load(JSON.parse(JSON.stringify(toCompact(d)))).blocks).toEqual(d.blocks)
    const back = throughEditor(d)
    expect(back.blocks).toEqual(d.blocks)
    const schema = JSON.stringify(buildSchema())
    for (const k of ['"fixed"', '"clip"', '"wrapPoints"', '"transparent"']) expect(schema).toContain(k)
  })

  it('formes des en-têtes : gardées, avec leurs images, à travers l’éditeur', () => {
    const d = load({ assets: { logo: PNG }, headers: { default: [{ content: [{ type: 'shape', shape: 'picture', src: 'asset:logo', x: 0, y: 0, width: 40, height: 40, wrap: 'behind' }, 'En-tête'] }] }, blocks: ['Corps'] })
    const back = throughEditor(d)
    const shape = (back.headers.default[0] as unknown as { content: Record<string, unknown>[] }).content[0]
    expect(shape).toMatchObject({ type: 'shape', shape: 'picture', wrap: 'behind' })
    expect(back.assets[(shape.src as string).slice(6)]).toBe(PNG)
  })
})

describe('.docx', () => {
  it('écrit et relit : position fixe (depuis la page), image rognée selon une forme, points d’habillage, formes d’en-tête', async () => {
    const d = load({
      ...SAMPLE,
      headers: { default: [{ content: [{ type: 'shape', shape: 'ellipse', x: 0, y: 0, width: 50, height: 30, text: 'Logo' }, 'En-tête'] }] },
    })
    const out = await exportDocx(d)
    const files = unzipSync(out.bytes)
    const xml = strFromU8(files['word/document.xml'])
    expect(xml).toContain('relativeFrom="page"')
    expect(xml).toContain('prst="ellipse"')
    expect(xml).toContain('<wp:wrapPolygon edited="1">')
    const header = Object.keys(files).find((k) => /^word\/header\d+\.xml$/.test(k) && strFromU8(files[k]).includes('wps:wsp'))
    expect(header).toBeTruthy()
    const back = importDocx(out.bytes).doc as unknown as FolioDoc
    const shapes = (back.blocks[0] as unknown as { content: Record<string, unknown>[] }).content.filter((x) => x.type === 'shape')
    expect(shapes.find((s) => s.shape === 'rect')).toMatchObject({ fixed: true, y: 300 })
    expect(shapes.find((s) => s.shape === 'picture')).toMatchObject({ clip: 'ellipse' })
    expect(back.blocks.find((b) => b.type === 'image')).toMatchObject({ wrap: 'tight', wrapPoints: [[0, 0], [1, 0], [0.5, 1]] })
    expect(JSON.stringify(back.headers.default)).toContain('"shape":"ellipse"')
  })

  it('la couleur transparente de Word (a:clrChange) devient celle de l’image', async () => {
    const d = load({ assets: { a: PNG }, blocks: [{ type: 'image', src: 'asset:a', width: 100 }] })
    const files = unzipSync((await exportDocx(d)).bytes)
    const xml = strFromU8(files['word/document.xml']).replace(/<a:blip ([^>]*?)\/>/, '<a:blip $1><a:clrChange><a:clrFrom><a:srgbClr val="FFFFFF"/></a:clrFrom><a:clrTo><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:clrTo></a:clrChange></a:blip>')
    expect(xml).toContain('a:clrChange')
    files['word/document.xml'] = strToU8(xml)
    const back = importDocx(zipSync(files)).doc as unknown as FolioDoc
    expect(back.blocks.find((b) => b.type === 'image')).toMatchObject({ adjust: { transparent: '#ffffff' } })
  })
})

describe('couleur transparente : les pixels', () => {
  it('la couleur disparaît, ses voisines s’effacent peu à peu, le reste ne change pas', () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 250, 252, 249, 255, 255 - KEY_TOLERANCE - 14, 255, 255, 255, 200, 40, 40, 255])
    keyPixels(px, '#ffffff')
    expect(px[3]).toBe(0)
    expect(px[7]).toBe(0)
    expect(px[11]).toBeGreaterThan(0)
    expect(px[11]).toBeLessThan(255)
    expect(px[15]).toBe(255)
  })
})

describe('plusieurs documents (TODO 0.19)', () => {
  it('une image d’un document secondaire déclarée dans les ressources du fichier s’affiche, sans avertissement', () => {
    const r = loadDocument({ format: 'folio/doc', version: 1, assets: { logo: PNG }, blocks: ['Principal'], documents: [{ key: 'b', meta: { title: 'B' }, blocks: [{ type: 'image', src: 'asset:logo', alt: 'Logo' }] }] }, { now: NOW })
    if (!r.ok) throw new Error('refusé')
    expect(r.report.issues.filter((i) => i.code === 'asset-missing')).toEqual([])
    const sub = r.doc.documents![0]
    const src = (sub.blocks[0] as { src: string }).src
    expect(sub.assets[src.slice(6)]).toBe(PNG)
  })
})
