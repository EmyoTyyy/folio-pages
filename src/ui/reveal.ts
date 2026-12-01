// Révéler la mise en forme (Maj+F1, Accueil → Styles, clic droit) : un volet qui
// décrit le texte du curseur (police, taille, attributs, couleur), son paragraphe
// (style, alignement, retraits, espacements) et la page, et d'où vient chaque
// valeur : appliquée directement, d'un style (lequel), du thème, ou par défaut.

import type { Mark } from 'prosemirror-model'
import type { FolioApp } from '../app'
import { clearFormatting, styleIdAt } from '../editor/commands'
import { styleDef } from '../format/theme'
import type { PageSetup, StyleDef, Theme } from '../format/types'
import type { Key } from '../i18n/dict'
import { t } from '../i18n/i18n'
import { h, icon } from './dom'
import { ICONS } from './icons'
import { styleName } from './panels'

type Source = { kind: 'direct' } | { kind: 'style'; id: string } | { kind: 'theme' } | { kind: 'default' }
interface Row {
  label: string
  value: string
  source: Source
  swatch?: string
}

let pane: RevealPane | null = null

/** Le style (de la chaîne « basé sur ») qui donne une propriété, et sa valeur. */
function fromStyles(styles: Record<string, StyleDef>, id: string, key: keyof StyleDef, sub?: string): { id: string; value: unknown } | null {
  const seen = new Set<string>()
  let cur: string | undefined = id
  while (cur && !seen.has(cur) && seen.size < 10) {
    seen.add(cur)
    const d = styleDef(styles, cur)
    if (!d) break
    const v = sub ? (d[key] as Record<string, unknown> | undefined)?.[sub] : d[key]
    if (v !== undefined) return { id: cur, value: v }
    cur = d.basedOn
  }
  return null
}

export class RevealPane {
  readonly el: HTMLElement
  private body: HTMLElement
  private key = ''

  constructor(private app: FolioApp) {
    this.body = h('div', { class: 'fp-reveal__body' })
    const close = h('button', { type: 'button', class: 'fp-iconbtn', 'aria-label': t('pane.close'), title: t('pane.close'), onclick: () => this.toggle(false) }, icon(ICONS.close))
    const clear = h('button', { type: 'button', class: 'fp-btn fp-btn--small', 'data-reveal-action': 'clear', onclick: () => void app.run(clearFormatting) }, t('reveal.clearDirect'))
    this.el = h(
      'aside',
      { class: 'fp-selpane fp-reveal', id: 'fp-reveal', 'aria-label': t('reveal.title'), hidden: true },
      h('div', { class: 'fp-selpane__head' }, h('h2', { class: 'fp-selpane__title' }, t('reveal.title')), close),
      h('p', { class: 'fp-selpane__hint fp-muted' }, t('reveal.hint')),
      this.body,
      h('div', { class: 'fp-selpane__tools' }, clear),
    )
    app.onChange(() => this.render())
  }

  get visible(): boolean {
    return !this.el.hidden
  }

  toggle(show = this.el.hidden): void {
    this.el.hidden = !show
    this.key = ''
    this.render()
    this.app.notifyUi()
    window.dispatchEvent(new Event('resize'))
  }

