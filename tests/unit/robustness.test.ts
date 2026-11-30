// @vitest-environment jsdom
// Robustesse : des documents réels (démonstration, modèles, aide-mémoire,
// fichiers de test) abîmés au hasard, et des fichiers .docx / .odt / .rtf /
// Markdown corrompus. Rien ne doit jeter d'exception imprévue, rien ne doit
// boucler, et un document accepté doit traverser l'éditeur sans perdre de
// texte ni changer au second passage.

import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { docToPM, pmToDoc } from '../../src/editor/convert'
import { DOMParser as PMDOMParser } from 'prosemirror-model'
import { schema } from '../../src/editor/schema'
import { cleanOfficeHtml } from '../../src/editor/paste'
import { loadDocument } from '../../src/format/load'
import { toCompact } from '../../src/format/compact'
import { parseMarkdown } from '../../src/format/markdown'
import { demoDocument } from '../../src/demo/demo'
import { cheatSheetDocument } from '../../src/help/cheatsheet'
import { TEMPLATES } from '../../src/templates/templates'
import { exportDocx } from '../../src/docx/export'
import { importDocx } from '../../src/docx/import'
import { DocxError } from '../../src/docx/zip'
import { exportOdt } from '../../src/export/odt'
import { exportEpub } from '../../src/export/epub'
import { toHtml } from '../../src/export/html'
import { toMarkdown, toPlainText } from '../../src/export/text'
import { importOdt, OdtError } from '../../src/file/odt-import'
import { importRtf } from '../../src/file/rtf-import'
import type { FolioDoc } from '../../src/format/types'
import { NOW } from './docx-helpers'
import { rng } from './gen'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const fixtures = (dir: string) => {
  const base = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', dir) + '/'
  return readdirSync(base)
    .filter((f) => !f.startsWith('.') && f.includes('.'))
    .map((f) => ({ name: f, bytes: new Uint8Array(readFileSync(base + f)) }))
}

function accept(v: unknown): FolioDoc {
  const r = loadDocument(v, { now: NOW })
  if (!r.ok) throw new Error(`refusé : ${r.reason}`)
  return r.doc
}

const throughEditor = (d: FolioDoc): FolioDoc => accept(JSON.parse(JSON.stringify(pmToDoc(docToPM(d), { id: d.id, created: d.meta.created, modified: d.meta.modified }))))

/** Les documents de départ : tout ce que l'application sait produire elle-même. */
function corpus(): { name: string; json: unknown }[] {
  const out: { name: string; json: unknown }[] = []
  for (const l of ['fr', 'en'] as const) {
    out.push({ name: `demo-${l}`, json: JSON.parse(JSON.stringify(demoDocument(l, NOW))) })
    out.push({ name: `cheat-${l}`, json: JSON.parse(JSON.stringify(cheatSheetDocument(l, false, '0.0.0'))) })
  }
  for (const tpl of TEMPLATES) for (const fr of [true, false]) out.push({ name: `tpl-${tpl.id}-${fr ? 'fr' : 'en'}`, json: tpl.build(fr) })
  for (const f of fixtures('docx')) out.push({ name: f.name, json: JSON.parse(JSON.stringify(importDocx(f.bytes).doc)) })
  for (const f of fixtures('odt')) out.push({ name: f.name, json: JSON.parse(JSON.stringify(importOdt(f.bytes).doc)) })
  return out
}

type R = ReturnType<typeof rng>

const NASTY: unknown[] = [null, '', 0, -1, -0.5, 1e308, -1e308, 3.7, true, false, [], {}, 'x', '<\/script><img src=x onerror=alert(1)>', 'asset:missing', 'javascript:alert(1)', '\u0000‮', '🎉'.repeat(50), 'a'.repeat(20000), [null], [{}], { type: 'nope' }, '#ff0000', 'accent9', 'NaN', '1e999']

/** Tous les emplacements d'un JSON (chemins). */
function paths(v: unknown, at: (string | number)[] = [], out: (string | number)[][] = []): (string | number)[][] {
  out.push(at)
  if (Array.isArray(v)) v.forEach((x, i) => paths(x, [...at, i], out))
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) paths((v as Record<string, unknown>)[k], [...at, k], out)
  return out
}

function getAt(v: unknown, p: (string | number)[]): unknown {
  let cur = v
  for (const k of p) cur = (cur as Record<string | number, unknown>)?.[k]
  return cur
}

