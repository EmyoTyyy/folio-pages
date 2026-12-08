// Enregistrement dans le fichier : reconnaître le bon fichier (pas une autre copie du
// document), le retrouver à l'ouverture sans rien demander, et tout préparer avant un
// travail long (la mise à jour), tant que le clic de l'utilisateur compte encore.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Le magasin des fichiers mémorisés (IndexedDB) : une simple table ici.
const stored = new Map<string, unknown>()
vi.mock('../../src/file/idb', () => ({
  STORES: { handles: 'handles' },
  idbGet: async (_s: string, key: string) => stored.get(key),
  idbPut: async (_s: string, v: { docId: string }) => void stored.set(v.docId, v),
  idbDelete: async (_s: string, key: string) => void stored.delete(key),
}))

const { BROWSER_WAIT, holdsDocument, Saver } = await import('../../src/file/save')

const file = (doc: unknown) => `<!doctype html><html><head><meta name="generator" content="folio-pages 0.21.1" /></head><body><script type="application/folio+json" id="folio-doc">\n${JSON.stringify(doc)}\n</script></body></html>`
const DOC = (modified: string) => ({ format: 'folio/doc', version: 1, id: 'cours-000001', meta: { title: 'Cours', modified }, blocks: ['Texte'] })

describe('holdsDocument : le fichier de ce document, pas une autre copie', () => {
  it('même identifiant et même date : oui ; autre date (une autre copie) : non', () => {
    expect(holdsDocument(file(DOC('2026-12-01T22:47:14.000Z')), 'cours-000001', '2026-12-01T22:47:14.000Z', false)).toBe(true)
    expect(holdsDocument(file(DOC('2026-11-20T10:00:00.000Z')), 'cours-000001', '2026-12-01T22:47:14.000Z', false)).toBe(false)
  })
  it('autre identifiant : non ; sans date connue : l’identifiant suffit', () => {
    expect(holdsDocument(file(DOC('x')), 'autre-000001', 'x', false)).toBe(false)
    expect(holdsDocument(file(DOC('2026-11-20T10:00:00.000Z')), 'cours-000001', '', false)).toBe(true)
    expect(holdsDocument(file(DOC('2026-11-20T10:00:00.000Z')), 'cours-000001', undefined, false)).toBe(true)
  })
  it('fichier chiffré : l’identifiant suffit ; application vide : seulement pour un document vide ; autre fichier : non', () => {
    expect(holdsDocument(file({ format: 'folio/enc', v: 1, id: 'cours-000001', salt: 'a', iv: 'b', data: 'c' }), 'cours-000001', '2026-12-01T22:47:14.000Z', false)).toBe(true)
    const blank = '<script type="application/folio+json" id="folio-doc"></script>'
    expect(holdsDocument(blank, 'cours-000001', 'x', true)).toBe(true)
    expect(holdsDocument(blank, 'cours-000001', 'x', false)).toBe(false)
    expect(holdsDocument('<html>rien</html>', 'cours-000001', 'x', false)).toBe(false)
  })
})

/** Un faux fichier du disque, avec le droit d'y écrire. */
function fakeHandle(name: string, text: string, permission: PermissionState) {
  const h = {
    kind: 'file',
    name,
    text,
    lastModified: 1000,
    permission,
    requests: 0,
    writes: [] as string[],
    async getFile() {
      // Ce que le navigateur rend (un File) : son texte, sa date, sa taille.
      return { name: h.name, lastModified: h.lastModified, size: h.text.length, text: async () => h.text }
    },
    async queryPermission() {
      return h.permission
    },
    async requestPermission() {
      h.requests++
      h.permission = 'granted'
      return h.permission
    },
    async createWritable() {
      let buf = ''
      return {
        async write(b: Blob) {
          buf += await b.text()
        },
        async close() {
          h.text = buf
          h.lastModified++
          h.writes.push(buf)
        },
      }
    },
  }
  return h
}

