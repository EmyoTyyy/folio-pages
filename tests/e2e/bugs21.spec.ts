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

test('zone de texte insérée dans un titre : son texte au style Normal, et pas de flèche de repli au survol de la zone', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'titre-zone.html', { format: 'folio/doc', version: 1, meta: { title: 'Z', lang: 'fr' }, blocks: [{ type: 'heading', text: 'Chapitre 11' }, 'Le texte du chapitre.', 'Encore du texte.'] }).url)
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
  // Survol de la zone : pas de flèche ; survol du titre : la flèche.
  const toggle = editor(page).locator('h1 .fp-fold-toggle')
  await editor(page).locator('h1 .fp-shape__box').hover()
  await expect(toggle).toHaveCSS('opacity', '0')
  // Sur le texte du titre (pas sur la zone, qui peut le recouvrir en partie).
  const at = await page.evaluate(() => {
    const h = document.querySelector('.fp-prose h1')!
    const tn = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest('.fp-shape') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }).nextNode()!
    const r = document.createRange()
    r.setStart(tn, 0)
    r.setEnd(tn, 1)
    const b = r.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await page.mouse.move(at.x, at.y)
  await expect(toggle).toHaveCSS('opacity', '1')
  errors.check()
})

test('zone de texte au début d’un titre qui repousse son texte : la flèche est devant la première ligne du titre, pas à côté du texte de la zone', async ({ page }, info) => {
  const errors = watchErrors(page)
  const box = { type: 'shape', shape: 'textBox', id: 's1', x: 135, y: 0, width: 200, height: 80, wrap: 'square', line: 'text', lineWidth: 0.75, blocks: ['Note de la zone'] }
  const doc = {
    format: 'folio/doc',
    version: 1,
    meta: { title: 'Z', lang: 'fr' },
    blocks: [
      { type: 'heading', level: 1, content: [box, { type: 'field', name: 'time' }, 'ChapitreUnTrèsLongMotQuiRepousse le texte du titre'] },
      'Le texte du chapitre.',
      { type: 'heading', level: 1, text: 'Titre simple' },
      'Encore du texte.',
      { type: 'heading', level: 2, text: 'Sous-titre' },
      'Et la fin.',
    ],
  }
  await openEditor(page, makeFile(info, 'titre-zone-debut.html', doc).url)
  // Au survol des titres, chaque flèche a le milieu de la première ligne de texte de son titre.
  const measure = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('.fp-prose > :is(h1, h2)')).map((h) => {
        const t = h.querySelector('.fp-fold-toggle')!.getBoundingClientRect()
        const tn = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, { acceptNode: (x) => (x.parentElement?.closest('.fp-shape') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }).nextNode()!
        const r = document.createRange()
        r.setStart(tn, 0)
        r.setEnd(tn, 1)
        const line = r.getClientRects()[0]
        const zone = h.querySelector('.fp-shape__text p')?.getBoundingClientRect()
        return { toggle: t.top + t.height / 2, line: (line.top + line.bottom) / 2, zone: zone ? zone.top + zone.height / 2 : null }
      }),
    )
  await expect.poll(async () => (await measure()).map((m) => Math.abs(m.toggle - m.line) < 3)).toEqual([true, true, true])
  const [first] = await measure()
  // Le cas du titre à zone : son texte est bien repoussé, et la flèche n'est plus à la hauteur du texte de la zone.
  expect(first.line - first.zone!).toBeGreaterThan(15)
  expect(Math.abs(first.toggle - first.zone!)).toBeGreaterThan(15)
  // La flèche replie toujours le titre.
  await editor(page).locator('h1').first().hover({ position: { x: 600, y: 5 } })
  await editor(page).locator('h1').first().locator('.fp-fold-toggle').click()
  await expect(editor(page).getByText('Le texte du chapitre.')).toBeHidden()
  errors.check()
})
