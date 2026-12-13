import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { openTaskDetail } from '../../lib/overlays'
import { isActiveTask } from '../../lib/taskLifecycle'
import { useDateFormat } from '../../hooks/useDateFormat'
import { useShowMore } from '../../hooks/useShowMore'
import { ShowMoreButton } from '../ui/ShowMoreButton'
import { META_TEXT } from '../ui/textClass'
import { MENU_ROW_HOVER } from '../ui/surface'
import { CountTagChips } from './CountTagChips'

/** 記録を 1 行ずつ並べ、行のチップでその場で数えるタグを付ける（#763、ラベルの「分けていない」記録）。題名を押すと詳細 */
export function CountTagLogList({ ids, label }: { ids: readonly string[]; label: string }) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const tasks = useTaskStore((s) => s.tasks)
  const setLogCountTags = useTaskStore((s) => s.setLogCountTags)
  const { limit, remaining, showMore } = useShowMore(ids.length, '')
  const byId = useMemo(() => new Map(tasks.map((x) => [x.id, x])), [tasks])
  const rows = ids.slice(0, limit).flatMap((id) => {
    const task = byId.get(id)
    return task && isActiveTask(task) ? [task] : []
  })
  return (
    <>
      <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
        {rows.map((log) => (
          <li key={log.id} className="space-y-1.5 py-2">
            <button
              type="button"
              onClick={() => openTaskDetail(log.id)}
              className={`-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-lg px-2 py-0.5 text-left ${MENU_ROW_HOVER}`}
            >
              <span className="w-full truncate text-sm text-zinc-800 dark:text-zinc-200">{log.title || ' '}</span>
              <span className={`tabular-nums ${META_TEXT}`}>
                {[
                  log.dueDate ? df.shortDateWeekday(log.dueDate) : null,
                  log.startTime && log.endTime ? `${log.startTime}${t('common.timeRangeSeparator')}${log.endTime}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
            <CountTagChips value={log.countTags ?? []} label={label} onChange={(tags) => setLogCountTags(log.id, tags)} />
          </li>
        ))}
      </ul>
      {showMore && <ShowMoreButton onClick={showMore} remaining={remaining} />}
    </>
  )
}
