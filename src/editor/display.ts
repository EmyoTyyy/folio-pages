// Documents personnalisables, côté éditeur (voir format/display.ts) :
//   - les blocs cachés par la variante choisie, et ce qui suit un titre replié,
//     ne s'affichent pas (classe fp-gone : ni à l'écran, ni à l'impression) ;
//   - chaque titre du premier niveau a une flèche pour replier sa partie ;
//   - les étiquettes d'un bloc se lisent dans la marge (à l'écran seulement) ;
//   - un bloc à révéler s'ouvre d'un clic, pour la séance (jamais enregistré).
// Replier, déplier et changer de variante ne s'annulent pas avec Ctrl+Z (comme
// un défilement) ; dans une copie en lecture seule, ce n'est pas une modification.

import type { Node as PMNode, Slice } from 'prosemirror-model'
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from 'prosemirror-transform'
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { activeVariant, compareValues, hiddenBy, tagValue } from '../format/display'
import type { Tags, Variant } from '../format/types'
import { outlineKey } from './outlineview'
import { schema } from './schema'

const n = schema.nodes

export interface DisplayState {
  /** Blocs à révéler ouverts (positions). */
  revealed: number[]
  decos: DecorationSet
}

export const displayKey = new PluginKey<DisplayState>('folio-display')

/** Marque d'une transaction d'affichage : hors de l'historique, sans compter comme modification en lecture seule. */
export const displayTr = (tr: Transaction): Transaction => tr.setMeta('addToHistory', false).setMeta('fp-display', true)

/** Étiquettes d'un nœud : les siennes, ou (élément de liste) celles de son paragraphe. */
export function tagsOf(node: PMNode): Tags | null {
  if (node.type === n.list_item) return (node.firstChild?.attrs.tags as Tags | null) ?? null
  return (node.attrs.tags as Tags | null | undefined) ?? null
}

const variantOf = (doc: PMNode): Variant | null => activeVariant(doc.attrs.variants as Variant[], doc.attrs.variant as string | null)

/** Libellé des étiquettes, pour la marge : « corrigé · priorité : 2 ». */
export const tagLabel = (tags: Tags): string => Object.entries(tags).map(([k, v]) => (v === true ? k : `${k} : ${v}`)).join(' · ')

/** Une zone de texte ou une forme posée dans le titre : sa flèche semblerait replier la zone, pas la partie. */
function holdsShape(heading: PMNode): boolean {
  let found = false
  heading.forEach((c) => {
    if (c.type === n.shape) found = true
  })
  return found
}

/** Le titre se replie-t-il (une partie, et pas de zone de texte posée dedans) ? */
const foldable = (doc: PMNode, index: number): boolean => hasSection(doc, index) && !holdsShape(doc.child(index))

/** Le titre a-t-il une partie (au moins un bloc avant le titre suivant de même niveau ou plus haut) ? */
function hasSection(doc: PMNode, index: number): boolean {
  const next = index + 1 < doc.childCount ? doc.child(index + 1) : null
  return !!next && !(next.type === n.heading && next.attrs.level <= doc.child(index).attrs.level)
}

function build(state: EditorState, revealed: number[]): DecorationSet {
  const doc = state.doc
  const decos: Decoration[] = []
  const outline = !!outlineKey.getState(state)?.on
  // Titres repliés (premier niveau) : le Plan a ses propres flèches.
  if (!outline) {
    let foldLevel = Infinity
    doc.forEach((node, pos, i) => {
      const heading = node.type === n.heading
      if (heading && node.attrs.level <= foldLevel) foldLevel = Infinity
      if (foldLevel < Infinity) {
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'fp-gone fp-folded-away' }))
        return
      }
      if (!heading || !hasSection(doc, i)) return
      const folded = !!node.attrs.folded
      // Un titre qui porte une zone de texte n'a pas de flèche (sauf s'il est déjà replié : pour le déplier).
      if (!folded && holdsShape(node)) return
      decos.push(
        Decoration.widget(pos + 1, () => foldToggle(folded), { side: -1, ignoreSelection: true, key: `fold-${folded}` }),
      )
      if (folded) {
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'fp-folded' }))
        foldLevel = node.attrs.level
      }
    })
  }
  const variant = variantOf(doc)
  doc.descendants((node, pos) => {
    const t = node.type
    if (t === n.paragraph || t === n.heading || t === n.callout || t === n.list_item) {
      const tags = tagsOf(node)
      const cls: string[] = []
      const attrs: Record<string, string> = {}
      const gone = hiddenBy(variant, tags)
      if (gone) cls.push('fp-gone')
      // Les étiquettes se lisent dans la marge (celles d'un élément de liste, sur son paragraphe ; d'un encadré, dans son titre).
      if (tags && (t === n.paragraph || t === n.heading)) {
        const label = tagLabel(tags)
        attrs['data-tagged'] = ''
        decos.push(Decoration.widget(pos + 1, () => tagChip(label), { side: -2, ignoreSelection: true, key: `tag-${label}` }))
      }
      if (t === n.callout && node.attrs.reveal && revealed.includes(pos)) cls.push('fp-revealed')
      if (cls.length) attrs.class = cls.join(' ')
      if (Object.keys(attrs).length) decos.push(Decoration.node(pos, pos + node.nodeSize, attrs))
      if (gone) return false
    }
    // On descend dans les conteneurs (pas dans le texte).
    return !node.isTextblock && !node.isAtom
  })
  return DecorationSet.create(doc, decos)
}

