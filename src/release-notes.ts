// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.21.1': {
    fr: [
      'Corrigé : quand une zone de texte placée au début d’un titre repousse le texte du titre plus bas, la flèche de repli se met devant la première ligne du titre, et non plus à côté du texte de la zone (elle semblait replier la zone).',
      'Corrigé : dans le volet des documents, un glisser commencé juste après un autre n’est plus perdu.',
    ],
    en: [
      'Fixed: when a text box placed at the start of a heading pushes the heading’s text down, the fold arrow now sits in front of the heading’s first line, no longer next to the text box’s text (it looked as if it folded the box).',
      'Fixed: in the documents pane, a drag started right after another one is no longer lost.',
    ],
  },
}
