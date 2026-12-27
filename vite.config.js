import { defineConfig, loadEnv } from 'vite'
import { foodApiOrigin } from './src/food-origin.js'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const { VITE_TBF_API_ORIGIN } = loadEnv(mode, import.meta.dirname, 'VITE_TBF_')
  return {
    plugins: [react()],
    base: '/foodcost/',
    define: { 'import.meta.env.VITE_TBF_API_ORIGIN': JSON.stringify(foodApiOrigin(VITE_TBF_API_ORIGIN)) },
  }
})
