import { resolve } from 'node:path'
import express from 'express'
import mysql from 'mysql2/promise'
import { readFile } from 'node:fs/promises'

export function gallery(db, origin) {
  const app = express()
  const cdn = new URL(origin)
  if (cdn.protocol !== 'https:') throw Error('HTTPS media domain required')
  app.get('/api/media/:slug', async (req,res) => {
    const {slug} = req.params
    const after = req.query.after ?? '0'
    if (!/^[a-z0-9-]{1,120}$/.test(slug) || typeof after !== 'string' || !/^\d{1,10}$/.test(after))
      return res.sendStatus(400)
    const [rows] = await db.execute(
      'SELECT id, object_key, title, video FROM journey_media WHERE slug=? AND id>? ORDER BY id LIMIT 25',
      [slug,Number(after)])
    const items = rows.slice(0,24).map(row => ({
      id:String(row.id), title:row.title, alt:row.title || slug,
      src:cdn.origin+'/'+row.object_key+'/full.webp',
      mediaRoot:cdn.origin+'/'+row.object_key,
      video:Boolean(row.video)
    }))
    res.set('Cache-Control','public, max-age=60').json({
      items, next:rows.length > 24 ? rows[23].id : null
    })
  })
  if (process.env.CLIENT_DIST) {
    const root = resolve(process.env.CLIENT_DIST)
    app.use(express.static(root))
    app.get(['/', '/journey', '/locations/:slug'], (req,res) => {
      res.sendFile('index.html',{root})
    })
  }
  app.use((error,req,res,next) => {
    console.error(error.code || 'Gallery error')
    res.sendStatus(500)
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
