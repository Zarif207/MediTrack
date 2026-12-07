import { PublicPageHeader } from './PublicDoctors'
import { LEGAL_UPDATED } from '../../config/legal'

/** Shared layout for the short legal pages: a header, then plain sections. */
export default function LegalPage({ eyebrow, title, intro, sections }) {
  return (
    <>
      <PublicPageHeader eyebrow={eyebrow} title={title}>{intro}</PublicPageHeader>
      <div className="mx-auto max-w-3xl px-safe-4 py-10 sm:px-safe-6 sm:py-12">
        <div className="space-y-9">
          {sections.map(({ heading, body }) => (
            <section key={heading}>
              <h2 className="text-base font-semibold">{heading}</h2>
              <div className="mt-2.5 space-y-3 text-[14.5px] leading-relaxed text-ink-700">{body}</div>
            </section>
          ))}
        </div>
        <p className="mt-12 border-t border-ink-100 pt-4 text-xs text-ink-500">Last updated {LEGAL_UPDATED}.</p>
      </div>
    </>
  )
}
