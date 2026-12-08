// Enregistrement automatique et mise à jour du fichier (Chrome, File System Access) :
// rien ne reste bloqué sur « Enregistrement… », et la mise à jour dit toujours ce qui se passe.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { webcrypto } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { BLANK, caretToEnd, docOfFile, editor, fsState, installFakeFs, makeFile, mod, openEditor, rb, tab, watchErrors } from './helpers'

test.skip(({ browserName }) => browserName !== 'chromium', 'API File System Access (Chrome, Edge)')

test.beforeEach(async ({ context }) => {
  await installFakeFs(context)
  await context.addInitScript(() => {
    if (!localStorage.getItem('folio-pages:settings')) localStorage.setItem('folio-pages:settings', JSON.stringify({ ribbonAutoHide: false, autoSave: true }))
  })
})

// Un fichier à plusieurs documents : chaque export ou impression montre un document temporaire.
const FILE = {
  format: 'folio/doc',
  version: 1,
  id: 'cours-000001',
  meta: { title: 'Cours', lang: 'fr', modified: '2026-12-01T22:47:14.000Z' },
  blocks: [{ type: 'heading', text: 'Chapitre' }, 'Premier paragraphe.'],
  documents: [{ key: 'annexe', meta: { title: 'Annexe' }, blocks: ['Texte de l’annexe.'] }],
}

const status = (page: Page) => page.locator('#fp-status')
const writes = async (page: Page) => (await fsState(page)).writes.length

/** Premier Ctrl+S : le fichier est désigné, l'enregistrement automatique peut commencer. */
async function firstSave(page: Page) {
  await editor(page).click()
  await page.keyboard.press(`${mod}+s`)
  await expect.poll(() => writes(page)).toBe(1)
  await expect(page.locator('#fp-autosave')).not.toHaveClass(/is-pending/)
}

test('fichier à plusieurs documents : un enregistrement automatique pendant un export ne reste plus bloqué sur « Enregistrement… »', async ({ page }, info) => {
  test.setTimeout(60_000)
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'Cours.html', FILE).url)
  await firstSave(page)
  await caretToEnd(page)
  await page.keyboard.type(' Ajout.')
  // L'enregistrement automatique part pendant l'export (comme quand sa minuterie tombe
  // pendant la fabrication d'un gros PDF) : ici, l'onglet passe à l'arrière-plan à ce moment.
  await page.evaluate(() => {
    const ed = document.querySelector('.fp-prose')!
    const mo = new MutationObserver(() => {
      if (ed.getAttribute('contenteditable') !== 'false') return
      mo.disconnect()
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
      delete (document as any).visibilityState
      ;(window as any).__duringExport = true
    })
    mo.observe(ed, { attributes: true, attributeFilter: ['contenteditable'] })
  })
  await page.locator('[data-menu="file"]').click()
  await page.locator('[data-menu-popup="file"] [data-item="export-docx"]').click()
  const dlg = page.locator('[data-dialog="doc-scope"]')
  await dlg.locator('[data-field="scope-all"]').check()
  await dlg.locator('[data-action="ok"]').click()
  await expect(page.locator('.fp-toast').filter({ hasText: 'Exporté' })).toBeVisible({ timeout: 15_000 })
  expect(await page.evaluate(() => (window as any).__duringExport)).toBe(true)
  // Le document est enregistré après l'export, et tout redevient normal.
  const htmlWrites = async () => ((await fsState(page)).writes as { name: string; text: string }[]).filter((w) => w.name === 'Cours.html')
  await expect.poll(async () => (await htmlWrites()).length, { timeout: 8000 }).toBe(2)
  await expect(status(page)).toHaveAttribute('data-state', 'saved')
  expect(JSON.stringify(docOfFile((await htmlWrites())[1].text).blocks)).toContain('Premier paragraphe. Ajout.')
  // L'enregistrement automatique continue.
  await caretToEnd(page)
  await page.keyboard.type(' Encore.')
  await expect.poll(async () => (await htmlWrites()).length, { timeout: 8000 }).toBe(3)
  await expect(status(page)).toHaveAttribute('data-state', 'saved')
  errors.check()
})

test('navigateur qui ne répond pas sur l’accès au fichier (Opera) : Ctrl+S et l’enregistrement automatique se terminent quand même', async ({ page }, info) => {
  test.setTimeout(60_000)
  const errors = watchErrors(page)
  await openEditor(page, makeFile(info, 'Cours.html', FILE).url)
  await page.evaluate(() => ((window as any).__fs.silentPermission = true))
  await firstSave(page)
  await expect(status(page)).toHaveAttribute('data-state', 'saved')
  await caretToEnd(page)
  await page.keyboard.type(' Ajout.')
  await expect.poll(() => writes(page), { timeout: 12_000 }).toBe(2)
  await expect(status(page)).toHaveAttribute('data-state', 'saved')
  await caretToEnd(page)
  await page.keyboard.type(' Encore.')
  await expect.poll(() => writes(page), { timeout: 12_000 }).toBe(3)
  expect((await fsState(page)).pickerCalls).toHaveLength(1)
  errors.check()
})