function tagChip(label: string): HTMLElement {
  const c = document.createElement('span')
  c.className = 'fp-tagchip'
  c.contentEditable = 'false'
  c.textContent = label
  c.title = label
  return c
}

/** La transaction ne change que du texte (ou ses marques) à l'intérieur d'un même bloc de texte. */
export function textOnly(tr: Transaction): boolean {
  return tr.steps.every((step, i) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true
    if (!(step instanceof ReplaceStep)) return false
    const { from, to, slice } = step as unknown as { from: number; to: number; slice: Slice }
    if (slice.openStart || slice.openEnd) return false
    // Du texte seulement : une zone de texte, une image ou un champ posé dans la ligne compte
    // (un titre qui reçoit une zone de texte perd sa flèche, par exemple).
    let text = true
    slice.content.forEach((c) => (text &&= c.isText))
    if (!text) return false
    const doc = tr.docs[i]
    const $from = doc.resolve(from)
    if (!$from.parent.isTextblock || !$from.sameParent(doc.resolve(to))) return false
    let objects = false
    if (to > from) doc.nodesBetween(from, to, (node) => void (objects ||= node.isInline && !node.isText))
    return !objects
  })
}

/** Une zone de texte ancrée au début d'un titre peut repousser son texte d'une ligne : la flèche
 *  descend alors devant la première ligne du texte (sinon elle semble appartenir à la zone). */
function placeFoldToggles(root: HTMLElement): void {
  for (const t of root.querySelectorAll<HTMLElement>(':scope > :is(h1, h2, h3, h4, h5, h6) > .fp-fold-toggle')) {
    const h = t.parentElement!
    let dy = 0
    if (h.querySelector(':scope > .fp-shape')) {
      const text = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, {
        acceptNode: (x) => (x.textContent && !x.parentElement?.closest('.fp-shape, .fp-fold-toggle, .fp-tagchip') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
      }).nextNode()
      if (text) {
        const r = document.createRange()
        r.setStart(text, 0)
        r.setEnd(text, 1)
        const line = r.getClientRects()[0]
        const box = h.getBoundingClientRect()
        const scale = h.offsetHeight ? box.height / h.offsetHeight : 1
        // La première ligne d'un titre seul : celle de son haut ; on ne garde que ce qui dépasse.
        const lh = parseFloat(getComputedStyle(h).lineHeight) || h.offsetHeight
        if (line) dy = Math.max(0, Math.round(((line.top + line.bottom) / 2 - box.top) / scale - lh / 2))
      }
    }
    const v = dy > 1 ? `${dy}px` : ''
    if (t.style.getPropertyValue('--fp-fold-dy') !== v) t.style.setProperty('--fp-fold-dy', v)
  }
}

function foldToggle(folded: boolean): HTMLElement {
  const b = document.createElement('span')
  b.className = 'fp-fold-toggle' + (folded ? ' is-folded' : '')
  b.contentEditable = 'false'
  b.setAttribute('role', 'button')
  b.setAttribute('aria-expanded', String(!folded))
  return b
}

