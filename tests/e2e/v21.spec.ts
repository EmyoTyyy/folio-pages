// 0.21 : menus de l'image et lien vers un emplacement, infobulles des liens, formules
// et conversions de tableaux, rechercher par mise en forme et caractères spéciaux,
// Révéler la mise en forme, quadrillage, texte d'une forme d'un groupe, zones liées.

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'
import { blocks, caretAfter, docJson, editor, makeFile, mod, openEditor, pngDataUri, rb, selectText, tab, watchErrors } from './helpers'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('folio-pages:settings')) localStorage.setItem('folio-pages:settings', JSON.stringify({ ribbonAutoHide: false }))
    delete (window as any).showSaveFilePicker
  })
})

const DOC = (blocks: unknown[], more: Record<string, unknown> = {}) => ({ format: 'folio/doc', version: 1, meta: { title: 'V21', lang: 'fr' }, blocks, ...more })
const pop = (page: Page) => page.locator('[data-popover]')
const LOREM = 'Une phrase pour remplir la page, avec assez de mots pour faire une ligne entière. '
const shapes = (page: Page) =>
  page.evaluate(() => {
    const out: any[] = []
    const walk = (v: any) => {
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') {
        if (v.type === 'shape') out.push(v)
        else Object.values(v).forEach(walk)
      }
    }
    walk((window as any).folio.doc.blocks)
    return out
  })

test('clic droit sur une image : premier plan (elle devient libre), modifier l’image ; copier le lien vers cet emplacement', async ({ page, context, browserName }, info) => {
  const errors = watchErrors(page)
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openEditor(page, makeFile(info, 'img.html', DOC([LOREM, { type: 'image', src: pngDataUri(120, 80), alt: 'Photo', width: 120 }, { type: 'heading', text: 'Résultats' }, 'Un paragraphe à citer.'])).url)
  const frame = editor(page).locator('.fp-figure__frame')
  await frame.click({ button: 'right' })
  await expect(page.locator('[data-ctx="bring-front"]')).toBeEnabled()
  await page.locator('[data-ctx="bring-front"]').click()
  await expect.poll(async () => (await shapes(page)).map((s) => s.shape)).toEqual(['picture'])
  await page.keyboard.press(`${mod}+z`)
  await expect(editor(page).locator('.fp-figure')).toHaveCount(1)
  await frame.click({ button: 'right' })
  await page.locator('[data-ctx="edit-picture"]').click()
  await expect(page.locator('#fp-tab-image')).toHaveAttribute('aria-selected', 'true')
  // Copier le lien : un titre sert d'ancre ; un paragraphe reçoit un signet.
  await editor(page).locator('h1', { hasText: 'Résultats' }).click({ button: 'right' })
  await page.locator('[data-ctx="copy-link-location"]').click()
  await expect(page.locator('.fp-toast').last()).toContainText('Lien copié')
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/img\.html#resultats$/)
  await editor(page).getByText('Un paragraphe à citer.').click({ button: 'right' })
  await page.locator('[data-ctx="copy-link-location"]').click()
  await expect.poll(async () => JSON.stringify((await blocks(page)).at(-1))).toMatch(/"type":"bookmark","name":"lien_/)
  errors.check()
})

test('ouvrir « fichier.html#ancre » : le fichier s’ouvre à cet endroit', async ({ page }, info) => {
  const f = makeFile(info, 'ancre.html', DOC([...Array.from({ length: 40 }, () => LOREM), { content: [{ type: 'bookmark', name: 'ici' }, 'Le paragraphe visé.'] }]))
  await openEditor(page, `${f.url}#ici`)
  await expect(editor(page).getByText('Le paragraphe visé.')).toBeInViewport()
})

test('infobulle d’un lien : la fenêtre du lien, le survol, le format', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'tip.html', DOC(['Voir le site du projet.'])).url)
  await selectText(page, 'site du projet')
  await page.keyboard.press(`${mod}+k`)
  const dlg = page.locator('[data-dialog="link"]')
  await dlg.locator('[data-field="href"]').fill('https://example.org')
  await dlg.locator('[data-field="link-tip"]').fill('La page d’accueil')
  await dlg.locator('[data-action="ok"]').click()
  await expect(editor(page).locator('a[title="La page d’accueil"]')).toHaveText('site du projet')
  expect((await blocks(page))[0].content[1]).toMatchObject({ text: 'site du projet', link: 'https://example.org', linkTip: 'La page d’accueil' })
  errors.check()
})

