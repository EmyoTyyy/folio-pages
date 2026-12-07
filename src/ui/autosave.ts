// Enregistrement automatique (Chrome, Edge) : un interrupteur dans la barre de
// titre. Allumé, le fichier est réécrit deux secondes après la dernière
// modification, et aussi quand on quitte l'onglet. L'allumer ne demande rien :
// si le navigateur n'a pas encore le droit d'écrire le fichier (ouvert d'un
// double-clic), le prochain Ctrl+S le lui donne une fois pour toutes, puis tout
// est automatique. Sans écriture en place (Firefox, Safari), l'interrupteur est
// grisé : chaque enregistrement y est un téléchargement.

import type { FolioApp } from '../app'
import { t } from '../i18n/i18n'
import { settings, updateSettings } from '../settings'
import { toast } from './dialog'
import { h } from './dom'

/** Délai entre la dernière modification et l'enregistrement. */
export const AUTOSAVE_DELAY = 2000

/** L'interrupteur est allumé (le réglage), même si le fichier n'est pas encore désigné. */
export const autoSaveWanted = (app: FolioApp): boolean => settings().autoSave && app.writesInPlace && !app.lockedReadOnly
/** Il écrit vraiment : allumé, et le fichier désigné. */
export const autoSaveOn = (app: FolioApp): boolean => autoSaveWanted(app) && app.hasFileHandle

export async function toggleAutoSave(app: FolioApp): Promise<void> {
  if (!app.writesInPlace) {
    toast(t('autosave.unsupported'), { kind: 'info' })
    return
  }
  if (autoSaveWanted(app)) {
    updateSettings({ autoSave: false })
    app.notifyUi()
    return
  }
  // Rien à choisir : allumé tout de suite. Sans fichier désigné, le prochain Ctrl+S le désignera.
  updateSettings({ autoSave: true })
  app.notifyUi()
  toast(t(app.hasFileHandle ? 'autosave.on' : 'autosave.onPending'), { kind: 'success' })
  if (app.hasFileHandle && app.dirty && !app.isSaving) void app.save()
}

export function installAutoSave(app: FolioApp): HTMLElement {
  const sw = h('button', { type: 'button', class: 'fp-autosave', id: 'fp-autosave', role: 'switch', 'aria-checked': 'false' }, h('span', { class: 'fp-autosave__track' }, h('span', { class: 'fp-autosave__thumb' })), h('span', { class: 'fp-autosave__label' }))
  sw.addEventListener('click', () => void toggleAutoSave(app))
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastDoc = app.state.doc
  const run = async () => {
    timer = null
    if (!autoSaveOn(app) || !app.dirty) return
    if (app.isSaving) {
      timer = setTimeout(() => void run(), AUTOSAVE_DELAY)
      return
    }
    const r = await app.save()
    // Accès retiré, fichier déplacé… : on s'arrête et on le dit.
    if (r && (r.kind === 'denied' || r.kind === 'error')) {
      updateSettings({ autoSave: false })
      toast(t('autosave.stopped'), { kind: 'error' })
      app.notifyUi()
    }
  }
  const render = () => {
    const on = autoSaveWanted(app)
    sw.setAttribute('aria-checked', String(on))
    sw.classList.toggle('is-on', on)
    sw.classList.toggle('is-pending', on && !app.hasFileHandle)
    sw.disabled = !app.writesInPlace || app.lockedReadOnly
    ;(sw.lastChild as HTMLElement).textContent = t('autosave.label')
    sw.title = !app.writesInPlace ? t('autosave.unsupported') : !on ? t('autosave.offHint') : app.hasFileHandle ? t('autosave.onHint', { name: app.savedName ?? '' }) : t('autosave.pendingHint')
  }
  app.onChange(() => {
    render()
    if (app.state.doc === lastDoc) return
    lastDoc = app.state.doc
    if (!autoSaveOn(app)) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void run(), AUTOSAVE_DELAY)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && autoSaveOn(app) && app.dirty) {
      if (timer) clearTimeout(timer)
      void run()
    }
  })
  render()
  // Le fichier déjà permis (Chrome : « Autoriser à chaque visite ») : l'enregistrement automatique part sans attendre Ctrl+S.
  if (autoSaveWanted(app) && !app.hasFileHandle) void app.reconnectQuietly().then((ok) => ok && app.notifyUi())
  return sw
}
