import { createReadStream } from 'node:fs'
import { mkdtemp, readdir, rm, stat, appendFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, extname, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'

const run = promisify(execFile)
const [folder, slug, mode] = process.argv.slice(2)
if (!folder || !/^[a-z0-9-]{1,120}$/.test(slug || '') || !['preview','upload'].includes(mode))
  throw Error('Expected folder, location slug and preview or upload')
const { R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env
const upload = mode === 'upload'
if (upload && (!/^[a-f0-9]{32}$/.test(R2_ACCOUNT_ID || '') || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY))
  throw Error('Missing R2 configuration')
const s3 = upload && new S3Client({
  region: 'auto', endpoint: 'https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  requestChecksumCalculation: 'WHEN_REQUIRED', maxAttempts: 4
})
const journal = 'published.ndjson'
const previous = await readFile(journal,'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return ''
})
const destination = R2_ACCOUNT_ID + '/' + R2_BUCKET
const records = previous.split('\n').filter(Boolean).map(line => JSON.parse(line))
  .filter(row => row.destination === destination)
const seen = new Set(upload ? records.filter(row => row.slug === slug).map(row => row.key) : [])
const budget = Number(process.env.MEDIA_BUDGET_BYTES)
if (upload && (!Number.isSafeInteger(budget) || budget <= 0 || budget > 10000000000))
  throw Error('Set MEDIA_BUDGET_BYTES to a positive remaining project allowance up to 10 GB')
let bytes = 0
let used = records.reduce((sum,row) => sum + row.bytes,0)
if (upload && !Number.isSafeInteger(used)) throw Error('Missing published size information')
const files = (await readdir(folder, {withFileTypes:true}))
  .filter(f => f.isFile() && /\.(jpe?g|png|webp|avif|mov|m4v|mp4|webm)$/i.test(f.name))
  .map(f => f.name).sort()
if (!files.length) throw Error('No supported files in directory')
for (const [i,name] of files.entries()) {
  const dir = await mkdtemp(join(tmpdir(),'journey-'))
  try {
    const file = join(folder,name)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    const key = 'gallery/v1/' + hash.digest('hex')
    console.log(i+1, '/', files.length, name)
    if (seen.has(key)) { console.log('Already processed'); continue }
    const video = /\.(mov|m4v|mp4|webm)$/i.test(name)
    const mp4 = join(dir,'play.mp4')
    let image = file
    if (video) {
      await run('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file','-i',file,
        '-map','0:v:0','-map','0:a:0?', '-vf',"scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v','libx264','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart',mp4])
      image = join(dir,'poster.png')
      await run('ffmpeg',['-v','error','-i',mp4,'-frames:v','1',image])
    }
    const outputs = video ? ['play.mp4'] : []
    for (const [size,width] of [['thumb',480],['full',1920]]) {
      const resized = sharp(image).rotate().resize({width,height:width,fit:'inside',withoutEnlargement:true})
      for (const format of ['webp','avif']) {
        const filename = size+'.'+format
        await resized.clone().toFormat(format,{quality:format==='avif'?55:82}).toFile(join(dir,filename))
        outputs.push(filename)
      }
    }
    const sizes = await Promise.all(outputs.map(async name => (await stat(join(dir,name))).size))
    const total = sizes.reduce((a,b) => a+b,0)
    bytes += total
    if (upload && used + total > budget) {
      console.error('Project budget reached. Stopped before uploading',name)
      process.exitCode = 1
      break
    }
    used += total
    for (const output of outputs) {
      const path = join(dir,output)
      const {size} = await stat(path)
      if (size > 5_000_000_000) throw Error('Split video before uploading')
      console.log(output,size)
      if (upload) await s3.send(new PutObjectCommand({
        Bucket:R2_BUCKET, Key:key+'/'+output, Body:createReadStream(path), ContentLength:size,
        ContentType:output.endsWith('.mp4')?'video/mp4':'image/'+output.split('.')[1],
        CacheControl:'public,max-age=31536000,immutable'
      }))
    }
    if (upload) await appendFile(journal,JSON.stringify({destination,slug,key,video,bytes:total,
      title:basename(name,extname(name)).replace(/[-_]+/g,' ').slice(0,200)})+'\n')
    seen.add(key)
  } catch (error) {
    console.error(name,error.message)
    process.exitCode = 1
  } finally {
    await rm(dir,{recursive:true,force:true})
  }
}
console.log('Optimized batch bytes including attempted files:',bytes,'GB:',(bytes/1e9).toFixed(6))
