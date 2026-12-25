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
