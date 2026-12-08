// Corrections de la 0.21 (TODO « Bugs ») : menu du clic droit dans les volets, volets
// jusqu'à la barre d'état, bouton de mode qui se referme, ruban (boutons dans leur
// groupe, flèches des boutons à menu), couleur des icônes dans une palette flottante.

import { expect, test } from '@playwright/test'
import { editor, makeFile, openEditor, tab, watchErrors } from './helpers'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('folio-pages:settings')) localStorage.setItem('folio-pages:settings', JSON.stringify({ ribbonAutoHide: false, docsPane: true }))
  })
})

const DOC = {
  format: 'folio/doc',
  version: 1,
  meta: { title: 'Volets', lang: 'fr' },
  comments: [{ id: 'c1', author: 'Ada', date: '2026-11-30T10:00:00Z', text: 'Un commentaire.' }],
  blocks: [{ content: [{ text: 'Texte commenté', comments: ['c1'] }, ' et la suite.'] }],
  documents: [{ key: 'b', meta: { title: 'Annexe' }, blocks: ['B'] }],
}

test('clic droit dans un volet : pas le menu du document ; les volets vont jusqu’à la barre d’état', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'volets.html', DOC).url)
  // Dans le texte : le menu du document (Paragraphe…).
  await editor(page).getByText('et la suite').click({ button: 'right' })
  await expect(page.locator('[data-ctx="paragraph"]')).toBeVisible()
  await page.keyboard.press('Escape')
  // Dans le volet des commentaires, et sous l'arbre des documents : celui de l'interface.
  await page.locator('#fp-comments').click({ button: 'right', position: { x: 60, y: 400 } })
  await expect(page.locator('[data-ctx="toggle-ribbon"]')).toBeVisible()
  await expect(page.locator('[data-ctx="paragraph"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.locator('.fp-docs').click({ button: 'right', position: { x: 60, y: 400 } })
  await expect(page.locator('[data-ctx="paragraph"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // Les volets descendent jusqu'à la barre d'état ; les onglets des documents restent sous le texte.
  const status = (await page.locator('.fp-statusbar').boundingBox())!
  for (const sel of ['#fp-comments', '.fp-docs']) {
    const b = (await page.locator(sel).boundingBox())!
    expect(Math.abs(b.y + b.height - status.y)).toBeLessThan(2)
  }
  const tabs = (await page.locator('.fp-doctabs').boundingBox())!
  const docs = (await page.locator('.fp-docs').boundingBox())!
  expect(tabs.x).toBeGreaterThanOrEqual(docs.x + docs.width - 1)
  errors.check()
})

test('le bouton Édition : un second clic referme son menu', async ({ page }, info) => {
  await openEditor(page, makeFile(info, 'mode.html', DOC).url)
  await page.locator('#fp-mode').click()
  await expect(page.locator('[data-popover="mode"]')).toBeVisible()
  await page.locator('#fp-mode').click()
  await expect(page.locator('[data-popover="mode"]')).toHaveCount(0)
  await page.locator('#fp-mode').click()
  await expect(page.locator('[data-popover="mode"]')).toBeVisible()
  // Le texte « (suivi) » est retiré.
  await expect(page.locator('[data-popover="mode"]')).not.toContainText('(suivi)')
})

test('ruban : aucun bouton ne passe la ligne de séparation ; les flèches des boutons à menu ont leurs coins gauches droits et la hauteur du bouton', async ({ page }, info) => {
  await openEditor(page, makeFile(info, 'ruban.html', DOC).url)
  for (const width of [1920, 1366, 1100]) {
    await page.setViewportSize({ width, height: 800 })
    for (const id of ['home', 'insert', 'layout', 'review']) {
      await tab(page, id)
      const bad = await page.evaluate(() => {
        const out: string[] = []
        for (const g of document.querySelectorAll('.fp-ribbon .fp-rb-group:not([hidden])')) {
          const gr = g.getBoundingClientRect()
          for (const el of g.querySelectorAll('button')) {
            if (el.closest('.fp-rb-gallery, .fp-rb-gallery-box')) continue
            const r = el.getBoundingClientRect()
            if (r.width && r.right > gr.right + 0.5) out.push(`${el.getAttribute('data-cmd')} +${(r.right - gr.right).toFixed(1)}`)
          }
        }
        for (const s of document.querySelectorAll('.fp-ribbon .fp-rb-split')) {
          const main = s.firstElementChild as HTMLElement
          const arrow = s.querySelector('.fp-rb-arrow') as HTMLElement | null
          if (!arrow || main.classList.contains('fp-rb-btn--large')) continue
          const cs = getComputedStyle(arrow)
          if (cs.borderTopLeftRadius !== '0px' || cs.borderBottomLeftRadius !== '0px') out.push(`${main.getAttribute('data-cmd')} coins`)
          if (Math.abs(arrow.getBoundingClientRect().height - main.getBoundingClientRect().height) > 0.5) out.push(`${main.getAttribute('data-cmd')} hauteur`)
        }
        return out
      })
      expect(bad, `${width} ${id}`).toEqual([])
    }
  }
})

test('Insertion → Icônes : la couleur s’ouvre dans une palette flottante, la grille ne bouge pas', async ({ page }, info) => {
  await openEditor(page, makeFile(info, 'icones.html', DOC).url)
  await tab(page, 'insert')
  await page.locator('.fp-ribbon [data-cmd="insert-icons"]').first().click()
  const dlg = page.locator('[data-dialog="icons"]')
  const grid = dlg.locator('[data-field="icons"]')
  // La fenêtre finit d'apparaître (elle glisse un peu en s'ouvrant).
  await page.waitForTimeout(400)
  const y0 = (await grid.boundingBox())!.y
  await dlg.locator('[data-action="icons-color"]').click()
  const pop = page.locator('[data-popover="icons-color"]')
  await expect(pop).toBeVisible()
  expect((await grid.boundingBox())!.y).toBeCloseTo(y0, 0)
  // À côté de son bouton.
  const btn = (await dlg.locator('[data-action="icons-color"]').boundingBox())!
  const pb = (await pop.boundingBox())!
  expect(Math.abs(pb.y - (btn.y + btn.height))).toBeLessThan(12)
  await pop.locator('[data-color="accent2"]').click()
  await expect(pop).toHaveCount(0)
  await expect(dlg.locator('.fp-icons__swatch')).not.toHaveAttribute('style', /^$/)
})

test('zone de texte insérée dans un titre : son texte au style Normal, et le titre n’a pas de flèche de repli (elle semblait replier la zone)', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'titre-zone.html', { format: 'folio/doc', version: 1, meta: { title: 'Z', lang: 'fr' }, blocks: [{ type: 'heading', text: 'Chapitre 11' }, 'Le texte du chapitre.', 'Encore du texte.'] }).url)
  // Avant : un titre ordinaire a sa flèche.
  await expect(editor(page).locator('h1 .fp-fold-toggle')).toHaveCount(1)
  await editor(page).locator('h1').click()
  await tab(page, 'insert')
  await page.locator('.fp-ribbon [data-cmd="insert-textbox"]').first().click()
  await page.locator('[data-popover] button').first().click()
  await page.keyboard.type('Dans la zone')
  // Sortir de la zone (elle recouvre le texte d'à côté).
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const boxText = editor(page).locator('h1 .fp-shape__text')
  await expect(boxText).toContainText('Dans la zone')
  // Le style Normal : ni la taille ni la graisse du titre.
  const [boxSize, boxWeight, paraSize] = await page.evaluate(() => {
    const t = document.querySelector('h1 .fp-shape__text p') as HTMLElement
    const p = document.querySelectorAll('.fp-prose > p')[0] as HTMLElement
    return [getComputedStyle(t).fontSize, getComputedStyle(t).fontWeight, getComputedStyle(p).fontSize]
  })
  expect(boxSize).toBe(paraSize)
  expect(Number(boxWeight)).toBeLessThan(600)
  // Plus de flèche : ni au survol de la zone, ni à celui du titre.
  await expect(editor(page).locator('h1 .fp-fold-toggle')).toHaveCount(0)
  errors.check()
})

