import { useState, useCallback, useRef, useMemo, useEffect } from 'react'
import { HOUR_HEIGHT, timeToY, yToTime, SNAP_MINUTES, timeToMinutes } from './timeGrid'
import { dragBlockDurationMinutes } from './taskTimeRange'
import { addDays } from 'date-fns'
import { fromDateKey, toDateKey } from './dateKey'
import { minutesToTime } from './clockTime'
import type { TaskKind } from '../types/task'
import { suppressNextClick, TOUCH_LONG_PRESS_MS } from '../hooks/useTouchContextMenu'
import { timeRange } from './timeRange'

const RESIZE_EDGE_PX = 8
const MIN_BLOCK_MINUTES = SNAP_MINUTES
const CREATE_MIN_PX = 5
const CREATE_MIN_COARSE_PX = 20
const TAP_SLOP_PX = 10
/** 作る枠を隣のブロックの境目でいったん止めておく距離（px）。これより先まで引いたら指・カーソルに合わせる */
const CREATE_STICK_PX = 20
/** タッチで長押しして持ち上げたブロックの、長さを変える下の端の幅（指は太いので広め。短いブロックは高さの 1/3） */
const TOUCH_RESIZE_EDGE_PX = 20

function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
}

export interface CreateDrag {
  kind: 'create'
  dateKey: string
  startY: number
  currentY: number
  intent: CreateIntent
  /** これより下（後の時刻）には伸ばせない（記録は今より先に作れない） */
  maxY?: number
  /** 同じ列にあるブロックの上下（px）。作る枠の端がぶつかったら境目でいったん止める（押した日の列にいる間だけ） */
  stops?: { dateKey: string; blocks: readonly CreateStop[] }
}

export interface CreateStop {
  top: number
  bottom: number
}

/** 止める境目にする、id 付きのブロック（引いているブロック自身を外すため） */
export interface BlockStop extends CreateStop {
  id: string
}

export interface MoveDrag {
  kind: 'move'
  taskId: string
  origDateKey: string
  origStartTime: string
  origEndTime: string
  dateKey: string
  offsetY: number
  currentY: number
  /** 移動後も維持するブロック長（分）。省略時は壁時計の差（下限 SNAP） */
  blockDurationMinutes: number
  /** 置く日の同じ列のブロック（動かすブロック自身は除く）。端がぶつかったら境目で止める */
  stops?: readonly CreateStop[]
}

export interface ResizeDrag {
  kind: 'resize'
  taskId: string
  dateKey: string
  edge: 'top' | 'bottom'
  origStartTime: string
  origEndTime: string
  currentY: number
  /** 同じ列のブロック（引いているブロック自身は除く）。端がぶつかったら境目で止める */
  stops?: readonly CreateStop[]
}

export type DragState = CreateDrag | MoveDrag | ResizeDrag

export type CreateIntent = 'schedule' | 'log'

export interface CreatePopup {
  dateKey: string
  startTime: string
  endTime: string
  /** 予定 vs ログ: 左=schedule 右=log */
  intent?: CreateIntent
}

export interface DragPreview {
  kind: 'create' | 'move' | 'resize'
  dateKey: string
  taskId?: string
  top: number
  height: number
  label: string
}

/**
 * ドラッグ作成の範囲（分）。Google カレンダーと同じく、押した 15 分枠の頭から始め、
 * 指している 15 分枠の終わりまでを覆う（四捨五入だと押した位置より下から始まってしまう）
 */
export function createRangeMinutes(drag: CreateDrag): { startMin: number; endMin: number } {
  const DAY = 24 * 60
  const toMin = (y: number) => (y / HOUR_HEIGHT) * 60
  const top = toMin(Math.min(drag.startY, drag.currentY))
  const bottom = toMin(Math.max(drag.startY, drag.currentY))
  let startMin = Math.min(Math.floor(top / SNAP_MINUTES) * SNAP_MINUTES, DAY - 2 * SNAP_MINUTES)
  let endMin = Math.min(Math.max(Math.ceil(bottom / SNAP_MINUTES) * SNAP_MINUTES, startMin + SNAP_MINUTES), DAY - SNAP_MINUTES)
  if (drag.stops?.dateKey === drag.dateKey) ({ startMin, endMin } = stickToStops(drag, drag.stops.blocks, startMin, endMin))
  if (drag.maxY !== undefined) {
    // 15 分に丸めると今より先にはみ出すので、終わりは「今」で止める
    endMin = Math.min(endMin, Math.floor(toMin(drag.maxY)))
  }
  startMin = Math.max(0, startMin)
  return { startMin, endMin }
}

