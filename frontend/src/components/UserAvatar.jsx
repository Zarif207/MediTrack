/** Small avatar for another user (admin pages), fetched with the token. */
import { useEffect, useState } from 'react'
import { authApi } from '../services/api'
import Avatar from './ui/Avatar'

export default function UserAvatar({ user, name, size = 'sm' }) {
  const [url, setUrl] = useState(null)
  const key = user.has_avatar ? `${user.firebase_uid}:${user.avatar_updated_at}` : null

  useEffect(() => {
    if (!key) return undefined
    let cancelled = false
    let objectUrl = null
    authApi.userAvatar(user.firebase_uid)
      .then(({ blob }) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      setUrl(null)
    }
  }, [key, user.firebase_uid])

  return <Avatar src={key ? url : null} name={name} size={size} />
}