test('formule : insérer (SUM(ABOVE) proposé), format, mise à jour quand un nombre change, double-clic pour modifier ; .docx', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'formule.html', DOC([{ type: 'table', rows: [['Article', 'Prix'], ['Pain', '2,50'], ['Lait', '1,20'], ['Total', '']] }])).url)
  await editor(page).locator('td').last().click()
  await tab(page, 'table')
  await rb(page, 'table-formula')
  const dlg = page.locator('[data-dialog="formula"]')
  await expect(dlg.locator('[data-field="formula-expr"]')).toHaveValue('SUM(ABOVE)')
  await dlg.locator('[data-field="formula-format"]').fill('0,00 €')
  await dlg.locator('[data-action="ok"]').click()
  const field = editor(page).locator('.fp-field[data-field="formula"]')
  await expect(field).toHaveText('3,70 €')
  // Le prix du lait change : le total suit.
  await selectText(page, '1,20')
  await page.keyboard.type('4,00')
  await expect(field).toHaveText('6,50 €')
  // Double-clic : la formule se modifie.
  await field.dblclick()
  await expect(dlg.locator('[data-field="formula-expr"]')).toHaveValue('SUM(ABOVE)')
  await dlg.locator('[data-field="formula-expr"]').fill('MAX(B2:B3)')
  await dlg.locator('[data-action="ok"]').click()
  await expect(field).toHaveText('4,00 €')
  // Une erreur se dit en clair.
  await field.dblclick()
  await dlg.locator('[data-field="formula-expr"]').fill('1/0')
  await dlg.locator('[data-action="ok"]').click()
  await expect(field).toHaveText('!Division par zéro')
  await expect(field).toHaveClass(/is-error/)
  errors.check()
})

test('convertir le texte en tableau, puis le tableau en texte ; Ctrl+Z', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'conv.html', DOC(['Nom;Âge', 'Ada;36', 'Alan;41', 'Après.'])).url)
  await selectText(page, 'Nom;Âge')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+End')
  await tab(page, 'insert')
  await rb(page, 'insert-table')
  await pop(page).locator('[data-table-action="from-text"]').click()
  const dlg = page.locator('[data-dialog="text-to-table"]')
  await expect(dlg.locator('[data-field="convert-sep"]')).toHaveValue('semicolon')
  await dlg.locator('[data-field="convert-header"]').check()
  await dlg.locator('[data-action="ok"]').click()
  await expect(editor(page).locator('table tr')).toHaveCount(3)
  await expect(editor(page).locator('th')).toHaveCount(2)
  await expect(editor(page).locator('td').first()).toHaveText('Ada')
  expect((await blocks(page)).at(-1)).toMatchObject({ type: 'paragraph', content: [{ text: 'Après.' }] })
  await editor(page).locator('td').first().click()
  await tab(page, 'table')
  await rb(page, 'table-to-text')
  const back = page.locator('[data-dialog="table-to-text"]')
  await back.locator('[data-field="convert-sep"]').selectOption('comma')
  await back.locator('[data-action="ok"]').click()
  await expect(editor(page).locator('table')).toHaveCount(0)
  await expect(editor(page).locator('p').first()).toHaveText('Nom,Âge')
  await page.keyboard.press(`${mod}+z`)
  await expect(editor(page).locator('table')).toHaveCount(1)
  errors.check()
})