/**
 * 作る枠の端が同じ列のブロックにぶつかったら、その境目（15 分でなくても）で止める。
 * 境目から `CREATE_STICK_PX` より先まで引いたら止めずに合わせる（戻せばまた止まる）。
 * 押した 15 分枠の頭（上へ引くときは終わり）が隣のブロックに食い込むときも境目にそろえる
 */
function stickToStops(
  drag: CreateDrag,
  stops: readonly CreateStop[],
  startMin: number,
  endMin: number,
): { startMin: number; endMin: number } {
  const toMin = (y: number) => (y / HOUR_HEIGHT) * 60
  const press = toMin(drag.startY)
  const at = toMin(drag.currentY)
  const stick = toMin(CREATE_STICK_PX)
  const blocks = stops.map((b) => ({ s: Math.round(toMin(b.top)), e: Math.round(toMin(b.bottom)) }))
  /** 上のブロック（終わりの遅い順）と下のブロック（始まりの早い順）。押した位置にかかるものは数えない */
  const above = blocks.filter((b) => b.e <= press).sort((a, b) => b.e - a.e)
  const below = blocks.filter((b) => b.s > press).sort((a, b) => a.s - b.s)
  let start = startMin
  let end = endMin
  if (drag.currentY >= drag.startY) {
    if (above[0] && above[0].e > start) start = above[0].e
    for (const b of below) {
      if (b.s >= end) break
      if (at < b.s + stick) {
        end = b.s
        break
      }
    }
  } else {
    if (below[0] && below[0].s < end) end = below[0].s
    for (const b of above) {
      if (b.e <= start) break
      if (at > b.e - stick) {
        start = b.e
        break
      }
    }
  }
  return end - start >= 5 ? { startMin: start, endMin: end } : { startMin, endMin }
}

/** 止める境目にするブロック（分）。元の日では、動かす前から重なっていたブロックは数えない（重ねてある予定がすぐ止まらないように） */
function stopRanges(
  stops: readonly CreateStop[] | undefined,
  orig: { dateKey: string; startMin: number; endMin: number } | null,
  dateKey: string,
): { s: number; e: number }[] {
  const toMin = (y: number) => (y / HOUR_HEIGHT) * 60
  const blocks = (stops ?? []).map((b) => ({ s: Math.round(toMin(b.top)), e: Math.round(toMin(b.bottom)) }))
  if (!orig || orig.dateKey !== dateKey) return blocks
  return blocks.filter((b) => !(b.s < orig.endMin && b.e > orig.startMin))
}

/**
 * 端を動かして、ほかのブロックにぶつかったらその境目（15 分でなくても）で止める（作るときの `stickToStops` と同じ）。
 * 上の端はブロックの終わり、下の端はブロックの始まりで止まり、境目から `CREATE_STICK_PX` より奥まで引いたら越える。止めなければ null
 */
function stuckEdge(edge: 'top' | 'bottom', rawMin: number, gridMin: number, blocks: readonly { s: number; e: number }[]): number | null {
  const stick = (CREATE_STICK_PX / HOUR_HEIGHT) * 60
  let best: number | null = null
  for (const b of blocks) {
    if (edge === 'top') {
      // 下から上のブロックに入った（まだ浅い）
      if (b.s < rawMin && rawMin > b.e - stick && gridMin < b.e && (best === null || b.e > best)) best = b.e
    } else if (b.e > rawMin && rawMin < b.s + stick && gridMin > b.s && (best === null || b.s < best)) best = b.s
  }
  return best
}

/** 動かしているブロックの始まり（分）。15 分に丸め、上か下の端がほかのブロックにぶつかったら境目で止める */
export function moveStartMinutes(d: MoveDrag): number {
  const DAY = 24 * 60
  const rawTop = (Math.max(0, d.currentY - d.offsetY) / HOUR_HEIGHT) * 60
  const grid = timeToMinutes(yToTime(Math.max(0, d.currentY - d.offsetY)))
  if (!d.stops?.length) return grid
  const dur = d.blockDurationMinutes
  const orig = { dateKey: d.origDateKey, startMin: timeToMinutes(d.origStartTime), endMin: timeToMinutes(d.origStartTime) + dur }
  const blocks = stopRanges(d.stops, orig, d.dateKey)
  const top = stuckEdge('top', rawTop, grid, blocks)
  const bottom = stuckEdge('bottom', rawTop + dur, grid + dur, blocks)
  const candidates = [top, bottom === null ? null : bottom - dur].filter((m): m is number => m !== null && m >= 0 && m < DAY)
  if (candidates.length === 0) return grid
  return candidates.reduce((a, b) => (Math.abs(b - grid) < Math.abs(a - grid) ? b : a))
}

