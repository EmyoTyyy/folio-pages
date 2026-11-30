// Documents personnalisables, côté interface : étiquettes d'un bloc, tri par
// étiquette, variantes (menu en un clic, gestion), blocs repliables et à révéler.

import type { FolioApp } from '../app'
import { sortParagraphs } from '../editor/commands'
import { editTags, foldAll, setVariant, setVariants, tagTargets } from '../editor/display'
import { pmToDoc } from '../editor/convert'
import { cleanRule, cleanTags, tagCatalog, TAG_LIMITS, TAG_NAME } from '../format/display'
import type { Tags, Variant } from '../format/types'
import { t } from '../i18n/i18n'
import { openDialog, toast } from './dialog'
import { h } from './dom'
import { popItem } from './popover'

const sep = () => h('div', { class: 'fp-pop__sep', role: 'separator' })

/** Les étiquettes du document (noms → valeurs connues). */
function catalog(app: FolioApp): Map<string, Set<string>> {
  return tagCatalog(pmToDoc(app.state.doc, { id: 'x', created: '', modified: '' }).blocks)
}

const variantsOf = (app: FolioApp): Variant[] => (app.state.doc.attrs.variants as Variant[]) ?? []

// --- variantes -----------------------------------------------------------------------

/** Menu des variantes : tout afficher, chaque variante, replier/déplier les titres, gérer. */
export function variantMenu(app: FolioApp): HTMLElement {
  const list = variantsOf(app)
  const current = (app.state.doc.attrs.variant as string | null) ?? null
  const pick = (name: string | null) => {
    setVariant(name)(app.state, app.view.dispatch)
    app.focus()
  }
  return h(
    'div',
    { class: 'fp-pop__list' },
    popItem(t('variant.all'), () => pick(null), { 'data-variant': '', 'aria-checked': String(current === null) }),
    ...list.map((v) => popItem(v.name, () => pick(v.name), { 'data-variant': v.name, 'aria-checked': String(current === v.name) })),
    sep(),
    popItem(t('fold.all'), () => void (foldAll(true)(app.state, app.view.dispatch) || toast(t('fold.nothing'), { kind: 'info' })), { 'data-fold-all': 'fold' }),
    popItem(t('fold.none'), () => void foldAll(false)(app.state, app.view.dispatch), { 'data-fold-all': 'unfold' }),
    ...(app.lockedReadOnly ? [] : [sep(), popItem(t('variant.manage'), () => variantsDialog(app), { 'data-variant-action': 'manage' })]),
  )
}

