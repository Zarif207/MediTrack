/**
 * Object URLs for protected attachment files. The download endpoint needs the
 * Bearer token, so files are fetched with it and shown from a blob: URL that
 * is revoked when no longer needed.
 */
import { useEffect, useRef, useState } from 'react'
import { attachmentsApi } from '../../services/api'

export const isImage = (f) => typeof f?.content_type === 'string' && f.content_type.startsWith('image/')
export const isPdf = (f) => f?.content_type === 'application/pdf'

/**
 * Loads `attachmentId` once `enabled` is true. Returns { url, blob, error }.
 * `inline` uses the viewer endpoint (?inline=1); thumbnails use the plain download.
 * The URL is revoked on unmount or when the id changes.
 */
export function useAttachmentBlob(attachmentId, { enabled = true, inline = false } = {}) {
  const [state, setState] = useState({ id: null, url: null, blob: null, error: null })

  useEffect(() => {
    if (!enabled || attachmentId == null) return undefined
    let live = true
    let url = null
    const load = inline ? attachmentsApi.view : attachmentsApi.download
    load(attachmentId).then(({ blob }) => {
      if (!live) return
      url = URL.createObjectURL(blob)
      setState({ id: attachmentId, url, blob, error: null })
    }, (error) => { if (live) setState({ id: attachmentId, url: null, blob: null, error }) })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [attachmentId, enabled, inline])

  // Never hand out a URL that belongs to a previous id.
  return state.id === attachmentId ? state : { url: null, blob: null, error: null }
}

/** True once the element has scrolled near the viewport (stays true). */
export function useInView(rootMargin = '200px') {
  const ref = useRef(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (seen || !ref.current) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() }
    }, { rootMargin })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen, rootMargin])
  return [ref, seen]
}
