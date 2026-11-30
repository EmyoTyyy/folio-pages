import { defineConfig } from '@playwright/test'

// Les tests ouvrent le vrai fichier construit (dist/folio-pages.html) en file://,
// exactement comme un utilisateur qui double-clique dessus.
export default defineConfig({
  testDir: 'tests/e2e',
  // 45 s : quelques tests font beaucoup (impression, exports) et tout tourne en parallèle.
  timeout: 45_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    viewport: { width: 1280, height: 900 },
    locale: 'fr-FR',
    // Pas de trace par défaut : l'enregistrer pour chaque test (même s'il passe) ralentit tout et
    // faisait déborder la fermeture des tests lourds. FOLIO_TRACE=1 la remet (en cas d'échec).
    trace: process.env.FOLIO_TRACE ? 'retain-on-failure' : 'off',
  },
  projects: [
    // En local : le Chrome installé. En CI : le Chromium de Playwright (mêmes API).
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'chromium-ci', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
})
