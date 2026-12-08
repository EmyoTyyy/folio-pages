// Enregistrement du fichier (mécanique reprise de Bento, MIT).
//
//   - Chrome, Edge : API File System Access. Au premier enregistrement on
//     demande où enregistrer, puis on réécrit ce fichier. Le fichier choisi est
//     mémorisé (IndexedDB) pour être réécrit en place après réouverture.
//   - Firefox, Safari : téléchargement d'une copie à jour.
//
// Avant de réécrire, on vérifie que personne d'autre n'a modifié le fichier
// depuis notre dernier enregistrement : on ne détruit pas le travail d'autrui.

import { idbDelete, idbGet, idbPut, STORES } from './idb'
import { extractDocBlock } from './shell'
import { t } from '../i18n/i18n'

/**
 * Délais d'attente du navigateur (ms). Opera ne répond jamais quand on demande l'accès à un
 * fichier mémorisé d'une session précédente (ni même s'il est permis) : sans délai,
 * l'enregistrement resterait sur « Enregistrement… » pour toujours.
 */
export const BROWSER_WAIT = { query: 3000, request: 30_000, file: 8000, write: 60_000 }
const NO_ANSWER = Symbol('pas de réponse')

/** La réponse du navigateur, ou NO_ANSWER s'il ne répond pas dans le délai. */
function within<T>(p: Promise<T>, ms: number): Promise<T | typeof NO_ANSWER> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(NO_ANSWER), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/** Comme within, mais une absence de réponse devient une erreur (écriture sur le disque). */
async function answered<T>(p: Promise<T>, ms: number): Promise<T> {
  const r = await within(p, ms)
  if (r === NO_ANSWER) throw new Error(t('save.noAnswer'))
  return r
}

interface Writable {
  write(data: Blob): Promise<void>
  close(): Promise<void>
  abort?(): Promise<void>
}

/** Ce que l'application utilise d'un FileSystemFileHandle. */
export interface FsHandle {
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<Writable>
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
  move?(name: string): Promise<void>
}

/**
 * Certains sélecteurs (Chrome sous Linux) ajoutent l'extension à un nom qui
 * l'a déjà : on propose « Cours.html », le fichier s'appelle « Cours.html.html ».
 * Si c'est bien notre nom plus une extension en double, on rend au fichier le
 * nom proposé (sans effet si le navigateur ne sait pas renommer).
 */
export async function undoubleExtension(handle: FsHandle, suggested: string): Promise<void> {
  const ext = /\.[a-z0-9]{1,8}$/i.exec(suggested)?.[0]
  if (!ext || typeof handle.move !== 'function') return
  if (handle.name.toLowerCase() !== (suggested + ext).toLowerCase()) return
  try {
    await handle.move(suggested)
  } catch {
    /* on garde le nom donné par le navigateur */
  }
}

/**
 * Ce texte de fichier est-il celui de ce document (pour réécrire un fichier mémorisé) ?
 * Même identifiant, et même date de modification que le fichier ouvert ou le dernier
 * écrit : une autre copie du document (téléchargée, déplacée…) a le même identifiant
 * mais pas forcément le même contenu. `blank` : une application vide (sans document).
 */
export function holdsDocument(text: string, id: string, modified: string | undefined, blank: boolean): boolean {
  const block = extractDocBlock(text)
  if (block === null) return false
  if (block === '') return blank
  const m = /"id"\s*:\s*"([A-Za-z0-9_-]{6,64})"/.exec(block)
  if (!m || m[1] !== id) return false
  if (!modified) return true
  try {
    const doc = JSON.parse(block) as { format?: string; meta?: { modified?: string } }
    // Un fichier chiffré ne montre pas sa date : l'identifiant suffit.
    return doc.format === 'folio/enc' || doc.meta?.modified === modified
  } catch {
    return false
  }
}

type Picker = (o: {
  suggestedName?: string
  id?: string
  startIn?: string
  types?: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FsHandle>

export type SaveOutcome =
  | { kind: 'saved'; name: string }
  | { kind: 'downloaded'; name: string }
  | { kind: 'cancelled' }
  | { kind: 'conflict'; name: string }
  | { kind: 'denied' }
  | { kind: 'error'; message: string }

const picker = (): Picker | null => {
  const p = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker
  return typeof p === 'function' ? p.bind(window) : null
}

/** Le navigateur sait-il réécrire un fichier ? */
export const canWriteInPlace = () => picker() !== null

/** Nom de fichier sûr à partir d'un titre. */
export function fileNameFor(title: string, fallback = 'Document'): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100)
    .trim()
  return (base || fallback) + '.html'
}

/** Nom du fichier ouvert, d'après son adresse, s'il s'agit d'un .html. */
export function openedFileName(): string | null {
  try {
    const last = decodeURIComponent(new URL(location.href).pathname.split('/').pop() ?? '')
    return /\.html?$/i.test(last) ? last : null
  } catch {
    return null
  }
}

