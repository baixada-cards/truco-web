import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SUPPORTED_LOCALES } from '../src/i18n/locales.ts'
import { GUIDE_CHAPTERS } from '../src/guide/chapters.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const publicDir = path.join(root, 'public')
const staticDir = path.join(root, '.next', 'static')
const manifestPath = path.join(publicDir, 'offline', 'shell-manifest.js')

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const lists = await Promise.all(entries.map(async (entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? listFiles(file) : entry.isFile() ? [file] : []
  }))
  return lists.flat()
}

function assetUrl(file, directory, prefix) {
  return prefix + path.relative(directory, file).split(path.sep).map(encodeURIComponent).join('/')
}

const buildId = (await readFile(path.join(root, '.next', 'BUILD_ID'), 'utf8')).trim()
if (!buildId) throw new Error('Missing Next.js build ID')

const staticAssets = (await listFiles(staticDir))
  .filter((file) => !file.endsWith('.map'))
  .map((file) => assetUrl(file, staticDir, '/_next/static/'))

const publicAssets = (await listFiles(publicDir))
  .filter((file) => {
    const relative = path.relative(publicDir, file)
    return /^(arrival|audio|brand|icons|portraits)[/\\]/.test(relative) && /\.(m4a|mp3|wav|webp|svg|png|jpg|jpeg|woff2?)$/i.test(file)
      || /^(truco-wordmark\.svg|favicon\.ico|favicon\.png|apple-touch-icon\.png)$/.test(relative)
  })
  .map((file) => assetUrl(file, publicDir, '/'))

const engineAssets = ['/offline/worker.js', '/offline/engine.wasm']
for (const asset of engineAssets) {
  // The offline engine must exist even when the visitor has never played.
  await readFile(path.join(publicDir, asset))
}

const manifest = {
  buildId,
  assets: [...new Set([...staticAssets, ...publicAssets, ...engineAssets])].sort(),
  pages: SUPPORTED_LOCALES.flatMap((locale) => [`/${locale}`, `/${locale}/history`]),
  optionalPages: ['/en/lab/study/guide', ...GUIDE_CHAPTERS.map((chapter) => `/en/lab/study/guide/${chapter}`)],
}

await mkdir(path.dirname(manifestPath), { recursive: true })
await writeFile(manifestPath, `self.TRUCO_OFFLINE_SHELL = ${JSON.stringify(manifest)};\n`)
console.log(`Offline shell ${buildId}: ${manifest.assets.length} assets, ${manifest.pages.length} required pages`)
