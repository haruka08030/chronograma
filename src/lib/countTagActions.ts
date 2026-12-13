import { useTaskStore } from '../store/taskStore'
import { appTodayKey } from './timeZone'
import { sameValue } from './sameValue'
import { countTagKey, normalizeCountedTags } from './countTags'

/**
 * 時間を数えるタグの操作（#763）。使うのは統計・記録のカード・止めたあとの確かめだけなので、起動時に読むストアの外に置く
 */

/** タグに時間を数える印を付ける（属するラベル。数え始めるのは今日から）・外す（null）。付け直しても始めた日は変えない */
export function setCountedTag(tag: string, label: string | null): void {
  const cur = useTaskStore.getState().addons
  const list = cur.countedTags ?? []
  const key = countTagKey(tag)
  const has = list.find((c) => countTagKey(c.tag) === key)
  const next =
    label === null
      ? list.filter((c) => countTagKey(c.tag) !== key)
      : has
        ? list.map((c) => (c === has ? { ...c, label } : c))
        : [...list, { tag: tag.trim(), label, since: appTodayKey() }]
  if (sameValue(next, list)) return
  useTaskStore.setState({ addons: { ...cur, countedTags: normalizeCountedTags(next) } })
}

/** 記録の数えるタグを付け替える（前後の空白を落とし、同じものは 1 つ。空なら外す。元に戻せる） */
export function setLogCountTags(id: string, tags: readonly string[]): void {
  const s = useTaskStore.getState()
  const log = s.tasks.find((t) => t.id === id)
  if (!log || log.kind !== 'log') return
  const next: string[] = []
  for (const t of tags) {
    const v = t.trim()
    if (v && !next.some((o) => countTagKey(o) === countTagKey(v))) next.push(v)
  }
  if (sameValue(next, log.countTags ?? [])) return
  // 空の並びは保存・同期では「付いていない」と同じ（`taskToRow` は null を書く）
  s.updateTask(id, { countTags: next })
}
