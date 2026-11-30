// Notes de version : le fichier n'embarque que celles de sa version
// (src/release-notes.ts) ; l'historique complet vit sur le site.
// À chaque build, les notes de la version en cours rejoignent
// docs/release-notes.json, d'où la page docs/release-notes.html est refaite.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_NOTES } from '../src/release-notes'

type Notes = { fr: string[]; en: string[] }
const root = fileURLToPath(new URL('..', import.meta.url))
const version: string = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const histFile = join(root, 'docs', 'release-notes.json')
const history: Record<string, Notes> = JSON.parse(readFileSync(histFile, 'utf8'))

const current = Object.keys(RELEASE_NOTES)
if (current.length !== 1 || current[0] !== version) {
  console.error(`changelog : src/release-notes.ts doit contenir les notes de la version ${version}, et elles seules (trouvé : ${current.join(', ') || 'rien'}).`)
  process.exit(1)
}
history[version] = RELEASE_NOTES[version]

const num = (v: string) => v.split('.').map(Number)
const cmp = (a: string, b: string) => {
  const [x, y] = [num(a), num(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}
const versions = Object.keys(history).sort((a, b) => cmp(b, a))
const sorted = Object.fromEntries(versions.map((v) => [v, history[v]]))
writeFileSync(histFile, JSON.stringify(sorted, null, 2) + '\n')

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const list = (items: string[]) => `<ul>\n${items.map((n) => `            <li>${esc(n)}</li>`).join('\n')}\n          </ul>`
const sections = versions
  .map(
    (v) => `        <section class="notes__version" id="v${esc(v)}">
          <h2>Version ${esc(v)}</h2>
          ${list(sorted[v].en)}
          <details lang="fr">
            <summary>En français</summary>
            ${list(sorted[v].fr)}
          </details>
        </section>`,
  )
  .join('\n')

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Release notes · Folio Pages</title>
    <meta name="description" content="What changed in each version of Folio Pages, the free word processor in a single HTML file." />
    <meta name="color-scheme" content="light dark" />
    <link rel="icon" href="assets/mark.svg" type="image/svg+xml" />
    <link rel="canonical" href="https://emyotyyy.github.io/folio-pages/release-notes.html" />
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <main id="main" class="notes">
      <div class="wrap">
        <p class="notes__back"><a href="./">← Folio Pages</a></p>
        <h1>Release notes</h1>
        <p class="notes__lead">Each file only carries the notes of its own version (Help → What’s new). Here is the whole history, newest first. <span lang="fr">Notes en français sous chaque version.</span></p>
${sections}
      </div>
    </main>
    <footer class="footer">
      <div class="wrap">
        <p>Folio Pages is free software under the MIT licence.</p>
        <nav aria-label="Project">
          <a href="https://github.com/EmyoTyyy/folio-pages" rel="noopener">Source</a>
          <a href="https://github.com/EmyoTyyy/folio-pages/issues" rel="noopener">Issues</a>
        </nav>
      </div>
    </footer>
  </body>
</html>
`
writeFileSync(join(root, 'docs', 'release-notes.html'), page)
console.log(`docs/release-notes.html : ${versions.length} versions`)
