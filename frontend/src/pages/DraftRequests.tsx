import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'

export default function DraftRequests() {
  const [drafts, setDrafts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const ecrs = await api.get<any[]>('/ecrs')
      setDrafts(ecrs.filter(e => (e.status || '').toLowerCase() === 'draft'))
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const submitDraft = async (id: number) => {
    setError(null)
    try {
      await api.post(`/ecrs/${id}/submit`)
      setDrafts(prev => prev.filter(item => item.id !== id))
    } catch (err: any) {
      setError(err.message)
    }
  }

  const deleteDraft = async (id: number) => {
    setError(null)
    try {
      await api.delete(`/ecrs/${id}`)
      setDrafts(prev => prev.filter(item => item.id !== id))
    } catch (err: any) {
      setError(err.message)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-semibold">My ECRs (Drafts)</h2>
        <p className="text-slate-500 text-sm">ECR requests saved as drafts by Change Management.</p>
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
                  <th className="py-2 pr-3">Old Part</th>
                  <th className="py-2 pr-3">New Part</th>
                  <th className="py-2 pr-3">Effective Date</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map(d => (
                  <tr key={d.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{d.ecr_number}</td>
                    <td className="py-2 pr-3">{d.title}</td>
                    <td className="py-2 pr-3">{d.old_part_number || '-'}</td>
                    <td className="py-2 pr-3">{d.new_part_number || '-'}</td>
                    <td className="py-2 pr-3">{d.effective_date || '-'}</td>
                    <td className="py-2 flex items-center gap-3">
                      <Link to={`/ecr/${d.id}`} className="text-brand-600 hover:underline">View</Link>
                      <button type="button" onClick={() => submitDraft(d.id)} className="text-brand-600 hover:underline">Submit</button>
                      <button type="button" onClick={() => deleteDraft(d.id)} className="text-red-600 hover:underline">Delete</button>
                    </td>
                  </tr>
                ))}
                {drafts.length === 0 && (
                  <tr><td className="py-3 text-slate-500" colSpan={6}>No draft requests saved.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
