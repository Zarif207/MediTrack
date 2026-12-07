/**
 * Choose up to `max` files to attach (PDF, JPEG, PNG, WEBP; 4 MB each).
 * Files are checked here for a quick answer and again on the server.
 */
import { useId, useRef, useState } from 'react'
import { RiAttachment2, RiCloseLine, RiUploadCloud2Line } from 'react-icons/ri'
import Button from '../ui/Button'
import { ATTACHMENT_ACCEPT, ATTACHMENT_MAX_BYTES, MB, attachmentProblem, formatBytes } from '../../utils/files'

let nextKey = 0

export default function FilePicker({ files, onChange, max }) {
  const input = useRef(null)
  const hintId = useId()
  const [rejected, setRejected] = useState([])

  function add(list) {
    const room = max - files.length
    const accepted = []
    const problems = []
    for (const file of list) {
      const problem = attachmentProblem(file)
      if (problem) problems.push(`${file.name}: ${problem}`)
      else if (accepted.length >= room) problems.push(`${file.name}: you can attach up to ${max} files.`)
      else accepted.push({ key: ++nextKey, file })
    }
    setRejected(problems)
    if (accepted.length) onChange([...files, ...accepted])
  }

  return (
    <div className="space-y-3">
      <input ref={input} type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" aria-describedby={hintId}
        onChange={(e) => { add([...e.target.files]); e.target.value = '' }} tabIndex={-1} />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" icon={RiUploadCloud2Line} disabled={files.length >= max}
          onClick={() => input.current?.click()}>
          Add files
        </Button>
        <p id={hintId} className="text-xs text-ink-500">
          PDF, JPEG, PNG or WEBP, up to {ATTACHMENT_MAX_BYTES / MB} MB each, {max} files at most.
        </p>
      </div>
      {files.length > 0 && (
        <ul className="divide-y divide-ink-100 rounded-md border border-ink-100">
          {files.map(({ key, file }) => (
            <li key={key} className="flex items-center gap-3 px-3 py-2 text-sm">
              <RiAttachment2 aria-hidden size={16} className="shrink-0 text-ink-400" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="text-xs tabular-nums text-ink-500">{formatBytes(file.size)}</span>
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onChange(files.filter((f) => f.key !== key))}
                className="-my-1 -mr-1.5 inline-flex shrink-0 items-center justify-center rounded p-1 text-ink-500 hover:bg-ink-50 hover:text-ink-700 active:bg-ink-100 touch:-my-2 touch:-mr-2.5 touch:h-11 touch:w-11">
                <RiCloseLine aria-hidden size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {rejected.length > 0 && (
        <ul role="alert" className="space-y-0.5 text-xs font-medium text-danger-700">
          {rejected.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
    </div>
  )
}
