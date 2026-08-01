import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // имя репозитория со слэшами с обеих сторон.
  // Без этого GitHub Pages отдаст белый экран.
  base: '/foodcost/',
})
