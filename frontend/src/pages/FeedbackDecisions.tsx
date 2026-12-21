import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'

export default function FeedbackDecisions() {
  const [ecrs, setEcrs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<any[]>('/change-control/ecrs')
      .then(setEcrs)
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  const decidedOrReturned = ecrs.filter(e =>
    ['returned', 'approved', 'approved_with_conditions', 'held', 'rejected'].includes((e.status || '').toLowerCase())
  )

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-semibold">Feedback &amp; Decisions</h2>
        <p className="text-slate-500 text-sm">Read-only view of Resource opinion summaries, Planner decisions, and returned comments.</p>
      </div>
      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}
      <div className="bg-white border rounded-lg p-4">
        {loading ? <div className="text-slate-500">Loading...</div> : (
          <div className="overflow-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">ECR</th>
                  <th className="py-2 pr-3">Title</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Revision</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {decidedOrReturned.map(e => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">ECR-{e.id}</td>
                    <td className="py-2 pr-3">{e.title}</td>
                    <td className="py-2 pr-3 capitalize">{(e.status || '').replace(/_/g, ' ')}</td>
                    <td className="py-2 pr-3">v{e.revision ?? 1}</td>
                    <td className="py-2">
                      {e.status === 'returned' ? (
                        <Link className="text-brand-600 hover:underline" to="/change-control">Fix and resubmit</Link>
                      ) : (
                        <span className="text-slate-400">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
                {decidedOrReturned.length === 0 && (
                  <tr><td className="py-3 text-slate-500" colSpan={5}>No feedback or decisions yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
