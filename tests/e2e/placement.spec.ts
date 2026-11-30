// Objets (0.19) : premier plan / arrière-plan et groupe depuis l’onglet de l’image,
// position fixe sur la page, outil Sélectionner les objets, couleur transparente,
// rogner selon une forme et remplir une forme d'une image, points d'habillage.

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { blocks, chooseFile, editor, logoPng, makeFile, makePng, mod, openEditor, pngDataUri, rb, tab, watchErrors } from './helpers'
import { unzipSync, strFromU8 } from 'fflate'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('folio-pages:settings')) localStorage.setItem('folio-pages:settings', JSON.stringify({ ribbonAutoHide: false }))
    // Les exports se téléchargent (pas de fenêtre « Enregistrer sous »).
    delete (window as any).showSaveFilePicker
  })
})

const LOREM = 'Un objet se place librement sur la page ; le texte continue autour de lui sans se soucier de sa place. '
const DOC = (blocks: unknown[], more: Record<string, unknown> = {}) => ({ format: 'folio/doc', version: 1, meta: { title: 'Objets', lang: 'fr' }, blocks, ...more })
const pop = (page: Page) => page.locator('[data-popover]')
const shapes = (page: Page) =>
  page.evaluate(() => {
    const out: any[] = []
    const walk = (bs: any[]) => bs.forEach((b) => (b.content ?? []).forEach((x: any) => x.type === 'shape' && out.push(x)))
    walk((window as any).folio.doc.blocks)
    return out
  })
/** Fichier → Exporter en .docx (téléchargement) : les octets. */
async function exportDocx(page: Page): Promise<Uint8Array> {
  await page.locator('[data-menu="file"]').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-menu-popup="file"] [data-item="export-docx"]').click()])
  return new Uint8Array(readFileSync((await download.path())!))
}

const RECT = (id: string, x: number, y: number, more: Record<string, unknown> = {}) => ({ type: 'shape', shape: 'rect', id, x, y, width: 80, height: 50, fill: 'accent1', ...more })

test('onglet de l’image : premier plan, arrière-plan ; Maj+clic sur une image l’ajoute aux formes pour grouper', async ({ page }, info) => {
  const errors = watchErrors(page)
  const png = pngDataUri(120, 80)
  await openEditor(page, makeFile(info, 'a.html', DOC([{ content: [RECT('s1', 0, 0), LOREM] }, { type: 'image', src: png, alt: 'Photo', width: 120 }, LOREM])).url)
  // Premier plan : l'image du texte devient libre, au-dessus de la forme.
  await editor(page).locator('.fp-figure__frame').click()
  await tab(page, 'image')
  await page.locator('.fp-ribbon [data-cmd="image-forward"]').click()
  let list = await shapes(page)
  expect(list.map((s) => s.shape).sort()).toEqual(['picture', 'rect'])
  const pic = list.find((s) => s.shape === 'picture')
  expect(pic.z).toBeGreaterThan(list.find((s) => s.shape === 'rect').z ?? 0)
  // Arrière-plan : sous la forme (l'image libre a l'onglet des formes).
  await tab(page, 'shape')
  await page.locator('.fp-ribbon [data-cmd="shape-backward"]').first().click()
  list = await shapes(page)
  expect(list.find((s) => s.shape === 'picture').z).toBeLessThan(list.find((s) => s.shape === 'rect').z)
  await page.keyboard.press(`${mod}+z`)
  await page.keyboard.press(`${mod}+z`)
  await expect(editor(page).locator('.fp-figure')).toHaveCount(1)
  // Grouper : la forme choisie, puis Maj+clic sur l'image du texte.
  await editor(page).locator('.fp-shape__box').first().click()
  await editor(page).locator('.fp-figure__frame').click({ modifiers: ['Shift'] })
  await expect(editor(page).locator('.fp-figure')).toHaveCount(0)
  await expect(editor(page).locator('.fp-shape__box.is-multi, .fp-shape__box.is-selected')).toHaveCount(2)
  await tab(page, 'shape')
  await rb(page, 'shape-group')
  await pop(page).locator('[data-group="group"]').click()
  list = await shapes(page)
  expect(list).toHaveLength(1)
  expect(list[0].shape).toBe('group')
  expect(list[0].children.map((c: any) => c.shape).sort()).toEqual(['picture', 'rect'])
  errors.check()
})

