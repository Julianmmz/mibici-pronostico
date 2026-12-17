import { createReadStream, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** En desarrollo sirve ../data (o MIBICI_DATA_DIR) en /data/, para probar con datos locales. */
function localData(): Plugin {
  const root = resolve(process.env.MIBICI_DATA_DIR ?? resolve(__dirname, '../data'))
  return {
    name: 'local-data',
    configureServer(server) {
      server.middlewares.use('/data', (req, res, next) => {
        const file = join(root, decodeURIComponent((req.url ?? '').split('?')[0]))
        if (!file.startsWith(root) || !existsSync(file)) return next()
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'text/csv; charset=utf-8')
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1200 },
  plugins: [localData()],
})