test('titre qui porte une zone de texte : pas de flèche ; « Replier tous les titres » le laisse ; déjà replié, la flèche permet de le déplier', async ({ page }, info) => {
  const errors = watchErrors(page)
  const box = { type: 'shape', shape: 'textBox', id: 's1', x: 135, y: 0, width: 200, height: 80, wrap: 'square', line: 'text', lineWidth: 0.75, blocks: ['Note de la zone'] }
  const blocks = (folded: boolean) => [
    { type: 'heading', level: 1, ...(folded ? { folded: true } : {}), content: [box, 'Arcanes de la création'] },
    'Le texte du chapitre.',
    { type: 'heading', level: 1, text: 'Titre simple' },
    'Encore du texte.',
  ]
  await openEditor(page, makeFile(info, 'titre-zone-debut.html', { format: 'folio/doc', version: 1, meta: { title: 'Z', lang: 'fr' }, blocks: blocks(false) }).url)
  const heads = editor(page).locator('h1')
  await expect(heads.nth(0).locator('.fp-fold-toggle')).toHaveCount(0)
  await expect(heads.nth(1).locator('.fp-fold-toggle')).toHaveCount(1)
  // Replier tous les titres : le titre simple seulement.
  await tab(page, 'view')
  await page.locator('.fp-ribbon [data-cmd="variant"]').first().click()
  await page.locator('[data-popover] [data-fold-all="fold"]').click()
  await expect(editor(page).getByText('Encore du texte.')).toBeHidden()
  await expect(editor(page).getByText('Le texte du chapitre.')).toBeVisible()
  // Un fichier où ce titre était déjà replié : la flèche est là pour le déplier, puis disparaît.
  await openEditor(page, makeFile(info, 'titre-zone-replie.html', { format: 'folio/doc', version: 1, meta: { title: 'Z', lang: 'fr' }, blocks: blocks(true) }).url)
  await expect(editor(page).getByText('Le texte du chapitre.')).toBeHidden()
  const toggle = heads.nth(0).locator('.fp-fold-toggle')
  await expect(toggle).toHaveCount(1)
  await toggle.click()
  await expect(editor(page).getByText('Le texte du chapitre.')).toBeVisible()
  await expect(toggle).toHaveCount(0)
  errors.check()
})
