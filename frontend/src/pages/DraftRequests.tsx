import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { Notice } from './Notice'
import { Panel } from './resource/ui'

export default function DraftRequests() {
  const [ecrs, setEcrs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      setEcrs(await api.get<any[]>('/ecrs'))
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
      setEcrs(prev => prev.map(item => item.id === id ? { ...item, status: 'submitted' } : item))
    } catch (err: any) {
      setError(err.message)
    }
  }

  const deleteDraft = async (id: number) => {
    setError(null)
    try {
      await api.delete(`/ecrs/${id}`)
      setEcrs(prev => prev.filter(item => item.id !== id))
    } catch (err: any) {
      setError(err.message)
    }
  }

  const isDraft = (e: any) => (e.status || '').toLowerCase() === 'draft'
  const drafts = ecrs.filter(isDraft)
  const submitted = ecrs.filter(e => !isDraft(e))

  const table = (rows: any[], empty: string) => (
    <div className="overflow-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs font-semibold text-slate-500">
            <th className="py-2 pr-3">ECR</th>
            <th className="py-2 pr-3">Title</th>
            <th className="py-2 pr-3">Old Part</th>
            <th className="py-2 pr-3">New Part</th>
            <th className="py-2 pr-3">Effective Date</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(d => (
            <tr key={d.id} className="border-b last:border-0">
              <td className="py-2 pr-3 font-medium">{d.ecr_number}</td>
              <td className="py-2 pr-3">{d.title}</td>
              <td className="py-2 pr-3">{d.old_part_number || '-'}</td>
              <td className="py-2 pr-3">{d.new_part_number || '-'}</td>
              <td className="py-2 pr-3">{d.effective_date || '-'}</td>
              <td className="py-2 pr-3 capitalize">{d.status || '-'}</td>
              <td className="py-2 flex items-center gap-3">
                <Link to={`/ecr/${d.id}`} className="text-brand-600 hover:underline">View</Link>
                {isDraft(d) && <button type="button" onClick={() => submitDraft(d.id)} className="text-brand-600 hover:underline">Submit</button>}
                {isDraft(d) && <button type="button" onClick={() => deleteDraft(d.id)} className="text-red-600 hover:underline">Delete</button>}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td className="py-3 text-slate-500" colSpan={7}>{empty}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )

  const section = (title: string, rows: any[], empty: string) => (
    <Panel title={`${title} (${rows.length})`}>
      {loading ? <div className="text-slate-500">Loading...</div> : table(rows, empty)}
    </Panel>
  )

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Draft and submitted ECR requests from Change Management.</p>
      <Notice error={error} onClose={() => setError(null)} />
      {section('Drafts', drafts, 'No draft requests saved.')}
      {section('Submitted', submitted, 'No submitted requests yet.')}
    </div>
  )
}