/** Une à quatre retouches au hasard : valeur remplacée, clé supprimée, élément dupliqué ou permuté, type changé. */
function mutate(src: unknown, r: R): unknown {
  const v = JSON.parse(JSON.stringify(src))
  const n = r.int(1, 4)
  for (let i = 0; i < n; i++) {
    const all = paths(v).filter((p) => p.length > 0)
    if (!all.length) break
    const p = r.pick(all)
    const parent = getAt(v, p.slice(0, -1)) as Record<string | number, unknown>
    const key = p[p.length - 1]
    const cur = parent[key]
    const how = r.int(0, 5)
    if (how === 0) parent[key] = r.pick(NASTY)
    else if (how === 1) {
      if (Array.isArray(parent)) parent.splice(key as number, 1)
      else delete parent[key]
    } else if (how === 2 && Array.isArray(parent)) parent.splice(key as number, 0, JSON.parse(JSON.stringify(cur ?? null)))
    else if (how === 3 && Array.isArray(parent) && parent.length > 1) {
      const j = r.int(0, parent.length - 1)
      ;[parent[key as number], parent[j]] = [parent[j], parent[key as number]]
    } else if (how === 4) parent[key] = typeof cur === 'string' ? cur.length : typeof cur === 'number' ? String(cur) : Array.isArray(cur) ? { ...cur } : cur && typeof cur === 'object' ? Object.values(cur) : [cur]
    else {
      // Un morceau d'un autre endroit du document greffé ici (types mélangés).
      const other = getAt(v, r.pick(all))
      parent[key] = JSON.parse(JSON.stringify(other ?? null))
    }
  }
  return v
}

