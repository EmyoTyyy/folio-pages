// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.19.0': {
    fr: [
      'Objets : premier plan, arrière-plan et grouper depuis l’onglet de l’image ; Maj+clic sur une image l’ajoute aux formes choisies. Habillage → Position fixe sur la page : la forme ou l’image reste à sa place quand le texte bouge. Accueil → Sélectionner → Sélectionner les objets : un rectangle tiré sur la page les prend tous, même derrière le texte.',
      'Images : Couleur transparente (un clic sur le fond uni d’un logo l’efface), Rogner selon une forme (ellipse, étoile, cœur…), Remplissage → Image pour une forme, et Modifier les points d’habillage pour dessiner le contour que suit le texte. Tout passe en .docx.',
      'Les en-têtes et pieds de page reçoivent des formes et des images (un logo, un bandeau, un fond de page). Une note de bas de page trop longue continue en bas de la page suivante.',
      'Enregistrement automatique : l’interrupteur s’allume tout de suite (un Ctrl+S, une fois, désigne le fichier si le navigateur ne le connaît pas encore). Volet Documents : les boutons ajoutent au même niveau que l’élément choisi, et montrent où avant d’ajouter ; les volets s’ouvrent en glissant. Corrigés : les images d’un document secondaire déclarées dans le fichier s’affichent, et « Détails » d’un avertissement ne plante plus.',
      'Plus rapide sur les gros documents (la frappe, environ trois fois moins de travail par lettre sur 300 pages) et plus solide : un problème imprévu garde aussitôt une copie de secours et le dit, avec des détails à copier pour le signaler.',
    ],
    en: [
      'Objects: Bring Forward, Send Backward and Group from the picture tab; Shift+click a picture to add it to the chosen shapes. Wrap Text → Fix Position on Page keeps a shape or picture in place when the text moves. Home → Select → Select Objects: drag a rectangle on the page to take them all, even behind the text.',
      'Pictures: Transparent Color (one click on the plain background of a logo removes it), Crop to Shape (ellipse, star, heart…), Shape Fill → Picture, and Edit Wrap Points to draw the outline the text follows. All of it goes to .docx.',
      'Headers and footers take shapes and pictures (a logo, a banner, a page background). A footnote too long for its page continues at the bottom of the next one.',
      'AutoSave: the switch turns on at once (one Ctrl+S picks the file if the browser does not know it yet). Documents pane: its buttons add at the same level as the chosen item and show where first; side panes slide open. Fixed: pictures of a secondary document declared in the file now show, and a warning’s “Details” no longer crashes.',
      'Faster on large documents (typing does about three times less work per letter on 300 pages) and sturdier: an unexpected problem saves a backup copy at once and says so, with details to copy into a report.',
    ],
  },
}
