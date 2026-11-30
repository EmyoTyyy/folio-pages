// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.20.0': {
    fr: [
      'Un document, plusieurs lecteurs : Insertion → Encadré → Bloc repliable (un clic sur le titre l’ouvre ou le ferme) et Bloc à révéler (une réponse, un indice, masqués jusqu’au clic et imprimés en blanc). Chaque titre a une flèche dans la marge pour replier sa partie.',
      'Étiquettes (clic droit → Étiquettes…) : un mot ou un nom et une valeur sur un paragraphe, un élément de liste ou un encadré. Affichage → Variante crée des versions qui cachent certaines étiquettes (« Élève » sans le corrigé) ; on en change d’un clic, aussi depuis la barre d’état et dans une copie en lecture seule. L’impression et les exports suivent ce qui est affiché.',
      'Accueil → Trier → Trier par étiquette… range une sélection ou une liste par valeur (nombres, dates, texte) ; les blocs de même valeur restent ensemble.',
    ],
    en: [
      'One document, several readers: Insert → Callout → Collapsible block (a click on the title opens or closes it) and Reveal block (an answer, a hint, hidden until clicked and printed blank). Each heading has an arrow in the margin to collapse its part.',
      'Tags (right-click → Tags…): a word or a name and a value on a paragraph, a list item or a callout. View → Variant makes versions that hide some tags (“Student” without the answers); switch in one click, also from the status bar and in a read-only copy. Printing and exports follow what is shown.',
      'Home → Sort → Sort by tag… orders a selection or a list by value (numbers, dates, text); blocks with the same value stay together.',
    ],
  },
}
