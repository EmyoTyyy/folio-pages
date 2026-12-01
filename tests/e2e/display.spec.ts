// Documents personnalisables (0.20) : titres repliés, blocs repliables et à révéler,
// étiquettes, variantes en un clic (lecture comprise), tri par étiquette, et
// l'impression et les exports qui suivent l'affichage.

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'
import { blocks, caretAfter, docJson, editor, makeFile, mod, openEditor, rb, status, tab, watchErrors } from './helpers'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('folio-pages:settings')) localStorage.setItem('folio-pages:settings', JSON.stringify({ ribbonAutoHide: false }))
    delete (window as any).showSaveFilePicker
  })
})

const DOC = (blocks: unknown[], more: Record<string, unknown> = {}) => ({ format: 'folio/doc', version: 1, meta: { title: 'Variantes', lang: 'fr' }, blocks, ...more })
const pop = (page: Page) => page.locator('[data-popover]')
const LONG = Array.from({ length: 40 }, (_, i) => `Paragraphe ${i + 1} de la partie, assez long pour remplir la page petit à petit sans rien de particulier.`)
const pages = (page: Page) => page.locator('.fp-sheet').count()

async function exportDocxXml(page: Page): Promise<string> {
  await page.locator('[data-menu="file"]').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-menu-popup="file"] [data-item="export-docx"]').click()])
  return strFromU8(unzipSync(new Uint8Array(readFileSync((await download.path())!)))['word/document.xml'])
}

test('titre replié : la flèche dans la marge, la partie disparaît (pages comprises), hors de l’historique', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'plier.html', DOC([{ type: 'heading', text: 'Partie A' }, ...LONG, { type: 'heading', text: 'Partie B' }, 'Fin.'])).url)
  await expect.poll(() => pages(page)).toBeGreaterThan(1)
  const before = await pages(page)
  await caretAfter(page, 'Fin.')
  await page.keyboard.type(' Ajout')
  const head = editor(page).locator('h1', { hasText: 'Partie A' })
  await head.hover()
  const arrow = head.locator('.fp-fold-toggle')
  await expect(arrow).toBeVisible()
  await arrow.click()
  await expect(editor(page).getByText('Paragraphe 1 de la partie')).toBeHidden()
  await expect(editor(page).locator('h1', { hasText: 'Partie B' })).toBeVisible()
  await expect.poll(() => pages(page)).toBeLessThan(before)
  expect((await blocks(page))[0]).toMatchObject({ type: 'heading', folded: true })
  // Ctrl+Z annule la frappe, pas le repli.
  await editor(page).locator('p', { hasText: 'Fin.' }).click()
  await page.keyboard.press(`${mod}+z`)
  await expect(editor(page).locator('p', { hasText: 'Fin.' })).not.toContainText('Ajout')
  expect((await blocks(page))[0].folded).toBe(true)
  // Déplier, puis Affichage → Variante → Replier tous les titres / Tout déplier.
  await head.locator('.fp-fold-toggle').click()
  await expect(editor(page).getByText('Paragraphe 1 de la partie')).toBeVisible()
  await tab(page, 'view')
  await rb(page, 'variant')
  await pop(page).locator('[data-fold-all="fold"]').click()
  await expect(editor(page).getByText('Paragraphe 1 de la partie')).toBeHidden()
  await expect(editor(page).getByText('Fin.')).toBeHidden()
  await rb(page, 'variant')
  await pop(page).locator('[data-fold-all="unfold"]').click()
  await expect(editor(page).getByText('Fin.')).toBeVisible()
  errors.check()
})