/** 伸び縮みさせている端の時刻（分）。15 分に丸め、ほかのブロックにぶつかったら境目で止める（短くなりすぎるときは止めない） */
export function resizeEdgeMinutes(d: ResizeDrag): number {
  const grid = timeToMinutes(yToTime(d.currentY))
  if (!d.stops?.length) return grid
  const startMin = timeToMinutes(d.origStartTime)
  const endMin = timeToMinutes(d.origEndTime)
  const blocks = stopRanges(d.stops, { dateKey: d.dateKey, startMin, endMin }, d.dateKey)
  const stuck = stuckEdge(d.edge, (d.currentY / HOUR_HEIGHT) * 60, grid, blocks)
  if (stuck === null) return grid
  const long = d.edge === 'top' ? endMin - stuck >= MIN_BLOCK_MINUTES : stuck - startMin >= MIN_BLOCK_MINUTES
  return long ? stuck : grid
}

/**
 * ドラッグの見た目と置き場所を決める値（15 分に丸めた時刻と日）。前と同じなら state を変えない（#265）。
 * 生の Y 座標を毎回入れると、見た目の変わらない 1 px の動きでも週の画面全体を描き直していた。
 * 作るドラッグの始めの少し（`CREATE_MIN_COARSE_PX` 未満）は、離したときのクリック・タップの判定が px を見るので丸めない
 */
function dragSpot(d: DragState): string | null {
  if (d.kind === 'create') {
    if (Math.abs(d.currentY - d.startY) < CREATE_MIN_COARSE_PX) return null
    const { startMin, endMin } = createRangeMinutes(d)
    return `${d.dateKey}|${startMin}|${endMin}`
  }
  if (d.kind === 'move') return `${d.dateKey}|${moveStartMinutes(d)}`
  return `${d.dateKey}|${resizeEdgeMinutes(d)}`
}

/** 置き場所が変わらない動きなら前の state をそのまま返す（描き直さない） */
function nextDrag(prev: DragState, next: DragState): DragState {
  const spot = dragSpot(next)
  return spot !== null && spot === dragSpot(prev) ? prev : next
}

interface UseTimelineDragOptions {
  getRelativeY: (clientY: number, dateKey: string) => number
  getDateKeyFromX?: (clientX: number) => string | null
  /** `from` は動かす前の日と開始（まとめて動かすときのずらす分に使う、#786） */
  onMoveDone: (taskId: string, dateKey: string, startTime: string, endTime: string, from: { dateKey: string; startTime: string }) => void
  /** `dateKey` は引いた列の日（日をまたぐ記録は、その日の区間の時刻で返す） */
  onResizeDone: (taskId: string, startTime: string, endTime: string, dateKey: string) => void
  /** ドラッグ作成時のデフォルト（週カレンダーは schedule） */
  defaultCreateIntent?: CreateIntent
  /** グリッドが pointer capture するため click が届かない環境向け: 移動・リサイズなしの指離し時 */
  onBlockTap?: (taskId: string) => void
  /**
   * 空き時間をクリック（ドラッグなし）したときに作る予定の長さ（分）。Google カレンダーと同じく
   * クリックだけで作成カードを出す。未指定なら従来どおりクリックでは何もしない（予定 vs ログなど）
   */
  clickCreateMinutes?: number
  /** タッチで長押しして持ち上げたブロックを、動かさずに離したとき（右クリックと同じメニュー） */
  onBlockLongPress?: (taskId: string, clientX: number, clientY: number) => void
  /** その日の、引いているブロックと同じ列のブロック（自身は除く）。動かす・伸び縮みさせる端を境目で止める */
  getBlockStops?: (dateKey: string, taskId: string) => readonly CreateStop[]
  /** PC で Shift / ⌘（Ctrl）を押しながらブロックを押した: 選択を付け外しする（#786）。扱ったら true（動かさない） */
  onBlockSelectToggle?: (taskId: string) => boolean
}

