import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { countTagKey } from '../../lib/countTags'
import { chipClass } from '../ui/chipClass'

/**
 * 記録に時間を数えるタグを付け外すチップ（#763）。数えるタグを並べ（記録のラベルに属するものが先）、押すと付く・もう一度で外れる。
 * 止めたあとの「ラベルは？」・記録のカード・分けていない記録の一覧で同じもの。数えるタグが無ければ何も出さない
 */
export function CountTagChips({
  value,
  label,
  onChange,
  className = '',
}: {
  value: readonly string[]
  /** 記録のラベル（`recordLabelKey`）。そのラベルのタグを先に並べる */
  label?: string
  onChange: (tags: string[]) => void
  className?: string
}) {
  const { t } = useTranslation()
  const counted = useTaskStore((s) => s.addons.countedTags)
  if (!counted?.length) return null
  const chosen = new Set(value.map(countTagKey))
  const ordered = [...counted].sort((a, b) => Number(b.label === label) - Number(a.label === label))
  return (
    <div role="group" aria-label={t('countedTags.chipsAria')} className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {ordered.map((c) => {
        const on = chosen.has(countTagKey(c.tag))
        return (
          <button
            key={c.tag}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => countTagKey(v) !== countTagKey(c.tag)) : [...value, c.tag])}
            className={chipClass({ variant: on ? 'fill' : 'outline', size: 'md' }, 'min-h-9 max-w-[10rem] md:min-h-7')}
          >
            <span className="truncate">#{c.tag}</span>
          </button>
        )
      })}
    </div>
  )
}