test('position fixe sur la page : le texte au-dessus bouge, la forme reste ; menu Habillage ; .docx', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'b.html', DOC([LOREM, { content: [RECT('s1', 40, 10), LOREM.repeat(2)] }, LOREM])).url)
  const shapeTop = () => editor(page).locator('.fp-shape__box').first().evaluate((el) => Math.round(el.getBoundingClientRect().top - (document.querySelector('.fp-sheet') as HTMLElement).getBoundingClientRect().top))
  await editor(page).locator('.fp-shape__box').first().click()
  await tab(page, 'shape')
  await rb(page, 'shape-wrap')
  await expect(pop(page).locator('[data-shape-fixed="move"]')).toHaveAttribute('aria-checked', 'true')
  const before = await shapeTop()
  await pop(page).locator('[data-shape-fixed="fixed"]').click()
  const s = (await shapes(page))[0]
  expect(s.fixed).toBe(true)
  // Même place à l'écran après le changement (y compté depuis la page).
  expect(Math.abs((await shapeTop()) - before)).toBeLessThan(2)
  // Trois paragraphes de plus au-dessus : une forme qui suit le texte descendrait ; elle reste.
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Home')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter')
  await expect.poll(shapeTop).toBe(before)
  // Revenir à « suit le texte » : toujours à la même place.
  await editor(page).locator('.fp-shape__box').first().click()
  await rb(page, 'shape-wrap')
  await pop(page).locator('[data-shape-fixed="move"]').click()
  expect((await shapes(page))[0].fixed).toBeUndefined()
  expect(Math.abs((await shapeTop()) - before)).toBeLessThan(2)
  // Les positions toutes faites (Position ▸ en haut à gauche) sont fixes, comme d'habitude.
  await rb(page, 'shape-position')
  await pop(page).locator('[data-position="tl"]').click()
  expect((await shapes(page))[0]).toMatchObject({ fixed: true, x: 0 })
  // .docx : depuis le haut de la page (relativeFrom="page"), et relu comme une position fixe.
  const bytes = await exportDocx(page)
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'])
  expect(xml).toMatch(/<wp:positionV relativeFrom="page">/)
  errors.check()
})

test('Sélectionner les objets : un rectangle tiré sur la page prend les objets qu’il contient, même derrière le texte ; Échap', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'c.html', DOC([{ content: [RECT('a', 20, 10), RECT('b', 140, 10, { wrap: 'behind' }), RECT('c', 320, 10), LOREM.repeat(3)] }, LOREM])).url)
  await tab(page, 'home')
  await rb(page, 'select')
  await pop(page).locator('[data-select="objects"]').click()
  await expect(page.locator('body')).toHaveClass(/fp-select-objects/)
  // Un rectangle autour des deux premières (dont celle derrière le texte).
  const a = (await editor(page).locator('.fp-shape__box').nth(0).boundingBox())!
  const b = (await editor(page).locator('.fp-shape__box').nth(1).boundingBox())!
  await page.mouse.move(a.x - 8, a.y - 8)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width + 6, b.y + b.height + 8, { steps: 4 })
  await page.mouse.up()
  const chosen = await page.evaluate(() => [...document.querySelectorAll('.fp-shape__box.is-selected, .fp-shape__box.is-multi')].map((el) => (el.closest('.fp-shape') as HTMLElement).dataset.wrap))
  expect(chosen.sort()).toEqual(['behind', 'front'])
  await expect(page.locator('[data-tab="shape"], #fp-tab-shape').first()).toBeVisible()
  // Ctrl+A : tous les objets.
  await page.keyboard.press(`${mod}+a`)
  await expect(editor(page).locator('.fp-shape__box.is-selected, .fp-shape__box.is-multi')).toHaveCount(3)
  // Un clic dans le vide : plus rien ; le texte ne reçoit pas le curseur.
  const p = (await editor(page).locator('p').nth(1).boundingBox())!
  await page.mouse.click(p.x + 200, p.y + 5)
  await expect(editor(page).locator('.fp-shape__box.is-selected, .fp-shape__box.is-multi')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).not.toHaveClass(/fp-select-objects/)
  errors.check()
})

