// Notes de version embarquées : celles de cette version seulement, montrées
// une fois après une mise à jour (et à la demande, Aide → Nouveautés).
// L'historique est sur le site (docs/release-notes.html) : le build y ajoute
// ces notes (scripts/changelog.ts).

export const RELEASE_NOTES: Record<string, { fr: string[]; en: string[] }> = {
  '0.21.2': {
    fr: [
      'Corrigé : dans un fichier à plusieurs documents, un enregistrement (automatique ou Ctrl+S) pendant un export ou une impression restait bloqué sur « Enregistrement… », et plus rien ne s’enregistrait ni ne se mettait à jour. Il attend maintenant la fin de l’export.',
      'Mise à jour du fichier : le fichier est choisi (ou l’accès demandé) avant le téléchargement, que le navigateur refusait parfois ; un fichier modifié ailleurs entre-temps est signalé, comme un enregistrement en cours ou un accès refusé ; un téléchargement qui ne répond plus s’arrête avec un message.',
      'Enregistrement : une autre copie du même document (téléchargée, déplacée) n’est plus réécrite à la place du fichier ouvert. Si le navigateur permet déjà d’écrire dans le fichier, l’enregistrement automatique reprend dès l’ouverture.',
    ],
    en: [
      'Fixed: in a file with several documents, a save (automatic or Ctrl+S) during an export or a print stayed stuck on “Saving…”, and nothing could be saved or updated afterwards. It now waits for the export to finish.',
      'File update: the file is chosen (or access requested) before the download, which the browser sometimes refused; a file changed elsewhere in the meantime is reported, as is a save in progress or a refused access; a download that stops responding ends with a message.',
      'Saving: another copy of the same document (downloaded, moved) is no longer overwritten instead of the open file. If the browser already allows writing to the file, autosave resumes as soon as it opens.',
    ],
  },
}
