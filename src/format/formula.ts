// Formules de tableau ({{=SUM(ABOVE)}}) : comme les champs « = » des traitements de
// texte. Une formule lit les nombres des cellules (ABOVE, BELOW, LEFT, RIGHT, A1,
// A1:B3), calcule, et s'affiche selon un format de nombre (« 0,00 », « # ##0 € »).
// Module pur : l'éditeur, les exports et le .docx s'en servent.
//
//   Fonctions : SUM, AVERAGE, COUNT, MIN, MAX, PRODUCT, ROUND(x;n), ABS, INT,
//   MOD(a;b), SIGN, IF(c;a;b), AND, OR, NOT, TRUE, FALSE, DEFINED.
//   Opérateurs : + - * / ^ %, comparaisons = <> < <= > >= (1 ou 0).
//   Les arguments se séparent par « ; » ou « , ».

import type { Block, FieldInline, FolioDoc, Inline } from './types'

/** Une cellule pour le calcul : son texte, ou sa formule. */
export type FormulaCell = { text: string } | { expr: string; format: string }

/** Le tableau vu par les formules : grille [ligne][colonne] (les cellules fusionnées répétées). */
export interface FormulaGrid {
  cells: FormulaCell[][]
  /** Identité de chaque case (une cellule fusionnée a la même partout). */
  ids: number[][]
}

export const FORMULA_LIMITS = { expr: 200, depth: 40 }

export class FormulaError extends Error {}

/** La langue écrit-elle les décimales avec une virgule (« 2,5 ») ? */
export function decimalComma(lang: string): boolean {
  try {
    return new Intl.NumberFormat(lang || 'fr').formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ','
  } catch {
    return /^fr\b/i.test(lang)
  }
}

/** Un nombre lu dans le texte d'une cellule (« 1 234,56 € », « 12,5 % », « (8) ») ; null s'il n'y en a pas. */
export function parseCellNumber(text: string, lang = 'fr'): number | null {
  let s = text.replace(/[\s\u00a0\u202f']/g, '').replace(/[€$£¥%]|CHF|EUR|USD/gi, '')
  if (!s) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1)
  }
  if (/^[-−]/.test(s)) {
    neg = !neg
    s = s.slice(1)
  } else s = s.replace(/^\+/, '')
  if (!/^\d[\d.,]*$/.test(s) || /[.,]$/.test(s)) return null
  const commas = s.split(',').length - 1
  const dots = s.split('.').length - 1
  const localDecimal = decimalComma(lang) ? ',' : '.'
  let decimal = ''
  if (commas && dots) decimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.'
  else if (commas === 1 || dots === 1) {
    const sep = commas ? ',' : '.'
    // Le séparateur décimal de la langue ; l'autre, suivi de trois chiffres, groupe les milliers (« 1.234 » en français).
    decimal = sep === localDecimal || !/^\d{1,3}[.,]\d{3}$/.test(s) ? sep : ''
  }
  let clean = decimal ? s.split(decimal === ',' ? '.' : ',').join('') : s.replace(/[.,]/g, '')
  if (decimal) clean = clean.replace(decimal, '.')
  const n = Number(clean)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

// --- lecture de l'expression -------------------------------------------------------------

type Tok = { k: 'num'; v: number } | { k: 'id'; v: string } | { k: 'op'; v: string } | { k: 'ref'; v: string }

function tokenize(src: string, comma: boolean): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    // Décimales : le point toujours ; la virgule aussi dans une langue qui l'emploie (les arguments se séparent alors par « ; »).
    const num = (comma ? /^\d+(?:[.,]\d+)?/ : /^\d+(?:\.\d+)?/).exec(src.slice(i))
    if (num) {
      out.push({ k: 'num', v: Number(num[0].replace(',', '.')) })
      i += num[0].length
      continue
    }
    const ref = /^[A-Za-z]{1,2}\d{1,4}(?::[A-Za-z]{1,2}\d{1,4})?(?![A-Za-z(])/.exec(src.slice(i))
    if (ref) {
      out.push({ k: 'ref', v: ref[0].toUpperCase() })
      i += ref[0].length
      continue
    }
    const id = /^[A-Za-z_][A-Za-z_]*/.exec(src.slice(i))
    if (id) {
      out.push({ k: 'id', v: id[0].toUpperCase() })
      i += id[0].length
      continue
    }
    const op = /^(<=|>=|<>|[-+*/^%(),;=<>])/.exec(src.slice(i))
    if (op) {
      out.push({ k: 'op', v: op[0] })
      i += op[0].length
      continue
    }
    throw new FormulaError('syntax')
  }
  return out
}