test('couleur transparente : la pipette sur l’image, le fond blanc disparaît ; l’original est gardé ; export web', async ({ page }, info) => {
  const errors = watchErrors(page)
  const logo = `data:image/png;base64,${logoPng(80).toString('base64')}`
  await openEditor(page, makeFile(info, 'd.html', DOC([{ type: 'image', src: logo, alt: 'Logo', width: 120 }, LOREM])).url)
  await editor(page).locator('.fp-figure__frame').click()
  await tab(page, 'image')
  await rb(page, 'set-transparent')
  await expect(page.locator('body')).toHaveClass(/fp-picking-color/)
  // Un clic dans un coin de l'image : du blanc.
  const img = (await editor(page).locator('.fp-figure img').boundingBox())!
  await page.mouse.click(img.x + 4, img.y + 4)
  await expect.poll(async () => (await blocks(page))[0].adjust?.transparent).toBe('#ffffff')
  await expect(page.locator('body')).not.toHaveClass(/fp-picking-color/)
  // L'image affichée : une copie recalculée ; le document garde l'original.
  await expect.poll(() => editor(page).locator('.fp-figure img').evaluate((el: HTMLImageElement) => el.src.startsWith('blob:'))).toBe(true)
  const corner = await editor(page).locator('.fp-figure img').evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const g = c.getContext('2d')!
    g.drawImage(el, 0, 0)
    return [g.getImageData(1, 1, 1, 1).data[3], g.getImageData(40, 40, 1, 1).data[3]]
  })
  expect(corner).toEqual([0, 255])
  const doc = await page.evaluate(() => (window as any).folio.doc)
  expect(Object.values(doc.assets)[0]).toBe(logo)
  // Le menu Couleur : plus de couleur transparente.
  await rb(page, 'picture-color')
  await pop(page).locator('[data-transparent="none"]').click()
  await expect.poll(async () => (await blocks(page))[0].adjust?.transparent).toBeUndefined()
  // Échap annule la pipette.
  await rb(page, 'set-transparent')
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).not.toHaveClass(/fp-picking-color/)
  errors.check()
})

test('rogner selon une forme ; Remplissage → Image ; .docx garde la forme', async ({ page }, info) => {
  const errors = watchErrors(page)
  const png = pngDataUri(120, 80, [30, 107, 85])
  await openEditor(page, makeFile(info, 'e.html', DOC([{ content: [{ type: 'shape', shape: 'picture', id: 'p', src: png, x: 20, y: 0, width: 120, height: 80 }, RECT('r', 220, 0, { shape: 'star5' }), LOREM.repeat(2)] }, LOREM])).url)
  await editor(page).locator('.fp-shape__box').first().click()
  await tab(page, 'shape')
  await rb(page, 'picture-crop-shape')
  // Seulement des formes fermées (ni traits, ni zone de texte).
  await expect(pop(page).locator('[data-shape-kind="line"], [data-shape-kind="textBox"]')).toHaveCount(0)
  await pop(page).locator('[data-shape-kind="ellipse"]').first().click()
  expect((await shapes(page))[0].clip).toBe('ellipse')
  await expect.poll(() => editor(page).locator('.fp-shape__pic > span').first().evaluate((el) => getComputedStyle(el).clipPath)).toContain('path(')
  // Remplir l'étoile d'une image : elle devient une image rognée en étoile, à la même place.
  await editor(page).locator('.fp-shape__box').nth(1).click()
  await rb(page, 'shape-fill')
  await chooseFile(page, () => pop(page).locator('[data-fill="picture"]').click(), { name: 'p.png', mimeType: 'image/png', buffer: makePng(60, 60, [200, 40, 40]) })
  await expect.poll(async () => (await shapes(page))[1]?.shape).toBe('picture')
  expect((await shapes(page))[1]).toMatchObject({ id: 'r', clip: 'star5', x: 220, width: 80, height: 50 })
  // .docx : la géométrie de l'image est la forme ; relue, la forme revient.
  const bytes = await exportDocx(page)
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'])
  expect(xml).toContain('prst="ellipse"')
  expect(xml).toContain('prst="star5"')
  errors.check()
})

