// « Couleur transparente » (onglet Format de l'image) : les pixels d'à peu près
// cette couleur deviennent transparents (un fond blanc uni disparaît). L'image
// du document ne change pas : l'affichage utilise une copie calculée ici (et
// gardée), les exports reçoivent une image recalculée (voir ui/exportprep.ts).

/** Écart (sur 255, par canal) en dessous duquel un pixel est la couleur ; au-delà, il redevient opaque peu à peu. */
export const KEY_TOLERANCE = 28
const SOFT = 28

const cache = new Map<string, Promise<string | null>>()

/** Les octets RGBA : la couleur `hex` devient transparente (bords adoucis). */
export function keyPixels(data: Uint8ClampedArray, hex: string): void {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return
  const v = parseInt(m[1], 16)
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255]
  for (let i = 0; i < data.length; i += 4) {
    const d = Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b))
    if (d <= KEY_TOLERANCE) data[i + 3] = 0
    else if (d < KEY_TOLERANCE + SOFT) data[i + 3] = Math.round((data[i + 3] * (d - KEY_TOLERANCE)) / SOFT)
  }
}

async function decode(src: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.decoding = 'async'
  img.src = src
  await img.decode()
  return img
}

/** L'image avec sa couleur transparente, en PNG (URI data:) ; null si elle ne se lit pas. */
export async function keyedPng(src: string, hex: string, maxSide = 4000): Promise<{ uri: string; bytes: Uint8Array } | null> {
  try {
    const img = await decode(src)
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * k))
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * k))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    g.drawImage(img, 0, 0, w, h)
    const pixels = g.getImageData(0, 0, w, h)
    keyPixels(pixels.data, hex)
    g.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
    if (!blob) return null
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { uri: `data:image/png;base64,${btoa(bin)}`, bytes }
  } catch {
    return null
  }
}

/** Pour l'affichage : une adresse de l'image recalculée (gardée tant que la page est ouverte). */
export function keyedSrc(src: string, hex: string): Promise<string | null> {
  const key = `${hex}\u0000${src.length}\u0000${src.slice(0, 64)}\u0000${src.slice(-64)}`
  let hit = cache.get(key)
  if (!hit) {
    hit = keyedPng(src, hex, 2400).then(async (r) => (r ? URL.createObjectURL(new Blob([r.bytes as BlobPart], { type: 'image/png' })) : null))
    cache.set(key, hit)
  }
  return hit
}

/** Montre `src` dans `img`, avec sa couleur transparente s'il y en a une (l'original d'abord, la copie dès qu'elle est prête). */
export function showPicture(img: HTMLImageElement, src: string, hex: string | null | undefined): void {
  const token = `${hex ?? ''}:${src.length}:${src.slice(-32)}`
  img.dataset.keyed = token
  if (!hex) {
    if (img.getAttribute('src') !== src) img.src = src
    return
  }
  if (!img.getAttribute('src')) img.src = src
  void keyedSrc(src, hex).then((url) => {
    if (url && img.dataset.keyed === token) img.src = url
  })
}

/** La couleur d'un point de l'image (coordonnées dans l'image affichée `img`, px CSS), lue dans l'original `original`, en #rrggbb. */
export async function pixelColor(original: string, img: HTMLImageElement, x: number, y: number): Promise<string | null> {
  try {
    const src = await decode(original)
    const w = img.offsetWidth || img.width
    const h = img.offsetHeight || img.height
    if (!w || !h) return null
    const px = Math.min(src.naturalWidth - 1, Math.max(0, Math.floor((x / w) * src.naturalWidth)))
    const py = Math.min(src.naturalHeight - 1, Math.max(0, Math.floor((y / h) * src.naturalHeight)))
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    g.drawImage(src, px, py, 1, 1, 0, 0, 1, 1)
    const [r, gg, b] = g.getImageData(0, 0, 1, 1).data
    return '#' + [r, gg, b].map((c) => c.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}
