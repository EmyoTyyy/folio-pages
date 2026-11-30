// Gros document : environ 300 pages (titres, paragraphes, tableaux, images,
// notes, commentaires). On mesure l'ouverture, la pagination, la frappe,
// l'enregistrement et le défilement ; chaque mesure a un plafond, pour qu'une
// lenteur nouvelle se voie tout de suite.

import { expect, test } from '@playwright/test'
import { editor, makeFile, openEditor, watchErrors } from './helpers'

test.describe.configure({ timeout: 180_000 })

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGNgYGD4z8DAwMDAAAAPAQH/WD0ZJwAAAABJRU5ErkJggg=='
const LOREM = 'Le principe est simple : un fichier qui est à la fois l’éditeur et le document, que l’on ouvre, modifie et enregistre sans rien installer. '

function bigDoc() {
  const blocks: unknown[] = [{ type: 'toc' }]
  for (let ch = 1; ch <= 40; ch++) {
    blocks.push({ type: 'heading', level: 1, text: `Chapitre ${ch}` })
    for (let s = 1; s <= 3; s++) {
      blocks.push({ type: 'heading', level: 2, text: `Partie ${ch}.${s}` })
      for (let p = 0; p < 14; p++) {
        const content: unknown[] = [{ text: LOREM.repeat(4) }, { text: 'gras', bold: true }, { text: ' et ' }, { text: 'italique', italic: true }, { text: '.' }]
        if (p === 4) content.push({ type: 'note', blocks: [`Note du chapitre ${ch}, partie ${s}.`] })
        blocks.push({ content })
      }
      if (s === 2) blocks.push({ type: 'table', header: true, rows: [['Mesure', 'Valeur', 'Écart'], ...Array.from({ length: 6 }, (_, i) => [`Ligne ${i + 1}`, String(i * 7), `${i}%`])] })
    }
    blocks.push({ type: 'image', src: 'asset:px', alt: 'Motif', width: 200, align: 'center', wrap: 'none', caption: [{ text: `Figure ${ch}` }] })
    blocks.push({ type: 'equation', tex: '\\int_0^1 x^2\\,dx = \\frac{1}{3}' })
  }
  return { format: 'folio/doc', version: 1, meta: { title: 'Gros document', lang: 'fr' }, assets: { px: PNG }, blocks }
}

test('300 pages : ouverture, pagination, frappe, enregistrement et défilement restent rapides', async ({ page, browserName }, info) => {
  const errors = watchErrors(page)
  const file = makeFile(info, 'gros.html', bigDoc())
  const t0 = Date.now()
  await openEditor(page, file.url)
  const opened = Date.now() - t0
  // Pagination terminée : le nombre de pages ne bouge plus pendant une seconde (et dépasse 280).
  const count = async () => Number(/(\d+)\s*$/.exec((await page.locator('#fp-pages').textContent()) ?? '')?.[1] ?? 0)
  let pages = 0
  let stableSince = Date.now()
  let paginated = 0
  for (const end = Date.now() + 90_000; Date.now() < end; ) {
    const n = await count()
    if (n !== pages) {
      pages = n
      stableSince = Date.now()
      paginated = Date.now() - t0
    } else if (Date.now() - stableSince > 1000) break
    await page.waitForTimeout(100)
  }
  expect(pages).toBeGreaterThan(280)

  // Frappe au milieu du document, dans un paragraphe puis dans un titre (qui change la table
  // des matières) : du caractère tapé à son affichage.
  const typeAt = async (target: ReturnType<typeof editor>) => {
    await target.scrollIntoViewIfNeeded()
    await target.click()
    await page.keyboard.press('End')
    return page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
      // Ce qui change ailleurs que dans le paragraphe tapé (indépendant de la vitesse de la machine).
      const here = getSelection()!.anchorNode!.parentElement!.closest('p, h1, h2, h3, li')!
      const outside = new Set<string>()
      const mo = new MutationObserver((list) => {
        for (const m of list) {
          const el = (m.target.nodeType === 1 ? m.target : m.target.parentElement) as Element | null
          if (!el || here.contains(el)) continue
          outside.add(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''))
        }
      })
      mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
      const firstEntry = document.querySelector('.fp-toc__entry')
      const times: number[] = []
      for (let i = 0; i < 30; i++) {
        const t = performance.now()
        document.execCommand('insertText', false, 'x')
        await frame()
        times.push(performance.now() - t)
      }
      await new Promise((r) => setTimeout(r, 400))
      mo.disconnect()
      times.sort((a, b) => a - b)
      return { median: Math.round(times[15]), worst: Math.round(times[29]), outside: [...outside].sort(), tocKept: !!firstEntry?.isConnected }
    })
  }
  const typing = await typeAt(editor(page).locator('p').nth(900))
  const typingHeading = await typeAt(editor(page).locator('h2', { hasText: /^Partie 15\.2$/ }))
  await expect(editor(page).locator('h2', { hasText: 'Partie 15.2' + 'x'.repeat(30) })).toBeVisible()
  await expect(page.locator('.fp-toc')).toContainText('Partie 15.2' + 'x'.repeat(30))

  // Enregistrement : le fichier entier, sérialisé.
  const save = await page.evaluate(() => {
    const t = performance.now()
    const html = (window as any).folio.serialize() as string
    return { ms: performance.now() - t, kb: Math.round(html.length / 1024) }
  })

  // Défilement jusqu'à la fin, puis retour au début.
  const scroll = await page.evaluate(async () => {
    const box = document.querySelector('.fp-scroll, #fp-scroll, .fp-workspace') as HTMLElement | null
    const el = box ?? document.scrollingElement!
    const t = performance.now()
    el.scrollTop = el.scrollHeight
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    el.scrollTop = 0
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return performance.now() - t
  })

  const brief = (x: typeof typing) => ({ median: x.median, worst: x.worst, outside: x.outside.length })
  const report = { browserName, pages, opened, paginated, typing: brief(typing), typingHeading: brief(typingHeading), save, scroll: Math.round(scroll) }
  console.log('gros document :', JSON.stringify(report))
  info.annotations.push({ type: 'perf', description: JSON.stringify(report) })

  expect(opened).toBeLessThan(15_000)
  expect(paginated).toBeLessThan(40_000)
  // Mesuré en 0.19 : 30 à 55 ms seul, jusqu'à 115 ms quand toute la suite tourne en parallèle.
  // Les plafonds ne servent qu'aux grosses régressions ; les vérifications ci-dessous, elles,
  // ne dépendent pas de la vitesse de la machine.
  expect(typing.median).toBeLessThan(250)
  expect(typingHeading.median).toBeLessThan(300)
  expect(Math.max(typing.worst, typingHeading.worst)).toBeLessThan(1500)
  // Ce qui coûtait cher avant 0.19, vérifié sans dépendre de la vitesse de la machine :
  // la feuille d'impression réécrite à chaque frappe (tout le style recalculé), les 300
  // feuilles redessinées à chaque pause, la table des matières reconstruite.
  for (const t of [typing, typingHeading]) {
    expect(t.outside.filter((x) => x.startsWith('style') || x.startsWith('head'))).toEqual([])
    expect(t.outside).not.toContain('div.fp-sheets')
  }
  // La table des matières garde ses entrées (mises à jour sur place, pas reconstruites).
  expect(typing.tocKept && typingHeading.tocKept).toBe(true)
  expect(save.ms).toBeLessThan(3_000)
  expect(scroll).toBeLessThan(3_000)
  errors.check()
})
