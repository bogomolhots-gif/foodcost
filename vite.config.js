import { defineConfig, loadEnv } from 'vite'
import { foodApiOrigin } from './src/food-origin.js'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const { VITE_TBF_API_ORIGIN } = loadEnv(mode, import.meta.dirname, 'VITE_TBF_')
  const apiOrigin = foodApiOrigin(VITE_TBF_API_ORIGIN)
  return {
    plugins: [react(), {
      name: 'food-api-preconnect',
      transformIndexHtml() {
        return [{ tag: 'link', attrs: { rel: 'preconnect', href: apiOrigin, crossorigin: 'anonymous' }, injectTo: 'head-prepend' }]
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