/** Gérer les variantes : nom, et étiquettes cachées (cases pour les étiquettes du document, champ libre pour le reste). */
export function variantsDialog(app: FolioApp): void {
  const known = catalog(app)
  const rules: string[] = []
  for (const [name, values] of known) {
    rules.push(name)
    for (const v of [...values].sort()) rules.push(`${name}=${v}`)
  }
  const rows = h('div', { class: 'fp-variants' })
  const add = (v: Variant | null) => {
    const name = h('input', { type: 'text', class: 'fp-input', maxlength: '60', 'data-field': 'variant-name', value: v?.name ?? '', placeholder: t('variant.namePlaceholder') })
    const boxes = rules.map((r) =>
      h('label', { class: 'fp-check' }, h('input', { type: 'checkbox', value: r, ...(v?.hide.includes(r) ? { checked: '' } : {}) }), h('span', {}, r.replace('=', ' = '))),
    )
    const other = h('input', {
      type: 'text',
      class: 'fp-input',
      'data-field': 'variant-other',
      placeholder: t('variant.otherPlaceholder'),
      value: (v?.hide ?? []).filter((r) => !rules.includes(r)).join(', '),
    })
    const row = h(
      'fieldset',
      { class: 'fp-variant', 'data-variant-row': '' },
      h('div', { class: 'fp-variant__head' }, name, h('button', { type: 'button', class: 'fp-btn fp-btn--small', 'data-action': 'remove-variant', onclick: () => row.remove() }, t('variant.remove'))),
      h('p', { class: 'fp-form__hint' }, t('variant.hides')),
      rules.length ? h('div', { class: 'fp-variant__rules' }, ...boxes) : h('p', { class: 'fp-muted' }, t('variant.noTags')),
      other,
    )
    rows.append(row)
    if (!v) name.focus()
  }
  variantsOf(app).forEach(add)
  if (!variantsOf(app).length) add(null)
  const addBtn = h('button', { type: 'button', class: 'fp-btn', 'data-action': 'add-variant', onclick: () => add(null) }, t('variant.add'))
  const d = openDialog({
    name: 'variants',
    title: t('variant.manage'),
    wide: true,
    body: [h('p', { class: 'fp-form__hint' }, t('variant.help')), rows, addBtn],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      { label: t('action.ok'), value: 'ok', primary: true },
    ],
  })
  void d.result.then((r) => {
    if (r !== 'ok') return
    const list: Variant[] = []
    const seen = new Set<string>()
    for (const row of rows.querySelectorAll<HTMLElement>('[data-variant-row]')) {
      const name = (row.querySelector('[data-field="variant-name"]') as HTMLInputElement).value.replace(/\s+/g, ' ').trim().slice(0, 60)
      if (!name || seen.has(name.toLocaleLowerCase()) || list.length >= TAG_LIMITS.variants) continue
      seen.add(name.toLocaleLowerCase())
      const checked = [...row.querySelectorAll<HTMLInputElement>('input[type=checkbox]:checked')].map((c) => c.value)
      const other = (row.querySelector('[data-field="variant-other"]') as HTMLInputElement).value.split(/[,;\n]/).map((x) => cleanRule(x)).filter((x): x is string => !!x)
      list.push({ name, hide: [...new Set([...checked, ...other])].slice(0, TAG_LIMITS.rules) })
    }
    app.run(setVariants(list, (app.state.doc.attrs.variant as string | null) ?? null))
  })
}

/** Bouton de la barre d'état : la variante choisie (visible si le document en a), un clic ouvre le menu. */
export function variantLabel(app: FolioApp): string | null {
  if (!variantsOf(app).length) return null
  const v = app.state.doc.attrs.variant as string | null
  return t('variant.chip', { name: v ?? t('variant.all') })
}

// --- étiquettes ----------------------------------------------------------------------

