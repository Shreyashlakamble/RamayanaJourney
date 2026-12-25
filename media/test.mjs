import test from 'node:test'
import assert from 'node:assert/strict'
import { gallery } from './api.mjs'

test('gallery cursor, video metadata and invalid input', async t => {
  const rows = Array.from({length:3001},(_,i) => ({
    id:i+1,title:'Place',object_key:'gallery/v1/test',video:i%2
  }))
  const db = {async execute(sql,[slug,after]) {
    assert.equal(slug,'ayodhya')
    assert.match(sql,/ORDER BY id LIMIT 25/)
    return [rows.slice(after,after+25)]
  }}
  const server = gallery(db,'https://media.example.org').listen(0,'127.0.0.1')
  t.after(() => server.close())
  await new Promise(resolve => server.once('listening',resolve))
  const url = 'http://127.0.0.1:'+server.address().port+'/api/media/ayodhya?after='
  assert.equal((await fetch(url+'-1')).status,400)
  let next = 0
  const ids = new Set()
  do {
    const page = await (await fetch(url+next)).json()
    assert.ok(page.items.length <= 24)
    for (const item of page.items) {
      assert.equal(item.video,ids.size%2===1)
      assert.equal(item.src,'https://media.example.org/gallery/v1/test/full.webp')
      ids.add(item.id)
    }
    next = page.next
  } while (next !== null)
  assert.equal(ids.size,3001)
})

test('public gallery shares queries, isolates pages and expires after one minute', async t => {
  let calls = 0
  const db = {async execute() { calls++; return [[]] }}
  const server = gallery(db,'https://media.example.org').listen(0,'127.0.0.1')
  t.after(() => server.close())
  await new Promise(resolve => server.once('listening',resolve))
  const url = 'http://127.0.0.1:'+server.address().port+'/api/media/'
  const now = Date.now()
  t.mock.method(Date,'now',() => now)
  const responses = await Promise.all(Array.from({length:10},()=>fetch(url+'ayodhya')))
  assert.equal(calls,1)
  assert.equal(responses[0].headers.get('cache-control'),'public, max-age=60')
  await fetch(url+'ayodhya?after=24')
  await fetch(url+'ramghat')
  assert.equal(calls,3)
  Date.now.mock.mockImplementation(() => now+61000)
  await fetch(url+'ayodhya')
  assert.equal(calls,4)
})

test('versioned bundles are immutable and HTML revalidates', async t => {
  const {mkdtemp,mkdir,writeFile,rm} = await import('node:fs/promises')
  const {tmpdir} = await import('node:os')
  const {join} = await import('node:path')
  const parent = await mkdtemp(join(tmpdir(),'gallery-'))
  t.after(() => rm(parent,{recursive:true,force:true}))
  const root = join(parent,'public')
  await mkdir(root)
  await mkdir(join(root,'assets'))
  await writeFile(join(root,'assets','index-A1bcdefg.js'),'// test')
  await writeFile(join(root,'index.html'),'<main></main>')
  const old = process.env.CLIENT_DIST
  process.env.CLIENT_DIST = root
  const server = gallery({},'https://media.example.org').listen(0,'127.0.0.1')
  if (old === undefined) delete process.env.CLIENT_DIST
  else process.env.CLIENT_DIST = old
  t.after(() => server.close())
  await new Promise(resolve => server.once('listening',resolve))
  const header = async path => (await fetch('http://127.0.0.1:'+server.address().port+path)).headers.get('cache-control')
  for (const name of ['.env','api.mjs','published.ndjson','package.json','assets/test.js.map']) {
    await writeFile(join(root,name),'private fixture')
    assert.equal((await fetch('http://127.0.0.1:'+server.address().port+'/'+name)).status,404)
  }
  assert.match(await header('/assets/index-A1bcdefg.js'),/immutable/)
  assert.equal(await header('/'),'no-cache')
  assert.equal(await header('/locations/ayodhya'),'no-cache')
})

test('staging blocks anonymous access and disables indexing and shared caches', async t => {
  const prior = {...process.env}
  process.env.STAGING='true'
  delete process.env.STAGING_PASSWORD
  assert.throws(() => gallery({},'https://media.example.org'),/STAGING_PASSWORD/)
  const password = crypto.randomUUID()
  process.env.STAGING_PASSWORD=password
  const server = gallery({execute:async()=>[[]]},'https://media.example.org').listen(0,'127.0.0.1')
  process.env=prior
  t.after(()=>server.close())
  await new Promise(resolve=>server.once('listening',resolve))
  const url='http://127.0.0.1:'+server.address().port+'/api/media/ayodhya'
  assert.equal((await fetch(url)).status,401)
  const headers={authorization:'Basic '+Buffer.from('preview:'+password).toString('base64')}
  const res=await fetch(url,{headers})
  assert.equal(res.status,200)
  assert.match(res.headers.get('cache-control'),/no-store/)
  assert.match(res.headers.get('x-robots-tag'),/noindex/)
  assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal(res.headers.has('x-powered-by'),false)
  assert.equal((await fetch(url,{headers,method:'POST'})).status,405)
})
