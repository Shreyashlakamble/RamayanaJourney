import { useEffect, useRef, useState } from 'react'
import Gallery from './Gallery'
import type { GalleryImage } from './types'

interface Page {
  items: GalleryImage[]
  next: number | null
}

export default function LocationGallery({ slug, images }: { slug: string, images: GalleryImage[] }) {
  const endpoint = import.meta.env.VITE_MEDIA_API || ''
  const section = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!endpoint || visible || !section.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true)
    }, { rootMargin: '600px' })
    observer.observe(section.current)
    return () => observer.disconnect()
  }, [endpoint, visible])
  const [page, setPage] = useState<Page>({ items: [], next: null })
  const [cursor, setCursor] = useState(0)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(Boolean(endpoint))

  useEffect(() => {
    if (!endpoint || !visible) return
    const controller = new AbortController()
    const signal = controller.signal
    const timer = window.setTimeout(() => controller.abort('timeout'), 15000)
    async function load() {
      try {
        const url = endpoint.replace(/\/$/, '') + '/' + encodeURIComponent(slug) + '?after=' + cursor
        const response = await fetch(url, { signal })
        if (!response.ok) throw Error('Gallery unavailable')
        const result: Page = await response.json()
        if (!Array.isArray(result.items)) throw Error('Invalid media page')
        if (!signal.aborted) setPage(previous => ({
          items: cursor ? [...previous.items, ...result.items] : result.items,
          next: result.next,
        }))
      } catch {
        if (!signal.aborted || signal.reason === 'timeout') setFailed(true)
      } finally {
        clearTimeout(timer)
        if (!signal.aborted || signal.reason === 'timeout') setBusy(false)
      }
    }
    void load()
    return () => { clearTimeout(timer); controller.abort() }
  }, [attempt, cursor, endpoint, slug, visible])

  return (
    <div ref={section} aria-busy={busy && visible}>
      <Gallery key={page.items.length ? 'remote' : 'local'} images={page.items.length ? page.items : images} />
      {busy && visible && <p className="sr-only" role="status">Loading media…</p>}
      {!busy && (failed || page.next !== null) && (
        <button type="button" className="mt-6 rounded-full border px-5 py-2" onClick={() => {
          setBusy(true)
          setFailed(false)
          if (failed) setAttempt(value => value + 1)
          else if (page.next !== null) setCursor(page.next)
        }}>
          {failed ? 'Retry loading media' : 'Load more'}
        </button>
      )}
    </div>
  )
}

