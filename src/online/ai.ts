// Demander à une IA (Claude, ChatGPT) dans une fenêtre à côté du document.
//
// Ces sites refusent d'être affichés dans une autre page (X-Frame-Options,
// frame-ancestors) : Folio Pages ouvre donc leur site dans une fenêtre à part,
// avec la demande et le document copiés dans le presse-papiers (et dans
// l'adresse quand ils sont assez courts). La réponse revient par un collage :
// un document JSON remplace le document (annulable), du Markdown remplace la
// sélection. Rien ne part sans le geste de l'utilisateur ; aucune clé.

/** `prefill` : le site lit la demande dans son adresse (?q=) ; sinon elle est seulement copiée. */
export const AI_SITES = {
  claude: { name: 'Claude', url: 'https://claude.ai/new', prefill: true },
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/', prefill: true },
  mistral: { name: 'Le Chat (Mistral)', url: 'https://chat.mistral.ai/chat', prefill: true },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app', prefill: false },
} as const
export type AiSite = keyof typeof AI_SITES

/** Au-delà, l'adresse serait refusée ou tronquée : la demande passe seulement par le presse-papiers. */
export const MAX_URL_PROMPT = 6000

const GUIDE = 'https://emyotyyy.github.io/folio-pages/agents.md'

export interface PromptInput {
  request: string
  /** Le document en JSON compact (tout le document). */
  json?: string
  /** Le passage sélectionné, en texte (au lieu du document). */
  selection?: string
  lang: string
}

/** Actions rapides de l'onglet IA : une demande toute prête ; `selection` : elle porte plutôt sur un passage. */
export const AI_QUICK = {
  improve: { selection: true, fr: 'Améliore le style de ce texte : plus clair, plus fluide, sans changer le sens.', en: 'Improve the style of this text: clearer, smoother, same meaning.' },
  proofread: { selection: true, fr: 'Corrige l’orthographe, la grammaire et la ponctuation, sans rien changer d’autre.', en: 'Fix spelling, grammar and punctuation, and change nothing else.' },
  shorten: { selection: true, fr: 'Raccourcis ce texte d’environ un tiers, en gardant l’essentiel.', en: 'Shorten this text by about a third, keeping what matters.' },
  expand: { selection: true, fr: 'Développe ce texte avec plus de détails et d’exemples.', en: 'Expand this text with more detail and examples.' },
  formal: { selection: true, fr: 'Réécris ce texte sur un ton plus formel et professionnel.', en: 'Rewrite this text in a more formal, professional tone.' },
  simple: { selection: true, fr: 'Réécris ce texte plus simplement, pour un large public.', en: 'Rewrite this text more simply, for a wide audience.' },
  translateEn: { selection: true, fr: 'Traduis ce texte en anglais.', en: 'Translate this text into English.' },
  translateFr: { selection: true, fr: 'Traduis ce texte en français.', en: 'Translate this text into French.' },
  continue: { selection: false, fr: 'Continue le document là où il s’arrête, dans le même style (deux ou trois paragraphes).', en: 'Continue the document where it stops, in the same style (two or three paragraphs).' },
  summary: { selection: false, fr: 'Ajoute au début un résumé du document en cinq lignes au plus.', en: 'Add a summary of the document at the start, five lines at most.' },
  outline: { selection: false, fr: 'Réorganise le document avec de vrais titres et sous-titres, sans changer le texte.', en: 'Organise the document with real headings and subheadings, without changing the text.' },
  conclusion: { selection: false, fr: 'Ajoute une conclusion de deux paragraphes à la fin.', en: 'Add a two-paragraph conclusion at the end.' },
} as const
export type AiQuick = keyof typeof AI_QUICK

/** La demande envoyée à l'IA : la consigne, ce qu'on attend en retour, puis le contenu. */
export function buildPrompt(o: PromptInput): string {
  const fr = o.lang.startsWith('fr')
  const request = o.request.trim().slice(0, 4000)
  if (o.selection !== undefined) {
    return fr
      ? `${request}\n\nVoici le passage concerné, extrait d’un document Folio Pages. Réponds avec le passage réécrit en Markdown, dans un seul bloc \`\`\`markdown, sans commentaire autour.\n\n\`\`\`markdown\n${o.selection}\n\`\`\``
      : `${request}\n\nHere is the passage, from a Folio Pages document. Reply with the rewritten passage in Markdown, in a single \`\`\`markdown block, with no comment around it.\n\n\`\`\`markdown\n${o.selection}\n\`\`\``
  }
  return fr
    ? `${request}\n\nVoici le document, au format JSON de Folio Pages (format « folio/doc », version 1 ; guide : ${GUIDE}). Réponds avec le document complet mis à jour, dans le même format, dans un seul bloc \`\`\`json. Garde telles quelles les références « asset:… » des images. Utilise de vrais titres (type « heading »), des tableaux pour les données, des équations LaTeX.\n\n\`\`\`json\n${o.json ?? ''}\n\`\`\``
    : `${request}\n\nHere is the document, in Folio Pages JSON (format "folio/doc", version 1; guide: ${GUIDE}). Reply with the complete updated document, in the same format, in a single \`\`\`json block. Keep "asset:…" image references as they are. Use real headings (type "heading"), tables for data, LaTeX equations.\n\n\`\`\`json\n${o.json ?? ''}\n\`\`\``
}

/** Adresse du site, avec la demande quand elle est assez courte ; sinon le site seul (la demande est à coller). */
export function siteUrl(site: AiSite, prompt: string): { url: string; prefilled: boolean } {
  const base = AI_SITES[site].url
  const q = encodeURIComponent(prompt)
  if (AI_SITES[site].prefill && q.length <= MAX_URL_PROMPT) return { url: `${base}?q=${q}`, prefilled: true }
  return { url: base, prefilled: false }
}

export type AiAnswer = { kind: 'json'; json: string } | { kind: 'markdown'; md: string } | { kind: 'bad' }

/** La réponse collée : un document JSON (bloc ```json ou objet nu), sinon du Markdown (bloc ```markdown ou texte). */
export function extractAnswer(text: string): AiAnswer | null {
  const s = text.replace(/\r\n?/g, '\n').trim().slice(0, 50_000_000)
  if (!s) return null
  const fence = (lang: string) => new RegExp('```' + lang + '[^\\n]*\\n([\\s\\S]*?)\\n```').exec(s)?.[1]
  const json = fence('json') ?? fence('JSON')
  const asDoc = (candidate: string | undefined) => {
    if (!candidate) return null
    const c = candidate.trim()
    if (!c.startsWith('{')) return null
    try {
      const v = JSON.parse(c)
      return v && typeof v === 'object' && ('blocks' in v || 'markdown' in v || v.format === 'folio/doc') ? c : null
    } catch {
      // Un JSON un peu abîmé : le chargeur sait réparer et dira ce qui a été ignoré.
      return /"(blocks|format)"\s*:/.test(c) ? c : null
    }
  }
  const doc = asDoc(json) ?? asDoc(s) ?? asDoc(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1))
  if (doc) return { kind: 'json', json: doc }
  // Un bloc ```json qui ne se lit pas (réponse coupée…) : jamais collé tel quel dans le texte.
  if (json !== undefined) return { kind: 'bad' }
  const md = fence('markdown') ?? fence('md') ?? fence('')
  return { kind: 'markdown', md: (md ?? s).trim() }
}