/** Une valeur : un nombre, ou une liste de nombres (une plage). */
type Val = number | number[]

const scalar = (v: Val): number => {
  if (typeof v === 'number') return v
  if (v.length === 1) return v[0]
  throw new FormulaError('syntax')
}
const flat = (args: Val[]): number[] => args.flatMap((a) => (typeof a === 'number' ? [a] : a))

const FUNCTIONS: Record<string, (args: Val[]) => number> = {
  SUM: (a) => flat(a).reduce((x, y) => x + y, 0),
  AVERAGE: (a) => {
    const l = flat(a)
    if (!l.length) throw new FormulaError('divide')
    return l.reduce((x, y) => x + y, 0) / l.length
  },
  COUNT: (a) => flat(a).length,
  MIN: (a) => (flat(a).length ? Math.min(...flat(a)) : 0),
  MAX: (a) => (flat(a).length ? Math.max(...flat(a)) : 0),
  PRODUCT: (a) => flat(a).reduce((x, y) => x * y, 1),
  ROUND: (a) => {
    const n = a.length > 1 ? Math.trunc(scalar(a[1])) : 0
    const f = 10 ** n
    return Math.round(scalar(a[0]) * f + Number.EPSILON * Math.sign(scalar(a[0]))) / f
  },
  ABS: (a) => Math.abs(scalar(a[0])),
  INT: (a) => Math.floor(scalar(a[0])),
  MOD: (a) => {
    const d = scalar(a[1])
    if (d === 0) throw new FormulaError('divide')
    return scalar(a[0]) % d
  },
  SIGN: (a) => Math.sign(scalar(a[0])),
  IF: (a) => (scalar(a[0]) !== 0 ? scalar(a[1]) : scalar(a[2] ?? 0)),
  AND: (a) => (flat(a).every((x) => x !== 0) ? 1 : 0),
  OR: (a) => (flat(a).some((x) => x !== 0) ? 1 : 0),
  NOT: (a) => (scalar(a[0]) === 0 ? 1 : 0),
  TRUE: () => 1,
  FALSE: () => 0,
}

/** Synonymes français : SOMME, MOYENNE, NB, PRODUIT, ARRONDI, SI, ET, OU… et les plages AU-DESSUS… */
const ALIASES: Record<string, string> = {
  SOMME: 'SUM',
  MOYENNE: 'AVERAGE',
  NB: 'COUNT',
  PRODUIT: 'PRODUCT',
  ARRONDI: 'ROUND',
  ENT: 'INT',
  SIGNE: 'SIGN',
  SI: 'IF',
  ET: 'AND',
  OU: 'OR',
  NON: 'NOT',
  VRAI: 'TRUE',
  FAUX: 'FALSE',
  DESSUS: 'ABOVE',
  DESSOUS: 'BELOW',
  GAUCHE: 'LEFT',
  DROITE: 'RIGHT',
}

const colOf = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

export interface FormulaHere {
  grid: FormulaGrid | null
  row: number
  col: number
  /** Langue du document : virgule décimale, nombres des cellules. */
  lang?: string
}

