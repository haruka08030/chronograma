/**
 * 夢の一歩と進み具合（#430）。アプリの夢のボード（`src/lib/somedayTier.ts`）と Edge Function `agent` の `someday` で共有する（#732）。
 * 純粋な関数だけ（Deno と Vite の両方で読む）
 */

/** 一歩を数えるのに見る行の項目（アプリの `Task` もサーバーの行を読んだものも満たす） */
export type StepFields = {
  id: string
  order: number
  parentId: string | null
  dreamId?: string
  completed: boolean
  scheduledDate: string | null
  dueDate: string | null
  deletedAt: string | null
  archivedAt: string | null
}

/** order で並べる（同じなら id の文字コード順。アプリの `compareByOrder` と同じ） */
function byOrder(a: { order: number; id: string }, b: { order: number; id: string }): number {
  if (a.order !== b.order) return a.order - b.order
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 夢のタイルに出す次の一歩の日付（予定の日、無ければ締切の日）。一歩が無い・日付が無ければ null */
export function stepDateKey(step: Pick<StepFields, 'scheduledDate' | 'dueDate'> | null): string | null {
  return step ? (step.scheduledDate ?? step.dueDate ?? null) : null
}

/**
 * 夢の一歩（夢の下の子と、予定にして To-Do になった一歩 `dreamId`）と進み具合（済んだ一歩 / 全部）。一歩が無ければ null。
 * 次の一歩は、予定にした済んでいない一歩（日付の早い順）を先に、無ければ夢の下の並び順で最初の済んでいない子。
 * 予定にした一歩は、済んでアーカイブしても数える（消したものは数えない）
 */
export function dreamSteps<T extends StepFields>(
  tasks: readonly T[],
  dreamId: string,
): { next: T | null; done: number; total: number } | null {
  const children = tasks.filter((t) => t.parentId === dreamId && !t.deletedAt && !t.archivedAt).sort(byOrder)
  const linked = tasks
    .filter((t) => t.dreamId === dreamId && !t.deletedAt && t.parentId !== dreamId)
    .sort((a, b) => (stepDateKey(a) ?? '9999').localeCompare(stepDateKey(b) ?? '9999') || byOrder(a, b))
  const steps = [...linked, ...children]
  if (steps.length === 0) return null
  const done = steps.filter((t) => t.completed).length
  return { next: steps.find((t) => !t.completed) ?? null, done, total: steps.length }
}
