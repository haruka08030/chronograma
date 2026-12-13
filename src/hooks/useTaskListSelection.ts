import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DependencyList,
  type FocusEvent,
  type MouseEvent,
} from 'react'
import { useHotkey } from './useHotkey'
import { SHORTCUTS, useListCursorRequest, useSelectAllShortcut } from '../lib/shortcuts'
import { isModKey } from '../lib/keyboard'
import { onLiftAdd } from '../lib/touchLift'
import type { TaskItemSelection } from '../components/TaskItem'

/** ⌘/ のメニューを行の下に出すのに要る高さ（項目 8 つほど） */
const MENU_ROOM = 340

/**
 * タスクの一覧の選択とキー操作（To-Do 一覧・今日の計画・カレンダーの置き場・検索結果で共通）。
 * - クリック: Shift で範囲、⌘ で 1 件ずつ、選択中なら選択に足す/外す、それ以外は詳細
 * - タッチ: 行を長押しすると浮いて選択に入り、押さえたまま別の指でタップした行も足す（`lib/touchLift`）
 * - ⌘A で全部、↑↓ で行を動く（Shift で選択を広げる）、Enter・e で詳細、Space で完了
 * - 選択中（なければ枠の行）: Delete で削除、⌘Enter で完了、⌘/ でメニュー、Esc で解除
 * - 選んだ 1 行（なければ枠の行）: S で「時間を決める」（`pickTimeRow` を渡した一覧だけ）
 * 削除・完了・詳細は枠が見えている行にだけ効かせる（見えない行を消さない）。対象がなければ次へ回す
 *
 * 読み上げ: 行を包む箱に `listboxProps` を付ける（listbox・複数選択）。行は option（`TaskItemSelection.optionId`・aria-selected）。
 * ↑↓ で箱にフォーカスを移し、枠の行を aria-activedescendant で伝える（キーは今までどおり window で受ける。入力中は動かさない）
 *
 * 長い一覧（`useShowMore` で先頭だけ描く）: rowIds は描いている行だけ（⌘A・削除も見えている行だけに効く）。
 * `onShowMore` を渡すと、最後の行で ↓ を押したとき行を足してもらい、足された次の行へ枠を動かす
 */