export function displayPlugin(labels: () => { fold: string; unfold: string }): Plugin<DisplayState> {
  return new Plugin<DisplayState>({
    key: displayKey,
    state: {
      init: (_, state) => ({ revealed: [], decos: build(state, []) }),
      apply: (tr, prev, _old, state) => {
        const meta = tr.getMeta(displayKey) as { reveal?: number } | undefined
        let revealed = prev.revealed
        if (tr.docChanged && revealed.length) revealed = revealed.map((p) => tr.mapping.mapResult(p, 1)).filter((r) => !r.deleted).map((r) => r.pos)
        if (meta?.reveal !== undefined) revealed = revealed.includes(meta.reveal) ? revealed.filter((p) => p !== meta.reveal) : [...revealed, meta.reveal]
        const outlineChanged = !!tr.getMeta(outlineKey)
        if (!tr.docChanged && !meta && !outlineChanged) return prev
        // La frappe (du texte dans un paragraphe) ne change ni étiquettes, ni titres, ni blocs : on déplace les décorations.
        if (!meta && !outlineChanged && textOnly(tr)) return { revealed, decos: prev.decos.map(tr.mapping, tr.doc) }
        return { revealed, decos: build(state, revealed) }
      },
    },
    view: (view) => {
      let frame = 0
      const run = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => placeFoldToggles(view.dom))
      }
      run()
      // Les lignes changent aussi quand les polices arrivent ou que la largeur change.
      void document.fonts?.ready.then(run)
      const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(run) : null
      resized?.observe(view.dom)
      return {
        update: (v, prev) => {
          if (v.state.doc !== prev.doc || displayKey.getState(v.state) !== displayKey.getState(prev)) run()
        },
        destroy: () => {
          cancelAnimationFrame(frame)
          resized?.disconnect()
        },
      }
    },
    props: {
      decorations: (state) => displayKey.getState(state)?.decos ?? null,
      handleDOMEvents: {
        mousedown: (view, e) => {
          const el = (e.target as Element).closest?.('.fp-fold-toggle') as HTMLElement | null
          if (!el) return false
          e.preventDefault()
          // La flèche est au début de son titre (sa position suit la frappe, pas son attribut).
          const $p = view.state.doc.resolve(view.posAtDOM(el, 0))
          if ($p.parent.type === n.heading) toggleFold($p.before())(view.state, view.dispatch)
          return true
        },
        mouseover: (_view, e) => {
          const el = (e.target as Element).closest?.('.fp-fold-toggle') as HTMLElement | null
          if (el) el.title = el.classList.contains('is-folded') ? labels().unfold : labels().fold
          return false
        },
      },
    },
  })
}

// --- ce qui est caché ---------------------------------------------------------------

/** La position est-elle dans un bloc caché (variante, titre replié, bloc repliable fermé) ? */
export function hiddenAt(doc: PMNode, pos: number): boolean {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  const variant = variantOf(doc)
  for (let d = $p.depth; d > 0; d--) {
    const node = $p.node(d)
    if (hiddenBy(variant, tagsOf(node))) return true
    if (node.type === n.callout && node.attrs.fold === 'closed') return true
  }
  // Après un titre replié du premier niveau.
  const index = $p.index(0)
  if (index >= doc.childCount) return false
  const self = doc.child(index)
  let level = self.type === n.heading ? (self.attrs.level as number) : Infinity
  for (let i = index - 1; i >= 0; i--) {
    const b = doc.child(i)
    if (b.type !== n.heading || b.attrs.level >= level) continue
    if (b.attrs.folded) return true
    level = b.attrs.level
    if (level === 1) break
  }
  return false
}

/** Le curseur ne reste pas dans un bloc caché : il va au premier texte visible après (sinon avant). */
function keepSelectionVisible(tr: Transaction): Transaction {
  const doc = tr.doc
  if (!hiddenAt(doc, tr.selection.from)) return tr
  let target: number | null = null
  let before: number | null = null
  doc.descendants((node, pos) => {
    if (target !== null) return false
    if (!node.isTextblock) return true
    if (hiddenAt(doc, pos + 1)) return false
    if (pos >= tr.selection.from) target = pos + 1
    else before = pos + 1
    return false
  })
  const at = target ?? before
  if (at !== null) tr.setSelection(TextSelection.create(doc, at))
  return tr
}

// --- commandes ---------------------------------------------------------------------

/** Replie ou déplie un titre, ou ouvre ou ferme un bloc repliable. */
export function toggleFold(pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos)
    if (!node) return false
    let attrs: Record<string, unknown>
    if (node.type === n.heading) attrs = { ...node.attrs, folded: !node.attrs.folded }
    else if (node.type === n.callout && node.attrs.fold) attrs = { ...node.attrs, fold: node.attrs.fold === 'closed' ? 'open' : 'closed' }
    else return false
    if (dispatch) {
      const tr = state.tr.setNodeMarkup(pos, null, attrs)
      // Le curseur caché par le repli revient à la fin du titre (ou après le bloc fermé).
      if (hiddenAt(tr.doc, tr.selection.from)) {
        const at = node.type === n.heading ? pos + node.nodeSize - 1 : pos + node.nodeSize
        tr.setSelection(TextSelection.near(tr.doc.resolve(at), node.type === n.heading ? -1 : 1))
      }
      dispatch(displayTr(tr))
    }
    return true
  }
}

