// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.21.0': {
    fr: [
      'Tableaux : Disposition → Formule calcule dans une cellule (SUM(ABOVE), AVERAGE(LEFT), B2*C2…), avec un format de nombre, et se met à jour quand les nombres changent ; double-clic pour la modifier. Insertion → Tableau → Convertir le texte en tableau, et Disposition → Convertir en texte.',
      'Rechercher et remplacer : Format (gras, italique, surligné, un style…) pour chercher ou pour remplacer, et Spécial (^t tabulation, ^l saut de ligne, ^# chiffre, ^& texte trouvé…).',
      'Révéler la mise en forme (Maj+F1, clic droit) : la mise en forme du curseur et d’où elle vient (appliquée, style, thème). Les liens ont une info-bulle ; clic droit → Copier le lien vers cet emplacement.',
      'Formes : Affichage → Quadrillage (les formes s’y aimantent), zones de texte liées (le texte continue de l’une à l’autre), texte d’une forme d’un groupe modifiable sans dégrouper ; clic droit sur une image : grouper, premier plan, arrière-plan, modifier.',
      'Onglet IA : actions rapides (corriger, raccourcir, traduire, continuer…), Le Chat et Gemini, « Copier la demande seulement », demandes récentes ; tout le document est envoyé par défaut. Disposition du tableau : les neuf places du texte dans la cellule, et un alignement personnalisé en pourcentage, avec aperçu.',
      'Corrigés : coller la réponse d’une IA ne remplace plus un sommaire choisi d’un clic ; le tableau ne tremble plus au survol des colonnes ; les volets vont jusqu’à la barre d’état et le clic droit y ouvre le menu de l’interface ; un second clic referme un menu ; retirer le mot de passe le demande ; ruban sans débordement, flèches des boutons à menu alignées ; la couleur des icônes s’ouvre à côté de son bouton ; une zone de texte ancrée dans un titre garde le style Normal et ne montre plus la flèche de repli ; le titre d’un bloc repliable l’ouvre d’un clic ; Ctrl+F1 replie le ruban.',
    ],
    en: [
      'Tables: Layout → Formula computes in a cell (SUM(ABOVE), AVERAGE(LEFT), B2*C2…), with a number format, and updates when the numbers change; double-click to edit it. Insert → Table → Convert Text to Table, and Layout → Convert to Text.',
      'Find and replace: Format (bold, italic, highlighted, a style…) to find or to replace with, and Special (^t tab, ^l line break, ^# digit, ^& found text…).',
      'Reveal Formatting (Shift+F1, right-click): the formatting at the cursor and where it comes from (direct, style, theme). Links take a ScreenTip; right-click → Copy Link to This Location.',
      'Shapes: View → Gridlines (shapes snap to them), linked text boxes (the text continues from one to the next), text of a shape in a group editable without ungrouping; right-click a picture: group, bring to front, send to back, edit.',
      'AI tab: quick actions (proofread, shorten, translate, continue…), Le Chat and Gemini, “Copy the request only”, recent requests; the whole document is sent by default. Table Layout: the nine places of the text in the cell, and a custom alignment in percent, with a preview.',
      'Fixed: pasting an AI answer no longer replaces a table of contents selected with a click; tables no longer shake when hovering columns; side panes reach the status bar and right-clicking them opens the interface menu; a second click closes a menu; removing the password asks for it; nothing overflows the ribbon, menu-button arrows line up; the icon colour opens next to its button; a text box anchored in a heading keeps the Normal style and no longer shows the fold arrow; a collapsible block’s title opens it in one click; Ctrl+F1 collapses the ribbon.',
    ],
  },
}