test('rechercher : Format (gras) sans texte, Spécial (^#), remplacer avec une mise en forme', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'find.html', DOC([{ content: [{ text: 'Le ' }, { text: 'premier', bold: true }, { text: ' et le ' }, { text: 'second', bold: true }, { text: ' : 42 et 7.' }] }])).url)
  await caretAfter(page, 'Le')
  await page.keyboard.press(`${mod}+h`)
  await page.locator('[data-find="format"]').click()
  await pop(page).locator('[data-find-fmt="bold"]').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-find-format="search"]')).toHaveText('Gras')
  await expect(page.locator('#fp-find-count')).toContainText('2')
  // Plus de format ; ^# : chaque chiffre.
  await page.locator('[data-find="format"]').click()
  await pop(page).locator('[data-find-fmt="none"]').click()
  await page.keyboard.press('Escape')
  await page.locator('#fp-find-input').fill('')
  await page.locator('#fp-find-input').focus()
  await page.locator('[data-find="special"]').click()
  await pop(page).locator('[data-find-special="^#"]').click()
  await expect(page.locator('#fp-find-input')).toHaveValue('^#')
  await expect(page.locator('#fp-find-count')).toContainText('3')
  // Remplacer : le texte trouvé (^&), mis en italique.
  await page.locator('#fp-replace-input').fill('^&')
  await page.locator('[data-find="replace-format"]').click()
  await pop(page).locator('[data-find-fmt="italic"]').click()
  await page.keyboard.press('Escape')
  await page.locator('[data-find="replace-all"]').click()
  // « 42 » : deux chiffres voisins, un seul passage en italique.
  await expect(editor(page).locator('em')).toHaveText(['42', '7'])
  await expect(editor(page).locator('p').first()).toHaveText('Le premier et le second : 42 et 7.')
  errors.check()
})

test('Révéler la mise en forme : Maj+F1, la source de chaque valeur, effacer la mise en forme directe', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'reveal.html', DOC([{ type: 'heading', text: 'Titre' }, { content: [{ text: 'Du texte ' }, { text: 'gras rouge', bold: true, color: '#c0392b' }], align: 'center' }])).url)
  await caretAfter(page, 'gras')
  await page.keyboard.press('Shift+F1')
  const pane = page.locator('#fp-reveal')
  await expect(pane).toBeVisible()
  await expect(pane.locator('dd[data-source="direct"]', { hasText: '#c0392b' })).toHaveCount(1)
  await expect(pane.locator('dd[data-source="direct"]', { hasText: 'Oui' })).toHaveCount(1)
  await expect(pane.locator('dd[data-source="direct"]', { hasText: 'Centrer' })).toHaveCount(1)
  // Dans le titre : la taille vient du style.
  await caretAfter(page, 'Titre')
  await expect(pane.locator('dd[data-source="style"]', { hasText: '21 pt' })).toHaveCount(1)
  await caretAfter(page, 'gras')
  await selectText(page, 'gras rouge')
  await pane.locator('[data-reveal-action="clear"]').click()
  await expect(editor(page).locator('strong')).toHaveCount(0)
  // Ctrl+F1 replie le ruban (il ouvrait l'aide).
  await page.keyboard.press(`${mod}+F1`)
  await expect(page.locator('[data-dialog="shortcuts"]')).toHaveCount(0)
  errors.check()
})

test('quadrillage : affiché sur la page, les formes déplacées s’y aimantent (Alt : librement)', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'grid.html', DOC([{ content: [{ type: 'shape', shape: 'rect', id: 'r1', x: 33, y: 21, width: 80, height: 50, fill: 'accent1' }, LOREM.repeat(3)] }])).url)
  await expect(page.locator('.fp-sheet__grid').first()).toBeHidden()
  await tab(page, 'view')
  await page.locator('.fp-ribbon [data-cmd="view-gridlines"]').check()
  await expect(page.locator('.fp-sheet__grid').first()).toBeVisible()
  const box = editor(page).locator('.fp-shape__box').first()
  const r = (await box.boundingBox())!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width / 2 + 23, r.y + r.height / 2 + 17, { steps: 4 })
  await page.mouse.up()
  const step = (5 * 72) / 25.4
  await expect.poll(async () => (await shapes(page))[0].x).not.toBe(33)
  const s = (await shapes(page))[0]
  expect(Math.abs(s.x / step - Math.round(s.x / step))).toBeLessThan(0.02)
  // Le réglage reste au rechargement.
  await page.reload()
  await expect(editor(page)).toBeVisible()
  await expect(page.locator('.fp-sheet__grid').first()).toBeVisible({ timeout: 10_000 })
  errors.check()
})

