import { resolve } from 'node:path'
import express from 'express'
import helmet from 'helmet'
import compression from 'compression'
import { timingSafeEqual } from 'node:crypto'
import mysql from 'mysql2/promise'
import { readFile } from 'node:fs/promises'

export function gallery(db, origin) {
  const app = express()
  const cdn = new URL(origin)
  if (cdn.protocol !== 'https:') throw Error('HTTPS media domain required')
  const staging = process.env.STAGING === 'true'
  const password = process.env.STAGING_PASSWORD
  if (staging && (!password || password.length < 20)) throw Error('Set a strong STAGING_PASSWORD of at least 20 characters')
  const expected = staging ? Buffer.from('Basic ' + Buffer.from('preview:' + password).toString('base64')) : null
  app.disable('x-powered-by')
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], frameAncestors: ["'none'"],
      imgSrc: ["'self'", 'data:', cdn.origin, 'https://*.tile.openstreetmap.org'],
      mediaSrc: ["'self'", cdn.origin], connectSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"], objectSrc: ["'none'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }},
    referrerPolicy: {policy:'strict-origin-when-cross-origin'},
    strictTransportSecurity: {maxAge:86400,includeSubDomains:false}
  }))
  app.use((req,res,next) => {
    res.set('Cache-Control','no-store')
    res.set('Permissions-Policy','camera=(), microphone=(), geolocation=()')
    if (expected) {
      res.set('X-Robots-Tag','noindex, nofollow')
      const supplied = Buffer.from(req.get('authorization') || '')
      if (supplied.length !== expected.length || !timingSafeEqual(supplied,expected))
        return res.set('WWW-Authenticate','Basic realm="Preview"').sendStatus(401)
    }
    if (!['HEAD','GET'].includes(req.method)) return res.set('Allow','GET, HEAD').sendStatus(405)
    if (req.originalUrl.length > 2048) return res.sendStatus(414)
    next()
  })
  app.use(compression())
  // Only public gallery data. Share concurrent reads within this Node process.
  const pages = new Map()
  let pending = 0
  function readPage(slug, cursor) {
    const key = slug + ':' + cursor
    const cached = pages.get(key)
    if (cached && cached.expires > Date.now()) return cached
    if (pending >= 12) return null
    pages.delete(key)
    if (pages.size >= 256) pages.delete(pages.keys().next().value)
    const entry = {
      expires: Date.now() + 60000,
      result: db.execute(
        'SELECT id, object_key, title, video FROM journey_media WHERE slug=? AND id>? ORDER BY id LIMIT 25',
        [slug,cursor])
    }
    pending++
    pages.set(key,entry)
    entry.result.then(() => { pending-- }, () => {
      pending--
      if (pages.get(key) === entry) pages.delete(key)
    })
    return entry
  }
  app.get('/api/media/:slug', async (req,res) => {
    const {slug} = req.params
    const after = req.query.after ?? '0'
    if (!/^[a-z0-9-]{1,120}$/.test(slug) || typeof after !== 'string' || !/^\d{1,10}$/.test(after))
      return res.sendStatus(400)
    if (Number(after) > 4294967295 || Object.keys(req.query).some(k => k !== 'after')) return res.sendStatus(400)
    const page = readPage(slug,Number(after))
    if (!page) return res.set('Retry-After','2').sendStatus(503)
    const [rows] = await page.result
    const ttl = Math.max(0,Math.floor((page.expires - Date.now()) / 1000))
    const items = rows.slice(0,24).map(row => ({
      id:String(row.id), title:row.title, alt:row.title || slug,
      src:cdn.origin+'/'+row.object_key+'/full.webp',
      mediaRoot:cdn.origin+'/'+row.object_key,
      video:Boolean(row.video)
    }))
    res.set('Cache-Control',staging ? 'private, no-store' : 'public, max-age=' + ttl).json({
      items, next:rows.length > 24 ? rows[23].id : null
    })
  })
  if (process.env.CLIENT_DIST) {
    const root = resolve(process.env.CLIENT_DIST)
    if (!['public','dist'].includes(root.split(/[/\\]/).pop())) throw Error('Use a dedicated public or dist directory')
    app.use((req,res,next) => {
      // Only built client assets and known application routes are web accessible.
      if (/^\/(?:assets|images)\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:js|css|png|jpe?g|webp|avif|gif|svg|ico|woff2?)$/i.test(req.path) ||
          /^\/(?:index\.html|favicon\.svg|journey|locations\/[a-z0-9-]+)?$/.test(req.path)) return next()
      res.sendStatus(404)
    })
    app.use(express.static(root, {
      dotfiles:'ignore', redirect:false,
      setHeaders(res, path) {
        // Long caching is safe only for Vite's versioned JS and CSS bundles.
        if (staging) return res.set('Cache-Control','private, no-store')
        if (/[-][a-zA-Z0-9_-]{8,}\.(js|css)$/.test(path) && path.startsWith(resolve(root,'assets') + '/'))
          res.set('Cache-Control','public, max-age=31536000, immutable')
        else res.set('Cache-Control','no-cache')
      }
    }))
    app.get(['/', '/journey', '/locations/:slug'], (req,res) => {
      res.set('Cache-Control',staging ? 'private, no-store' : 'no-cache').sendFile('index.html',{root,cacheControl:false})
    })
  }
  app.use((req,res) => res.sendStatus(404))
  app.use((error,req,res,next) => {
    if (res.headersSent) return next(error)
    if (error.status === 400 || error.status === 404) return res.sendStatus(error.status)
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
  const pool = mysql.createPool({uri:process.env.DATABASE_URL,connectionLimit:6,queueLimit:12,connectTimeout:5000})
  if (process.argv[2] === 'sync') {
    try { await sync(pool) } finally { await pool.end() }
  } else {
    gallery(pool,process.env.MEDIA_ORIGIN).listen(Number(process.env.PORT || 3000))
  }
}
