import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/* Отдельный конфиг для тестов: build-настройки (base:'/foodcost/') не трогаем.
   calc.test.js гоняется в node, App.test.jsx — в jsdom (докблок в самом файле). */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    include: ["src/**/*.test.{js,jsx}"],
  },
});
