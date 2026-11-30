// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.19.1': {
    fr: [
      'Corrigé : sous Linux, le premier enregistrement (et l’enregistrement automatique) pouvait créer « Nom.html.html » au lieu de réécrire « Nom.html ». Le fichier reprend le nom proposé ; même chose pour les exports .docx.',
    ],
    en: [
      'Fixed: on Linux, the first save (and AutoSave) could create “Name.html.html” instead of writing “Name.html”. The file now keeps the suggested name; same for .docx exports.',
    ],
  },
}