  private rows(): { title: string; rows: Row[] }[] {
    const state = this.app.state
    const doc = state.doc
    const styles = (doc.attrs.styles ?? {}) as Record<string, StyleDef>
    const theme = doc.attrs.theme as Theme
    const sid = styleIdAt(state)
    const { $from } = state.selection
    const marks: readonly Mark[] = state.storedMarks ?? ($from.nodeAfter?.isText ? $from.nodeAfter.marks : $from.marks())
    const mark = (name: string) => marks.find((m) => m.type.name === name)
    const themeFont = (v: string) => (['body', 'heading', 'mono'].includes(v) ? (theme.fonts as Record<string, string>)[v] : null)
    const themeColor = (v: string) => (theme.colors as Record<string, string>)[v] ?? null

    // --- texte
    const text: Row[] = []
    const font = mark('font')
    if (font) text.push({ label: t('reveal.font'), value: font.attrs.family, source: { kind: 'direct' } })
    else {
      const s = fromStyles(styles, sid, 'font')
      const v = String(s?.value ?? 'body')
      const tf = themeFont(v)
      text.push({ label: t('reveal.font'), value: tf ? `${tf} (${t(`reveal.themeFont.${v}` as Key)})` : v, source: s ? { kind: 'style', id: s.id } : { kind: 'theme' } })
    }
    const size = mark('size')
    const ss = fromStyles(styles, sid, 'size')
    text.push({ label: t('reveal.size'), value: `${size ? size.attrs.pt : (ss?.value ?? 11)} pt`, source: size ? { kind: 'direct' } : ss ? { kind: 'style', id: ss.id } : { kind: 'default' } })
    for (const [k, label] of [
      ['bold', 'ribbon.bold'],
      ['italic', 'ribbon.italic'],
      ['underline', 'ribbon.underline'],
      ['strike', 'ribbon.strike'],
      ['caps', 'reveal.caps'],
      ['smallcaps', 'reveal.smallcaps'],
    ] as const) {
      if (mark(k)) text.push({ label: t(label as Key), value: t('reveal.yes'), source: { kind: 'direct' } })
      else {
        const s = fromStyles(styles, sid, k)
        if (s?.value === true) text.push({ label: t(label as Key), value: t('reveal.yes'), source: { kind: 'style', id: s.id } })
      }
    }
    for (const k of ['sup', 'sub', 'code', 'outline', 'shadow'] as const) if (mark(k)) text.push({ label: t(`reveal.${k}` as Key), value: t('reveal.yes'), source: { kind: 'direct' } })
    const color = mark('color')
    const cs = fromStyles(styles, sid, 'color')
    const cv = String(color?.attrs.value ?? cs?.value ?? 'text')
    text.push({ label: t('reveal.color'), value: themeColor(cv) ? `${t('reveal.themeColor')} ${cv}` : cv, swatch: themeColor(cv) ?? cv, source: color ? { kind: 'direct' } : cs ? { kind: 'style', id: cs.id } : { kind: 'theme' } })
    const hl = mark('highlight')
    if (hl) text.push({ label: t('reveal.highlight'), value: String(hl.attrs.value), swatch: String(hl.attrs.value), source: { kind: 'direct' } })
    const ls = mark('letter_spacing')
    if (ls) text.push({ label: t('reveal.letterSpacing'), value: `${ls.attrs.pt} pt`, source: { kind: 'direct' } })
    const lang = mark('lang')
    text.push({ label: t('reveal.lang'), value: String(lang?.attrs.tag ?? doc.attrs.lang ?? ''), source: lang ? { kind: 'direct' } : { kind: 'default' } })
    const link = mark('link')
    if (link) text.push({ label: t('reveal.link'), value: String(link.attrs.href), source: { kind: 'direct' } })

    // --- paragraphe
    const para: Row[] = []
    let block = $from.parent
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).isTextblock) block = $from.node(d)
    const a = block.attrs as Record<string, unknown>
    para.push({ label: t('reveal.style'), value: styleName(this.app, sid), source: { kind: 'style', id: sid } })
    const prop = (label: string, attr: string, key: keyof StyleDef, sub: string | undefined, show: (v: unknown) => string, def: unknown) => {
      if (attr in a && a[attr] !== null && a[attr] !== undefined && a[attr] !== false) para.push({ label, value: show(a[attr]), source: { kind: 'direct' } })
      else {
        const s = fromStyles(styles, sid, key, sub)
        if (s) para.push({ label, value: show(s.value), source: { kind: 'style', id: s.id } })
        else if (def !== undefined) para.push({ label, value: show(def), source: { kind: 'default' } })
      }
    }
    const pt = (v: unknown) => `${v} pt`
    prop(t('reveal.align'), 'align', 'align', undefined, (v) => t(`ribbon.align.${v}` as Key), 'left')
    prop(t('reveal.indentLeft'), 'indentLeft', 'indent', 'left', pt, 0)
    prop(t('reveal.indentRight'), 'indentRight', 'indent', 'right', pt, 0)
    prop(t('reveal.indentFirst'), 'indentFirst', 'indent', 'first', pt, 0)
    prop(t('reveal.spaceBefore'), 'spaceBefore', 'spacing', 'before', pt, 0)
    prop(t('reveal.spaceAfter'), 'spaceAfter', 'spacing', 'after', pt, 0)
    prop(t('reveal.line'), 'line', 'line', undefined, (v) => String(v).replace('.', t('number.decimal')), 1)
    prop(t('reveal.keepNext'), 'keepNext', 'keepNext', undefined, (v) => (v ? t('reveal.yes') : t('reveal.no')), undefined)
    prop(t('reveal.keepLines'), 'keepLines', 'keepLines', undefined, (v) => (v ? t('reveal.yes') : t('reveal.no')), undefined)
    prop(t('reveal.breakBefore'), 'pageBreakBefore', 'pageBreakBefore', undefined, (v) => (v ? t('reveal.yes') : t('reveal.no')), undefined)
    prop(t('reveal.shading'), 'shading', 'shading', undefined, String, undefined)
    prop(t('reveal.border'), 'border', 'border', undefined, String, undefined)
    if (a.dir) para.push({ label: t('reveal.dir'), value: String(a.dir), source: { kind: 'direct' } })
    if (a.dropCap) para.push({ label: t('reveal.dropCap'), value: String(a.dropCap), source: { kind: 'direct' } })

    // --- page
    const page = doc.attrs.page as PageSetup
    const mm = (v: number) => `${(v / 10).toLocaleString(undefined, { maximumFractionDigits: 2 })} cm`
    const pageRows: Row[] = [
      { label: t('reveal.paper'), value: `${mm(page.width)} × ${mm(page.height)}`, source: { kind: 'direct' } },
      { label: t('reveal.orientation'), value: t(page.orientation === 'landscape' ? 'reveal.landscape' : 'reveal.portrait'), source: { kind: 'direct' } },
      { label: t('reveal.margins'), value: [page.margins.top, page.margins.right, page.margins.bottom, page.margins.left].map(mm).join(' · '), source: { kind: 'direct' } },
    ]
    return [
      { title: t('reveal.text'), rows: text },
      { title: t('reveal.paragraph'), rows: para },
      { title: t('reveal.page'), rows: pageRows },
    ]
  }

  render(): void {
    if (this.el.hidden) return
    const groups = this.rows()
    const key = JSON.stringify(groups)
    if (key === this.key) return
    this.key = key
    const sourceText = (s: Source) => (s.kind === 'style' ? t('reveal.fromStyle', { name: styleName(this.app, s.id) }) : t(`reveal.src.${s.kind}` as Key))
    this.body.replaceChildren(
      ...groups.map((g) =>
        h(
          'section',
          { class: 'fp-reveal__group' },
          h('h3', { class: 'fp-reveal__title' }, g.title),
          h(
            'dl',
            { class: 'fp-reveal__list' },
            ...g.rows.flatMap((r) => [
              h('dt', {}, r.label),
              h(
                'dd',
                { 'data-source': r.source.kind },
                r.swatch ? h('span', { class: 'fp-reveal__swatch', style: `background:${/^#|^[a-z]+$/i.test(r.swatch) ? r.swatch : 'transparent'}` }) : null,
                h('span', { class: 'fp-reveal__value' }, r.value),
                h('span', { class: 'fp-reveal__src' }, sourceText(r.source)),
              ),
            ]),
          ),
        ),
      ),
    )
  }
}

/** Le volet, à monter une fois (chrome.ts). */
export function revealPane(app: FolioApp): RevealPane {
  pane ??= new RevealPane(app)
  return pane
}

export function toggleReveal(app: FolioApp, show?: boolean): void {
  revealPane(app).toggle(show)
}

export const revealVisible = (): boolean => !!pane?.visible