test('modifier les points d’habillage : tirer un point, en ajouter, en retirer ; le texte suit ; Échap', async ({ page }, info) => {
  const errors = watchErrors(page)
  const png = pngDataUri(160, 160, [30, 107, 85])
  await openEditor(page, makeFile(info, 'f.html', DOC([{ type: 'image', src: png, alt: 'Carré', width: 150, wrap: 'left', align: 'left' }, LOREM.repeat(4), 'Fin.'])).url)
  await editor(page).locator('.fp-figure__frame').click()
  await tab(page, 'image')
  await rb(page, 'image-wrap')
  await pop(page).locator('[data-wrap-option="points"]').click()
  // Habillage passé en « rapproché » ; huit points (une image opaque : son rectangle).
  await expect(editor(page).locator('.fp-figure')).toHaveAttribute('data-wrap', 'tight')
  const pts = editor(page).locator('.fp-wrapedit__pt')
  await expect(pts).toHaveCount(8)
  // Le coin en bas à droite, tiré vers la gauche : le texte remonte dans la place libérée.
  const shapeBefore = await editor(page).locator('.fp-figure').evaluate((el) => getComputedStyle(el).shapeOutside)
  const corner = (await pts.nth(4).boundingBox())!
  await page.mouse.move(corner.x + 5, corner.y + 5)
  await page.mouse.down()
  await page.mouse.move(corner.x - 60, corner.y + 5, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await blocks(page))[0].wrapPoints?.length).toBe(8)
  const p4 = (await blocks(page))[0].wrapPoints[4]
  expect(p4[0]).toBeLessThan(0.7)
  await expect.poll(() => editor(page).locator('.fp-figure').evaluate((el) => getComputedStyle(el).shapeOutside)).not.toBe(shapeBefore)
  // Un clic sur un côté : un point de plus ; un double-clic sur un point : un de moins.
  const edge = await editor(page).locator('.fp-wrapedit__edge').first().boundingBox()
  await page.mouse.click(edge!.x + edge!.width / 2, edge!.y + edge!.height / 2)
  await expect.poll(async () => (await blocks(page))[0].wrapPoints?.length).toBe(9)
  await pts.nth(2).dblclick()
  await expect.poll(async () => (await blocks(page))[0].wrapPoints?.length).toBe(8)
  // Annulable, geste par geste.
  await page.keyboard.press('Escape')
  await expect(editor(page).locator('.fp-wrapedit')).toHaveCount(0)
  await page.keyboard.press(`${mod}+z`)
  await expect.poll(async () => (await blocks(page))[0].wrapPoints?.length).toBe(9)
  errors.check()
})