test('bloc repliable et bloc à révéler : insertion, ouvrir/fermer, cache pour la séance, impression en blanc', async ({ page }, info) => {
  const errors = watchErrors(page)
  const f = makeFile(info, 'blocs.html', DOC(['Avant.', 'Après.']))
  await openEditor(page, f.url)
  await caretAfter(page, 'Avant.')
  await tab(page, 'insert')
  await rb(page, 'callout-menu')
  await pop(page).locator('[data-callout-insert="fold"]').click()
  const box = editor(page).locator('aside.fp-callout[data-fold]')
  await expect(box.locator('.fp-callout__title')).toHaveText('Détails')
  await page.keyboard.type('Texte replié.')
  await expect.poll(async () => (await blocks(page))[1]).toMatchObject({ type: 'callout', title: 'Détails', fold: 'open' })
  await box.locator('.fp-callout__fold').click()
  await expect(box).toHaveAttribute('data-fold', 'closed')
  await expect(box.getByText('Texte replié.')).toBeHidden()
  expect((await blocks(page))[1].fold).toBe('closed')
  await box.locator('.fp-callout__fold').click()
  await expect(box.getByText('Texte replié.')).toBeVisible()
  // Bloc à révéler, après « Après. »
  await caretAfter(page, 'Après.')
  await rb(page, 'callout-menu')
  await pop(page).locator('[data-callout-insert="reveal"]').click()
  const rv = editor(page).locator('aside.fp-callout[data-reveal]')
  await expect(rv.locator('.fp-callout__title')).toHaveText('Réponse')
  await rv.locator('.fp-callout__mask').click()
  await expect(rv).toHaveClass(/fp-revealed/)
  await rv.locator('.fp-callout__body p').click()
  await page.keyboard.type('42')
  await expect.poll(async () => JSON.stringify((await blocks(page)).at(-1))).toContain('42')
  expect((await blocks(page)).at(-1)).toMatchObject({ type: 'callout', reveal: true })
  await rv.locator('.fp-callout__reveal').click()
  await expect(rv).not.toHaveClass(/fp-revealed/)
  await expect(rv.locator('.fp-callout__body')).toHaveCSS('visibility', 'hidden')
  // Impression : la place reste, en blanc ; les boutons disparaissent.
  await page.emulateMedia({ media: 'print' })
  await expect(rv.locator('.fp-callout__mask')).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
  await expect(rv.locator('.fp-callout__reveal')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  // Le menu de l'icône : plus repliable (le contenu reste).
  await box.locator('.fp-callout__icon').click()
  await pop(page).locator('[data-callout-action="fold"]').click()
  await expect(box).toHaveCount(0)
  expect((await blocks(page))[1]).not.toHaveProperty('fold')
  errors.check()
})

test('bloc repliable : un clic sur le titre l’ouvre ou le ferme, un double-clic le renomme ; un long titre se lit en entier', async ({ page }, info) => {
  const errors = watchErrors(page)
  const long = 'Igor Stravinsky, Le Sacre du printemps : une chronologie détaillée de la création, des répétitions à la première, et de sa réception légendaire dans l’ordre du temps'
  await openEditor(page, makeFile(info, 'titre.html', DOC([{ type: 'callout', title: long, fold: 'open', text: 'Contenu du bloc.' }, 'Après.'])).url)
  const box = editor(page).locator('aside.fp-callout')
  const title = box.locator('.fp-callout__title')
  // Un clic : fermé, sans renommage ; un autre : ouvert.
  await title.click()
  await expect(box).toHaveAttribute('data-fold', 'closed')
  await expect(box.locator('.fp-callout__rename')).toHaveCount(0)
  await expect(box.getByText('Contenu du bloc.')).toBeHidden()
  await title.click()
  await expect(box).toHaveAttribute('data-fold', 'open')
  // Double-clic : renommer, l'état ne change pas ; le champ fait plusieurs lignes, le titre entier y tient.
  await title.dblclick()
  const field = box.locator('.fp-callout__rename')
  await expect(field).toBeFocused()
  await expect(box).toHaveAttribute('data-fold', 'open')
  const size = await field.evaluate((el: HTMLTextAreaElement) => ({ h: el.clientHeight, sh: el.scrollHeight, w: el.clientWidth, sw: el.scrollWidth, line: parseFloat(getComputedStyle(el).lineHeight) }))
  expect(size.h).toBeGreaterThan(size.line * 1.5)
  expect(size.sh).toBeLessThanOrEqual(size.h + 1)
  expect(size.sw).toBeLessThanOrEqual(size.w + 1)
  await field.fill('Le Sacre du printemps')
  await field.press('Enter')
  await expect(title).toHaveText('Le Sacre du printemps')
  expect((await blocks(page))[0]).toMatchObject({ title: 'Le Sacre du printemps', fold: 'open' })
  // Le menu de l'icône → Renommer : sans ouvrir ni fermer.
  await box.locator('.fp-callout__icon').click()
  await pop(page).locator('[data-callout-action="rename"]').click()
  await expect(field).toBeFocused()
  await field.press('Escape')
  await expect(box).toHaveAttribute('data-fold', 'open')
  await expect(title).toHaveText('Le Sacre du printemps')
  errors.check()
})

test('étiquettes, variantes en un clic (barre d’état), table des matières et export qui suivent', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(
    page,
    makeFile(info, 'cours.html', DOC([{ type: 'toc', title: 'Sommaire' }, { type: 'heading', text: 'Exercice' }, 'Combien font 6 × 7 ?', { type: 'heading', level: 2, text: 'Corrigé détaillé' }, 'La réponse est 42.', 'Fin du cours.'])).url,
  )
  // Clic droit → Étiquettes… sur deux paragraphes du corrigé.
  await editor(page).locator('h2', { hasText: 'Corrigé détaillé' }).click({ button: 'right' })
  await page.locator('[data-ctx="tags"], .fp-ctx [data-id="tags"], [data-item="tags"]').first().click()
  let dlg = page.locator('[data-dialog="tags"]')
  await dlg.locator('[data-field="tag-name"]').fill('corrigé')
  await dlg.locator('[data-action="ok"]').click()
  await editor(page).getByText('La réponse est 42.').click({ button: 'right' })
  await page.locator('[data-ctx="tags"], .fp-ctx [data-id="tags"], [data-item="tags"]').first().click()
  dlg = page.locator('[data-dialog="tags"]')
  await dlg.locator('[data-field="tag-name"]').fill('corrigé')
  await dlg.locator('[data-action="add-tag"]').click()
  await dlg.locator('[data-field="tag-name"]').nth(1).fill('points')
  await dlg.locator('[data-field="tag-value"]').nth(1).fill('2')
  await dlg.locator('[data-action="ok"]').click()
  await expect(editor(page).locator('p', { hasText: 'La réponse' }).locator('.fp-tagchip')).toHaveText('corrigé · points : 2')
  const b = await blocks(page)
  expect(b[3]).toMatchObject({ type: 'heading', tags: { corrigé: true } })
  expect(b[4]).toMatchObject({ tags: { corrigé: true, points: '2' } })
  // Gérer les variantes : « Élève » cache le corrigé.
  await expect(page.locator('#fp-variant')).toBeHidden()
  await tab(page, 'view')
  await rb(page, 'variant')
  await pop(page).locator('[data-variant-action="manage"]').click()
  const vd = page.locator('[data-dialog="variants"]')
  await vd.locator('[data-field="variant-name"]').fill('Élève')
  await vd.locator('input[type=checkbox][value="corrigé"]').check()
  await vd.locator('[data-action="add-variant"]').click()
  await vd.locator('[data-field="variant-name"]').nth(1).fill('Prof')
  await vd.locator('[data-action="ok"]').click()
  expect((await docJson(page)).variants).toEqual([{ name: 'Élève', hide: ['corrigé'] }, { name: 'Prof', hide: [] }])
  // Un clic dans la barre d'état.
  const chip = page.locator('#fp-variant')
  await expect(chip).toHaveText('Variante : Tout afficher')
  await chip.click()
  await pop(page).locator('[data-variant="Élève"]').click()
  await expect(chip).toHaveText('Variante : Élève')
  await expect(editor(page).getByText('La réponse est 42.')).toBeHidden()
  await expect(editor(page).locator('h2', { hasText: 'Corrigé' })).toBeHidden()
  await expect(editor(page).locator('.fp-toc')).not.toContainText('Corrigé')
  await expect(editor(page).getByText('Fin du cours.')).toBeVisible()
  expect((await docJson(page)).variant).toBe('Élève')
  // Impression : caché aussi.
  await page.emulateMedia({ media: 'print' })
  await expect(editor(page).getByText('La réponse est 42.')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  // Export .docx : comme affiché.
  const xml = await exportDocxXml(page)
  expect(xml).toContain('Combien font')
  expect(xml).not.toContain('La réponse est 42')
  // Retour à tout afficher.
  await chip.click()
  await pop(page).locator('[data-variant="Prof"]').click()
  await expect(editor(page).getByText('La réponse est 42.')).toBeVisible()
  errors.check()
})

test('trier par étiquette : nombres, sans étiquette à la fin ; Ctrl+Z', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(
    page,
    makeFile(info, 'tri.html', DOC([{ type: 'list', items: [{ text: 'Tâche C', tags: { priorité: 3 } }, { text: 'Tâche sans priorité' }, { text: 'Tâche A', tags: { priorité: 1 } }, { text: 'Tâche B', tags: { priorité: 10 } }] }])).url,
  )
  await editor(page).getByText('Tâche C').click()
  await tab(page, 'home')
  await rb(page, 'sort')
  await pop(page).locator('[data-sort="tag"]').click()
  const dlg = page.locator('[data-dialog="sort"]')
  await dlg.locator('[data-field="sort-by"]').selectOption('priorité')
  await dlg.locator('[data-action="ok"]').click()
  const order = async () => ((await blocks(page))[0].items as any[]).map((it) => it.content[0].text)
  await expect.poll(order).toEqual(['Tâche A', 'Tâche C', 'Tâche B', 'Tâche sans priorité'])
  await page.keyboard.press(`${mod}+z`)
  await expect.poll(order).toEqual(['Tâche C', 'Tâche sans priorité', 'Tâche A', 'Tâche B'])
  errors.check()
})

