// Outils de tableau de la 0.21 : formules (Disposition du tableau → Données →
// Formule, double-clic sur une formule) et conversions texte ↔ tableau.

import { NodeSelection } from 'prosemirror-state'
import type { FolioApp } from '../app'
import { cellAlignAt, setCellPosition } from '../editor/cellpos'
import { formulaAt, insertFormula, suggestFormula, tableAt, tableToText, textToTable, type CellSeparator } from '../editor/tables'
import { t } from '../i18n/i18n'
import { openDialog, toast } from './dialog'
import { h } from './dom'
import { check, field, input, select } from './panels'

/** Formats de nombre proposés (on peut en écrire un autre). */
const FORMATS = ['', '0', '0,00', '# ##0', '# ##0,00', '# ##0,00 €', '0 %', '0,0 %']
const FUNCTIONS = ['SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX', 'PRODUCT', 'ROUND', 'ABS', 'INT', 'MOD', 'IF']

/** Formule : insérer dans la cellule, ou modifier la formule sélectionnée. */
export function formulaDialog(app: FolioApp): void {
  const here = formulaAt(app.state)
  const inTable = !!tableAt(app.state)
  if (!here && !inTable) return void toast(t('formula.notHere'), { kind: 'info' })
  const expr = input('text', here ? (here.node.attrs.expr as string) : suggestFormula(app.state), { 'data-field': 'formula-expr', spellcheck: 'false', maxlength: '200' })
  const list = h('datalist', { id: 'fp-number-formats' }, ...FORMATS.filter(Boolean).map((f) => h('option', { value: f })))
  const format = input('text', here ? (here.node.attrs.format as string) : '', { 'data-field': 'formula-format', list: 'fp-number-formats', maxlength: '60', placeholder: t('formula.formatAuto') })
  const fn = select([['', t('formula.pasteFn')], ...FUNCTIONS.map((f) => [f, `${f}()`] as [string, string])], '', { 'data-field': 'formula-fn' })
  fn.addEventListener('change', () => {
    if (!fn.value) return
    const at = expr.selectionStart ?? expr.value.length
    expr.value = `${expr.value.slice(0, at)}${fn.value}()${expr.value.slice(expr.selectionEnd ?? at)}`
    expr.focus()
    expr.setSelectionRange(at + fn.value.length + 1, at + fn.value.length + 1)
    fn.value = ''
  })
  openDialog({
    name: 'formula',
    title: t('formula.title'),
    focus: expr,
    body: [list, field(t('formula.expr'), h('div', { class: 'fp-formula' }, h('span', { class: 'fp-formula__eq' }, '='), expr), t('formula.help')), field(t('formula.format'), format, t('formula.formatHint')), field(t('formula.fn'), fn)],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      {
        label: t('action.ok'),
        value: 'ok',
        primary: true,
        run: () => {
          const v = expr.value.replace(/^\s*=/, '').trim().slice(0, 200)
          if (!v) return false
          app.run(insertFormula(v, format.value.trim().slice(0, 60)))
          return true
        },
      },
    ],
  })
}

const SEPARATORS = (withParagraph: boolean): [string, string][] => [
  ['tab', t('convert.tab')],
  ['semicolon', t('convert.semicolon')],
  ['comma', t('convert.comma')],
  ...(withParagraph ? ([['paragraph', t('convert.paragraph')]] as [string, string][]) : []),
  ['other', t('convert.other')],
]

function separatorField(withParagraph: boolean, initial: string): { el: HTMLElement; value: () => CellSeparator; sel: HTMLSelectElement } {
  const sel = select(SEPARATORS(withParagraph), initial, { 'data-field': 'convert-sep' })
  const other = input('text', '', { 'data-field': 'convert-other', maxlength: '1', class: 'fp-input fp-input--char', 'aria-label': t('convert.other') })
  other.hidden = sel.value !== 'other'
  sel.addEventListener('change', () => (other.hidden = sel.value !== 'other'))
  return { el: field(t('convert.separator'), h('div', { class: 'fp-form__inline' }, sel, other)), value: () => (sel.value === 'other' ? other.value || '\t' : sel.value), sel }
}

/** Le séparateur le plus probable dans les paragraphes sélectionnés. */
function guessSeparator(text: string): string {
  if (text.includes('\t')) return 'tab'
  if (text.includes(';')) return 'semicolon'
  if (text.includes(',')) return 'comma'
  return 'paragraph'
}

/** Insertion → Tableau → Convertir le texte en tableau. */
export function textToTableDialog(app: FolioApp): void {
  const { from, to } = app.state.selection
  const text = app.state.doc.textBetween(from, to, '\n', ' ')
  const sep = separatorField(true, guessSeparator(text))
  const cols = input('number', 2, { min: '1', max: '30', 'data-field': 'convert-cols' })
  const colsRow = field(t('table.cols'), cols, t('convert.colsHint'))
  colsRow.hidden = sep.sel.value !== 'paragraph'
  sep.sel.addEventListener('change', () => (colsRow.hidden = sep.sel.value !== 'paragraph'))
  const header = check(t('table.headerRow'), false, { 'data-field': 'convert-header' })
  openDialog({
    name: 'text-to-table',
    title: t('convert.toTable'),
    body: [h('p', { class: 'fp-form__hint' }, t('convert.toTableHelp')), sep.el, colsRow, header.el],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      {
        label: t('convert.ok'),
        value: 'ok',
        primary: true,
        run: () => {
          const s = sep.value()
          if (!app.run(textToTable(s, { columns: s === 'paragraph' ? Math.floor(Number(cols.value)) || 1 : undefined, header: header.box.checked }))) toast(t('convert.nothing'), { kind: 'info' })
          return true
        },
      },
    ],
  })
}