describe('Saver', () => {
  const MOD = '2026-12-01T22:47:14.000Z'
  let picks: string[]
  let picked: ReturnType<typeof fakeHandle>
  const saver = (modified = MOD) => new Saver({ docId: () => 'cours-000001', suggestedName: () => 'Cours.html', belongs: (t) => holdsDocument(t, 'cours-000001', modified, false) })
  beforeEach(() => {
    stored.clear()
    picks = []
    picked = fakeHandle('Cours.html', '', 'granted')
    ;(globalThis as any).window = globalThis
    ;(globalThis as any).showSaveFilePicker = async (o: { suggestedName: string }) => {
      picks.push(o.suggestedName)
      return picked
    }
  })
  afterEach(() => {
    delete (globalThis as any).showSaveFilePicker
  })

  it('à l’ouverture : le fichier mémorisé est repris s’il est déjà permis, sans rien demander', async () => {
    const h = fakeHandle('Cours.html', file(DOC(MOD)), 'granted')
    stored.set('cours-000001', { docId: 'cours-000001', handle: h, name: h.name })
    const s = saver()
    expect(await s.reconnectQuietly()).toBe(true)
    expect(s.hasHandle).toBe(true)
    expect(h.requests).toBe(0)
    // Puis l'enregistrement écrit dedans, sans fenêtre.
    expect(await s.save(file(DOC('2026-12-07T09:00:00.000Z')))).toEqual({ kind: 'saved', name: 'Cours.html' })
    expect(h.writes).toHaveLength(1)
    expect(picks).toEqual([])
  })

  it('à l’ouverture : pas encore permis, ou une autre copie du document : rien n’est repris ni demandé', async () => {
    const h = fakeHandle('Cours.html', file(DOC(MOD)), 'prompt')
    stored.set('cours-000001', { docId: 'cours-000001', handle: h, name: h.name })
    const s = saver()
    expect(await s.reconnectQuietly()).toBe(false)
    expect(h.requests).toBe(0)
    expect(s.hasHandle).toBe(false)
    // Une copie plus ancienne (téléchargée, par exemple) : jamais réécrite à la place du fichier ouvert.
    const old = fakeHandle('Cours.html', file(DOC('2026-11-20T10:00:00.000Z')), 'granted')
    stored.set('cours-000001', { docId: 'cours-000001', handle: old, name: old.name })
    const s2 = saver()
    expect(await s2.reconnectQuietly()).toBe(false)
    expect(await s2.save(file(DOC('2026-12-07T09:00:00.000Z')))).toEqual({ kind: 'saved', name: 'Cours.html' })
    expect(old.writes).toEqual([])
    expect(picks).toEqual(['Cours.html'])
  })

  it('prepare() : la fenêtre « Enregistrer sous » s’ouvre avant le travail long ; l’écriture suit sans la rouvrir', async () => {
    const s = saver()
    expect(await s.prepare('Cours_Français.html')).toBeNull()
    expect(picks).toEqual(['Cours_Français.html'])
    expect(picked.writes).toEqual([])
    expect(await s.save('<html>nouveau</html>', false, 'Cours_Français.html')).toEqual({ kind: 'saved', name: 'Cours.html' })
    expect(picked.writes).toEqual(['<html>nouveau</html>'])
    expect(picks).toHaveLength(1)
  })

  it('prepare() : le fichier mémorisé demande le droit d’écrire tout de suite ; fenêtre fermée : annulé', async () => {
    const h = fakeHandle('Cours.html', file(DOC(MOD)), 'prompt')
    stored.set('cours-000001', { docId: 'cours-000001', handle: h, name: h.name })
    const s = saver()
    expect(await s.prepare()).toBeNull()
    expect(h.requests).toBe(1)
    expect(picks).toEqual([])
    const s2 = new Saver({ docId: () => 'autre-000001', suggestedName: () => 'X.html', belongs: () => false })
    ;(globalThis as any).showSaveFilePicker = async () => {
      throw new DOMException('fermée', 'AbortError')
    }
    expect(await s2.prepare()).toEqual({ kind: 'cancelled' })
  })

  describe('un navigateur qui ne répond pas (Opera : accès à un fichier mémorisé)', () => {
    const waits = { ...BROWSER_WAIT }
    beforeEach(() => Object.assign(BROWSER_WAIT, { query: 30, request: 60, file: 30, write: 60 }))
    afterEach(() => Object.assign(BROWSER_WAIT, waits))
    const never = () => new Promise<never>(() => {})

    it('le fichier mémorisé est laissé de côté : la fenêtre « Enregistrer sous » s’ouvre, l’enregistrement se termine', async () => {
      const h = fakeHandle('Cours_Français.html', file(DOC(MOD)), 'prompt')
      h.queryPermission = never
      h.requestPermission = never
      stored.set('cours-000001', { docId: 'cours-000001', handle: h, name: h.name })
      const s = saver()
      expect(await s.reconnectQuietly()).toBe(false)
      expect(await s.save('<html>v2</html>', false, 'Cours_Français.html')).toEqual({ kind: 'saved', name: 'Cours.html' })
      expect(picks).toEqual(['Cours_Français.html'])
      expect(picked.writes).toEqual(['<html>v2</html>'])
      // Mise à jour : même chose, avant le téléchargement.
      const s2 = saver()
      expect(await s2.prepare('Cours_Français.html')).toBeNull()
      expect(picks).toHaveLength(2)
    })

    it('le fichier choisi dans la session, sans réponse sur l’accès : on y écrit quand même, puis sans redemander', async () => {
      picked.queryPermission = never
      const s = saver()
      expect((await s.save('<html>1</html>')).kind).toBe('saved')
      expect((await s.save('<html>2</html>')).kind).toBe('saved')
      expect((await s.save('<html>3</html>')).kind).toBe('saved')
      expect(picked.writes).toEqual(['<html>1</html>', '<html>2</html>', '<html>3</html>'])
      expect(picks).toHaveLength(1)
    })

    it('une écriture qui ne répond pas : une erreur, pas une attente sans fin', async () => {
      picked.createWritable = never
      const out = await saver().save('<html>x</html>')
      expect(out.kind).toBe('error')
    })
  })
})