/** Tout le texte d'un document (les champs « text » de chaque bloc, dans l'ordre), sans les espaces. */
function textOf(v: unknown, out: string[] = []): string {
  if (Array.isArray(v)) v.forEach((x) => textOf(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) k === 'text' && typeof x === 'string' ? out.push(x) : textOf(x, out)
  return out.join('').replace(/\s+/g, '')
}

describe('documents abîmés au hasard', () => {
  const docs = corpus()

  it('le corpus de départ s’ouvre, traverse l’éditeur et revient stable', () => {
    expect(docs.length).toBeGreaterThan(25)
    for (const d of docs) {
      const a = accept(d.json)
      const b = throughEditor(a)
      const c = throughEditor(b)
      expect(c, d.name).toEqual(b)
      expect(textOf(b.blocks), d.name).toBe(textOf(a.blocks))
    }
  })

  it('le chargement ne jette jamais d’exception, et un document accepté traverse l’éditeur (800 variantes)', () => {
    let accepted = 0
    for (let seed = 1; seed <= 800; seed++) {
      const r = rng(seed)
      const base = r.pick(docs)
      const broken = mutate(base.json, r)
      const tag = `graine ${seed} (${base.name})`
      let res: ReturnType<typeof loadDocument>
      try {
        res = loadDocument(broken, { now: NOW })
      } catch (e) {
        throw new Error(`${tag} : le chargement a jeté ${(e as Error).stack}`)
      }
      if (!res.ok) continue
      accepted++
      let b: FolioDoc
      try {
        b = throughEditor(res.doc)
      } catch (e) {
        throw new Error(`${tag} : l’éditeur a jeté ${(e as Error).stack}`)
      }
      expect(throughEditor(b), tag).toEqual(b)
      // La forme compacte (celle que lit une IA) revient au même document.
      expect(accept(JSON.parse(JSON.stringify(toCompact(b)))).blocks, tag).toEqual(b.blocks)
    }
    // La validation tolérante garde l'essentiel : un champ abîmé ne fait pas refuser le document.
    expect(accepted).toBeGreaterThan(700)
  })

  it('les exports ne jettent jamais d’exception (200 variantes, tous les formats)', async () => {
    for (let seed = 5001; seed <= 5200; seed++) {
      const r = rng(seed)
      const base = r.pick(docs)
      const res = loadDocument(mutate(base.json, r), { now: NOW })
      if (!res.ok) continue
      const doc = throughEditor(res.doc)
      const tag = `graine ${seed} (${base.name})`
      try {
        toHtml(doc)
        toMarkdown(doc)
        toPlainText(doc)
        exportEpub(doc)
        await exportOdt(doc)
        if (seed % 4 === 0) await exportDocx(doc)
      } catch (e) {
        throw new Error(`${tag} : ${(e as Error).stack}`)
      }
    }
  }, 120_000)
})

/** Un fichier zippé dont une partie XML est abîmée (coupée, dupliquée, attribut faussé, octets au hasard). */
function corruptZip(bytes: Uint8Array, r: R): Uint8Array {
  if (r.chance(0.1)) {
    // Octets abîmés dans le zip lui-même, ou fichier tronqué.
    const b = bytes.slice(0, r.chance(0.5) ? bytes.length : r.int(0, bytes.length))
    for (let i = 0; i < 8; i++) if (b.length) b[r.int(0, b.length - 1)] = r.int(0, 255)
    return b
  }
  const files = unzipSync(bytes)
  const xml = Object.keys(files).filter((k) => /\.(xml|rels)$/.test(k))
  const k = r.pick(xml)
  let s = strFromU8(files[k])
  for (let i = r.int(1, 3); i > 0; i--) {
    const a = r.int(0, s.length)
    const len = r.int(1, 200)
    const how = r.int(0, 4)
    if (how === 0) s = s.slice(0, a) + s.slice(a + len)
    else if (how === 1) s = s.slice(0, a) + s.slice(a, a + len) + s.slice(a)
    else if (how === 2) s = s.replace(/="[^"]*"/, () => `="${r.pick(['', '-1', '999999999', 'x', '1e400', 'NaN', '&amp;', 'rId999'])}"`)
    else if (how === 3) s = s.slice(0, a)
    else s = s.slice(0, a) + r.pick(['<', '>', '&', '<w:p>', '</w:p>', '<w:r><w:t>', '<?xml', '\u0000', '<![CDATA[']) + s.slice(a)
  }
  files[k] = strToU8(s)
  if (r.chance(0.15)) delete files[r.pick(Object.keys(files))]
  return zipSync(files)
}

describe('fichiers corrompus', () => {
  it('.docx : soit un document valide, soit un refus propre (300 fichiers)', async () => {
    const sources = [...fixtures('docx').map((f) => f.bytes), (await exportDocx(demoDocument('fr', NOW))).bytes]
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed)
      const bytes = corruptZip(r.pick(sources), r)
      try {
        const res = importDocx(bytes)
        accept(JSON.parse(JSON.stringify(res.doc)))
      } catch (e) {
        if (e instanceof DocxError) continue
        throw new Error(`graine ${seed} : ${(e as Error).stack}`)
      }
    }
  }, 60_000)

  it('.odt : soit un document valide, soit un refus propre (300 fichiers)', async () => {
    const sources = [...fixtures('odt').map((f) => f.bytes), (await exportOdt(demoDocument('fr', NOW))).bytes]
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed)
      const bytes = corruptZip(r.pick(sources), r)
      try {
        const res = importOdt(bytes)
        accept(JSON.parse(JSON.stringify(res.doc)))
      } catch (e) {
        if (e instanceof OdtError) continue
        throw new Error(`graine ${seed} : ${(e as Error).stack}`)
      }
    }
  }, 60_000)

  it('.rtf : toujours un document valide, jamais une exception (500 fichiers)', () => {
    const sources = fixtures('rtf').map((f) => new TextDecoder('latin1').decode(f.bytes))
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed)
      let s = r.pick(sources)
      for (let i = r.int(1, 5); i > 0; i--) {
        const a = r.int(0, s.length)
        const how = r.int(0, 3)
        if (how === 0) s = s.slice(0, a) + s.slice(a + r.int(1, 300))
        else if (how === 1) s = s.slice(0, a) + r.pick(['{', '}', '\\', '\\u-1?', '\\bin999999 ', '\\pict', '\\*\\', '\\fs-20', '\\tx99999999', "\\'zz", '{\\rtf1']) + s.slice(a)
        else if (how === 2) s = s.slice(0, a)
        else s = s.slice(0, a) + '{'.repeat(r.int(1, 2000)) + s.slice(a)
      }
      try {
        const res = importRtf(s)
        accept(JSON.parse(JSON.stringify(res.doc)))
      } catch (e) {
        // Le seul refus prévu : ce n'est plus du RTF du tout (début abîmé).
        if ((e as Error).message === 'not-rtf') continue
        throw new Error(`graine ${seed} : ${(e as Error).stack}`)
      }
    }
  }, 60_000)

  it('Markdown : jamais d’exception, jamais d’attente (2000 textes, y compris pathologiques)', () => {
    const tokens = ['**', '*', '_', '`', '```', '~~', '$', '$$', '[', ']', '(', ')', '![', '#', '- ', '1. ', '> ', '|', '---', '\n', '\n\n', '\\', '<', '>', '{{', '}}', '[^1]', '- [ ]', '> [!NOTE]', 'mot', ' ', '\t', 'https://x.org']
    let worst = 0
    for (let seed = 1; seed <= 2000; seed++) {
      const r = rng(seed)
      const n = seed % 50 === 0 ? 3000 : r.int(1, 120)
      let s = ''
      for (let i = 0; i < n; i++) s += r.pick(tokens)
      const t0 = performance.now()
      try {
        accept({ format: 'folio/doc', version: 1, blocks: parseMarkdown(s) })
      } catch (e) {
        throw new Error(`graine ${seed} : ${(e as Error).stack}`)
      }
      worst = Math.max(worst, performance.now() - t0)
    }
    // Rien de quadratique qui explose : même 3000 jetons se lisent vite.
    expect(worst).toBeLessThan(1500)
  }, 60_000)

  it('des répétitions pathologiques ne font pas exploser le temps de lecture', () => {
    const cases = ['*'.repeat(20000), '['.repeat(20000), '`'.repeat(20000), '$'.repeat(20000), '_a'.repeat(10000), '> '.repeat(5000) + 'x', '- '.repeat(5000) + 'x', '|'.repeat(20000), '![['.repeat(5000), '**a'.repeat(7000)]
    for (const s of cases) {
      const t0 = performance.now()
      parseMarkdown(s)
      expect(performance.now() - t0, JSON.stringify(s.slice(0, 12))).toBeLessThan(1500)
    }
  })
})