// --- la mise à jour du fichier ---------------------------------------------------------

const KEY_FILE = process.env.FOLIO_RELEASE_KEY ?? join(homedir(), '.folio-pages', 'release-key.json')
const MANIFEST_URL = 'https://emyotyyy.github.io/folio-pages/release.json'
const NEW = 'https://exemple.org/folio-pages-99.html'
const CORS = { 'access-control-allow-origin': '*' }

async function signed(payload: unknown): Promise<string> {
  const key = JSON.parse(readFileSync(KEY_FILE, 'utf8'))
  const priv = await webcrypto.subtle.importKey('jwk', key.private, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const text = JSON.stringify(payload)
  const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text))).toString('base64')
  return JSON.stringify({ payload: text, sig })
}

/** Une version 99.0.0 à télécharger ; renvoie la liste des téléchargements, avec le nombre de fenêtres « Enregistrer sous » ouvertes à ce moment. */
async function offer(page: Page): Promise<number[]> {
  const app = new Uint8Array(readFileSync(BLANK))
  const sum = Buffer.from(await webcrypto.subtle.digest('SHA-256', app)).toString('hex')
  const body = await signed({ app: 'folio-pages', version: '99.0.0', sha256: sum, url: NEW })
  const downloads: number[] = []
  await page.route(MANIFEST_URL, (r) => r.fulfill({ status: 200, body, headers: CORS }))
  await page.route(NEW, async (r) => {
    downloads.push((await fsState(page)).pickerCalls.length)
    await r.fulfill({ status: 200, body: Buffer.from(app), headers: { ...CORS, 'content-type': 'text/html' } })
  })
  return downloads
}

async function applyUpdate(page: Page) {
  await tab(page, 'help')
  await rb(page, 'check-update')
  await page.locator('[data-dialog="update"] [data-action="apply"]').click()
}

test.describe('mise à jour du fichier', () => {
  test.skip(!existsSync(KEY_FILE), 'pas de clé de signature locale')

  test('le fichier est choisi avant le téléchargement (le navigateur ne montre plus la fenêtre quelques secondes après le clic)', async ({ page }, info) => {
    test.setTimeout(60_000)
    const errors = watchErrors(page)
    await openEditor(page, makeFile(info, 'Cours_Français.html', FILE).url)
    const downloads = await offer(page)
    await applyUpdate(page)
    await expect(page.locator('.fp-toast').filter({ hasText: '99.0.0' })).toBeVisible({ timeout: 15_000 })
    // Au moment du téléchargement, la fenêtre avait déjà été ouverte.
    expect(downloads).toEqual([1])
    const fs = await fsState(page)
    expect(fs.pickerCalls).toEqual([{ suggestedName: 'Cours_Français.html' }])
    expect(fs.writes).toHaveLength(1)
    expect(docOfFile(fs.writes[0].text).id).toBe('cours-000001')
    errors.check()
  })

  test('fichier changé sur le disque depuis l’ouverture : la mise à jour le demande au lieu de ne rien faire', async ({ page }, info) => {
    test.setTimeout(60_000)
    const errors = watchErrors(page)
    await openEditor(page, makeFile(info, 'Cours.html', FILE).url)
    await firstSave(page)
    // Un autre onglet réécrit le fichier.
    await page.evaluate(() => {
      const f = (window as any).__fs.files['Cours.html']
      f.lastModified += 5000
    })
    await offer(page)
    await applyUpdate(page)
    const dlg = page.locator('[data-dialog="conflict"]')
    await expect(dlg).toBeVisible({ timeout: 15_000 })
    await dlg.locator('[data-action="overwrite"]').click()
    await expect(page.locator('.fp-toast').filter({ hasText: '99.0.0' })).toBeVisible()
    expect(await writes(page)).toBe(2)
    errors.check()
  })

  test('un enregistrement en cours : la mise à jour le dit (elle ne reste pas sur « Enregistrement… » sans rien faire)', async ({ page }, info) => {
    test.setTimeout(60_000)
    await openEditor(page, makeFile(info, 'Cours.html', FILE).url)
    await offer(page)
    // Un Ctrl+S dont on n'a pas encore choisi le fichier (fenêtre ouverte), puis « Mettre à jour ».
    await page.evaluate(() => ((window as any).__fs.pickerDelay = 4000))
    await editor(page).click()
    await page.keyboard.press(`${mod}+s`)
    await expect(status(page)).toHaveAttribute('data-state', 'saving')
    await tab(page, 'help')
    await rb(page, 'check-update')
    await page.locator('[data-dialog="update"] [data-action="apply"]').click()
    await expect(page.locator('.fp-toast').filter({ hasText: 'un enregistrement est en cours' })).toBeVisible()
    // Puis l'enregistrement se termine normalement.
    await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 8000 })
  })
})