test('formes dans les en-têtes et pieds de page : dessinées sur chaque page, derrière ou devant le texte ; modifiables ; .docx', async ({ page }, info) => {
  const errors = watchErrors(page)
  const png = pngDataUri(60, 60, [30, 107, 85])
  const headers = { default: [{ content: [{ type: 'shape', shape: 'ellipse', id: 'logo', x: 0, y: 0, width: 60, height: 30, fill: 'accent1', text: 'Logo' }, { type: 'shape', shape: 'picture', id: 'fond', src: png, x: 300, y: 200, width: 120, height: 120, wrap: 'behind', fixed: true }, 'En-tête'] }] }
  await openEditor(page, makeFile(info, 'g.html', DOC([LOREM.repeat(30), { type: 'pagebreak' }, LOREM.repeat(10)], { headers })).url)
  await expect.poll(() => page.locator('#fp-pages').textContent()).toMatch(/sur [2-9]/)
  const pages = Number(/(\d+)\s*$/.exec((await page.locator('#fp-pages').textContent()) ?? '')?.[1])
  // Une forme devant (sur le calque des en-têtes) et une image derrière (sous le texte), sur chaque page.
  await expect(page.locator('.fp-hf-layer > .fp-shape--static')).toHaveCount(pages)
  await expect(page.locator('.fp-sheets > .fp-shape--static')).toHaveCount(pages)
  await expect(page.locator('.fp-hf-layer > .fp-shape--static').first()).toContainText('Logo')
  // L'image fixe : à 200 pt du haut de chaque page, quel que soit le texte.
  const offsets = await page.evaluate(() => {
    const sheets = [...document.querySelectorAll('.fp-sheets > .fp-sheet')] as HTMLElement[]
    return ([...document.querySelectorAll('.fp-sheets > .fp-shape--static')] as HTMLElement[]).map((el, i) => Math.round(el.offsetTop - sheets[i].offsetTop))
  })
  expect(new Set(offsets)).toEqual(new Set([Math.round((200 * 4) / 3)]))
  // Double-clic dans l'en-tête : ses formes se prennent et se déplacent comme dans le texte.
  await page.locator('.fp-hf-zone[data-kind="headers"][data-page="0"]').dblclick({ position: { x: 200, y: 20 } })
  const hf = page.locator('.fp-hf-zone.is-editing')
  await expect(hf.locator('.fp-shape__box')).toHaveCount(2)
  await hf.locator('.fp-shape__box').first().click()
  await expect(page.locator('#fp-tab-shape, [data-tab="shape"]').first()).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  // Une forme de plus, dessinée pendant que l'en-tête est ouvert : elle va dans l'en-tête.
  await tab(page, 'insert')
  await rb(page, 'insert-shapes')
  await pop(page).locator('[data-shape-entry="rect"]').click()
  const z = (await hf.boundingBox())!
  await page.mouse.move(z.x + 300, z.y + 10)
  await page.mouse.down()
  await page.mouse.move(z.x + 360, z.y + 40, { steps: 3 })
  await page.mouse.up()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.fp-hf-zone.is-editing')).toHaveCount(0)
  const head = await page.evaluate(() => (window as any).folio.doc.headers.default[0].content.filter((x: any) => x.type === 'shape'))
  expect(head.map((x: any) => x.shape).sort()).toEqual(['ellipse', 'picture', 'rect'])
  expect(head.find((x: any) => x.shape === 'ellipse').x).toBeCloseTo(2, 0)
  expect(head.find((x: any) => x.shape === 'rect').id).toMatch(/^hfshape\d+$/)
  // L'image de l'en-tête est toujours dans les ressources du fichier.
  const doc = await page.evaluate(() => (window as any).folio.doc)
  expect(Object.values(doc.assets)).toContain(png)
  // .docx : les formes dans la partie de l'en-tête.
  const files = unzipSync(await exportDocx(page))
  const header = Object.keys(files).find((k) => /^word\/header\d+\.xml$/.test(k) && strFromU8(files[k]).includes('wps:wsp'))
  expect(header).toBeTruthy()
  expect(strFromU8(files[header!])).toContain('pic:pic')
  errors.check()
})

test('un problème imprévu : la copie de secours est écrite, une bulle le dit, les détails se copient', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined)
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'h.html', DOC(['Texte'])).url)
  await editor(page).getByText('Texte').click()
  await page.keyboard.type(' modifié')
  // Une erreur après le démarrage, dans un minuteur (comme un bogue de l'application).
  await page.evaluate(() => setTimeout(() => {
    throw new Error('panne simulée')
  }))
  await expect(page.locator('.fp-toast--error')).toContainText(/copie de secours|Un problème/)
  // La copie de secours existe : elle sera proposée à la réouverture.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((ok, ko) => {
          const r = indexedDB.open('folio-pages')
          r.onsuccess = () => ok(r.result)
          r.onerror = () => ko(r.error)
        })
        const names = [...db.objectStoreNames]
        db.close()
        return names.length > 0
      }),
    )
    .toBe(true)
  await page.locator('.fp-toast--error').getByRole('button').first().click()
  const dlg = page.locator('[data-dialog="crash"]')
  await expect(dlg.locator('[data-field="crash-details"]')).toContainText('panne simulée')
  await expect(dlg.locator('[data-field="crash-details"]')).not.toContainText('modifié')
  await dlg.locator('[data-action="copy"], button:has-text("Copier")').first().click()
  await dlg.locator('[data-action="close"], button:has-text("Fermer")').first().click()
  // Le bruit du navigateur (ResizeObserver) ne déclenche rien.
  await page.evaluate(() => setTimeout(() => {
    throw new Error('ResizeObserver loop completed with undelivered notifications.')
  }))
  await page.waitForTimeout(300)
  // (La bulle d'avant s'est fermée avec son bouton.)
  await expect(page.locator('.fp-toast--error')).toHaveCount(0)
  // Les erreurs voulues ici ne comptent pas.
  errors.errors.splice(0)
  errors.check()
})

