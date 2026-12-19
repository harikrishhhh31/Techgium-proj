import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { errorMessage } from '../../api/resource'
import type { Ecr } from '../../api/resource'
import { HistoricalReport } from './Reports'
import { ErrorBox, Panel, input, primary } from './ui'

type Request = { id: number; revision: number; title: string; question?: string }

export function RoleHandoff({ engineering }: { engineering: boolean }) {
  const [requests, setRequests] = useState<Request[]>([])
  const [selected, setSelected] = useState<Request | null>(null)
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function load() {
      if (engineering) {
        const all = await api.get<Ecr[]>('/change-control/ecrs', signal)
        return Promise.all(all.filter(row => row.status === 'returned').map(async row => {
          const history = await api.get<{ status: string; comment: string }[]>(`/change-control/ecrs/${row.id}/feedback`, signal)
          return { ...row, question: history.reverse().find(entry => entry.status === 'returned')?.comment }
        }))
      }
      const inbox = await api.get<{ ecr_id: number; revision: number; title: string }[]>('/planner/inbox', signal)
      const reports = await Promise.all(inbox.map(async row => {
        const review = await api.get<{ resource_report: unknown }>(`/planner/ecrs/${row.ecr_id}/review`, signal)
        return review.resource_report ? { id: row.ecr_id, revision: row.revision, title: row.title } : null
      }))
      return reports.filter(row => row !== null)
    }
    load().then(rows => { if (!signal.aborted) setRequests(rows) })
      .catch(err => { if (!signal.aborted) setError(errorMessage(err)) })
    return () => controller.abort()
  }, [engineering])
  async function reply(row: Request) {
    setBusy(true); setError('')
    try {
      await api.post(`/change-control/ecrs/${row.id}/revisions/${row.revision}/reply`, { answer })
      setRequests(items => items.filter(item => item.id !== row.id)); setSelected(null); setAnswer('')
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <Panel title={engineering ? 'Questions on returned changes' : 'Resource assessments for review'}>
    {error && <ErrorBox text={error} />}
    {!requests.length && !error && <p>No pending records.</p>}
    {requests.map(row => <button type="button" key={row.id} disabled={busy} className="block py-2 text-left text-brand-700 underline"
      onClick={() => { setSelected(row); setAnswer('') }}>ECR-{row.id} · Revision {row.revision} · {row.title}</button>)}
    {selected && (engineering ? <div className="space-y-2">
      <p>{selected.question}</p><label>Clarification for Resource<textarea className={input} value={answer}
        onChange={event => setAnswer(event.target.value)} maxLength={10000} /></label>
      <button className={primary} disabled={busy || !answer.trim()} onClick={() => void reply(selected)}>Reply and submit new revision</button>
    </div> : <HistoricalReport key={selected.id} id={selected.id} revision={selected.revision} />)}
  </Panel>
}
