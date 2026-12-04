import { defineConfig, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { api, token } from './server/api.ts'
// The Pages build (VITE_STATIC) has no server: it reads the JSON files from server/snapshot.ts.
const serve = !process.env.VITE_STATIC
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  server: { host: '127.0.0.1' },
  plugins: [
    react(),
    tailwind(),
    serve && {
      name: 'omni-api',
      // shortcut: the API only runs inside the Vite dev server, move it to node:http when the app gets packaged.
      // This runs ahead of Vite's own middleware, so api.ts does its own host check.
      configureServer: (server: ViteDevServer) => void server.middlewares.use('/api', api),
      transformIndexHtml: (html: string) => html.replace('</head>', `<meta name="omni-token" content="${token}"></head>`),
    },
  ],
})