/** Calcule une formule ; lève FormulaError (« syntax », « divide », « ref », « loop »). */
export function evaluate(expr: string, here: FormulaHere, depth = 0): number {
  if (depth > FORMULA_LIMITS.depth) throw new FormulaError('loop')
  const lang = here.lang ?? 'fr'
  const toks = tokenize(expr.replace(/^\s*=/, ''), decimalComma(lang))
  if (!toks.length) throw new FormulaError('syntax')
  let i = 0
  const peek = () => toks[i]
  const isOp = (v: string) => peek()?.k === 'op' && peek()!.v === v
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError('syntax')
    i++
  }

  const valueOf = (r: number, c: number): number | null => {
    const g = here.grid
    if (!g || r < 0 || c < 0 || r >= g.cells.length || c >= (g.cells[r]?.length ?? 0)) throw new FormulaError('ref')
    const cell = g.cells[r][c]
    if ('expr' in cell) {
      if (r === here.row && c === here.col) throw new FormulaError('loop')
      return evaluate(cell.expr, { grid: g, row: r, col: c, lang }, depth + 1)
    }
    return parseCellNumber(cell.text, lang)
  }
  /** Les nombres d'une plage (une cellule fusionnée comptée une fois, la cellule courante jamais). */
  const range = (cells: [number, number][]): number[] => {
    const g = here.grid
    const seen = new Set<number>()
    const out: number[] = []
    const self = g?.ids[here.row]?.[here.col]
    for (const [r, c] of cells) {
      const id = g?.ids[r]?.[c]
      if (id === undefined || id === self || seen.has(id)) continue
      seen.add(id)
      const v = valueOf(r, c)
      if (v !== null) out.push(v)
    }
    return out
  }
  const direction = (d: string): number[] => {
    const g = here.grid
    if (!g) throw new FormulaError('ref')
    const cells: [number, number][] = []
    if (d === 'ABOVE') for (let r = here.row - 1; r >= 0; r--) cells.push([r, here.col])
    if (d === 'BELOW') for (let r = here.row + 1; r < g.cells.length; r++) cells.push([r, here.col])
    if (d === 'LEFT') for (let c = here.col - 1; c >= 0; c--) cells.push([here.row, c])
    if (d === 'RIGHT') for (let c = here.col + 1; c < (g.cells[here.row]?.length ?? 0); c++) cells.push([here.row, c])
    return range(cells)
  }

  const primary = (): Val => {
    const t = peek()
    if (!t) throw new FormulaError('syntax')
    if (t.k === 'num') {
      i++
      return t.v
    }
    if (t.k === 'ref') {
      i++
      const m = /^([A-Z]{1,2})(\d+)(?::([A-Z]{1,2})(\d+))?$/.exec(t.v)!
      const r1 = Number(m[2]) - 1
      const c1 = colOf(m[1])
      if (!m[3]) {
        const v = valueOf(r1, c1)
        return v ?? 0
      }
      const r2 = Number(m[4]) - 1
      const c2 = colOf(m[3])
      const cells: [number, number][] = []
      for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) cells.push([r, c])
      for (const [r, c] of cells) if (!here.grid || r >= here.grid.cells.length || c >= (here.grid.cells[r]?.length ?? 0)) throw new FormulaError('ref')
      return range(cells)
    }
    if (t.k === 'id') {
      i++
      const name = ALIASES[t.v] ?? t.v
      if (['ABOVE', 'BELOW', 'LEFT', 'RIGHT'].includes(name)) return direction(name)
      const fn = FUNCTIONS[name]
      if (!fn) throw new FormulaError('syntax')
      const args: Val[] = []
      if (isOp('(')) {
        i++
        if (!isOp(')')) {
          args.push(compare())
          while (isOp(';') || isOp(',')) {
            i++
            args.push(compare())
          }
        }
        expect(')')
      } else if (name !== 'TRUE' && name !== 'FALSE') throw new FormulaError('syntax')
      return fn(args)
    }
    if (isOp('(')) {
      i++
      const v = compare()
      expect(')')
      return v
    }
    if (isOp('-')) {
      i++
      return -scalar(power())
    }
    if (isOp('+')) {
      i++
      return scalar(power())
    }
    throw new FormulaError('syntax')
  }
  const postfix = (): Val => {
    let v = primary()
    while (isOp('%')) {
      i++
      v = scalar(v) / 100
    }
    return v
  }
  const power = (): Val => {
    const base = postfix()
    if (isOp('^')) {
      i++
      return scalar(base) ** scalar(power())
    }
    return base
  }
  const product = (): Val => {
    let v = power()
    while (isOp('*') || isOp('/')) {
      const op = toks[i++].v
      const rhs = scalar(power())
      if (op === '/' && rhs === 0) throw new FormulaError('divide')
      v = op === '*' ? scalar(v) * rhs : scalar(v) / rhs
    }
    return v
  }
  const sum = (): Val => {
    let v = product()
    while (isOp('+') || isOp('-')) {
      const op = toks[i++].v
      const rhs = scalar(product())
      v = op === '+' ? scalar(v) + rhs : scalar(v) - rhs
    }
    return v
  }
  function compare(): Val {
    const v = sum()
    for (const op of ['<=', '>=', '<>', '=', '<', '>']) {
      if (isOp(op)) {
        i++
        const a = scalar(v)
        const b = scalar(sum())
        return Number({ '<=': a <= b, '>=': a >= b, '<>': a !== b, '=': a === b, '<': a < b, '>': a > b }[op])
      }
    }
    return v
  }
  const result = scalar(compare())
  if (i < toks.length) throw new FormulaError('syntax')
  if (!Number.isFinite(result)) throw new FormulaError('divide')
  return result
}