/** Ouvre ou referme un bloc à révéler (pour la séance). */
export function toggleReveal(pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos)
    if (!node || node.type !== n.callout || !node.attrs.reveal) return false
    if (dispatch) dispatch(state.tr.setMeta(displayKey, { reveal: pos }))
    return true
  }
}

/** Tous les titres du premier niveau repliés ou dépliés ; null s'il n'y a rien à faire. */
export function foldAll(fold: boolean): Command {
  return (state, dispatch) => {
    const tr = state.tr
    state.doc.forEach((node, pos, i) => {
      if (node.type === n.heading && !!node.attrs.folded !== fold && (!fold || foldable(state.doc, i))) tr.setNodeMarkup(pos, null, { ...node.attrs, folded: fold })
    })
    if (!tr.docChanged) return false
    if (dispatch) dispatch(keepSelectionVisible(displayTr(tr)))
    return true
  }
}

/** Choisit la variante (null : tout afficher). */
export function setVariant(name: string | null): Command {
  return (state, dispatch) => {
    const v = name ? activeVariant(state.doc.attrs.variants as Variant[], name) : null
    if (name && !v) return false
    const next = v?.name ?? null
    if ((state.doc.attrs.variant ?? null) === next) return true
    if (dispatch) dispatch(keepSelectionVisible(displayTr(state.tr.setDocAttribute('variant', next))))
    return true
  }
}

/** Remplace les variantes du document (Gérer les variantes) ; annulable. */
export function setVariants(list: Variant[], active: string | null): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const keep = active && list.some((v) => v.name === active) ? active : null
      dispatch(keepSelectionVisible(state.tr.setDocAttribute('variants', list).setDocAttribute('variant', keep)))
    }
    return true
  }
}

/** Les blocs étiquetables de la sélection : paragraphes, titres, éléments de liste (leur paragraphe) ; à défaut l'encadré. */
export function tagTargets(state: EditorState, box = false): { pos: number; node: PMNode }[] {
  const { from, to, $from } = state.selection
  if (box) {
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === n.callout) return [{ pos: $from.before(d), node: $from.node(d) }]
    return []
  }
  const out: { pos: number; node: PMNode }[] = []
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type === n.paragraph || node.type === n.heading) {
      out.push({ pos, node })
      return false
    }
    return !node.isTextblock
  })
  if (!out.length && $from.parent.isTextblock && ($from.parent.type === n.paragraph || $from.parent.type === n.heading)) out.push({ pos: $from.before(), node: $from.parent })
  return out
}

/** Ajoute (valeur ou true), change ou retire (null) des étiquettes sur des blocs. */
export function editTags(positions: number[], changes: Record<string, string | true | null>): Command {
  return (state, dispatch) => {
    const tr = state.tr
    for (const pos of positions) {
      const node = tr.doc.nodeAt(pos)
      if (!node || !('tags' in node.attrs)) continue
      const tags: Tags = { ...((node.attrs.tags as Tags | null) ?? {}) }
      for (const [k, v] of Object.entries(changes)) {
        // Même nom, autre casse : c'est la même étiquette.
        for (const old of Object.keys(tags)) if (old.toLocaleLowerCase() === k.toLocaleLowerCase()) delete tags[old]
        if (v !== null) tags[k] = v
      }
      tr.setNodeMarkup(pos, null, { ...node.attrs, tags: Object.keys(tags).length ? tags : null })
    }
    if (!tr.docChanged) return false
    if (dispatch) dispatch(keepSelectionVisible(tr))
    return true
  }
}

/** Valeur de tri d'un bloc : son texte, ou la valeur d'une étiquette (null si absente). */
export function sortValue(node: PMNode, by: string | null): string | null {
  if (!by) return node.textContent.trim()
  return tagValue(tagsOf(node), by)
}

/** Tri stable (les blocs de même valeur gardent leur ordre : c'est aussi « regrouper »). */
export function sortNodes(nodes: PMNode[], by: string | null, desc: boolean, lang?: string): PMNode[] {
  const coll = new Intl.Collator(lang || undefined, { numeric: true, sensitivity: 'base' })
  return nodes
    .map((node, i) => ({ node, i, v: sortValue(node, by) }))
    .sort((a, b) => {
      // Sans la valeur : à la fin, dans les deux sens.
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1
      return (desc ? -1 : 1) * compareValues(a.v, b.v, coll) || a.i - b.i
    })
    .map((x) => x.node)
}