export function downloadFile(html: string, name: string, type = 'text/html'): void {
  const url = URL.createObjectURL(new Blob([html], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

interface Stamp {
  lastModified: number
  size: number
}

interface StoredHandle {
  docId: string
  handle: FsHandle
  name: string
}

const errName = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '')
const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

export interface SaverOptions {
  docId: () => string
  /** Nom proposé au premier enregistrement. */
  suggestedName: () => string
  /** Ce texte de fichier contient-il bien ce document ? (avant de réutiliser un fichier mémorisé) */
  belongs: (fileText: string) => boolean
}

export class Saver {
  private handle: FsHandle | null = null
  private stamp: Stamp | null = null
  private reconnectTried = false
  /** Fichier choisi par prepare(), pas encore écrit. */
  private picked: { handle: FsHandle; suggested: string } | null = null
  /** Le fichier vient d'une session précédente (mémorisé), pas de la fenêtre « Enregistrer sous ». */
  private remembered = false
  /** Fichier choisi dont le navigateur ne dit pas s'il est permis : on y écrit sans redemander. */
  private trusted: FsHandle | null = null

  constructor(private opts: SaverOptions) {}

  get fileName(): string | null {
    return this.handle?.name ?? null
  }

  get hasHandle(): boolean {
    return this.handle !== null
  }

  /** Le fichier où l'on écrit (pour la liste des fichiers récents). */
  get currentHandle(): FsHandle | null {
    return this.handle
  }

  /** Reprend un fichier ouvert (sélecteur, fichiers récents) : on le réécrira en place. */
  async adopt(handle: FsHandle): Promise<void> {
    this.handle = handle
    this.reconnectTried = true
    this.stamp = await readStamp(handle)
    void this.persist(handle)
  }

  /** Oublie le fichier courant (nouvelle identité de document, par exemple). */
  forget(): void {
    this.handle = null
    this.stamp = null
    this.picked = null
    this.remembered = false
  }

  /**
   * Avant un travail long (télécharger une mise à jour) : retrouver le fichier, obtenir le
   * droit d'y écrire, ou demander où il est, tant que le clic de l'utilisateur compte encore
   * (le navigateur refuse ces fenêtres quelques secondes après lui). null : prêt à écrire.
   */
  async prepare(name?: string): Promise<SaveOutcome | null> {
    const pick = picker()
    if (!pick) return null
    try {
      if (!this.handle && !this.reconnectTried) {
        this.reconnectTried = true
        await this.reconnect()
      }
      if (this.handle) return (await this.permitted(this.handle, this.remembered)) ? null : { kind: 'denied' }
      const suggested = name ?? this.opts.suggestedName()
      const handle = await this.pickFile(pick, suggested)
      if (!handle) return { kind: 'cancelled' }
      this.picked = { handle, suggested }
      return null
    } catch (e) {
      if (errName(e) === 'NotAllowedError' || errName(e) === 'SecurityError') return { kind: 'denied' }
      return { kind: 'error', message: errMessage(e) }
    }
  }

  /** `name` : le nom proposé à la place de celui du document (mise à jour : le fichier ouvert). */
  async save(html: string, force = false, name?: string): Promise<SaveOutcome> {
    const suggested = name ?? this.opts.suggestedName()
    const pick = picker()
    if (!pick) {
      const name = suggested
      downloadFile(html, name)
      return { kind: 'downloaded', name }
    }
    try {
      if (this.picked) {
        const p = this.picked
        this.picked = null
        return await this.writeNew(p.handle, html, p.suggested)
      }
      if (!this.handle && !this.reconnectTried) {
        this.reconnectTried = true
        await this.reconnect()
      }
      if (!this.handle) {
        const handle = await this.pickFile(pick, suggested)
        if (!handle) return { kind: 'cancelled' }
        return await this.writeNew(handle, html, suggested)
      }
      const handle = this.handle
      if (!(await this.permitted(handle, this.remembered))) return { kind: 'denied' }
      if (!force && this.stamp && (await this.changedOnDisk(handle))) return { kind: 'conflict', name: handle.name }
      await this.write(handle, html)
      void this.persist(handle)
      return { kind: 'saved', name: handle.name }
    } catch (e) {
      if (errName(e) === 'NotAllowedError' || errName(e) === 'SecurityError') return { kind: 'denied' }
      return { kind: 'error', message: errMessage(e) }
    }
  }

  /** La fenêtre « Enregistrer sous » ; null si on l'a fermée. */
  private async pickFile(pick: Picker, suggested: string): Promise<FsHandle | null> {
    try {
      return await pick({
        suggestedName: suggested,
        id: 'folio-pages',
        types: [{ description: 'Folio Pages', accept: { 'text/html': ['.html'] } }],
      })
    } catch (e) {
      if (errName(e) === 'AbortError') return null
      throw e
    }
  }

  /** Premier enregistrement dans un fichier choisi : on l'écrit, puis on s'en souvient. */
  private async writeNew(handle: FsHandle, html: string, suggested: string): Promise<SaveOutcome> {
    await this.write(handle, html)
    if (handle.name !== suggested) {
      await undoubleExtension(handle, suggested)
      this.stamp = await readStamp(handle)
    }
    this.handle = handle
    this.remembered = false
    void this.persist(handle)
    return { kind: 'saved', name: handle.name }
  }

  private async write(handle: FsHandle, html: string): Promise<void> {
    // Laisser l'interface se rafraîchir avant l'écriture sur le disque.
    await new Promise((r) => setTimeout(r, 0))
    const w = await answered(handle.createWritable(), BROWSER_WAIT.write)
    try {
      await answered(w.write(new Blob([html], { type: 'text/html' })), BROWSER_WAIT.write)
      await answered(w.close(), BROWSER_WAIT.write)
    } catch (e) {
      try {
        await w.abort?.()
      } catch {
        /* rien */
      }
      throw e
    }
    this.stamp = await readStamp(handle)
  }

  private async changedOnDisk(handle: FsHandle): Promise<boolean> {
    const now = await readStamp(handle)
    if (!now || !this.stamp) return false
    return now.lastModified !== this.stamp.lastModified || now.size !== this.stamp.size
  }

  /**
   * Peut-on écrire dans ce fichier (en le demandant au besoin) ? Un navigateur qui ne répond
   * pas : un fichier mémorisé est laissé de côté (on demandera où enregistrer) ; un fichier
   * choisi dans cette session est essayé tel quel (l'écriture dira s'il est refusé).
   */
  private async permitted(handle: FsHandle, remembered: boolean): Promise<boolean> {
    if (!handle.queryPermission || this.trusted === handle) return true
    const q = await within(handle.queryPermission({ mode: 'readwrite' }), BROWSER_WAIT.query)
    if (q === 'granted') return true
    if (q === NO_ANSWER) {
      if (remembered) return false
      this.trusted = handle
      return true
    }
    if (!handle.requestPermission) return false
    return (await within(handle.requestPermission({ mode: 'readwrite' }), BROWSER_WAIT.request)) === 'granted'
  }

  /**
   * À l'ouverture : le fichier mémorisé, seulement si le navigateur permet déjà d'y écrire
   * (rien n'est demandé). L'enregistrement automatique peut alors commencer tout de suite.
   */
  async reconnectQuietly(): Promise<boolean> {
    if (this.handle || this.reconnectTried || !picker()) return this.handle !== null
    const stored = await idbGet<StoredHandle>(STORES.handles, this.opts.docId())
    const handle = stored?.handle
    if (!handle || typeof handle.getFile !== 'function' || typeof handle.queryPermission !== 'function') return false
    try {
      if ((await within(handle.queryPermission({ mode: 'readwrite' }), BROWSER_WAIT.query)) !== 'granted') return false
      const file = await within(handle.getFile(), BROWSER_WAIT.file)
      if (file === NO_ANSWER || this.handle || !this.opts.belongs(await file.text())) return false
      this.handle = handle
      this.remembered = true
      this.stamp = { lastModified: file.lastModified, size: file.size }
      this.reconnectTried = true
      return true
    } catch {
      return false
    }
  }

  /** Retrouve le fichier où ce document a déjà été enregistré, s'il contient bien ce document. */
  private async reconnect(): Promise<void> {
    const stored = await idbGet<StoredHandle>(STORES.handles, this.opts.docId())
    if (!stored || !stored.handle || typeof stored.handle.getFile !== 'function') return
    try {
      if (!(await this.permitted(stored.handle, true))) return
      const file = await within(stored.handle.getFile(), BROWSER_WAIT.file)
      if (file === NO_ANSWER) return
      if (!this.opts.belongs(await file.text())) {
        await idbDelete(STORES.handles, this.opts.docId())
        return
      }
      this.handle = stored.handle
      this.remembered = true
      this.stamp = { lastModified: file.lastModified, size: file.size }
    } catch {
      /* fichier déplacé ou supprimé : on redemandera où enregistrer */
    }
  }

  private async persist(handle: FsHandle): Promise<void> {
    // Seul un vrai FileSystemFileHandle se range dans IndexedDB ; sinon l'écriture échoue sans conséquence.
    await idbPut(STORES.handles, { docId: this.opts.docId(), handle, name: handle.name })
  }
}

async function readStamp(handle: FsHandle): Promise<Stamp | null> {
  try {
    const f = await within(handle.getFile(), BROWSER_WAIT.file)
    if (f === NO_ANSWER) return null
    return { lastModified: f.lastModified, size: f.size }
  } catch {
    return null
  }
}
