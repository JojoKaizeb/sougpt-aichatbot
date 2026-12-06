import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      manifest: {
        name: "SouGPT Workspace",
        short_name: "SouGPT",
        theme_color: "#181818",
        background_color: "#181818",
        display: "standalone",
        icons: [192, 512].map((size) => ({
          src: "/icon-" + size + ".png",
          sizes: size + "x" + size,
          type: "image/png",
        })),
      },
      workbox: {
        globPatterns: [
          "index.html",
          "icon*",
          "manifest.webmanifest",
          "assets/index-*.js",
          "assets/index-*.css",
        ],
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: { port: 5173, strictPort: true },
});