describe('HTML collé', () => {
  const TAGS = ['p', 'h1', 'h3', 'h7', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'sup', 'sub', 'code', 'pre', 'a', 'img', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'ul', 'ol', 'li', 'blockquote', 'br', 'hr', 'mark', 'figure', 'figcaption', 'script', 'style', 'iframe', 'svg', 'math', 'mi', 'math-inline', 'section', 'font', 'o:p', 'center']
  const ATTRS = ['href="javascript:alert(1)"', 'href="https://x.org"', 'href="#a"', 'src="data:image/png;base64,AAAA"', 'src="https://x.org/a.png"', 'src="javascript:1"', 'style="color:red;font-size:99999pt;margin-left:-9999px"', 'style="mso-list:l0 level9 lfo1"', 'colspan="0"', 'colspan="99999"', 'rowspan="-3"', 'data-type="shape"', 'data-shape=\'{"bad":1}\'', 'data-tex="\\frac{1}{"', 'data-highlight="zzz"', 'onerror="alert(1)"', 'class="MsoListParagraph"', 'data-field="pages"', 'data-note="foot"', 'width="1e9"', 'align="justify"', 'dir="rtl"', 'start="-5"', 'data-level="99"']
  const soup = (r: R, d = 0): string => {
    const n = r.int(1, 4)
    let out = ''
    for (let i = 0; i < n; i++) {
      if (d > 5 || r.chance(0.3)) {
        out += r.pick(['texte', 'é', ' ', '&nbsp;', '&lt;b&gt;', '$x^2$', '{{page}}', '\u202e', '<!-- c -->', '<'])
        continue
      }
      const tag = r.pick(TAGS)
      const attrs = Array.from({ length: r.int(0, 3) }, () => r.pick(ATTRS)).join(' ')
      out += `<${tag} ${attrs}>${soup(r, d + 1)}${r.chance(0.9) ? `</${tag}>` : ''}`
    }
    return out
  }
  const paste = (html: string) => {
    const dom = new window.DOMParser().parseFromString(`<body>${cleanOfficeHtml(html)}</body>`, 'text/html').body
    const node = PMDOMParser.fromSchema(schema).parse(dom)
    const doc = accept(JSON.parse(JSON.stringify(pmToDoc(node, { id: 'paste-fuzz', created: '', modified: '' }))))
    docToPM(doc)
    return doc
  }

  it('tout HTML donne un document valide, sans lien ni adresse dangereux (600 collages)', () => {
    for (let seed = 1; seed <= 600; seed++) {
      const html = soup(rng(seed))
      let doc: FolioDoc
      try {
        doc = paste(html)
      } catch (e) {
        throw new Error(`graine ${seed} : ${(e as Error).stack}\n${html}`)
      }
      // Les adresses (liens, images) : jamais de script. Le texte, lui, peut dire n'importe quoi.
      const urls: string[] = []
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk)
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (k === 'link' || k === 'src' || k === 'href') && typeof x === 'string' ? urls.push(x) : walk(x)
      }
      walk(doc.blocks)
      for (const u of urls) expect(u, `graine ${seed}`).not.toMatch(/^\s*(javascript|vbscript|data:text\/html)/i)
    }
  })

  it('l’export web de la démonstration, recollé, garde son texte', () => {
    const demo = accept(JSON.parse(JSON.stringify(demoDocument('fr', NOW))))
    const html = toHtml(demo)
    const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>'))
    const back = paste(body)
    expect(textOf(back.blocks).length).toBeGreaterThan(textOf(demo.blocks).length * 0.8)
  })
})
