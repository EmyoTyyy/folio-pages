// Export en page web : un fichier .html autonome et sans script (images
// intégrées, formules en MathML, styles du document en CSS), lisible dans
// n'importe quel navigateur et imprimable. Le même rendu, en XHTML, sert au
// livre numérique (EPUB).

import { chartLookOf, chartSvg } from '../format/chart'
import { diagramSvg } from '../format/diagram'
import { pictureUri, picturesDrawing } from '../format/pictures'
import { pictureHtml, shapeSvg, textColorOf } from '../format/shapedraw'
import { textBox as shapeTextBox } from '../format/shapes'
import { blockDir, cssAlign, TEXT_DIR_CSS } from '../format/bidi'
import { cssHighlight, HIGHLIGHT_VALUES } from '../format/color'
import { resolveStyle } from '../format/theme'
import type { Block, FolioDoc, Inline, PageSetup, Run, ShapeInline, StyleDef } from '../format/types'
import { BUILTIN_STYLE_IDS } from '../format/theme'
import { CALLOUT_COLORS, calloutLabel } from '../format/callout'
import { termsToList } from '../format/terms'
import { citePieces } from '../refs/cite'
import { inkSvg } from '../format/ink'
import type { InkStroke } from '../format/types'
import { CALLOUT_KINDS } from '../format/types'
import { hasOwn, isRun } from '../format/types'
import { tokenize } from '../editor/highlight'
import { adjustCss, cssText, floatSide, overText, REFLECTION_MASK } from '../format/picture'
import { renderTex } from '../math'
import { base64Bytes, generated, imageData, imageSize, inlineText, listLabels, prepareExport, resolveColor, type ExportCommonOptions, type ExportContext, type Piece } from './common'

export interface HtmlOptions extends ExportCommonOptions {
  /** XHTML (EPUB) : balises vides fermées, espaces de noms. */
  xhtml?: boolean
  /** Adresse d'une image du document ; intégrée en data: par défaut. */
  imageHref?: (id: string, mime: string) => string
}

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Caractères interdits en XML (contrôles) retirés. */
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')

/** Largeur du texte d'une page, en points. */
export function textWidthPt(p: PageSetup): number {
  const w = p.orientation === 'landscape' ? p.height : p.width
  return Math.max(72, ((w - p.margins.left - p.margins.right) * 72) / 25.4)
}

const SERIF = /serif|newsreader|georgia|times|garamond|merriweather|lora|playfair|libre baskerville|crimson|cormorant|source serif|pt serif|noto serif|literata|spectral|bitter|charter|cambria|book/i
const MONO = /mono|code|courier|consolas|menlo/i

/** Pile de polices CSS : la police du thème (ou nommée), puis une famille générique proche. */
export function fontStack(name: string | undefined, doc: FolioDoc): string {
  const family = name === 'heading' || name === 'body' || name === 'mono' ? doc.theme.fonts[name] : name
  if (!family) return 'sans-serif'
  const generic = name === 'mono' || MONO.test(family) ? 'ui-monospace, monospace' : SERIF.test(family) ? 'Georgia, serif' : 'system-ui, sans-serif'
  return `'${family.replace(/['\\]/g, '')}', ${generic}`
}

const num = (n: number) => String(Math.round(n * 100) / 100)

/** Déclarations CSS d'un style (ou d'une mise en forme directe). */
function styleCss(d: StyleDef | Run | Record<string, unknown>, doc: FolioDoc, paragraph: boolean): string[] {
  const s = d as StyleDef & Run
  const css: string[] = []
  if (s.font) css.push(`font-family:${fontStack(s.font, doc)}`)
  if (s.size) css.push(`font-size:${num(s.size)}pt`)
  if (s.color) css.push(`color:${resolveColor(s.color, doc)}`)
  if (s.highlight) css.push(`background-color:${hasOwn(HIGHLIGHT_VALUES, s.highlight) ? cssHighlight(s.highlight) : resolveColor(s.highlight, doc, 'transparent')}`)
  if (s.bold === true) css.push('font-weight:700')
  else if (s.bold === false) css.push('font-weight:400')
  if (s.italic === true) css.push('font-style:italic')
  else if (s.italic === false) css.push('font-style:normal')
  const deco = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean)
  if (deco.length) css.push(`text-decoration:${deco.join(' ')}`)
  if (s.caps) css.push('text-transform:uppercase')
  if (s.smallcaps) css.push('font-variant:small-caps')
  if (s.letterSpacing) css.push(`letter-spacing:${num(s.letterSpacing)}pt`)
  const r = d as Run
  if (r.outline) css.push('-webkit-text-stroke:0.045em currentColor', '-webkit-text-fill-color:transparent')
  const shadows = [r.shadow && '0.07em 0.07em 0.1em rgba(0,0,0,.42)', r.glow && `0 0 0.22em ${resolveColor(r.glow, doc)}, 0 0 0.45em ${resolveColor(r.glow, doc)}`].filter(Boolean)
  if (shadows.length) css.push(`text-shadow:${shadows.join(', ')}`)
  if (r.textBorder) css.push(`box-shadow:inset 0 0 0 1px ${resolveColor(r.textBorder, doc)}`, 'padding:0 .12em')
  if (r.textShading && !s.highlight) css.push(`background-color:${resolveColor(r.textShading, doc)}`)
  if (paragraph) {
    if (s.align) css.push(`text-align:${cssAlign(s.align)}`)
    if (s.line) css.push(`line-height:${num(s.line)}`)
    if (s.spacing?.before !== undefined) css.push(`margin-top:${num(s.spacing.before)}pt`)
    if (s.spacing?.after !== undefined) css.push(`margin-bottom:${num(s.spacing.after)}pt`)
    if (s.indent?.left) css.push(`margin-inline-start:${num(s.indent.left)}pt`)
    if (s.indent?.right) css.push(`margin-inline-end:${num(s.indent.right)}pt`)
    if (s.indent?.first) css.push(`text-indent:${num(s.indent.first)}pt`)
    if (s.shading) css.push(`background-color:${resolveColor(s.shading, doc, 'transparent')}`)
    if (s.border) css.push(`border:1px solid ${resolveColor(s.border, doc)};padding:4pt 6pt`)
    if (s.keepNext) css.push('break-after:avoid')
    if (s.keepLines) css.push('break-inside:avoid')
    if (s.pageBreakBefore) css.push('break-before:page')
  }
  return css
}

