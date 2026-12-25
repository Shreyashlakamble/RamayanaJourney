import { resolve } from 'node:path'
import express from 'express'
import mysql from 'mysql2/promise'
import { readFile } from 'node:fs/promises'

export function gallery(db, origin) {
  const app = express()
  const cdn = new URL(origin)
  if (cdn.protocol !== 'https:') throw Error('HTTPS media domain required')
  // Only public gallery data. Share concurrent reads within this Node process.
  const pages = new Map()
  function readPage(slug, cursor) {
    const key = slug + ':' + cursor
    const cached = pages.get(key)
    if (cached && cached.expires > Date.now()) return cached
    pages.delete(key)
    if (pages.size >= 256) pages.delete(pages.keys().next().value)
    const entry = {
      expires: Date.now() + 60000,
      result: db.execute(
        'SELECT id, object_key, title, video FROM journey_media WHERE slug=? AND id>? ORDER BY id LIMIT 25',
        [slug,cursor])
    }
    pages.set(key,entry)
    entry.result.catch(() => {
      if (pages.get(key) === entry) pages.delete(key)
    })
    return entry
  }
  app.get('/api/media/:slug', async (req,res) => {
    const {slug} = req.params
    const after = req.query.after ?? '0'
    if (!/^[a-z0-9-]{1,120}$/.test(slug) || typeof after !== 'string' || !/^\d{1,10}$/.test(after))
      return res.sendStatus(400)
    const page = readPage(slug,Number(after))
    const [rows] = await page.result
    const ttl = Math.max(0,Math.floor((page.expires - Date.now()) / 1000))
    const items = rows.slice(0,24).map(row => ({
      id:String(row.id), title:row.title, alt:row.title || slug,
      src:cdn.origin+'/'+row.object_key+'/full.webp',
      mediaRoot:cdn.origin+'/'+row.object_key,
      video:Boolean(row.video)
    }))
    res.set('Cache-Control','public, max-age=' + ttl).json({
      items, next:rows.length > 24 ? rows[23].id : null
    })
  })
  if (process.env.CLIENT_DIST) {
    const root = resolve(process.env.CLIENT_DIST)
    app.use(express.static(root, {
      setHeaders(res, path) {
        // Long caching is safe only for Vite's versioned JS and CSS bundles.
        if (/[-][a-zA-Z0-9_-]{8,}\.(js|css)$/.test(path) && path.startsWith(resolve(root,'assets') + '/'))
          res.set('Cache-Control','public, max-age=31536000, immutable')
        else res.set('Cache-Control','no-cache')
      }
    }))
    app.get(['/', '/journey', '/locations/:slug'], (req,res) => {
      res.set('Cache-Control','no-cache').sendFile('index.html',{root,cacheControl:false})
    })
  }
  app.use((error,req,res,next) => {
    console.error(error.code || 'Gallery error')
    res.set('Cache-Control','no-store').sendStatus(500)
  })
  return app
}

async function sync(db) {
  const lines = (await readFile('published.ndjson','utf8')).split('\n').filter(Boolean)
  const records = lines.map(line => JSON.parse(line))
  for (const row of records) {
    if (row.destination !== process.env.MEDIA_DESTINATION ||
        !/^gallery\/v1\/[a-f0-9]{64}$/.test(row.key) ||
        !/^[a-z0-9-]{1,120}$/.test(row.slug) || typeof row.video !== 'boolean' ||
        typeof row.title !== 'string' || row.title.length > 200) throw Error('Invalid record or wrong destination')
  }
  await db.query(`CREATE TABLE IF NOT EXISTS journey_media (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(120) NOT NULL,
    object_key VARCHAR(100) NOT NULL,
    title VARCHAR(200) NOT NULL,
    video TINYINT(1) NOT NULL,
    UNIQUE KEY membership (slug,object_key),
    KEY pagination (slug,id)
  ) CHARACTER SET utf8mb4`)
  for (const r of records) {
    await db.execute('INSERT INTO journey_media (slug,object_key,title,video) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE title=?',
      [r.slug,r.key,r.title,r.video,r.title])
  }
  console.log('Synced',records.length,'entries')
}

if (import.meta.main) {
  try { process.loadEnvFile('.env') } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL required')
  const pool = mysql.createPool(process.env.DATABASE_URL)
  if (process.argv[2] === 'sync') {
    try { await sync(pool) } finally { await pool.end() }
  } else {
    gallery(pool,process.env.MEDIA_ORIGIN).listen(Number(process.env.PORT || 3000))
  }
}