/** Étiquettes des paragraphes sélectionnés (ou de l'encadré : `box`). */
export function tagsDialog(app: FolioApp, box = false): void {
  const targets = tagTargets(app.state, box)
  if (!targets.length) return void toast(t('tags.nothing'), { kind: 'info' })
  // Ce qu'ont les blocs : une valeur commune, ou « plusieurs ».
  const shared = new Map<string, { value: string | true; mixed: boolean; all: boolean }>()
  targets.forEach(({ node }, i) => {
    const tags = (node.attrs.tags as Tags | null) ?? {}
    for (const [k, v] of Object.entries(tags)) {
      const cur = shared.get(k)
      if (!cur) shared.set(k, { value: v, mixed: i > 0, all: i === 0 })
      else if (cur.value !== v) cur.mixed = true
    }
    for (const [k, cur] of shared) if (!(k in tags)) cur.all = false
  })
  const known = catalog(app)
  const names = h('datalist', { id: 'fp-tag-names' }, ...[...known.keys()].map((k) => h('option', { value: k })))
  const rows = h('div', { class: 'fp-tags' })
  const add = (name = '', value: string | true = true, mixed = false) => {
    const n = h('input', { type: 'text', class: 'fp-input', maxlength: String(TAG_LIMITS.name), list: 'fp-tag-names', 'data-field': 'tag-name', value: name, placeholder: t('tags.name'), 'data-was': name })
    const v = h('input', { type: 'text', class: 'fp-input', maxlength: String(TAG_LIMITS.value), 'data-field': 'tag-value', value: value === true ? '' : value, placeholder: mixed ? t('tags.mixed') : t('tags.value'), ...(mixed ? { 'data-mixed': '' } : {}) })
    const row = h('div', { class: 'fp-tags__row', 'data-tag-row': '' }, n, v, h('button', { type: 'button', class: 'fp-iconbtn', 'aria-label': t('tags.remove'), title: t('tags.remove'), 'data-action': 'remove-tag', onclick: () => row.remove() }, '×'))
    rows.append(row)
    return n
  }
  for (const [k, cur] of shared) add(k, cur.mixed ? true : cur.value, cur.mixed)
  const first = shared.size ? null : add()
  const addBtn = h('button', { type: 'button', class: 'fp-btn', 'data-action': 'add-tag', onclick: () => add().focus() }, t('tags.add'))
  const d = openDialog({
    name: 'tags',
    title: box ? t('tags.boxTitle') : t('tags.title', { n: targets.length }),
    focus: first ?? undefined,
    body: [h('p', { class: 'fp-form__hint' }, t('tags.help')), names, rows, addBtn],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      { label: t('action.ok'), value: 'ok', primary: true },
    ],
  })
  void d.result.then((r) => {
    if (r !== 'ok') return
    const changes: Record<string, string | true | null> = {}
    const kept = new Set<string>()
    for (const row of rows.querySelectorAll<HTMLElement>('[data-tag-row]')) {
      const nameEl = row.querySelector('[data-field="tag-name"]') as HTMLInputElement
      const valueEl = row.querySelector('[data-field="tag-value"]') as HTMLInputElement
      const name = nameEl.value.replace(/\s+/g, ' ').trim()
      if (!TAG_NAME.test(name)) continue
      const was = nameEl.dataset.was ?? ''
      kept.add(name.toLocaleLowerCase())
      // Valeurs différentes laissées telles quelles : chaque bloc garde la sienne.
      if (valueEl.hasAttribute('data-mixed') && !valueEl.value.trim() && was === name) continue
      const value = cleanTags({ [name]: valueEl.value.trim() || true })?.[name] ?? true
      changes[name] = value
      if (was && was.toLocaleLowerCase() !== name.toLocaleLowerCase()) changes[was] = null
    }
    for (const k of shared.keys()) if (!kept.has(k.toLocaleLowerCase()) && !(k in changes)) changes[k] = null
    if (!Object.keys(changes).length) return
    app.run(editTags(targets.map((x) => x.pos), changes))
  })
}

/** Trier par étiquette : la sélection (ou la liste du curseur), par le texte ou par la valeur d'une étiquette. */
export function sortDialog(app: FolioApp): void {
  const known = [...catalog(app).keys()].sort((a, b) => a.localeCompare(b))
  const by = h('select', { class: 'fp-input', 'data-field': 'sort-by' }, h('option', { value: '' }, t('sort.byText')), ...known.map((k) => h('option', { value: k }, k)))
  const order = h('select', { class: 'fp-input', 'data-field': 'sort-order' }, h('option', { value: 'asc' }, t('sort.asc')), h('option', { value: 'desc' }, t('sort.desc')))
  const row = (label: string, control: HTMLElement) => h('label', { class: 'fp-form__row' }, h('span', { class: 'fp-label' }, label), control)
  const d = openDialog({
    name: 'sort',
    title: t('sort.title'),
    focus: by,
    body: [row(t('sort.by'), by), row(t('sort.order'), order), h('p', { class: 'fp-form__hint' }, known.length ? t('sort.help') : t('sort.noTags'))],
    actions: [
      { label: t('action.cancel'), value: 'cancel' },
      { label: t('rb.sort'), value: 'ok', primary: true },
    ],
  })
  void d.result.then((r) => {
    if (r !== 'ok') return
    if (!app.run(sortParagraphs(order.value === 'desc', (app.state.doc.attrs.lang as string) || undefined, by.value || null))) toast(t('rb.sortNothing'), { kind: 'info' })
  })
}