export function useTaskListSelection({
  rowIds,
  rangeIds = rowIds,
  openDetail,
  toggleRow,
  removeRows,
  completeRows,
  openMenu,
  todayToggleRows,
  pickTimeRow,
  onShowMore,
  resetOn,
}: {
  /** 上から順の、操作できる行（⌘A・↑↓・枠の対象） */
  rowIds: string[]
  /** Shift で範囲を選ぶときの並び（完了済みも含めるなど）。省略すると rowIds */
  rangeIds?: string[]
  openDetail: (id: string) => void
  /** Space・⌘Enter（枠の行だけのとき）: 丸を押したときと同じ完了の付け外し */
  toggleRow: (id: string) => void
  removeRows: (ids: string[]) => void
  /** ⌘↵ で選んだ行の完了を切り替える */
  completeRows: (ids: string[]) => void
  /** 右クリック・⌘/ のメニューを開く。`above` は (x, y) の上に出す */
  openMenu: (menu: { x: number; y: number; taskIds: string[]; above?: boolean }) => void
  /** Shift+T: 今日やる ⇄ 明日へ回す（`useTodayToggle`）。渡さない一覧では効かせない */
  todayToggleRows?: (ids: string[]) => void
  /** S: その行の「時間を決める」を開く（`openTimeSlotForTask`）。開けなかったら false。渡さない一覧では効かせない */
  pickTimeRow?: (id: string) => boolean
  /** 描いていない残りの行を足す（「さらに表示」）。残りが無いときは渡さない */
  onShowMore?: () => void
  /** これが変わったら選択と枠を外す（開いているリスト・絞り込みなど） */
  resetOn: DependencyList
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const selectedRef = useRef(selected)
  /** 見出しの「選ぶ」で入った、まだ何も選んでいない選択の状態（行に四角を出し、押すと選ぶ） */
  const [selecting, setSelecting] = useState(false)
  const selectingRef = useRef(selecting)
  const lastAnchorRef = useRef<string | null>(null)
  /** Shift+↑↓ の起点。Shift なしで動かしたら外す */
  const shiftAnchorRef = useRef<string | null>(null)
  /** ↑↓ で動かす行。枠はキーで動かしている間だけ出す（マウスで押した行も覚えて、そこから続ける） */
  const [cursorId, setCursorId] = useState<string | null>(null)
  const [cursorVisible, setCursorVisible] = useState(false)
  /** 行を包む listbox。↑↓ でここへフォーカスを移す（読み上げに枠の行を伝える） */
  const listboxRef = useRef<HTMLDivElement>(null)
  const idPrefix = useId()
  const optionId = useCallback((id: string) => `${idPrefix}row-${id}`, [idPrefix])

  useEffect(() => {
    selectedRef.current = selected
  }, [selected])
  useEffect(() => {
    selectingRef.current = selecting
  }, [selecting])

  const clearSelection = useCallback(() => {
    setSelected(new Set())
    setSelecting(false)
    lastAnchorRef.current = null
  }, [])
  /** 見出しの「選ぶ」: 何も選ばずに選択に入る（長押し・⌘クリックを知らなくても選べる） */
  const startSelecting = useCallback(() => setSelecting(true), [])

  useEffect(() => {
    queueMicrotask(() => {
      clearSelection()
      setCursorId(null)
      setCursorVisible(false)
    })
    // 呼ぶ側が決める（開いているリストなど）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, resetOn)

  const toggleInSelection = useCallback((id: string) => {
    setSelected((prev) => {
      const n = new Set(prev)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
    lastAnchorRef.current = id
  }, [])

  // 行に渡す関数・選択の印は行ごとに同じものを使い回す（memo した TaskItem が、関係ない行の変化で描き直さないように）。
  // 中身は押したときの最新の値を参照で読む
  const latestRef = useRef({ rangeIds, openDetail, openMenu })
  useLayoutEffect(() => {
    latestRef.current = { rangeIds, openDetail, openMenu }
  })
  // タッチの長押しで浮かせた行・押さえたまま別の指でタップした行を足す（外さない）。この一覧の行だけ
  useEffect(
    () =>
      onLiftAdd((id) => {
        if (!latestRef.current.rangeIds.includes(id)) return
        setSelected((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
        lastAnchorRef.current = id
      }),
    [],
  )
  const rowClickCacheRef = useRef(new Map<string, (e: MouseEvent) => void>())
  const selectionCacheRef = useRef(new Map<string, TaskItemSelection>())

  const makeRowClick = useCallback(
    (id: string) => {
      const cached = rowClickCacheRef.current.get(id)
      if (cached) return cached
      const onRowClick = (e: MouseEvent) => {
        goneCursorRef.current = null
        pendingMoreRef.current = null
        setCursorId(id)
        setCursorVisible(false)
        if (e.shiftKey && lastAnchorRef.current !== null) {
          const range = latestRef.current.rangeIds
          const ia = range.indexOf(lastAnchorRef.current)
          const ib = range.indexOf(id)
          if (ia >= 0 && ib >= 0) {
            const lo = Math.min(ia, ib)
            const hi = Math.max(ia, ib)
            setSelected((prev) => {
              const n = new Set(prev)
              for (let i = lo; i <= hi; i++) n.add(range[i])
              return n
            })
          }
          lastAnchorRef.current = id
          return
        }
        if (isModKey(e) || selectedRef.current.size > 0 || selectingRef.current) {
          toggleInSelection(id)
          return
        }
        latestRef.current.openDetail(id)
        lastAnchorRef.current = id
      }
      rowClickCacheRef.current.set(id, onRowClick)
      return onRowClick
    },
    [toggleInSelection],
  )

  /** 1 行だけをつかむときの `[id]`（行ごとに同じ配列。memo した行の dragGroupIds に渡す） */
  const soloCacheRef = useRef(new Map<string, string[]>())
  const soloIds = useCallback((id: string): string[] => {
    const cache = soloCacheRef.current
    let solo = cache.get(id)
    if (!solo) {
      solo = [id]
      cache.set(id, solo)
    }
    return solo
  }, [])

  const makeSelection = useCallback(
    (id: string): TaskItemSelection => {
      const isSelected = selected.has(id)
      const reveal = selected.size > 0 || selecting
      const cursor = cursorVisible && cursorId === id
      const cached = selectionCacheRef.current.get(id)
      if (cached && cached.selected === isSelected && cached.reveal === reveal && cached.cursor === cursor) return cached
      const next: TaskItemSelection = {
        selected: isSelected,
        reveal,
        onToggle: cached?.onToggle ?? (() => toggleInSelection(id)),
        cursor,
        optionId: optionId(id),
        onContextMenu:
          cached?.onContextMenu ??
          ((e) => {
            setCursorId(id)
            setCursorVisible(false)
            // 選択中の行なら選択中のすべてに、それ以外はその行だけに効かせる
            const sel = selectedRef.current
            latestRef.current.openMenu({ x: e.clientX, y: e.clientY, taskIds: sel.has(id) && sel.size > 1 ? [...sel] : [id] })
          }),
      }
      selectionCacheRef.current.set(id, next)
      return next
    },
    [selected, selecting, toggleInSelection, cursorVisible, cursorId, optionId],
  )

  // ⌘A・選択中のバーの「すべて選択」: 操作できる行をすべて選ぶ
  const selectAll = useCallback(() => {
    if (rowIds.length === 0) return false
    setSelected(new Set(rowIds))
    lastAnchorRef.current = rowIds[rowIds.length - 1]
    return true
  }, [rowIds])
  useSelectAllShortcut(selectAll)
  const allSelected = rowIds.length > 0 && rowIds.every((id) => selected.has(id))

  const completeSelected = useCallback(() => {
    completeRows([...selectedRef.current])
    clearSelection()
  }, [completeRows, clearSelection])
  const removeSelected = useCallback(() => {
    if (selectedRef.current.size === 0) return
    removeRows([...selectedRef.current])
    clearSelection()
  }, [removeRows, clearSelection])

  // 完了・削除などで枠の行が一覧から消えたら、同じ位置の行（末尾なら前の行）へ移す
  const cursorIndexRef = useRef(-1)
  /** 枠のあった行が消えたとき、その行。取り消しで戻ってきたら枠を戻す（次の Delete が別の行に効かないように） */
  const goneCursorRef = useRef<string | null>(null)
  useEffect(() => {
    const gone = goneCursorRef.current
    if (gone && rowIds.includes(gone)) {
      goneCursorRef.current = null
      queueMicrotask(() => setCursorId(gone))
      return
    }
    if (!cursorId) return
    const i = rowIds.indexOf(cursorId)
    if (i >= 0) {
      cursorIndexRef.current = i
      return
    }
    goneCursorRef.current = cursorId
    const fallback = rowIds[Math.min(cursorIndexRef.current, rowIds.length - 1)] ?? null
    queueMicrotask(() => setCursorId(fallback))
  }, [cursorId, rowIds])

  // 最後の行で ↓（`onShowMore`）: 行が足されたら、その行の次へ枠を動かす（Shift なら選択も広げる）
  const pendingMoreRef = useRef<{ from: string; shift: boolean } | null>(null)
  useEffect(() => {
    const pending = pendingMoreRef.current
    if (!pending) return
    const i = rowIds.indexOf(pending.from)
    if (i >= 0 && i + 1 >= rowIds.length) return
    pendingMoreRef.current = null
    if (i < 0) return
    const next = rowIds[i + 1]
    const anchor = pending.shift ? (shiftAnchorRef.current ?? pending.from) : null
    queueMicrotask(() => {
      if (anchor !== null) {
        const a = rowIds.indexOf(anchor)
        setSelected(new Set(rowIds.slice(Math.min(a, i + 1), Math.max(a, i + 1) + 1)))
        lastAnchorRef.current = anchor
      }
      setCursorId(next)
      setCursorVisible(true)
    })
  }, [rowIds])
  /** 最後の行から先へ動こうとしたら、残りを足してもらう（足せたら true） */
  const askMoreAfter = (from: string | null, shift: boolean) => {
    if (!onShowMore || from === null || rowIds.indexOf(from) !== rowIds.length - 1) return false
    pendingMoreRef.current = { from, shift }
    goneCursorRef.current = null
    shiftAnchorRef.current = shift ? (shiftAnchorRef.current ?? from) : null
    onShowMore()
    return true
  }

  const cursorRow = () => (cursorId && rowIds.includes(cursorId) ? cursorId : null)
  const targetRow = () => (cursorVisible ? cursorRow() : null)
  const onButton = (e: KeyboardEvent) =>
    e.target instanceof HTMLButtonElement || (e.target instanceof Element && e.target.getAttribute('role') === 'button')

  useHotkey(SHORTCUTS.moveRow.hotkeys, (e) => {
    if (rowIds.length === 0) return false
    // 読み上げ: 箱にフォーカスを置き、aria-activedescendant で枠の行を伝える。
    // 先に移す（箱の onFocus が枠を出しても、下で決める行が後から勝つ）
    const box = listboxRef.current
    if (box && document.activeElement !== box) box.focus({ preventScroll: true })
    const cursor = cursorRow()
    const down = e.key === 'ArrowDown'
    pendingMoreRef.current = null
    if (down && askMoreAfter(cursor, e.shiftKey)) return
    const i = cursor ? rowIds.indexOf(cursor) : -1
    const next =
      i < 0 ? (down ? rowIds[0] : rowIds[rowIds.length - 1]) : rowIds[Math.min(rowIds.length - 1, Math.max(0, i + (down ? 1 : -1)))]
    goneCursorRef.current = null
    if (e.shiftKey) {
      // 起点（最初に Shift を押した行）から枠までを選ぶ。戻れば選択も縮む（OS・Gmail と同じ）
      const anchor = shiftAnchorRef.current ?? cursor ?? next
      shiftAnchorRef.current = anchor
      const a = rowIds.indexOf(anchor)
      const b = rowIds.indexOf(next)
      const [lo, hi] = a <= b ? [a, b] : [b, a]
      setSelected(new Set(rowIds.slice(lo, hi + 1)))
      lastAnchorRef.current = anchor
    } else {
      shiftAnchorRef.current = null
    }
    setCursorId(next)
    setCursorVisible(true)
  })
  // 検索欄の ↓（requestListCursor）: ↓ と同じく枠を次の行（無ければ最初の行）へ
  useListCursorRequest(() => {
    if (rowIds.length === 0) return
    // ↓ と同じく箱にフォーカスを置き、aria-activedescendant で枠の行を伝える
    const box = listboxRef.current
    if (box && document.activeElement !== box) box.focus({ preventScroll: true })
    const cursor = cursorRow()
    shiftAnchorRef.current = null
    if (askMoreAfter(cursor, false)) return
    const i = cursor ? rowIds.indexOf(cursor) : -1
    goneCursorRef.current = null
    setCursorId(rowIds[Math.min(rowIds.length - 1, i + 1)])
    setCursorVisible(true)
  })
  useHotkey(SHORTCUTS.close.hotkeys, () => {
    if (selectedRef.current.size > 0) clearSelection()
    else if (targetRow()) setCursorVisible(false)
    else return false
  })
  useHotkey(SHORTCUTS.delete.hotkeys, () => {
    const target = targetRow()
    if (selectedRef.current.size > 0) removeSelected()
    else if (target) removeRows([target])
    else return false
  })
  useHotkey(SHORTCUTS.completeSelected.hotkeys, () => {
    const target = targetRow()
    if (selectedRef.current.size > 0) completeSelected()
    else if (target) toggleRow(target)
    else return false
  })
  useHotkey(SHORTCUTS.todayToggle.hotkeys, () => {
    const target = targetRow()
    const ids = selectedRef.current.size > 0 ? [...selectedRef.current] : target ? [target] : []
    if (!todayToggleRows || ids.length === 0) return false
    todayToggleRows(ids)
    clearSelection()
  })
  useHotkey(SHORTCUTS.pickTime.hotkeys, () => {
    // 選んでいるのが 1 行ならその行、選んでいなければ枠の行。2 行以上は時間を 1 つに決められないので何もしない
    const sel = selectedRef.current
    const id = sel.size === 1 ? [...sel][0] : sel.size === 0 ? targetRow() : null
    if (!pickTimeRow || !id) return false
    // 閉じたら一覧に戻れるよう、先に箱へフォーカスを置く（「時間を決める」は開いたときのフォーカスへ戻す）
    const box = listboxRef.current
    if (box && document.activeElement !== box) box.focus({ preventScroll: true })
    if (!pickTimeRow(id)) return false
  })
  useHotkey(SHORTCUTS.openMenu.hotkeys, () => {
    // ⌘/（Notion と同じ）: 選択中（なければ枠の行）のメニューを、その行の下に開く
    const target = targetRow()
    const ids = selectedRef.current.size > 0 ? [...selectedRef.current] : target ? [target] : []
    if (ids.length === 0) return false
    const anchor = target && ids.includes(target) ? target : ids[0]
    const row = document.querySelector(`[data-task-row="${anchor}"]`)?.getBoundingClientRect()
    if (!row) return false
    // 下に入らないときは行の上に出す（下にずらして重ねると、対象の行が隠れる）
    const above = row.bottom + MENU_ROOM > window.innerHeight
    openMenu({ x: row.left + 48, y: above ? row.top - 4 : row.bottom + 4, taskIds: ids, above })
  })
  // e は予定カードと同じ「詳細を開く」。ボタンの上の Enter はボタンのほうを押す
  useHotkey([...SHORTCUTS.openRow.hotkeys, ...SHORTCUTS.edit.hotkeys], (e) => {
    const target = targetRow()
    // 一覧のショートカット（useHotkey が入力中・変換中を除いた後）で、ボタンの上の Enter かを見るだけ
    // eslint-disable-next-line no-restricted-syntax
    if (!target || (e.key === 'Enter' && onButton(e))) return false
    openDetail(target)
  })
  useHotkey(SHORTCUTS.completeRow.hotkeys, (e) => {
    const target = targetRow()
    if (!target || onButton(e)) return false
    toggleRow(target)
  })

  /** Tab で箱に入ったら（キーのときだけ）、枠を出して今の行を伝える。マウスで押したときは出さない */
  const onListboxFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || cursorVisible || rowIds.length === 0) return
    let byKeyboard = false
    try {
      byKeyboard = e.currentTarget.matches(':focus-visible')
    } catch {
      // :focus-visible を知らない環境
    }
    if (!byKeyboard) return
    setCursorId(cursorRow() ?? rowIds[0])
    setCursorVisible(true)
  }
  const activeRow = targetRow()
  const listboxProps = {
    ref: listboxRef,
    role: 'listbox' as const,
    'aria-multiselectable': true,
    tabIndex: rowIds.length > 0 ? 0 : -1,
    'aria-activedescendant': activeRow ? optionId(activeRow) : undefined,
    onFocus: onListboxFocus,
  }

  return {
    selected,
    selecting: selecting || selected.size > 0,
    startSelecting,
    selectAll,
    allSelected,
    clearSelection,
    toggleInSelection,
    makeRowClick,
    makeSelection,
    soloIds,
    completeSelected,
    removeSelected,
    listboxProps,
  }
}
