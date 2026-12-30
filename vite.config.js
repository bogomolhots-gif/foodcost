import { readFileSync } from 'node:fs'
import { stockNotices } from './scripts/stock-notices.mjs'
import { defineConfig, loadEnv } from 'vite'
import { foodApiOrigin } from './src/food-origin.js'
import { PRODUCTION_ORIGIN, RESERVE_ORIGIN } from './src/tbf-route.js'
import react from '@vitejs/plugin-react'

// The local OCR worker loads <language>.traineddata.gz by name. Keep the
// language files beside the hashed bundles without preloading them.
const models = new Map(['rus', 'eng'].map(code => [
  'assets/ocr-v1/' + code + '.traineddata.gz',
  new URL('./node_modules/@tesseract.js-data/' + code + '/4.0.0_best_int/' + code + '.traineddata.gz', import.meta.url),
]))

const ocrAssets = {
  name: 'food-ocr-assets',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'stock-notices.txt', source: stockNotices() })
    for (const [fileName, path] of models) this.emitFile({ type: 'asset', fileName, source: readFileSync(path) })
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const file = models.get(request.url.slice(server.config.base.length))
      if (!file) return next()
      response.setHeader('Content-Type', 'application/octet-stream')
      response.end(readFileSync(file))
    })
  },
}

export default defineConfig(({ mode }) => {
  const { VITE_TBF_API_ORIGIN } = loadEnv(mode, import.meta.dirname, 'VITE_TBF_')
  const apiOrigin = foodApiOrigin(VITE_TBF_API_ORIGIN)
  return {
    plugins: [react(), ocrAssets, {
      name: 'food-api-preconnect',
      transformIndexHtml() {
        const hosts = mode === 'production' && apiOrigin === PRODUCTION_ORIGIN
          ? [apiOrigin, RESERVE_ORIGIN] : [apiOrigin]
        return hosts.map(href => ({
          tag: 'link', attrs: { rel: 'preconnect', href, crossorigin: 'anonymous' }, injectTo: 'head-prepend',
        }))
      },
    }],
    base: '/foodcost/',
    // Keep the React runtime cacheable when only station code changes.
    build: {
      rollupOptions: {
        output: {
          manualChunks: { 'react-core': ['react', 'react-dom/client', 'react/jsx-runtime'] },
        },
      },
    },
    define: { 'import.meta.env.VITE_TBF_API_ORIGIN': JSON.stringify(apiOrigin) },
  }
})
