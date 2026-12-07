import Brand from '../components/Brand'
import Button from '../components/ui/Button'

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-paper px-safe-4 pb-safe">
      <div className="pt-safe-5 pb-5"><Brand /></div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center pb-24">
        <p className="font-mono text-sm text-ink-500">404</p>
        <h1 className="mt-2 text-[clamp(1.375rem,1.2rem+0.9vw,1.5rem)] font-semibold">This page doesn’t exist</h1>
        <p className="mt-2 text-sm text-ink-600">The link may be out of date, or the address mistyped.</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button to="/">Go to the home page</Button>
          <Button variant="secondary" to="/dashboard">Open MediTrack</Button>
        </div>
      </div>
    </div>
  )
}
