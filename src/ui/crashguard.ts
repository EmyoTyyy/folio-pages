// Filet de sécurité : une erreur imprévue après le démarrage ne doit ni passer
// inaperçue, ni laisser croire que le travail est perdu. On écrit tout de suite
// la copie de secours (si le document a changé), puis on le dit, avec de quoi
// signaler le problème (détails à copier) et recharger (la copie est alors
// proposée à la réouverture). Aucune donnée ne quitte l'ordinateur.

import type { FolioApp } from '../app'
import { t } from '../i18n/i18n'
import { APP_VERSION } from '../update'
import { openDialog, toast } from './dialog'
import { h } from './dom'

export interface CaughtError {
  at: number
  message: string
  stack: string
}

/** Les dernières erreurs vues (pour les détails), les plus récentes à la fin. */
const caught: CaughtError[] = []
const KEEP = 8
/** Une seule bulle par rafale d'erreurs. */
const QUIET_MS = 20_000
let lastToast = 0

/** Erreurs sans rapport avec le document : bruit du navigateur, d'une extension, ou geste annulé. */
export function isNoise(message: string, source: string, name: string): boolean {
  if (/ResizeObserver loop/i.test(message)) return true
  if (/^Script error\.?$/i.test(message.trim())) return true
  if (/^(chrome|moz|safari(-web)?)-extension:/i.test(source)) return true
  // Fenêtre de fichier fermée, permission refusée, chargement interrompu : l'utilisateur l'a voulu.
  if (name === 'AbortError' || name === 'NotAllowedError') return true
  return false
}

function describe(reason: unknown): { message: string; stack: string; name: string } {
  if (reason instanceof Error) return { message: reason.message || reason.name, stack: reason.stack ?? '', name: reason.name }
  if (reason && typeof reason === 'object' && 'message' in reason) return { message: String((reason as { message: unknown }).message), stack: '', name: String((reason as { name?: unknown }).name ?? '') }
  return { message: String(reason), stack: '', name: '' }
}

/** Le texte à copier pour signaler le problème (sans le contenu du document). */
export function errorReport(): string {
  const lines = [`Folio Pages ${APP_VERSION}`, navigator.userAgent, '']
  for (const e of caught) lines.push(`[${new Date(e.at).toISOString()}] ${e.message}`, e.stack ? e.stack.split('\n').slice(0, 8).join('\n') : '', '')
  return lines.join('\n').trim()
}

export const caughtErrors = (): readonly CaughtError[] => caught

function detailsDialog(app: FolioApp): void {
  const text = errorReport()
  const pre = h('pre', { class: 'fp-crash__details', 'data-field': 'crash-details' }, text)
  openDialog({
    name: 'crash',
    title: t('crash.title'),
    body: [h('p', {}, t('crash.body')), pre],
    actions: [
      {
        label: t('crash.copy'),
        value: 'copy',
        run: async () => {
          try {
            await navigator.clipboard.writeText(text)
            toast(t('crash.copied'), { kind: 'success' })
          } catch {
            // Presse-papiers refusé : le texte reste sélectionnable dans la fenêtre.
            getSelection()?.selectAllChildren(pre)
          }
          return false
        },
      },
      {
        label: t('crash.reload'),
        value: 'reload',
        run: async () => {
          await app.writeSnapshot(false).catch(() => false)
          location.reload()
        },
      },
      { label: t('action.close'), value: 'close', primary: true },
    ],
  })
}

async function handle(app: FolioApp, reason: unknown, source = ''): Promise<void> {
  const d = describe(reason)
  if (isNoise(d.message, source, d.name)) return
  caught.push({ at: Date.now(), message: d.message.slice(0, 500), stack: d.stack.slice(0, 4000) })
  if (caught.length > KEEP) caught.shift()
  // La copie de secours d'abord : si la suite casse aussi, le travail est déjà à l'abri.
  let saved = false
  try {
    saved = await app.writeSnapshot(false)
  } catch {
    saved = false
  }
  const now = Date.now()
  if (now - lastToast < QUIET_MS) return
  lastToast = now
  toast(t(saved ? 'crash.toastSaved' : 'crash.toast'), { kind: 'error', timeout: 15000, action: { label: t('action.details'), run: () => detailsDialog(app) } })
}

/** Branché une fois, au démarrage de l'éditeur. Ne masque pas l'erreur (la console la montre toujours). */
export function installCrashGuard(app: FolioApp): void {
  window.addEventListener('error', (e) => {
    // Une ressource qui ne charge pas (image) n'est pas une erreur du programme.
    if (!(e instanceof ErrorEvent)) return
    void handle(app, e.error ?? e.message, e.filename ?? '')
  })
  window.addEventListener('unhandledrejection', (e) => void handle(app, e.reason))
}