test('Nouveautés : les notes de cette version, et un lien vers toutes les notes sur le site', async ({ page }, info) => {
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'i.html', DOC(['Texte'])).url)
  await tab(page, 'help')
  await rb(page, 'whats-new')
  const dlg = page.locator('[data-dialog="whats-new"]')
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('li').first()).toBeVisible()
  await expect(dlg.locator('[data-field="history"]')).toHaveAttribute('href', 'https://emyotyyy.github.io/folio-pages/release-notes.html')
  errors.check()
})

test('une note de bas de page trop longue continue en bas de la page suivante', async ({ page }, info) => {
  const errors = watchErrors(page)
  const longNote = Array.from({ length: 30 }, (_, i) => `Ligne ${i + 1} d’une note très longue, qui ne tient pas en bas de sa page.`).join(' ')
  const blocks0: unknown[] = Array.from({ length: 9 }, () => LOREM.repeat(3))
  blocks0.push({ content: ['L’appel de la note est ici', { type: 'note', blocks: [longNote] }, ', presque en bas de la page.'] })
  for (let i = 0; i < 6; i++) blocks0.push(LOREM.repeat(3))
  await openEditor(page, makeFile(info, 'j.html', DOC(blocks0)).url)
  await expect.poll(() => page.locator('.fp-note-part--first').count()).toBe(1)
  const first = page.locator('.fp-note-part--first')
  const rest = page.locator('.fp-note-part--rest')
  await expect(rest).toHaveCount(1)
  // Le début sur la page de l'appel, la suite sur la suivante.
  const pageOf = (l: typeof first) => l.evaluate((el) => Number((el.closest('.fp-notes-zone') as HTMLElement).dataset.page))
  const p1 = await pageOf(first)
  expect(await pageOf(rest)).toBe(p1 + 1)
  const refPage = await page.evaluate(() => {
    const ref = document.querySelector('.fp-prose .fp-note-ref') as HTMLElement
    const r = ref.getBoundingClientRect()
    return ([...document.querySelectorAll('.fp-sheets > .fp-sheet')] as HTMLElement[]).findIndex((s) => {
      const b = s.getBoundingClientRect()
      return r.top >= b.top && r.top <= b.bottom
    })
  })
  expect(refPage).toBe(p1)
  // Chaque partie montre des lignes entières, et à elles deux toute la note.
  const h = await page.evaluate(() => {
    const f = document.querySelector('.fp-note-part--first') as HTMLElement
    const r = document.querySelector('.fp-note-part--rest') as HTMLElement
    return { first: f.offsetHeight, rest: r.offsetHeight, full: (f.firstElementChild as HTMLElement).offsetHeight }
  })
  expect(h.first).toBeGreaterThan(10)
  expect(h.rest).toBeGreaterThan(10)
  expect(Math.abs(h.first + h.rest - h.full)).toBeLessThan(2)
  // Les notes ne recouvrent pas le texte de la page suivante.
  const overlap = await page.evaluate((k) => {
    const zone = document.querySelector(`.fp-notes-zone--foot[data-page="${k}"]`) as HTMLElement
    const zt = zone.getBoundingClientRect().top
    const sheet = ([...document.querySelectorAll('.fp-sheets > .fp-sheet')] as HTMLElement[])[k].getBoundingClientRect()
    const lines = ([...document.querySelectorAll('.fp-prose p')] as HTMLElement[]).flatMap((p) => [...p.getClientRects()]).filter((r) => r.top >= sheet.top && r.bottom <= sheet.bottom)
    return Math.max(0, ...lines.map((r) => r.bottom - zt))
  }, p1 + 1)
  expect(overlap).toBeLessThan(2)
  errors.check()
})