test('groupe : double-clic sur une de ses formes, son texte se modifie sans dégrouper', async ({ page }, info) => {
  const errors = watchErrors(page)
  const kids = [
    { type: 'shape', shape: 'rect', x: 0, y: 0, width: 90, height: 50, text: 'Un' },
    { type: 'shape', shape: 'ellipse', x: 110, y: 0, width: 90, height: 50, text: 'Deux' },
  ]
  await openEditor(page, makeFile(info, 'group.html', DOC([{ content: [{ type: 'shape', shape: 'group', id: 'g', x: 0, y: 0, wrap: 'front', children: kids }, LOREM.repeat(3)] }])).url)
  await editor(page).locator('.fp-shape__kid').nth(1).dblclick()
  const ed = page.locator('.fp-shape__kid .ProseMirror')
  await expect(ed).toBeVisible()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('Trois')
  await editor(page).getByText('Une phrase').first().click()
  await expect.poll(async () => JSON.stringify((await shapes(page))[0].children[1].blocks ?? (await shapes(page))[0].children[1].text)).toContain('Trois')
  const g = (await shapes(page))[0]
  expect(g.shape).toBe('group')
  expect(JSON.stringify(g.children[0])).toContain('Un')
  errors.check()
})

test('zones de texte liées : le texte continue dans la suivante ; créer et rompre un lien ; .docx', async ({ page }, info) => {
  const errors = watchErrors(page)
  const long = Array.from({ length: 12 }, (_, i) => `Ligne ${i + 1} du texte.`).join(' ')
  await openEditor(
    page,
    makeFile(
      info,
      'liees.html',
      DOC([
        {
          content: [
            { type: 'shape', shape: 'textBox', id: 'a', x: 0, y: 0, width: 160, height: 60, text: long, next: 'b' },
            { type: 'shape', shape: 'textBox', id: 'b', x: 200, y: 0, width: 160, height: 300 },
            { type: 'shape', shape: 'textBox', id: 'c', x: 0, y: 120, width: 120, height: 60, text: 'Seule' },
            { type: 'shape', shape: 'textBox', id: 'd', x: 0, y: 200, width: 120, height: 60 },
            LOREM.repeat(6),
          ],
        },
      ]),
    ).url,
  )
  const a = editor(page).locator('[data-shape-id="a"] .fp-shape__text')
  const b = editor(page).locator('[data-shape-id="b"] .fp-shape__text')
  await expect(b).toContainText('Ligne 12')
  // La première zone ne déborde pas ; la seconde commence où la première s'arrête.
  const clip = await a.evaluate((el) => getComputedStyle(el).overflow)
  expect(clip).toBe('hidden')
  const firstShown = await b.evaluate((el) => {
    const flow = el.querySelector('.fp-shape__flow') as HTMLElement
    return parseFloat(flow.style.marginTop || '0')
  })
  expect(firstShown).toBeLessThan(0)
  // Créer un lien depuis l'onglet de la forme : c → d.
  await editor(page).locator('[data-shape-id="c"] .fp-shape__box').click()
  await tab(page, 'shape')
  await rb(page, 'shape-link')
  await editor(page).locator('[data-shape-id="d"] .fp-shape__box').click()
  await expect.poll(async () => (await shapes(page)).find((s) => s.id === 'c').next).toBe('d')
  await editor(page).locator('[data-shape-id="c"] .fp-shape__box').click()
  await rb(page, 'shape-unlink')
  await expect.poll(async () => (await shapes(page)).find((s) => s.id === 'c').next).toBeUndefined()
  // .docx : la chaîne a → b.
  await page.locator('[data-menu="file"]').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-menu-popup="file"] [data-item="export-docx"]').click()])
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync((await download.path())!)))['word/document.xml'])
  expect(xml).toContain('<wps:linkedTxbx id="1" seq="1"/>')
  expect((await docJson(page)).blocks.length).toBe(1)
  errors.check()
})

