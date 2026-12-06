/**
 * Client-side checks for uploads. They only save a round trip: the server
 * checks every file's content and size again.
 */
export const MB = 1024 * 1024
export const ATTACHMENT_MAX_BYTES = 4 * MB
export const ATTACHMENTS_PER_APPOINTMENT = 5
export const ATTACHMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp'
export const AVATAR_MAX_BYTES = 2 * MB
export const AVATAR_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'

const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const DOCUMENT_EXT = /\.(pdf|jpe?g|png|webp)$/i
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i

export function formatBytes(n) {
  if (n < 1024) return `${n} B`
  if (n < MB) return `${Math.round(n / 1024)} KB`
  return `${(n / MB).toFixed(1)} MB`
}

/** A reason the file can't be uploaded, or null. */
export function attachmentProblem(file) {
  if (!DOCUMENT_TYPES.includes(file.type) && !DOCUMENT_EXT.test(file.name)) return 'Only PDF, JPEG, PNG or WEBP files.'
  if (file.size > ATTACHMENT_MAX_BYTES) return `Larger than ${ATTACHMENT_MAX_BYTES / MB} MB.`
  if (file.size === 0) return 'The file is empty.'
  return null
}

export function avatarProblem(file) {
  if (!IMAGE_TYPES.includes(file.type) && !IMAGE_EXT.test(file.name)) return 'Choose a JPEG, PNG or WEBP image.'
  if (file.size > AVATAR_MAX_BYTES) return `The image is larger than ${AVATAR_MAX_BYTES / MB} MB.`
  return null
}

/** Hand a downloaded blob to the browser as a file save. */
export function saveBlob({ blob, filename }) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