test('copie en lecture seule : le lecteur change de variante, replie et révèle, sans modification à enregistrer', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(
    page,
    makeFile(
      info,
      'lecture.html',
      DOC(
        [
          { type: 'heading', text: 'Chapitre' },
          'Texte du chapitre.',
          { type: 'paragraph', text: 'Note pour les profs.', tags: { prof: true } },
          { type: 'callout', title: 'Indice', reveal: true, text: 'Pensez aux tables.' },
          { type: 'callout', title: 'Pour aller plus loin', fold: 'closed', text: 'Lecture conseillée.' },
        ],
        { readOnly: true, variants: [{ name: 'Élève', hide: ['prof'] }, { name: 'Prof', hide: [] }], variant: 'Élève' },
      ),
    ).url,
  )
  await expect(page.locator('#fp-readbar')).toBeVisible()
  await expect(editor(page).getByText('Note pour les profs.')).toBeHidden()
  await page.locator('#fp-variant').click()
  await expect(pop(page).locator('[data-variant-action="manage"]')).toHaveCount(0)
  await pop(page).locator('[data-variant="Prof"]').click()
  await expect(editor(page).getByText('Note pour les profs.')).toBeVisible()
  // Le titre d'un bloc fermé l'ouvre ; le cache d'un bloc à révéler aussi.
  await editor(page).getByText('Pour aller plus loin').click()
  await expect(editor(page).getByText('Lecture conseillée.')).toBeVisible()
  await editor(page).locator('.fp-callout[data-reveal] .fp-callout__mask').click()
  await expect(editor(page).getByText('Pensez aux tables.')).toBeVisible()
  await editor(page).locator('h1 .fp-fold-toggle').click({ force: true })
  await expect(editor(page).getByText('Texte du chapitre.')).toBeHidden()
  // Rien à enregistrer : le document reste tel qu'il a été ouvert (aucun « Modifications non enregistrées »).
  await expect(status(page)).toHaveAttribute('data-state', 'pristine')
  errors.check()
})