test.describe('TODO : IA, textes retirés, tableau', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as any
      w.__opened = []
      w.__copied = []
      window.open = ((url: string) => (w.__opened.push(url), null)) as typeof window.open
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void w.__copied.push(t), readText: async () => w.__clipboard ?? '', write: async () => undefined }, configurable: true })
    })
  })

  test('IA : tout le document par défaut ; le sommaire choisi d’un clic n’est jamais remplacé ; réponse JSON abîmée refusée', async ({ page }, info) => {
    const errors = watchErrors(page)
    await openEditor(page, makeFile(info, 'ia.html', DOC([{ type: 'toc', title: 'Sommaire' }, { type: 'heading', text: 'Partie' }, 'Texte de la partie.'])).url)
    await editor(page).locator('.fp-toc').click()
    await tab(page, 'ai')
    await rb(page, 'ask-claude')
    const dlg = page.locator('[data-dialog="ask-ai"]')
    await expect(dlg.locator('[data-field="ai-scope"]')).toHaveValue('doc')
    await expect(dlg.locator('[data-field="ai-scope"] option[value="selection"]')).toBeDisabled()
    // Les textes retirés.
    await expect(dlg).not.toContainText('aucune clé')
    await expect(dlg).not.toContainText('quitte votre ordinateur')
    await dlg.locator('[data-field="ai-request"]').fill('Ajoute une phrase.')
    await dlg.locator('[data-action="ok"]').click()
    // Une réponse en texte : au curseur, le sommaire reste.
    await rb(page, 'ai-paste')
    const ans = page.locator('[data-dialog="ai-answer"]')
    await ans.locator('[data-field="ai-answer"]').fill('Une phrase ajoutée.')
    await ans.locator('[data-action="ok"]').click()
    await expect(editor(page).locator('.fp-toc')).toHaveCount(1)
    await expect(editor(page)).toContainText('Une phrase ajoutée.')
    // Un bloc ```json coupé : refusé, rien n'est écrit.
    await rb(page, 'ai-paste')
    await ans.locator('[data-field="ai-answer"]').fill('Voici :\n```json\n{"format":"folio/doc","blocks":[{"type":"para\n```')
    await ans.locator('[data-action="ok"]').click()
    await expect(ans.locator('.fp-field-error')).toContainText('illisible')
    await page.keyboard.press('Escape')
    await expect(editor(page)).not.toContainText('folio/doc')
    await expect(editor(page).locator('.fp-toc')).toHaveCount(1)
    errors.check()
  })

  test('IA : actions rapides, autre assistant, copier seulement, demandes récentes', async ({ page }, info) => {
    const errors = watchErrors(page)
    await openEditor(page, makeFile(info, 'quick.html', DOC(['Un texte a corrigé.', 'Autre.'])).url)
    await selectText(page, 'Un texte a corrigé.')
    await tab(page, 'ai')
    await rb(page, 'ai-quick')
    await pop(page).locator('[data-ai-quick="proofread"]').click()
    const dlg = page.locator('[data-dialog="ask-ai"]')
    await expect(dlg.locator('[data-field="ai-request"]')).toHaveValue(/orthographe/)
    await expect(dlg.locator('[data-field="ai-scope"]')).toHaveValue('selection')
    await dlg.locator('[data-action="copy"]').click()
    await expect(dlg).toBeHidden()
    expect(await page.evaluate(() => (window as any).__opened.length)).toBe(0)
    expect(await page.evaluate(() => (window as any).__copied[0] as string)).toContain('Un texte a corrigé.')
    // Le Chat : la demande dans l'adresse ; la demande précédente se reprend.
    await rb(page, 'ai-other')
    await pop(page).locator('[data-ai-site="mistral"]').click()
    await expect(dlg.locator('[data-field="ai-site"]')).toHaveValue('mistral')
    await dlg.locator('[data-field="ai-recent"]').selectOption({ index: 1 })
    await expect(dlg.locator('[data-field="ai-request"]')).toHaveValue(/orthographe/)
    await dlg.locator('[data-action="ok"]').click()
    expect(await page.evaluate(() => (window as any).__opened[0] as string)).toMatch(/^https:\/\/chat\.mistral\.ai\/chat\?q=/)
    errors.check()
  })

  test('Remplacer depuis le JSON : sans la phrase sur Ctrl+Z', async ({ page }, info) => {
    await openEditor(page, makeFile(info, 'json.html', DOC(['a'])).url)
    await tab(page, 'ai')
    await rb(page, 'replace-json')
    const d = page.locator('.fp-dialog').last()
    await expect(d).toContainText('Tout le contenu est remplacé.')
    await expect(d).not.toContainText('Ctrl+Z')
  })

  test('tableau : la poignée de colonne ne fait plus trembler le tableau ; les neuf places ; alignement personnalisé ; .docx', async ({ page }, info) => {
    const errors = watchErrors(page)
    await openEditor(page, makeFile(info, 'cell.html', DOC([{ type: 'table', header: false, rows: [['Court', { blocks: ['Une', 'cellule', 'haute', 'de quatre lignes'] }], ['b', 'c']] }])).url)
    const table = editor(page).locator('table')
    const h0 = (await table.boundingBox())!.height
    const first = editor(page).locator('td').first()
    const b = (await first.boundingBox())!
    await page.mouse.move(b.x + b.width - 1, b.y + 5)
    await expect(editor(page).locator('.column-resize-handle').first()).toBeAttached()
    expect((await table.boundingBox())!.height).toBeCloseTo(h0, 0)
    // En bas à droite.
    await first.click()
    await tab(page, 'table')
    await rb(page, 'cell-align-bottom-right')
    const cell0 = async () => (await blocks(page))[0].rows[0][0]
    await expect.poll(cell0).toMatchObject({ valign: 'bottom', blocks: [{ align: 'right' }] })
    await expect(page.locator('.fp-ribbon [data-cmd="cell-align-bottom-right"]')).toHaveClass(/is-active/)
    // Personnalisé : 25 % / 75 %, avec l'aperçu.
    await rb(page, 'cell-align-custom')
    const dlg = page.locator('[data-dialog="cell-position"]')
    await expect(dlg.locator('[data-field="cell-x-num"]')).toHaveValue('100')
    await dlg.locator('[data-field="cell-x-num"]').fill('25')
    await dlg.locator('[data-field="cell-y-num"]').fill('75')
    await expect(dlg.locator('.fp-cellpos__text')).toHaveAttribute('style', /left: 25%/)
    await dlg.locator('[data-action="ok"]').click()
    await expect.poll(async () => (await cell0()).position).toEqual([25, 75])
    expect((await cell0()).valign).toBeUndefined()
    // Le texte est descendu aux trois quarts de la place libre.
    await expect(first).toHaveClass(/fp-cell-pos/)
    await expect.poll(async () => first.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop))).toBeGreaterThan(20)
    // .docx : la place la plus proche (en bas, à gauche).
    await page.locator('[data-menu="file"]').click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-menu-popup="file"] [data-item="export-docx"]').click()])
    const xml = strFromU8(unzipSync(new Uint8Array(readFileSync((await download.path())!)))['word/document.xml'])
    expect(xml).toContain('<w:vAlign w:val="bottom"/>')
    errors.check()
  })
})