/** Feuille de style du document : thème, styles nommés, tableaux, code, notes. */
export function documentCss(doc: FolioDoc, o: { screen: boolean; fonts?: boolean }): string {
  const rules: string[] = []
  const width = textWidthPt(doc.page)
  for (const f of o.fonts === false ? [] : (doc.fonts ?? [])) {
    const d = imageData(f.src, doc) ?? (f.src.startsWith('asset:') && /^data:font\//.test(doc.assets[f.src.slice(6)] ?? '') ? { mime: '', base64: '', ext: '' } : null)
    const data = f.src.startsWith('asset:') ? doc.assets[f.src.slice(6)] : ''
    if (!d && !data) continue
    if (data && /^data:(font|application)\/[\w.+-]+;base64,/.test(data)) {
      rules.push(`@font-face{font-family:'${f.family.replace(/['\\]/g, '')}';src:url(${data});font-weight:${f.weight};font-style:${f.italic ? 'italic' : 'normal'}${f.unicodeRange ? `;unicode-range:${f.unicodeRange}` : ''}}`)
    }
  }
  const normal = resolveStyle(doc.styles, 'normal')
  const text = resolveColor('text', doc)
  if (o.screen) {
    rules.push(`html{background:#f3f4f2}`)
    rules.push(`body{margin:0;padding:32px 16px}`)
    rules.push(`.folio-page{box-sizing:border-box;max-width:${num(width + 96)}pt;margin:0 auto;padding:48pt;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.12)}`)
    rules.push(`@media (max-width:700px){body{padding:0}.folio-page{padding:20px 16px;box-shadow:none}}`)
    const pw = doc.page.orientation === 'landscape' ? doc.page.height : doc.page.width
    const ph = doc.page.orientation === 'landscape' ? doc.page.width : doc.page.height
    const m = doc.page.margins
    rules.push(`@media print{html{background:none}body{padding:0}.folio-page{max-width:none;padding:0;box-shadow:none}}`)
    rules.push(`@page{size:${num(pw)}mm ${num(ph)}mm;margin:${num(m.top)}mm ${num(m.right)}mm ${num(m.bottom)}mm ${num(m.left)}mm}`)
  }
  rules.push(`.folio-page{color:${text};${styleCss({ ...normal, color: undefined }, doc, true).filter((c) => !c.startsWith('margin')).join(';')};overflow-wrap:break-word}`)
  if (doc.hyphenate) rules.push(`.folio-page{hyphens:auto;-webkit-hyphens:auto}.folio-page pre{hyphens:manual}`)
  rules.push(`.folio-page p{margin:${num(normal.spacing?.before ?? 0)}pt 0 ${num(normal.spacing?.after ?? 7)}pt}`)
  for (let l = 1; l <= 6; l++) rules.push(`.folio-page h${l}{${styleCss(resolveStyle(doc.styles, `heading${l}`), doc, true).join(';')}}`)
  const ids = new Set([...BUILTIN_STYLE_IDS, ...Object.keys(doc.styles)])
  for (const id of ids) {
    if (id === 'normal' || /^heading[1-6]$/.test(id) || !/^[A-Za-z][\w-]*$/.test(id)) continue
    rules.push(`.folio-page .s-${id}{${styleCss(resolveStyle(doc.styles, id), doc, true).join(';')}}`)
  }
  const accent = resolveColor('accent1', doc)
  const code = doc.theme.code
  rules.push(
    `.folio-page a{color:${accent}}`,
    `.folio-page img{max-width:100%;height:auto}`,
    `.folio-page figure{margin:6pt 0 10pt;text-align:center}`,
    `.folio-page figure.chart svg,.folio-page figure.diagram svg,.folio-page figure.pictures svg{display:block;width:100%;height:auto}`,
    `.folio-page figure.left{text-align:left}.folio-page figure.right{text-align:right}`,
    `.folio-page figure.wrap-left{float:left;margin:0 12pt 6pt 0;max-width:50%}.folio-page figure.wrap-right{float:right;margin:0 0 6pt 12pt;max-width:50%}`,
    `.folio-page{isolation:isolate}.folio-page figure.wrap-behind,.folio-page figure.wrap-front{position:relative;height:0;margin:0;overflow:visible}.folio-page figure.wrap-behind{z-index:-1}.folio-page figure.wrap-front{z-index:1}`,
    `.folio-page .crop{display:inline-block;overflow:hidden;vertical-align:top}`,
    `.folio-page .crop img{display:block;max-width:none}`,
    `.folio-page blockquote{margin:6pt 0 10pt 0;padding-left:14pt;border-left:3px solid ${accent}}`,
    `.folio-page aside.callout{margin:6pt 0 10pt;padding:6pt 10pt 4pt 12pt;border-left:4px solid var(--cb);background:var(--cf);border-radius:3px;break-inside:avoid}.folio-page aside.callout>p.callout-title{margin:0 0 3pt;font-weight:700;color:var(--cb)}`,
    ...CALLOUT_KINDS.map((k) => `.folio-page aside.callout.${k}{--cb:${CALLOUT_COLORS[k].bar};--cf:${CALLOUT_COLORS[k].fill}}`),
    `.folio-page .generated dl{margin:0}.folio-page .generated dt{font-weight:700;margin-top:4pt}.folio-page .generated dd{margin:0 0 2pt 18pt}.folio-page .abbreviations dl{display:grid;grid-template-columns:max-content 1fr;gap:2pt 14pt}.folio-page .abbreviations dt,.folio-page .abbreviations dd{margin:0}.folio-page abbr{text-decoration:none}`,
    `.folio-page ul.checklist{list-style:none;padding-left:1.6em}.folio-page ul.checklist>li>input{margin:0 .45em 0 -1.5em;vertical-align:-.1em}`,
    `.folio-page pre{margin:4pt 0 10pt;padding:8pt 10pt;border-radius:4px;background:${resolveColor(code.background, doc, '#f6f6f4')};color:${resolveColor(code.text, doc)};font-family:${fontStack('mono', doc)};font-size:${num(resolveStyle(doc.styles, 'code').size ?? 9.5)}pt;line-height:1.5;white-space:pre-wrap}`,
    ...(['keyword', 'string', 'number', 'comment', 'function', 'type'] as const).map((k) => `.folio-page .tok-${k}{color:${resolveColor(code[k], doc)}${k === 'comment' ? ';font-style:italic' : ''}}`),
    `.folio-page code{font-family:${fontStack('mono', doc)};font-size:.92em}`,
    `.folio-page table{border-collapse:collapse;margin:4pt 0 10pt}`,
    `.folio-page td,.folio-page th{padding:3pt 6pt;vertical-align:top;text-align:start}`,
    `.folio-page td>p:last-child,.folio-page th>p:last-child{margin-bottom:0}.folio-page td>p:first-child,.folio-page th>p:first-child{margin-top:0}`,
    `.folio-page table.grid td,.folio-page table.grid th,.folio-page table.boxed th{border:1px solid var(--tb,#b9beb9)}`,
    `.folio-page table.boxed{border:1px solid var(--tb,#b9beb9)}`,
    `.folio-page table.lines tr{border-bottom:1px solid var(--tb,#b9beb9)}`,
    `.folio-page table.zebra tbody tr:nth-child(even){background:color-mix(in srgb,${accent} 7%,#fff)}`,
    `.folio-page table.zebra th,.folio-page table.boxed th{background:color-mix(in srgb,${accent} 14%,#fff)}`,
    `.folio-page table.first-col td:first-child{font-weight:700}`,
    `.folio-page th{font-weight:700}`,
    `.folio-page .equation{display:flex;align-items:center;justify-content:center;gap:12pt;margin:6pt 0 10pt}`,
    `.folio-page .equation .eq-num{margin-left:auto}`,
    `.folio-page .equation math{flex:0 1 auto}`,
    `.folio-page .equation.numbered::before{content:'';margin-right:auto}`,
    `.folio-page .columns>p:first-child{margin-top:0}`,
    `.folio-page .gen-title{font-weight:700;font-size:1.15em;margin-top:12pt}`,
    `.folio-page .gen-line{margin:0 0 3pt;display:flex;gap:6pt}`,
    `.folio-page .gen-line .text{flex:1}`,
    `.folio-page .gen-line.l1{padding-left:14pt}.folio-page .gen-line.l2{padding-left:28pt}.folio-page .gen-line.l3{padding-left:42pt}.folio-page .gen-line.l4{padding-left:56pt}.folio-page .gen-line.l5{padding-left:70pt}`,
    `.folio-page .gen-line .label{min-width:2.4em}`,
    `.folio-page .bib .gen-line .text{padding-left:2em;text-indent:-2em}`,
    `.folio-page hr{border:0;border-top:1px solid #b9beb9;margin:10pt 0}`,
    `.folio-page .page-break{break-after:page}`,
    `.folio-page [data-dropcap]::first-letter{float:inline-start;font-size:calc(var(--fp-dropcap,3) * 1.32em);line-height:.82;margin:.05em 0 0;margin-inline-end:.08em;font-weight:600}`,
    `@supports (initial-letter:2){.folio-page [data-dropcap]::first-letter{float:none;font-size:inherit;line-height:inherit;margin:0;margin-inline-end:.08em;initial-letter:var(--fp-dropcap,3)}}`,
    `.folio-page .notes{margin-top:24pt;border-top:1px solid #b9beb9;padding-top:8pt;font-size:.9em}`,
    `.folio-page .notes .note{display:flex;gap:6pt}`,
    `.folio-page .notes .note>div>p{margin:0 0 3pt}`,
    `.folio-page sup.fn{font-size:.75em;line-height:0}`,
    `.folio-page sup.fn a{text-decoration:none}`,
  )
  return rules.join('\n')
}

// --- rendu ---------------------------------------------------------------------

export class HtmlWriter {
  private x: boolean

  constructor(
    readonly ctx: ExportContext,
    private o: HtmlOptions = {},
  ) {
    this.x = !!o.xhtml
  }

  /** Balise vide : <br> ou <br/>. */
  private v(tag: string, attrs = ''): string {
    return this.x ? `<${tag}${attrs}/>` : `<${tag}${attrs}>`
  }

  private attr(name: string, value: string | undefined): string {
    return value === undefined || value === '' ? '' : ` ${name}="${esc(clean(value))}"`
  }

  private text(s: string): string {
    return esc(clean(s)).replace(/\n/g, this.v('br')).replace(/\t/g, '\u2003')
  }

  private math(tex: string, display: boolean): string {
    const r = renderTex(tex, display, this.ctx.math)
    if (!r.html) return `<code class="tex">${this.text(tex)}</code>`
    // En XHTML, un dessin SVG dans la formule garde son espace de noms.
    return this.x ? r.html.replace(/<svg role="img"/g, '<svg xmlns="http://www.w3.org/2000/svg" role="img"') : r.html
  }

  private run(r: Run): string {
    if (r.deleted || !r.text) return ''
    let s = this.text(r.text)
    const css = styleCss({ ...r, bold: undefined, italic: undefined, underline: undefined, strike: undefined }, this.ctx.doc, false)
    if (r.code) s = `<code>${s}</code>`
    if (css.length || r.lang) s = `<span${this.attr('style', css.join(';'))}${this.attr('lang', r.lang)}${this.x && r.lang ? this.attr('xml:lang', r.lang) : ''}>${s}</span>`
    if (r.sup) s = `<sup>${s}</sup>`
    if (r.sub) s = `<sub>${s}</sub>`
    if (r.strike) s = `<s>${s}</s>`
    if (r.underline) {
      const ul = [r.underlineStyle === 'thick' ? 'text-decoration-thickness:.14em' : r.underlineStyle ? `text-decoration-style:${r.underlineStyle === 'dashed' ? 'dashed' : r.underlineStyle}` : '', r.underlineColor ? `text-decoration-color:${resolveColor(r.underlineColor, this.ctx.doc)}` : ''].filter(Boolean)
      s = `<u${this.attr('style', ul.join(';'))}>${s}</u>`
    }
    if (r.italic) s = `<em>${s}</em>`
    if (r.bold) s = `<strong>${s}</strong>`
    if (r.link) {
      const href = safeHref(r.link)
      if (href) s = `<a${this.attr('href', href)}${r.linkTip ? this.attr('title', r.linkTip) : ''}>${s}</a>`
    }
    return s
  }

  inline(items: Inline[]): string {
    let out = ''
    for (const x of items) {
      if (isRun(x)) {
        out += this.run(x)
        continue
      }
      switch (x.type) {
        case 'cite':
          // Titres en italique (notes Chicago) : un morceau par style.
          for (const p of citePieces(this.ctx.refs.text.get(x) ?? '')) out += this.run({ ...(x as unknown as Run), text: p.text, link: undefined, ...(p.italic ? { italic: true } : {}) } as Run)
          break
        case 'shape':
          out += this.shape(x)
          break
        case 'attachment': {
          // Page web : un lien qui enregistre le fichier ; livre numérique : son nom seulement.
          const data = x.src.startsWith('asset:') ? this.ctx.doc.assets[x.src.slice(6)] : x.src
          if (!this.x && data?.startsWith('data:application/octet-stream;base64,')) out += `<a class="attachment"${this.attr('href', data)}${this.attr('download', x.name)}>${this.text(x.name)}</a>`
          else out += this.text(`[${x.name}]`)
          break
        }
        case 'field':
        case 'seq':
        case 'mergefield':
        case 'formfield':
          // Leur mise en forme est celle d'un texte : on les écrit comme un texte.
          out += this.run({ ...(x as unknown as Run), text: inlineText([x], this.ctx), link: undefined } as Run)
          break
        case 'math':
          out += this.math(x.tex, false)
          break
        case 'note': {
          const e = this.ctx.noteOf.get(x)
          if (e) out += `<sup class="fn"><a${this.attr('id', e.refId)}${this.attr('href', `#${e.id}`)}${this.x ? ' epub:type="noteref"' : ' role="doc-noteref"'}>${this.text(e.label)}</a></sup>`
          break
        }
        case 'bookmark':
          out += `<span${this.attr('id', `bm-${x.name}`)}></span>`
          break
        case 'xe':
          out += `<span${this.attr('id', this.ctx.entryId.get(x))}></span>`
          break
        case 'xref':
          out += `<a${this.attr('href', `#bm-${x.target}`)}>${this.run({ ...(x as unknown as Run), text: this.ctx.refs.text.get(x) ?? '', link: undefined } as Run)}</a>`
          break
      }
    }
    return out
  }

  private paraAttrs(b: Record<string, unknown>, cls = ''): string {
    const css = styleCss(b, this.ctx.doc, true)
    const drop = typeof b.dropCap === 'number' ? b.dropCap : 0
    if (drop) css.push(`--fp-dropcap:${drop}`)
    if ((Array.isArray(b.ink) && b.ink.length) || (Array.isArray(b.content) && (b.content as Inline[]).some((x) => !isRun(x) && x.type === 'shape' && x.wrap !== 'inline'))) css.push('position:relative')
    // Sens d'écriture : écrit seulement s'il diffère de celui de la page (de gauche à droite).
    const dir = blockDir(b as { dir?: 'rtl' | 'ltr'; content?: Inline[] })
    return `${this.attr('class', cls)}${this.attr('style', css.join(';'))}${drop ? this.attr('data-dropcap', String(drop)) : ''}${dir === 'rtl' ? this.attr('dir', 'rtl') : ''}`
  }

  /**
   * Une forme : son dessin et son texte, placés depuis le haut du paragraphe
   * (qui sert de repère) ; dans la ligne, un bloc en ligne. Le texte de la forme
   * est fait de lignes (span), car un paragraphe ne peut pas en contenir d'autres.
   */
  private shape(d: ShapeInline, inGroup = false): string {
    if (d.hidden) return ''
    const doc = this.ctx.doc
    const paint = { color: (c: string) => resolveColor(c, doc), hex: (c: string) => resolveColor(c, doc) }
    const PX = 4 / 3
    const css = [`width:${(d.width * PX).toFixed(1)}px`, `height:${(d.height * PX).toFixed(1)}px`]
    if (d.rotate) css.push(`transform:rotate(${d.rotate}deg)`)
    if (inGroup || d.wrap !== 'inline') css.push('position:absolute', `left:${(d.x * PX).toFixed(1)}px`, `top:${(d.y * PX).toFixed(1)}px`, `z-index:${d.wrap === 'behind' ? -1 : 1}`)
    else css.push('display:inline-block', 'position:relative', 'vertical-align:bottom')
    let inner = d.shape === 'group' ? (d.children ?? []).map((c) => this.shape(c, true)).join('') : d.shape === 'picture' ? '' : shapeSvg(d, paint, ' style="position:absolute;left:0;top:0;overflow:visible"')
    if (d.shape === 'picture') {
      // Image libre : l'image rognée et retouchée, puis son contour éventuel.
      const data = d.src ? imageData(d.src, doc) : null
      const src = data ? (this.o.imageHref ? this.o.imageHref(d.src!.slice(6), data.mime) : `data:${data.mime};base64,${data.base64}`) : ''
      if (!src) return ''
      inner = pictureHtml(d, src, (c) => resolveColor(c, doc), 'shape-picture')
      if (d.line && d.line !== 'none') inner += shapeSvg({ ...d, fill: 'none', ...(d.clip ? { shape: d.clip } : {}) }, paint, ' style="position:absolute;left:0;top:0;overflow:visible"')
    }
    if (d.blocks?.length && d.shape !== 'group') {
      const [l, t, r, b] = shapeTextBox(d.shape, d.width * PX, d.height * PX)
      const color = textColorOf(d, paint)
      const just = d.valign === 'top' ? 'flex-start' : d.valign === 'bottom' ? 'flex-end' : 'center'
      const lines = d.blocks
        .flatMap((bl) => (bl.type === 'list' ? bl.items.map((it) => ({ content: it.content, bullet: true, align: undefined as string | undefined })) : bl.type === 'paragraph' || bl.type === 'heading' ? [{ content: bl.content, bullet: false, align: bl.align as string | undefined }] : []))
        .map((ln) => `<span style="display:block${ln.align ? `;text-align:${ln.align}` : ''}">${ln.bullet ? '• ' : ''}${this.inline(ln.content)}</span>`)
        .join('')
      inner += `<span class="shape-text" style="position:absolute;left:${l.toFixed(1)}px;top:${t.toFixed(1)}px;right:${r.toFixed(1)}px;bottom:${b.toFixed(1)}px;display:flex;flex-direction:column;justify-content:${just};padding:3.6pt 7.2pt;box-sizing:border-box;text-align:${d.shape === 'textBox' ? 'left' : 'center'}${color ? `;color:${color}` : ''}">${lines}</span>`
    }
    return `<span class="shape"${this.attr('style', css.join(';'))}${d.alt ? this.attr('title', d.alt) : ''}>${inner}</span>`
  }

  /** Habillage carré, haut et bas : une zone vide qui flotte avant le paragraphe, à la place de la forme. */
  private shapeZones(content: Inline[]): string {
    const PX = 4 / 3
    let out = ''
    for (const x of content) {
      if (isRun(x) || x.type !== 'shape' || x.hidden || (x.wrap !== 'square' && x.wrap !== 'topBottom')) continue
      const style = x.wrap === 'topBottom' ? `float:left;width:100%;height:${(x.height * PX).toFixed(1)}px;margin-top:${(x.y * PX).toFixed(1)}px` : `float:left;width:${(x.width * PX).toFixed(1)}px;height:${(x.height * PX).toFixed(1)}px;margin:${(x.y * PX).toFixed(1)}px 8px 4px ${(x.x * PX).toFixed(1)}px`
      out += `<div class="shape-zone"${this.attr('style', style)}${this.attr('aria-hidden', 'true')}></div>`
    }
    return out
  }

  /** Dessin à main levée du paragraphe : un SVG placé dans son coin. */
  private ink(b: { ink?: InkStroke[] }): string {
    return b.ink?.length ? inkSvg(b.ink, (c) => resolveColor(c, this.ctx.doc), { className: 'ink' }) : ''
  }

  private pieces(p: Piece[]): string {
    return p.map((x) => (x.bold ? `<b>${this.text(x.text)}</b>` : x.italic ? `<em>${this.text(x.text)}</em>` : this.text(x.text))).join('')
  }

  private image(b: Extract<Block, { type: 'image' }>): string {
    const d = imageData(b.src, this.ctx.doc)
    let src: string
    if (d) {
      src = this.o.imageHref ? this.o.imageHref(b.src.slice(6), d.mime) : `data:${d.mime};base64,${d.base64}`
      if (!src) return ''
    } else if (/^https:\/\//.test(b.src) && !this.x) src = b.src
    else return ''
    const size = d && d.mime !== 'image/svg+xml' ? imageSize(base64Bytes(d.base64.slice(0, 64_000))) : null
    const maxW = textWidthPt(this.ctx.doc.page)
    const natW = size ? size.width * 0.75 : 0
    const w = b.width || Math.min(natW || maxW, maxW)
    const flips = [b.flip?.includes('h') && 'scaleX(-1)', b.flip?.includes('v') && 'scaleY(-1)', b.rotate && `rotate(${b.rotate}deg)`].filter(Boolean)
    const tf = flips.length ? `transform:${flips.join(' ')}` : ''
    const border = [b.border ? `border:1px solid ${resolveColor(b.border, this.ctx.doc)}` : '', cssText(adjustCss(b.adjust, (c) => resolveColor(c, this.ctx.doc)))].filter(Boolean).join(';')
    let img: string
    let shownH = 0
    const c = b.crop
    if (c && size && (c.top || c.right || c.bottom || c.left)) {
      // Rognage : une fenêtre de la taille rognée, l'image entière décalée dedans.
      const fx = Math.max(0.05, 1 - (c.left + c.right) / 100)
      const fy = Math.max(0.05, 1 - (c.top + c.bottom) / 100)
      const h = b.height || (w * (size.height * fy)) / (size.width * fx)
      shownH = h
      const iw = w / fx
      const ih = b.height ? h / fy : (iw * size.height) / size.width
      img = `<span class="crop"${this.attr('style', [`width:${num(w)}pt`, `height:${num(h)}pt`, tf, border].filter(Boolean).join(';'))}>${this.v('img', `${this.attr('src', src)}${this.attr('alt', b.alt)}${this.attr('style', `width:${num(iw)}pt;height:${num(ih)}pt;margin-left:${num((-iw * c.left) / 100)}pt;margin-top:${num((-ih * c.top) / 100)}pt`)}`)}</span>`
    } else {
      const style = [`width:${num(w)}pt`, b.height ? `height:${num(b.height)}pt` : '', tf, border].filter(Boolean).join(';')
      img = this.v('img', `${this.attr('src', src)}${this.attr('alt', b.alt)}${this.attr('style', style)}`)
      shownH = b.height || (size ? (w * size.height) / size.width : 0)
    }
    // Reflet : l'image retournée, coupée et effacée vers le bas (sans texte de remplacement : décorative).
    const pct = b.adjust?.reflection
    if (pct && shownH && !b.rotate) {
      const copy = / alt="/.test(img) ? img.replace(/ alt="[^"]*"/, ' alt=""') : img.replace('<img', '<img alt=""')
      img += `<span aria-hidden="true"${this.attr('style', `display:block;width:${num(w)}pt;height:${num((shownH * pct) / 100)}pt;overflow:hidden;margin:2pt auto 0;mask-image:${REFLECTION_MASK};-webkit-mask-image:${REFLECTION_MASK}`)}><span style="display:block;transform:scaleY(-1)">${copy}</span></span>`
    }
    // Rapproché, au travers : carré du même côté (le contour se calcule dans l'éditeur seulement).
    const side = floatSide(b.wrap, b.align)
    const cls = [b.align !== 'center' ? b.align : '', side ? `wrap-${side}` : overText(b.wrap) ? `wrap-${b.wrap}` : ''].filter(Boolean).join(' ')
    const cap = b.caption.length ? `<figcaption class="s-caption">${this.inline(b.caption)}</figcaption>` : ''
    return `<figure${this.attr('class', cls)}>${img}${cap}</figure>`
  }

  private list(b: Extract<Block, { type: 'list' }>): string {
    const labels = listLabels(b)
    let out = ''
    const stack: string[] = []
    // La pile garde « balise:style » : au même niveau, un autre style ouvre une autre liste.
    const close = () => `</li></${stack.pop()!.split(':')[0]}>`
    b.items.forEach((it, i) => {
      const tag = it.style === 'number' ? 'ol' : 'ul'
      const key = `${tag}:${it.style}`
      if (stack.length && it.level < stack.length) {
        while (stack.length - 1 > it.level) out += close()
        if (it.level > 0 && stack[it.level] !== key) out += close()
        else out += '</li>'
      }
      while (stack.length <= it.level) {
        const top = stack.length === 0
        const type = it.style === 'number' ? listType(b.numbering ?? 'default', stack.length) : ''
        const start = top && tag === 'ol' && b.start > 1 ? this.attr('start', String(b.start)) : ''
        const bullet = it.style === 'bullet' && b.bullet && stack.length === 0 ? this.attr('style', `list-style-type:'${b.bullet.replace(/['\\]/g, '')} '`) : ''
        out += `<${tag}${type ? this.attr('type', type) : ''}${start}${bullet}${it.style === 'check' ? this.attr('class', 'checklist') : ''}>`
        stack.push(key)
      }
      const css = styleCss(it as unknown as Record<string, unknown>, this.ctx.doc, true)
      if (it.ink?.length) css.push('position:relative')
      const box = it.style === 'check' ? this.v('input', ` type="checkbox" disabled="disabled"${it.checked ? ' checked="checked"' : ''}`) : ''
      out += `<li${this.attr('style', css.join(';'))}${b.numbering === 'outline' && it.style === 'number' ? this.attr('value', labels[i].split('.').filter(Boolean).pop()) : ''}>${box}${this.ink(it)}${this.inline(it.content)}`
    })
    while (stack.length) out += close()
    return out
  }

  private table(b: Extract<Block, { type: 'table' }>): string {
    const cls = [b.style, b.firstColumn ? 'first-col' : ''].filter(Boolean).join(' ')
    const style = [b.border ? `--tb:${resolveColor(b.border, this.ctx.doc)}` : '', b.align === 'center' ? 'margin-left:auto;margin-right:auto' : b.align === 'right' ? 'margin-left:auto' : ''].filter(Boolean).join(';')
    let out = `<table${this.attr('class', cls)}${this.attr('style', style)}>`
    if (b.widths?.length) out += `<colgroup>${b.widths.map((w) => this.v('col', this.attr('style', `width:${num(w)}pt`))).join('')}</colgroup>`
    b.rows.forEach((row, i) => {
      const head = b.header && i === 0
      if (head) out += '<thead>'
      if (i === (b.header ? 1 : 0)) out += '<tbody>'
      out += '<tr>'
      for (const c of row) {
        const tag = head ? 'th' : 'td'
        const cs = [c.bg ? `background-color:${resolveColor(c.bg, this.ctx.doc, 'transparent')}` : '', c.valign && c.valign !== 'top' ? `vertical-align:${c.valign}` : '', c.textDir ? TEXT_DIR_CSS[c.textDir] : '', b.rowHeight ? `height:${num(b.rowHeight)}pt` : ''].filter(Boolean).join(';')
        out += `<${tag}${c.colspan > 1 ? this.attr('colspan', String(c.colspan)) : ''}${c.rowspan > 1 ? this.attr('rowspan', String(c.rowspan)) : ''}${this.attr('style', cs)}>${this.blocks(c.blocks)}</${tag}>`
      }
      out += '</tr>'
      if (head) out += '</thead>'
    })
    if (b.rows.length > (b.header ? 1 : 0)) out += '</tbody>'
    return out + '</table>'
  }

  private code(b: Extract<Block, { type: 'code' }>): string {
    const text = clean(b.text)
    let body = ''
    let at = 0
    for (const tk of tokenize(text, b.language).slice(0, 20_000)) {
      if (tk.from < at) continue
      body += esc(text.slice(at, tk.from)) + `<span class="tok-${tk.kind}">${esc(text.slice(tk.from, tk.to))}</span>`
      at = tk.to
    }
    body += esc(text.slice(at))
    return `<pre><code${this.attr('class', b.language ? `language-${b.language.replace(/[^\w+#-]/g, '')}` : '')}>${body}</code></pre>`
  }

  private generated(b: Extract<Block, { type: 'toc' | 'figures' | 'index' | 'authorities' | 'bibliography' | 'glossary' | 'abbreviations' }>): string {
    if (b.type === 'glossary' || b.type === 'abbreviations') return this.termList(b)
    const g = generated(b, this.ctx, this.o)
    const tag = b.type === 'toc' ? 'nav' : 'section'
    const role = b.type === 'toc' ? (this.x ? ' epub:type="toc"' : ' role="doc-toc"') : b.type === 'bibliography' ? (this.x ? ' epub:type="bibliography"' : ' role="doc-bibliography"') : b.type === 'index' && this.x ? ' epub:type="index"' : ''
    let out = `<${tag}${this.attr('class', `generated ${b.type === 'bibliography' ? 'bib' : b.type}`)}${role}>`
    if (g.title) out += `<p class="gen-title">${this.text(g.title)}</p>`
    const total = g.groups.reduce((n, gr) => n + gr.lines.length, 0)
    if (!total) out += `<p class="gen-empty">${this.text(g.empty)}</p>`
    for (const gr of g.groups) {
      if (gr.heading) out += `<p class="gen-title">${this.text(gr.heading)}</p>`
      for (const l of gr.lines) {
        const body = this.pieces(l.pieces)
        const text = l.href && b.type !== 'index' ? `<a${this.attr('href', l.href)}>${body}</a>` : l.href ? `<a${this.attr('href', l.href)}>${body}</a>` : body
        out += `<p${this.attr('class', `gen-line l${l.level}`)}>${l.label ? `<span class="label">${this.text(l.label)}</span>` : ''}<span class="text">${text}</span></p>`
      }
    }
    return out + `</${tag}>`
  }

  /** Glossaire (<dfn>) et abréviations (<abbr>) : une liste de définitions. */
  private termList(b: Extract<Block, { type: 'glossary' | 'abbreviations' }>): string {
    const glossary = b.type === 'glossary'
    const list = termsToList(this.ctx.doc, glossary ? 'glossary' : 'abbreviation', !!b.all, this.ctx.locale)
    const role = glossary ? (this.x ? ' epub:type="glossary"' : ' role="doc-glossary"') : ''
    let out = `<section${this.attr('class', `generated ${glossary ? 'glossary' : 'abbreviations'}`)}${role}>`
    if (b.title) out += `<p class="gen-title">${this.text(b.title)}</p>`
    if (!list.length) return out + `<p class="gen-empty">${this.text(generated(b, this.ctx, this.o).empty)}</p></section>`
    out += '<dl>'
    for (const x of list) out += `<dt>${glossary ? `<dfn>${this.text(x.term)}</dfn>` : `<abbr${this.attr('title', x.definition)}>${this.text(x.term)}</abbr>`}</dt><dd>${this.text(x.definition)}</dd>`
    return out + '</dl></section>'
  }

  blocks(blocks: Block[], inQuote = false): string {
    let out = ''
    for (const b of blocks) {
      switch (b.type) {
        case 'paragraph': {
          const style = b.style && b.style !== 'normal' ? `s-${b.style}` : inQuote ? 's-quote' : ''
          const { type: _t, content: _c, style: _s, ...props } = b
          out += `${this.shapeZones(b.content)}<p${this.paraAttrs({ ...props, content: b.content }, style)}>${this.ink(b)}${this.inline(b.content) || (this.x ? '<br/>' : '<br>')}</p>`
          break
        }
        case 'heading': {
          const n = Math.min(6, Math.max(1, b.level))
          const { type: _t, content: _c, level: _l, ...props } = b
          out += `<h${n}${this.attr('id', this.ctx.headingId.get(b))}${this.paraAttrs({ ...props, content: b.content })}>${this.ink(b)}${this.inline(b.content)}</h${n}>`
          break
        }
        case 'list':
          out += this.list(b)
          break
        case 'quote':
          out += `<blockquote>${this.blocks(b.blocks, true)}</blockquote>`
          break
        case 'callout':
          out += `<aside${this.attr('class', `callout ${b.kind}`)} role="note"><p class="callout-title">${this.text(b.title || calloutLabel(b.kind, this.ctx.doc.meta.lang))}</p>${this.blocks(b.blocks, true)}</aside>`
          break
        case 'code':
          out += this.code(b)
          break
        case 'table':
          out += this.table(b)
          break
        case 'divider':
          out += this.v('hr')
          break
        case 'chart':
          out += `<figure class="chart">${chartSvg(b, chartLookOf(this.ctx.doc))}</figure>`
          break
        case 'diagram':
          out += `<figure class="diagram">${diagramSvg(b, chartLookOf(this.ctx.doc))}</figure>`
          break
        case 'pictures': {
          const assets = this.ctx.doc.assets
          out += `<figure class="pictures">${picturesDrawing(b, chartLookOf(this.ctx.doc), (s) => pictureUri(s, assets)).svg}</figure>`
          break
        }
        case 'equation': {
          const n = this.ctx.eqNumber.get(b)
          out += `<div${this.attr('class', n ? 'equation numbered' : 'equation')}>${this.math(b.tex, true)}${n ? `<span class="eq-num">(${n})</span>` : ''}</div>`
          break
        }
        case 'pagebreak':
        case 'section':
          out += '<div class="page-break"></div>'
          break
        case 'columns':
          out += `<div class="columns"${this.attr('style', `column-count:${b.count};column-gap:${num(b.gap)}pt${b.rule ? ';column-rule:1px solid #b9beb9' : ''}`)}>${this.blocks(b.blocks, inQuote)}</div>`
          break
        case 'columnbreak':
          out += '<div style="break-after:column"></div>'
          break
        case 'image':
          out += this.image(b)
          break
        case 'toc':
        case 'figures':
        case 'index':
        case 'authorities':
        case 'bibliography':
        case 'glossary':
        case 'abbreviations':
          out += this.generated(b)
          break
      }
    }
    return out
  }

  /** Les notes, à la fin. */
  notes(): string {
    if (!this.ctx.notes.length) return ''
    let out = `<section class="notes"${this.x ? ' epub:type="endnotes"' : ' role="doc-endnotes"'}><p class="gen-title">${this.text(this.ctx.words.notes)}</p>`
    for (const e of this.ctx.notes) {
      out += `<div class="note"${this.attr('id', e.id)}${this.x ? ' epub:type="endnote"' : ''}><a${this.attr('href', `#${e.refId}`)}${this.x ? '' : ' role="doc-backlink"'}>${this.text(e.label)}</a><div>${this.blocks(e.note.blocks)}</div></div>`
    }
    return out + '</section>'
  }
}

function listType(numbering: string, level: number): string {
  const kind = numbering === 'default' ? (['decimal', 'alpha', 'roman'] as const)[level % 3] : numbering
  return kind === 'alpha' ? 'a' : kind === 'ALPHA' ? 'A' : kind === 'roman' ? 'i' : kind === 'ROMAN' ? 'I' : ''
}

/** Seuls les liens web, de courriel et internes sont gardés. */
export function safeHref(link: string): string | null {
  const l = link.trim()
  if (/^(https?:|mailto:|tel:)/i.test(l)) return l
  if (/^#[\p{L}\p{N}_-]+$/u.test(l)) return `#bm-${l.slice(1)}`
  return null
}

/** Le document en page web autonome. */
export function toHtml(doc: FolioDoc, o: HtmlOptions = {}): string {
  const ctx = prepareExport(doc, o)
  const w = new HtmlWriter(ctx, o)
  const lang = doc.meta.lang || ctx.locale
  const title = doc.meta.title || ''
  const metas = [
    doc.meta.author && `<meta name="author" content="${esc(doc.meta.author)}">`,
    doc.meta.subject && `<meta name="description" content="${esc(doc.meta.subject)}">`,
    doc.meta.keywords.length ? `<meta name="keywords" content="${esc(doc.meta.keywords.join(', '))}">` : '',
  ].filter(Boolean)
  return [
    '<!doctype html>',
    `<html lang="${esc(lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="Folio Pages">',
    ...metas,
    `<title>${esc(title)}</title>`,
    `<style>\n${documentCss(doc, { screen: true })}\n</style>`,
    '</head>',
    '<body>',
    `<article class="folio-page">${w.blocks(doc.blocks)}${w.notes()}</article>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
