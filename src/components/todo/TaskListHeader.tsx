import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore, INBOX_LIST_ID, type SortMode } from '../../store/taskStore'
import type { SectionGroupingScope } from '../../store/storeTypes'
import type { ListKind, TaskList } from '../../types/list'
import { ListKindPicker } from '../ListKindPicker'
import type { ActionEntry } from '../ui/ActionMenu'
import { FilterMenuButton, SelectModeButton, SortMenuButton } from '../ui/SortMenuButton'
import { FilterChips } from '../ui/FilterChips'
import { useTaskFilterMenu } from '../ui/useTaskFilterMenu'
import { MenuIcon } from '../icons'
import { buttonClass } from '../ui/buttonClass'
import { PAGE_TITLE_CLASS } from '../ui/headingClass'
import { META_TEXT } from '../ui/textClass'
import { colorVars } from '../../lib/logCategoryColors'
import { TODO_FILTER_KEYS, UNPLANNED_FILTER_KEYS, type TodoFilter } from '../../lib/taskFilter'
import type { Task } from '../../types/task'

const SORT_OPTIONS: SortMode[] = ['manual', 'dueDate', 'priority', 'title', 'createdAt']
/** いつか・チェックリストは締切・優先度を持たないので、その並び順は出さない */
const UNPLANNED_SORT_OPTIONS: SortMode[] = ['manual', 'title', 'createdAt']

/**
 * To-Do 一覧の見出し（名前・未完了の件数・絞り込みのチップ）と、種類・セクション追加・並び順・絞り込みのボタン。
 * じょうごはタグ・優先度・見積もり（リスト・ラベルは左のパネル）。いつか・チェックリストはタグだけで、タグが 1 つも無ければ出さない
 */
export function TaskListHeader({
  title,
  colorView,
  filterColor,
  incompleteCount,
  selectedList,
  selectedListId,
  listKind,
  filter,
  filterPool,
  sortMode,
  groupingScope,
  groupBySection,
  hasSections,
  onAddSection,
  onOpenNav,
  selectButton,
  selecting = false,
}: {
  title: string
  colorView: boolean
  /** 色ラベルを開いているときの色（見出しの丸） */
  filterColor: string | undefined
  incompleteCount: number
  selectedList: TaskList | null
  selectedListId: string | null
  listKind: ListKind
  /** この一覧に効いている絞り込み */
  filter: TodoFilter
  /** 絞り込む前の行（タグの候補を集める。済んだものは見ない） */
  filterPool: readonly Task[]
  sortMode: SortMode
  groupingScope: SectionGroupingScope
  groupBySection: boolean
  /** 分けられるセクションがあるか */
  hasSections: boolean
  onAddSection: (listId: string) => void
  /** スマホで ≡ を押したとき（左のパネルが無いので、リストのドロワーを出す） */
  onOpenNav?: () => void
  /** 「選ぶ」（行に四角を出して選べる状態にする）。選んでいる間は「すべて選択」 */
  selectButton?: { label: string; onClick: () => void }
  /** 選んでいる間は並び順・絞り込みを隠す（見出しを 1 行に保つ。選び終えたら戻る） */
  selecting?: boolean
}) {
  const { t } = useTranslation()
  const setSortMode = useTaskStore((s) => s.setSortMode)
  const setSectionGrouping = useTaskStore((s) => s.setSectionGrouping)
  const setTodoFilter = useTaskStore((s) => s.setTodoFilter)
  const pool = useMemo(() => filterPool.filter((x) => !x.completed), [filterPool])
  const filterMenu = useTaskFilterMenu({
    filter,
    setFilter: setTodoFilter,
    keys: listKind === 'tasks' ? TODO_FILTER_KEYS : UNPLANNED_FILTER_KEYS,
    pool,
  })
  const sortOptions = useMemo(
    () => (listKind === 'tasks' ? SORT_OPTIONS : UNPLANNED_SORT_OPTIONS).map((value) => ({ value, label: t(`taskList.sort.${value}`) })),
    [t, listKind],
  )
  const sortEntries: ActionEntry[] = [
    ...sortOptions.map((opt): ActionEntry => ({
      kind: 'leaf',
      id: opt.value,
      label: opt.label,
      checked: sortMode === opt.value,
      run: () => setSortMode(opt.value),
    })),
    // 手動はセクションの中で並べ替えるものなので、分けるかどうかを選ぶのは手動以外のときだけ。セクションが無ければ出さない
    ...(sortMode !== 'manual' && hasSections
      ? [
          {
            kind: 'leaf',
            id: 'group-by-section',
            label: t('taskList.groupBySection'),
            checked: groupBySection,
            divider: true,
            run: () => setSectionGrouping(groupingScope, !groupBySection),
          } satisfies ActionEntry,
        ]
      : []),
  ]

  // 見出しは下のリスト（「タスクを追加」の＋・行の頭）と同じ 32px にそろえる
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-8 pb-2 pt-4 md:items-end md:pt-8">
      <div className="min-w-0">
        <h1 className={`flex items-center gap-2.5 ${PAGE_TITLE_CLASS}`}>
          {onOpenNav && (
            <button
              type="button"
              onClick={onOpenNav}
              aria-label={t('taskList.openLists')}
              className="-my-1 -ml-2 shrink-0 rounded-full p-1.5 text-zinc-500 touch-manipulation active:bg-zinc-100 md:hidden dark:text-zinc-400 dark:active:bg-zinc-800"
            >
              <MenuIcon className="h-5 w-5" strokeWidth={1.75} />
            </button>
          )}
          {colorView && filterColor && (
            <span className="gc-dot h-3.5 w-3.5 shrink-0 rounded-full" style={colorVars(filterColor)} aria-hidden />
          )}
          {/* スマホ幅は名前と件数を出さない（下のタブの「今日」と重なる。どこを見ているかは ≡ のドロワーで分かる） */}
          <span className="max-md:sr-only">{title}</span>
        </h1>
        <div className="flex items-center gap-2 md:mt-1">
          <p className={`max-md:hidden ${META_TEXT}`}>{t('taskList.incompleteTasks', { count: incompleteCount })}</p>
          <FilterChips chips={filterMenu.chips} />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        {selectedList && selectedList.id !== INBOX_LIST_ID && <ListKindPicker list={selectedList} />}
        {selectedListId && (
          <button type="button" onClick={() => onAddSection(selectedListId)} className={buttonClass({ variant: 'secondary', size: 'sm' })}>
            {t('taskList.addSection')}
          </button>
        )}
        <div className="flex items-center">
          {/* スマホ幅はアイコンだけ（選んでいる間の「すべて選択」は文字を残す） */}
          {selectButton && <SelectModeButton onClick={selectButton.onClick} label={selectButton.label} iconOnlyOnMobile={!selecting} />}
          {!selecting && (
            <SortMenuButton
              label={sortOptions.find((o) => o.value === sortMode)?.label ?? ''}
              ariaLabel={t('taskList.sortMenu', { mode: sortOptions.find((o) => o.value === sortMode)?.label ?? '' })}
              entries={sortEntries}
              iconOnlyOnMobile
            />
          )}
          {filterMenu.entries.length > 0 && !selecting && (
            <FilterMenuButton entries={filterMenu.entries} ariaLabel={t('taskList.filterMenu')} active={filterMenu.chips.length > 0} />
          )}
        </div>
      </div>
    </div>
  )
}
