// Floating error notification used instead of an inline error box.
export function Notice({ error, onClose }: { error: string | null; onClose: () => void }) {
  if (!error) return null
  return (
    <div role="alert" className="fixed right-4 top-4 z-50 max-w-[calc(100%-2rem)] rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 shadow-lg">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-semibold text-white">!</span>
        <p className="flex-1 break-words">{error}</p>
        <button type="button" onClick={onClose} aria-label="Dismiss notification" className="shrink-0 text-red-400 hover:text-red-700">✕</button>
      </div>
    </div>
  )
}
