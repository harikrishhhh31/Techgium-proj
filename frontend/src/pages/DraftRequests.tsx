import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { Notice } from './Notice'
import { Loading, Panel, Table, date, linkStyle } from './resource/ui'
import type { Column } from './resource/ui'

type EcrRow = {
  id: number
  ecr_number: string
  title: string
  old_part_number: string | null
  new_part_number: string | null
  effective_date: string | null
  status: string | null
}

export default function DraftRequests() {
  const [ecrs, setEcrs] = useState<EcrRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      setEcrs(await api.get<EcrRow[]>('/ecrs'))
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const deleteDraft = async (id: number) => {
    setError(null)
    try {
      await api.delete(`/ecrs/${id}`)
      setEcrs(prev => prev.filter(item => item.id !== id))
    } catch (err: any) {
      setError(err.message)
    }
  }

  const isDraft = (e: EcrRow) => e.status?.toLowerCase() === 'draft'
  const drafts = ecrs.filter(isDraft)
  const submitted = ecrs.filter(e => !isDraft(e))

  const columns: Column<EcrRow>[] = [
    { id: 'id', label: 'ECR ID', value: row => row.ecr_number,
      render: row => <Link className={linkStyle} to={`/ecr/${row.id}`}>{row.ecr_number}</Link> },
    { id: 'title', label: 'Change title', value: row => row.title,
      render: row => <Link className={`block min-w-44 ${linkStyle}`} to={`/ecr/${row.id}`}>{row.title}</Link> },
    { id: 'old', label: 'Old part', value: row => row.old_part_number },
    { id: 'new', label: 'New part', value: row => row.new_part_number },
    { id: 'effective', label: 'Effective date', value: row => row.effective_date, render: row => date(row.effective_date) },
    { id: 'action', label: 'Action', fixed: true, value: row => `/ecr/${row.id}`, render: row => (
      <div className="flex flex-wrap items-center gap-3">
        <Link className={linkStyle} to={`/ecr/${row.id}`}>View</Link>
        {isDraft(row) && (
          <button type="button" className="font-medium text-red-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" onClick={() => deleteDraft(row.id)}>Delete</button>
        )}
      </div>
    ) },
  ]

  const section = (title: string, rows: EcrRow[], empty: string) => (
    <Panel title={`${title} (${rows.length})`}>
      {loading ? <Loading label="Loading ECRs" />
        : <Table rows={rows} columns={columns} getKey={row => row.id} empty={empty} settings={false} />}
    </Panel>
  )

  return (
    <div className="space-y-4">
      {/* <p className="text-sm text-slate-500">Draft and submitted ECR requests from Change Management.</p> */}
      <Notice error={error} onClose={() => setError(null)} />
      {section('Drafts', drafts, 'No draft requests saved.')}
      {section('Submitted', submitted, 'No submitted requests yet.')}
    </div>
  )
}
