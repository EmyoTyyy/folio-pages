// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.21.3': {
    fr: [
      'Corrigé (Opera) : l’enregistrement et la mise à jour restaient sur « Enregistrement… », parce qu’Opera ne répond jamais quand on lui demande l’accès à un fichier enregistré lors d’une session précédente. Sans réponse en quelques secondes, Folio Pages demande maintenant où enregistrer ; une écriture qui ne répond pas s’arrête avec un message.',
      'Un titre qui contient une zone de texte n’a plus de flèche de repli : elle semblait replier la zone, et repliait toute la suite du document. « Replier tous les titres » le laisse aussi ouvert.',
      'Chaque commande du ruban, d’un menu ou d’une fenêtre s’annule à part (deux commandes rapprochées ne s’annulaient plus qu’ensemble), et après une fenêtre dont le bouton a disparu, le curseur revient dans le document.',
    ],
    en: [
      'Fixed (Opera): saving and updating stayed on “Saving…”, because Opera never answers when asked for access to a file saved in an earlier session. With no answer within a few seconds, Folio Pages now asks where to save; a write that does not respond ends with a message.',
      'A heading that contains a text box no longer has a fold arrow: it looked as if it folded the box, and it folded the whole rest of the document. “Collapse all headings” leaves it open too.',
      'Each command from the ribbon, a menu or a dialog is undone on its own (two commands close together could only be undone together), and after a dialog whose button has gone, the cursor returns to the document.',
    ],
  },
}
