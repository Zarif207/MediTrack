/**
 * Set, replace or remove the signed-in user's profile picture. A chosen image
 * is previewed (cropped to a circle) before it is uploaded.
 */
import { useEffect, useRef, useState } from 'react'
import { RiDeleteBinLine, RiImageAddLine } from 'react-icons/ri'
import { useAuth } from '../context/useAuth'
import { useToast } from './ui/useToast'
import Avatar from './ui/Avatar'
import Button from './ui/Button'
import { Alert } from './ui/States'
import { AVATAR_ACCEPT, AVATAR_MAX_BYTES, MB, avatarProblem } from '../utils/files'

export default function ProfilePhoto({ name }) {
  const { profile, avatarUrl, setAvatar, removeAvatar } = useAuth()
  const { notify } = useToast()
  const input = useRef(null)
  const [chosen, setChosen] = useState(null) // { file, url }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => () => { if (chosen) URL.revokeObjectURL(chosen.url) }, [chosen])

  function choose(file) {
    if (!file) return
    const problem = avatarProblem(file)
    setError(problem)
    if (problem) return
    setChosen({ file, url: URL.createObjectURL(file) })
  }

  async function run(action, message) {
    setBusy(true)
    setError(null)
    try {
      await action()
      setChosen(null)
      notify(message)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar src={chosen?.url ?? avatarUrl} name={name} size="xl" />
        <div className="space-y-2">
          <input ref={input} type="file" accept={AVATAR_ACCEPT} className="sr-only" tabIndex={-1}
            aria-label="Choose a profile photo" onChange={(e) => { choose(e.target.files[0]); e.target.value = '' }} />
          <div className="flex flex-wrap gap-2">
            {chosen ? (
              <>
                <Button size="sm" loading={busy} onClick={() => run(() => setAvatar(chosen.file), 'Profile photo updated.')}>
                  Save photo
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setChosen(null)}>Cancel</Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="secondary" icon={RiImageAddLine} onClick={() => input.current?.click()}>
                  {profile?.has_avatar ? 'Change photo' : 'Upload photo'}
                </Button>
                {profile?.has_avatar && (
                  <Button size="sm" variant="ghost" icon={RiDeleteBinLine} loading={busy}
                    onClick={() => run(removeAvatar, 'Profile photo removed.')}>Remove</Button>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-ink-500">
            {chosen ? 'Preview — not saved yet.' : `JPEG, PNG or WEBP, up to ${AVATAR_MAX_BYTES / MB} MB. Only you and administrators see it.`}
          </p>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
    </div>
  )
}