export function useTimelineDrag(options: UseTimelineDragOptions) {
  const {
    getRelativeY,
    getDateKeyFromX,
    onMoveDone,
    onResizeDone,
    defaultCreateIntent = 'schedule',
    onBlockTap,
    clickCreateMinutes,
    onBlockLongPress,
    getBlockStops,
    onBlockSelectToggle,
  } = options
  const getBlockStopsRef = useRef(getBlockStops)
  useEffect(() => {
    getBlockStopsRef.current = getBlockStops
  }, [getBlockStops])
  const stopsFor = useCallback((dateKey: string, taskId: string) => getBlockStopsRef.current?.(dateKey, taskId), [])
  const [drag, setDrag] = useState<DragState | null>(null)
  /** 今の `drag`（端のスクロールから呼ぶ `repoint` を作り直さずに読むため） */
  const dragRef = useRef<DragState | null>(null)
  useEffect(() => {
    dragRef.current = drag
  }, [drag])
  const [popup, setPopup] = useState<CreatePopup | null>(null)
  const didMoveRef = useRef(false)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  /** 押してから指が TAP_SLOP_PX より動いたか（タッチのタップ判定） */
  const beyondTapSlopRef = useRef(false)
  /** タッチ: ブロック上はドラッグせずタップで詳細を開く（スクロールと競合しない） */
  const onBlockTapRef = useRef(onBlockTap)
  useEffect(() => {
    onBlockTapRef.current = onBlockTap
  }, [onBlockTap])
  /**
   * タッチ: 長押しで持ち上げたか（持ち上げたら縦スクロールを止めてドラッグにする）。
   * `touchPressRef` は持ち上げられるブロックを押している間（長押しのメニューを出さないために使う）
   */
  const touchLiftedRef = useRef(false)
  const [touchLifted, setTouchLifted] = useState(false)
  const touchPressRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  /** 空き時間の長押しの待ち（持ち上げる前に指が動く・離すとやめる） */
  const createPressTimerRef = useRef(0)
  /** 長押しで作るとき、指の位置から作る範囲の終わりまでの差（指を動かした分だけ終わりが動く） */
  const createOffsetRef = useRef(0)
  const endTouchLift = useCallback(() => {
    window.clearTimeout(createPressTimerRef.current)
    createOffsetRef.current = 0
    touchLiftedRef.current = false
    touchPressRef.current = false
    setTouchLifted(false)
  }, [])

  const handleCreatePointerDown = useCallback(
    (e: React.PointerEvent, dateKey: string, intent: CreateIntent = defaultCreateIntent, maxY?: number, stops?: readonly CreateStop[]) => {
      if (popup) return
      if (maxY !== undefined && getRelativeY(e.clientY, dateKey) >= maxY) return
      // タッチでは capture を遅らせず、十分なドラッグ幅が出るまで作成扱いにしない（スクロール優先）
      const coarse = isCoarsePointer()
      if (!coarse) e.currentTarget.setPointerCapture(e.pointerId)
      const y = getRelativeY(e.clientY, dateKey)
      didMoveRef.current = false
      beyondTapSlopRef.current = false
      pointerStartRef.current = { x: e.clientX, y: e.clientY }
      setDrag({ kind: 'create', dateKey, startY: y, currentY: y, intent, maxY, stops: stops && { dateKey, blocks: stops } })
      if (coarse) {
        // タッチの長押し: 押した 15 分枠の頭から既定の長さ（無ければ 1 時間）の範囲を出し、指を上下に動かすと終わりが動く
        window.clearTimeout(createPressTimerRef.current)
        createPressTimerRef.current = window.setTimeout(() => {
          const slotPx = (HOUR_HEIGHT * SNAP_MINUTES) / 60
          const startY = Math.floor(y / slotPx) * slotPx
          let endY = startY + ((clickCreateMinutes ?? 60) / 60) * HOUR_HEIGHT
          if (maxY !== undefined) endY = Math.min(endY, maxY)
          // 下のブロックの始まりで止める（そこから引けば伸ばせる）
          for (const b of stops ?? []) if (b.top > y && b.top < endY) endY = b.top
          createOffsetRef.current = endY - y
          touchLiftedRef.current = true
          setTouchLifted(true)
          didMoveRef.current = true
          navigator.vibrate?.(15)
          setDrag((prev) => (prev && prev.kind === 'create' ? { ...prev, startY, currentY: endY } : prev))
        }, TOUCH_LONG_PRESS_MS)
      }
    },
    [getRelativeY, popup, defaultCreateIntent, clickCreateMinutes],
  )

  const handleBlockPointerDown = useCallback(
    (
      e: React.PointerEvent,
      taskId: string,
      dateKey: string,
      startTime: string,
      endTime: string,
      gridEl: HTMLElement | null,
      blockDurationSource?: {
        startTime: string
        endTime: string
        kind?: TaskKind
        dueDate?: string | null
        endDate?: string | null
      },
    ) => {
      if (popup) return

      // タッチ: 押すだけはカード、長押しで持ち上げて動かす（下の端なら長さを変える）。持ち上げるまでは縦スクロールに任せる
      if (isCoarsePointer()) {
        e.stopPropagation()
        const startX = e.clientX
        const startY = e.clientY
        const id = taskId
        const blockRect = (e.currentTarget as HTMLElement).getBoundingClientRect()
        const localY = startY - blockRect.top
        touchPressRef.current = true
        /** この押し込みで持ち上げたか（格子の pointerup が先に touchLiftedRef を戻すので、押し込みごとに持つ） */
        let lifted = false
        const timer = window.setTimeout(() => {
          lifted = true
          touchLiftedRef.current = true
          setTouchLifted(true)
          navigator.vibrate?.(15)
          didMoveRef.current = false
          pointerStartRef.current = { x: startX, y: startY }
          const y = getRelativeY(startY, dateKey)
          if (localY >= blockRect.height - Math.min(TOUCH_RESIZE_EDGE_PX, blockRect.height / 3)) {
            setDrag({
              kind: 'resize',
              taskId: id,
              dateKey,
              edge: 'bottom',
              origStartTime: startTime,
              origEndTime: endTime,
              currentY: y,
              stops: stopsFor(dateKey, id),
            })
          } else {
            setDrag({
              kind: 'move',
              taskId: id,
              origDateKey: dateKey,
              origStartTime: startTime,
              origEndTime: endTime,
              dateKey,
              offsetY: localY,
              currentY: y,
              blockDurationMinutes: dragBlockDurationMinutes(blockDurationSource ?? { startTime, endTime }),
              stops: stopsFor(dateKey, id),
            })
          }
        }, TOUCH_LONG_PRESS_MS)
        const move = (ev: PointerEvent) => {
          if (!lifted && (Math.abs(ev.clientX - startX) > TAP_SLOP_PX || Math.abs(ev.clientY - startY) > TAP_SLOP_PX)) {
            window.clearTimeout(timer)
          }
        }
        const finish = (ev: PointerEvent) => {
          window.clearTimeout(timer)
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', finish)
          window.removeEventListener('pointercancel', finish)
          // 持ち上げた後は格子の pointerup / pointercancel が片付ける
          if (lifted) return
          touchPressRef.current = false
          // pointercancel はスクロールが始まった合図なので開かない
          if (ev.type === 'pointerup' && Math.abs(ev.clientX - startX) <= TAP_SLOP_PX && Math.abs(ev.clientY - startY) <= TAP_SLOP_PX) {
            onBlockTapRef.current?.(id)
          }
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', finish)
        window.addEventListener('pointercancel', finish)
        return
      }

      // Shift / ⌘（Ctrl）＋クリックは選択の付け外し（動かさない、#786）
      if ((e.shiftKey || e.metaKey || e.ctrlKey) && onBlockSelectToggle?.(taskId)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      const blockEl = e.currentTarget as HTMLElement
      const rect = blockEl.getBoundingClientRect()
      const localY = e.clientY - rect.top
      const blockHeight = rect.height

      didMoveRef.current = false
      pointerStartRef.current = { x: e.clientX, y: e.clientY }

      if (gridEl) gridEl.setPointerCapture(e.pointerId)

      // 短いブロックでも真ん中をつかめば動かせるよう、上下の判定幅は高さに合わせて狭める
      const edge = resizeEdgePx(blockHeight)
      if (localY <= edge) {
        const y = getRelativeY(e.clientY, dateKey)
        setDrag({
          kind: 'resize',
          taskId,
          dateKey,
          edge: 'top',
          origStartTime: startTime,
          origEndTime: endTime,
          currentY: y,
          stops: stopsFor(dateKey, taskId),
        })
      } else if (localY >= blockHeight - edge) {
        const y = getRelativeY(e.clientY, dateKey)
        setDrag({
          kind: 'resize',
          taskId,
          dateKey,
          edge: 'bottom',
          origStartTime: startTime,
          origEndTime: endTime,
          currentY: y,
          stops: stopsFor(dateKey, taskId),
        })
      } else {
        const offsetY = e.clientY - rect.top
        const y = getRelativeY(e.clientY, dateKey)
        const blockDurationMinutes = blockDurationSource
          ? dragBlockDurationMinutes(blockDurationSource)
          : dragBlockDurationMinutes({ startTime, endTime })
        setDrag({
          kind: 'move',
          taskId,
          origDateKey: dateKey,
          origStartTime: startTime,
          origEndTime: endTime,
          dateKey,
          offsetY,
          currentY: y,
          blockDurationMinutes,
          stops: stopsFor(dateKey, taskId),
        })
      }
    },
    [getRelativeY, popup, stopsFor, onBlockSelectToggle],
  )

  /** 指・カーソルの位置からドラッグ中の位置を出し直す（スクロールで格子が動いたときも使う） */
  const applyPoint = useCallback(
    (clientX: number, clientY: number, current: DragState) => {
      const dateKey = (getDateKeyFromX ? getDateKeyFromX(clientX) : null) ?? current.dateKey
      const y = getRelativeY(clientY, dateKey)
      if (current.kind === 'create') {
        // 長押しで作っているときは、指を動かした分だけ終わりを動かす（範囲の始まりはそのまま。上へ行けば上へ伸びる）
        const cy = y + createOffsetRef.current
        setDrag((prev) =>
          prev && prev.kind === 'create'
            ? nextDrag(prev, {
                ...prev,
                currentY: prev.maxY !== undefined ? Math.min(cy, prev.maxY) : cy,
                dateKey,
              })
            : prev,
        )
      } else if (current.kind === 'move') {
        setDrag((prev) =>
          prev && prev.kind === 'move'
            ? nextDrag(prev, {
                ...prev,
                currentY: y,
                dateKey,
                stops: dateKey === prev.dateKey ? prev.stops : stopsFor(dateKey, prev.taskId),
              })
            : prev,
        )
      } else {
        setDrag((prev) => (prev && prev.kind === 'resize' ? nextDrag(prev, { ...prev, currentY: y }) : prev))
      }
    },
    [getRelativeY, getDateKeyFromX, stopsFor],
  )

  /** 持ち上げ中に端でスクロールしたとき、最後の指の位置で置き場所を出し直す */
  // `drag` に依存させない。作り直すと端のスクロール（`useDragEdgeScroll`）がやり直しになり、指を止めたままだと 1 段で止まっていた
  const repoint = useCallback(() => {
    const p = lastPointRef.current
    const current = dragRef.current
    if (p && current && didMoveRef.current) applyPoint(p.x, p.y, current)
  }, [applyPoint])

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!drag) return
      lastPointRef.current = { x: e.clientX, y: e.clientY }
      const p0 = pointerStartRef.current
      if (p0 && !didMoveRef.current) {
        const dx = Math.abs(e.clientX - p0.x)
        const dy = Math.abs(e.clientY - p0.y)
        if (dx > TAP_SLOP_PX || dy > TAP_SLOP_PX) {
          beyondTapSlopRef.current = true
          // 持ち上げる前に指が動いた = スクロール。空き時間の長押しはやめる
          window.clearTimeout(createPressTimerRef.current)
        }
        const threshold = isCoarsePointer() ? CREATE_MIN_COARSE_PX : 6
        if (dx > threshold || dy > threshold) {
          didMoveRef.current = true
          // 動かし始めた（移動・長さの枠を出す）。置き場所が同じでも 1 回描き直す
          setDrag((prev) => (prev ? { ...prev } : prev))
          if (drag.kind === 'create' && isCoarsePointer() && e.currentTarget instanceof HTMLElement) {
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
            } catch {
              /* already captured or unsupported */
            }
          }
        }
      }
      if (drag.kind === 'create' && isCoarsePointer() && !didMoveRef.current) return
      // タッチは持ち上げるまで動かさない（持ち上げる前の動きはスクロール）
      if (drag.kind !== 'create' && isCoarsePointer() && !touchLiftedRef.current) return
      applyPoint(e.clientX, e.clientY, drag)
    },
    [drag, applyPoint],
  )

  const handlePointerUp = useCallback(() => {
    if (!drag) return
    const lifted = touchLiftedRef.current
    endTouchLift()
    if (lifted) suppressNextClick()
    // タッチで持ち上げて動かさずに離した: 右クリックと同じメニュー
    if (lifted && drag.kind !== 'create' && !didMoveRef.current) {
      const p = pointerStartRef.current
      setDrag(null)
      pointerStartRef.current = null
      if (p) onBlockLongPress?.(drag.taskId, p.x, p.y)
      return
    }
    if (drag.kind === 'create') {
      const minY = Math.min(drag.startY, drag.currentY)
      const maxY = Math.max(drag.startY, drag.currentY)
      const minPx = isCoarsePointer() ? CREATE_MIN_COARSE_PX : CREATE_MIN_PX
      // 長押しで作った範囲は短くても（15 分でも）そのまま使う
      if (!lifted && (maxY - minY < minPx || (isCoarsePointer() && !didMoveRef.current))) {
        setDrag(null)
        pointerStartRef.current = null
        // タッチでスクロールになったときは pointercancel が来てここには来ない。指は少しぶれるので TAP_SLOP_PX 以内をタップとする
        const tapped = isCoarsePointer() ? !beyondTapSlopRef.current : !didMoveRef.current
        if (clickCreateMinutes && tapped) {
          // クリック / タップした 30 分枠の頭から既定の長さで作成カードを出す
          const startMin = Math.floor(timeToMinutes(yToTime(minY)) / 30) * 30
          const limitMin = drag.maxY !== undefined ? Math.floor((drag.maxY / HOUR_HEIGHT) * 60) : 24 * 60 - SNAP_MINUTES
          const endMin = Math.min(startMin + clickCreateMinutes, 24 * 60 - SNAP_MINUTES, limitMin)
          if (endMin - startMin < SNAP_MINUTES) return
          setPopup({ dateKey: drag.dateKey, startTime: minutesToTime(startMin), endTime: minutesToTime(endMin), intent: drag.intent })
        }
        return
      }
      const { startMin, endMin } = createRangeMinutes(drag)
      if (endMin - startMin >= 5) {
        setPopup({ dateKey: drag.dateKey, startTime: minutesToTime(startMin), endTime: minutesToTime(endMin), intent: drag.intent })
      }
    } else if (drag.kind === 'move') {
      if (didMoveRef.current) {
        const durationMin = drag.blockDurationMinutes
        const newStartMin = moveStartMinutes(drag)
        const newStart = minutesToTime(newStartMin)
        const M = 24 * 60
        const endWallMin = (newStartMin + durationMin) % M
        onMoveDone(drag.taskId, drag.dateKey, newStart, minutesToTime(endWallMin), {
          dateKey: drag.origDateKey,
          startTime: drag.origStartTime,
        })
      } else {
        onBlockTap?.(drag.taskId)
      }
    } else {
      if (didMoveRef.current) {
        const newMin = resizeEdgeMinutes(drag)
        if (drag.edge === 'top') {
          const endMin = timeToMinutes(drag.origEndTime)
          const clampedStart = Math.min(newMin, endMin - MIN_BLOCK_MINUTES)
          onResizeDone(drag.taskId, minutesToTime(Math.max(0, clampedStart)), drag.origEndTime, drag.dateKey)
        } else {
          const startMin = timeToMinutes(drag.origStartTime)
          const clampedEnd = Math.max(newMin, startMin + MIN_BLOCK_MINUTES)
          onResizeDone(drag.taskId, drag.origStartTime, minutesToTime(Math.min(clampedEnd, 24 * 60)), drag.dateKey)
        }
      } else {
        onBlockTap?.(drag.taskId)
      }
    }
    setDrag(null)
    pointerStartRef.current = null
  }, [drag, onMoveDone, onResizeDone, onBlockTap, clickCreateMinutes, onBlockLongPress, endTouchLift])

  const dismissPopup = useCallback(() => {
    setPopup(null)
  }, [])

  /** 範囲を決めて作成カードを出す（記録の無い時間の枠を押したときなど、ドラッグを通さずに） */
  const openPopup = useCallback((next: CreatePopup) => {
    setDrag(null)
    pointerStartRef.current = null
    setPopup(next)
  }, [])

  /** 作成カードで時刻を直したとき（仮の枠も一緒に動く） */
  const setPopupTimes = useCallback((startTime: string, endTime: string) => {
    setPopup((p) => (p ? { ...p, startTime, endTime } : p))
  }, [])

  /** 作成カードで日付を変えたとき（仮の枠もその日の列へ動く） */
  const setPopupDate = useCallback((dateKey: string) => {
    setPopup((p) => (p ? { ...p, dateKey } : p))
  }, [])

  /** 移動中に週をめくったとき、置く日を同じ曜日のまま前後の週へ付け替える */
  const shiftMoveDragDate = useCallback(
    (days: number) => {
      setDrag((prev) => {
        if (!prev || prev.kind !== 'move') return prev
        const dateKey = toDateKey(addDays(fromDateKey(prev.dateKey), days))
        return { ...prev, dateKey, stops: stopsFor(dateKey, prev.taskId) }
      })
    },
    [stopsFor],
  )

  const dragPreview = useMemo((): DragPreview | null => {
    if (!drag) return null
    if (drag.kind === 'create') {
      const minY = Math.min(drag.startY, drag.currentY)
      const maxY = Math.max(drag.startY, drag.currentY)
      if (maxY - minY < 2) return null
      const { startMin, endMin } = createRangeMinutes(drag)
      if (endMin <= startMin) return null
      const top = (startMin / 60) * HOUR_HEIGHT
      return {
        kind: 'create',
        dateKey: drag.dateKey,
        top,
        height: (endMin / 60) * HOUR_HEIGHT - top,
        label: timeRange(minutesToTime(startMin), minutesToTime(endMin)),
      }
    } else if (drag.kind === 'move') {
      // タッチで持ち上げたら、動かす前から持ち上げた位置に出す
      // eslint-disable-next-line react-hooks/refs -- preview must match pointer session gate
      if (!didMoveRef.current && !touchLiftedRef.current) return null
      const durationMin = drag.blockDurationMinutes
      const newStartMin = moveStartMinutes(drag)
      const newStart = minutesToTime(newStartMin)
      // 境目で止めているときは止めた位置に出す（ふだんは指・カーソルに合わせて滑らかに動かす）
      const grid = timeToMinutes(yToTime(Math.max(0, drag.currentY - drag.offsetY)))
      const newTop = newStartMin === grid ? Math.max(0, drag.currentY - drag.offsetY) : (newStartMin / 60) * HOUR_HEIGHT
      const M = 24 * 60
      const endWallMin = (newStartMin + durationMin) % M
      const visibleMin = Math.min(durationMin, M - newStartMin)
      const height = Math.max((visibleMin / 60) * HOUR_HEIGHT, HOUR_HEIGHT / 4)
      return {
        kind: 'move',
        dateKey: drag.dateKey,
        taskId: drag.taskId,
        top: newTop,
        height,
        label: timeRange(newStart, minutesToTime(endWallMin)),
      }
    } else {
      // eslint-disable-next-line react-hooks/refs -- preview must match pointer session gate
      if (!didMoveRef.current && !touchLiftedRef.current) return null
      const newMin = resizeEdgeMinutes(drag)
      let top: number, height: number, startLabel: string, endLabel: string
      if (drag.edge === 'top') {
        const endMin = timeToMinutes(drag.origEndTime)
        const clampedStart = Math.max(0, Math.min(newMin, endMin - MIN_BLOCK_MINUTES))
        top = (clampedStart / 60) * HOUR_HEIGHT
        height = ((endMin - clampedStart) / 60) * HOUR_HEIGHT
        startLabel = minutesToTime(clampedStart)
        endLabel = drag.origEndTime
      } else {
        const startMin = timeToMinutes(drag.origStartTime)
        const clampedEnd = Math.min(24 * 60, Math.max(newMin, startMin + MIN_BLOCK_MINUTES))
        top = timeToY(drag.origStartTime)
        height = ((clampedEnd - startMin) / 60) * HOUR_HEIGHT
        startLabel = drag.origStartTime
        endLabel = minutesToTime(clampedEnd)
      }
      return { kind: 'resize', dateKey: drag.dateKey, taskId: drag.taskId, top, height, label: timeRange(startLabel, endLabel) }
    }
  }, [drag])

  const movingTaskId = drag?.kind === 'move' ? drag.taskId : drag?.kind === 'resize' ? drag.taskId : null
  const didMove = didMoveRef

  const activeCreateIntent: CreateIntent | null = drag?.kind === 'create' ? drag.intent : null

  const handlePointerCancel = useCallback(() => {
    setDrag(null)
    pointerStartRef.current = null
    didMoveRef.current = false
    endTouchLift()
  }, [endTouchLift])

  return {
    drag,
    popup,
    dragPreview,
    movingTaskId,
    didMove,
    activeCreateIntent,
    handleCreatePointerDown,
    handleBlockPointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    dismissPopup,
    openPopup,
    setPopupTimes,
    setPopupDate,
    shiftMoveDragDate,
    /** タッチで長押しして持ち上げている間 true（縦スクロール・スワイプを止める、端で送る） */
    touchLifted,
    touchLiftedRef,
    /** 持ち上げられるブロックをタッチで押している間（長押しのメニューは持ち上げに任せる） */
    touchPressRef,
    repoint,
  }
}

function resizeEdgePx(blockHeight: number): number {
  return Math.min(RESIZE_EDGE_PX, blockHeight / 4)
}

export function getResizeCursor(e: React.PointerEvent): string | null {
  if (isCoarsePointer()) return null
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  const localY = e.clientY - rect.top
  const edge = resizeEdgePx(rect.height)
  if (localY <= edge || localY >= rect.height - edge) {
    return 'ns-resize'
  }
  return null
}