// --- format du nombre ----------------------------------------------------------------------

/**
 * Format d'affichage, à la façon des formats de nombre : « 0 », « 0,00 », « # ##0,00 »,
 * « 0 % », « # ##0,00 € ». Le séparateur décimal est le dernier « . » ou « , » suivi de
 * zéros ; un espace, un point ou une virgule entre des « # » et des « 0 » groupe les milliers.
 * Le texte autour (« € », « % », « h ») est gardé. Vide : jusqu'à six décimales, sans groupes.
 */
export function formatNumber(n: number, format: string, locale: string): string {
  const f = format.trim()
  const fmt = (o: Intl.NumberFormatOptions) => {
    try {
      return new Intl.NumberFormat(locale || 'fr', o).format(n)
    } catch {
      return new Intl.NumberFormat('en', o).format(n)
    }
  }
  if (!f) return fmt({ maximumFractionDigits: 6, useGrouping: false })
  const m = /[#0][#0\s.,  ]*[#0]|[#0]/.exec(f)
  if (!m) return fmt({ maximumFractionDigits: 6, useGrouping: false })
  const pic = m[0]
  const dec = /[.,]([0#]+)$/.exec(pic)
  const decimals = dec ? dec[1].length : 0
  const minDecimals = dec ? (dec[1].match(/0/g) ?? []).length : 0
  const intPart = dec ? pic.slice(0, dec.index) : pic
  const grouping = /[#0][\s.,  ][#0]/.test(intPart)
  const body = fmt({ minimumFractionDigits: minDecimals, maximumFractionDigits: decimals, useGrouping: grouping })
  return f.slice(0, m.index) + body + f.slice(m.index + pic.length)
}

/** Le texte affiché d'une formule (ou son message d'erreur, en clair). */
export function formulaText(expr: string, format: string, here: FormulaHere, locale: string, errors: Record<string, string>): string {
  try {
    return formatNumber(evaluate(expr, here), format, locale)
  } catch (e) {
    const code = e instanceof FormulaError ? e.message : 'syntax'
    return errors[code] ?? errors.syntax ?? '!'
  }
}

/** Messages d'erreur des formules, selon la langue (comme ceux des traitements de texte). */
export const FORMULA_ERRORS: Record<'fr' | 'en', Record<string, string>> = {
  fr: { syntax: '!Erreur de syntaxe', divide: '!Division par zéro', ref: '!Référence de cellule incorrecte', loop: '!Référence circulaire' },
  en: { syntax: '!Syntax Error', divide: '!Zero Divide', ref: '!Invalid Cell Reference', loop: '!Circular Reference' },
}
export const formulaErrors = (lang: string) => (/^fr\b/i.test(lang) ? FORMULA_ERRORS.fr : FORMULA_ERRORS.en)

// --- dans un document du format ----------------------------------------------------------------

const isFormula = (x: Inline): x is FieldInline => !('text' in x && typeof (x as { text?: unknown }).text === 'string') && (x as FieldInline).type === 'field' && (x as FieldInline).name === 'formula'

function blockText(blocks: Block[]): string {
  return blocks
    .map((b) => (b.type === 'paragraph' || b.type === 'heading' ? b.content.map((x) => ('text' in x && typeof x.text === 'string' ? x.text : '')).join('') : ''))
    .join(' ')
}

function cellFormula(blocks: Block[]): FieldInline | null {
  for (const b of blocks) if (b.type === 'paragraph' || b.type === 'heading') for (const x of b.content) if (isFormula(x)) return x
  return null
}

/** La grille d'un tableau du format (cellules fusionnées comprises), et la place [ligne, colonne] de chaque cellule. */
export function gridOfTable(rows: { blocks: Block[]; colspan: number; rowspan: number }[][]): FormulaGrid & { at: [number, number][][] } {
  const cells: FormulaCell[][] = []
  const ids: number[][] = []
  const at: [number, number][][] = []
  let id = 0
  rows.forEach((row, r) => {
    cells[r] ??= []
    ids[r] ??= []
    at[r] = []
    let c = 0
    for (const cell of row) {
      while (ids[r][c] !== undefined) c++
      at[r].push([r, c])
      const f = cellFormula(cell.blocks)
      const value: FormulaCell = f ? { expr: f.expr ?? '', format: f.format } : { text: blockText(cell.blocks) }
      for (let dr = 0; dr < Math.max(1, cell.rowspan); dr++) {
        cells[r + dr] ??= []
        ids[r + dr] ??= []
        for (let dc = 0; dc < Math.max(1, cell.colspan); dc++) {
          cells[r + dr][c + dc] = value
          ids[r + dr][c + dc] = id
        }
      }
      id++
      c += Math.max(1, cell.colspan)
    }
  })
  return { cells, ids, at }
}

/**
 * Le document avec le résultat de chaque formule (`result`), pour les exports.
 * Une copie si le document en a ; sinon le même objet.
 */
export function computeFormulas(doc: FolioDoc): FolioDoc {
  const docs = doc.documents?.map(computeFormulas)
  const changedDocs = !!docs && docs.some((d, i) => d !== doc.documents![i])
  if (!JSON.stringify(doc.blocks).includes('"formula"') && !changedDocs) return doc
  const lang = doc.meta.lang || 'fr'
  const errors = formulaErrors(lang)
  const out: FolioDoc = { ...JSON.parse(JSON.stringify({ ...doc, documents: undefined })), ...(docs ? { documents: docs } : {}) }
  const fill = (content: Inline[], here: FormulaHere) => {
    for (const x of content) if (isFormula(x)) x.result = formulaText(x.expr ?? '', x.format, here, lang, errors)
  }
  const inBlocks = (blocks: Block[], here: FormulaHere) => {
    for (const b of blocks) {
      if (b.type === 'paragraph' || b.type === 'heading') fill(b.content, here)
      else if (b.type === 'list') for (const it of b.items) fill(it.content, here)
      else if (b.type === 'table') {
        const grid = gridOfTable(b.rows)
        b.rows.forEach((row, r) => row.forEach((cell, i) => inBlocks(cell.blocks, { grid, row: grid.at[r][i][0], col: grid.at[r][i][1], lang })))
      } else if (b.type === 'quote' || b.type === 'callout' || b.type === 'columns') inBlocks(b.blocks, here)
    }
  }
  inBlocks(out.blocks, { grid: null, row: 0, col: 0, lang })
  return out
}