/** Disposition du tableau → Convertir en texte. */
export function tableToTextDialog(app: FolioApp): void {
  if (!tableAt(app.state)) return
  const sep = separatorField(true, 'tab')
  openDialog({
    name: 'table-to-text',
    title: t('convert.toText'),
    body: [h('p', { class: 'fp-form__hint' }, t('convert.toTextHelp')), sep.el],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      { label: t('convert.ok'), value: 'ok', primary: true, run: () => void app.run(tableToText(sep.value())) },
    ],
  })
}

/** Double-clic sur une formule : sa fenêtre, pour la modifier. */
export function installFormulaClicks(app: FolioApp): void {
  document.addEventListener('dblclick', (e) => {
    const el = (e.target as Element | null)?.closest?.('.fp-prose .fp-field[data-field="formula"]') as HTMLElement | null
    if (!el || !app.view.editable || !app.view.dom.contains(el)) return
    const pos = app.view.posAtDOM(el, 0)
    const node = app.state.doc.nodeAt(pos)
    if (node?.type.name !== 'field') return
    e.preventDefault()
    app.view.dispatch(app.state.tr.setSelection(NodeSelection.create(app.state.doc, pos)))
    formulaDialog(app)
  })
}

// --- alignement des cellules -------------------------------------------------------------

/** Icône d'une des neuf places : une case et trois traits de texte placés dedans. */
export function alignIcon(hz: 'left' | 'center' | 'right', v: 'top' | 'middle' | 'bottom'): string {
  const y0 = { top: 6.5, middle: 10, bottom: 13.5 }[v]
  const line = (y: number, w: number) => {
    const x = hz === 'left' ? 6.5 : hz === 'right' ? 17.5 - w : 12 - w / 2
    return `<path d="M${x} ${y}h${w}"/>`
  }
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" stroke-opacity=".45"/>${line(y0, 11)}${line(y0 + 2.5, 7)}</svg>`
}

/** Alignement personnalisé : la place du texte en % (horizontal, vertical), avec un aperçu. */
export function cellPositionDialog(app: FolioApp): void {
  const now = cellAlignAt(app.state)
  if (!now) return
  const start = now.position ?? [{ left: 0, center: 50, right: 100 }[now.h], { top: 0, middle: 50, bottom: 100 }[now.v]]
  const slider = (v: number, field: string) => h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(v), 'data-field': field, class: 'fp-range' }) as HTMLInputElement
  const num = (v: number, field: string) => input('number', v, { min: '0', max: '100', 'data-field': field, class: 'fp-input fp-input--num' })
  const x = slider(start[0], 'cell-x')
  const y = slider(start[1], 'cell-y')
  const xn = num(start[0], 'cell-x-num')
  const yn = num(start[1], 'cell-y-num')
  // L'aperçu : une cellule, et un bloc de texte qui se place à mesure.
  const block = h('span', { class: 'fp-cellpos__text' }, h('span', {}), h('span', {}), h('span', {}))
  const preview = h('div', { class: 'fp-cellpos__preview', 'aria-hidden': 'true' }, block)
  const show = () => {
    const [a, b] = [Number(x.value), Number(y.value)]
    block.style.left = `${a}%`
    block.style.top = `${b}%`
    block.style.transform = `translate(-${a}%, -${b}%)`
  }
  const link = (r: HTMLInputElement, n: HTMLInputElement) => {
    r.addEventListener('input', () => {
      n.value = r.value
      show()
    })
    n.addEventListener('input', () => {
      r.value = String(Math.max(0, Math.min(100, Math.round(Number(n.value) || 0))))
      show()
    })
  }
  link(x, xn)
  link(y, yn)
  show()
  openDialog({
    name: 'cell-position',
    title: t('cellAlign.customTitle'),
    body: [
      h('p', { class: 'fp-form__hint' }, t('cellAlign.help')),
      h('div', { class: 'fp-cellpos' }, preview, h('div', { class: 'fp-cellpos__fields' }, field(t('cellAlign.x'), h('div', { class: 'fp-form__inline' }, x, xn, '%')), field(t('cellAlign.y'), h('div', { class: 'fp-form__inline' }, y, yn, '%')))),
    ],
    actions: [
      ...(now.position ? [{ label: t('cellAlign.reset'), value: 'reset', run: () => void app.run(setCellPosition(null)) }] : []),
      { label: t('action.cancel'), value: 'cancel' },
      { label: t('action.ok'), value: 'ok', primary: true, run: () => void app.run(setCellPosition([Number(x.value), Number(y.value)])) },
    ],
  })
}
