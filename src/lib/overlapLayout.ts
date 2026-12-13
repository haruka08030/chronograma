import type { CSSProperties } from 'react'

export interface OverlapInput {
  id: string
  top: number
  height: number
  /**
   * 重なり判定に使う実際の時間の長さ（省略時は height）。短い項目は最小高さまで
   * 引き伸ばして描くが、時間が重ならなければ列を分けない（後の項目が上に重なる）
   */
  span?: number
}

export interface OverlapSlot {
  /** 0 始まりの列番号 */
  col: number
  /** この項目が属する重なりの塊の列数 */
  cols: number
}

/**
 * 接しているだけとみなす上下のずれ（px）。位置は「分 / 60 × 1 時間の高さ」で出すので、
 * 「始まり＋高さ」と次の始まりが小数の誤差でわずかに食い込む（それで列を分けない）
 */
const TOUCH_EPS_PX = 0.01

/**
 * 時間が重なるブロックを横に並べるための列割り当て（Google カレンダー方式）。
 * 縦位置で重なる項目を推移的にまとめた「塊」ごとに、空いている最左列へ貪欲に詰める。
 * 塊の列数はその塊内の最大同時数なので、重ならない項目は常に全幅になる。
 * `longFirst` なら塊の中で長いものから左の列に置く（ずらし重ねで短いものを右・上に出すため）
 */
export function layoutOverlaps(items: readonly OverlapInput[], longFirst = false): Map<string, OverlapSlot> {
  const result = new Map<string, OverlapSlot>()
  const span = (x: OverlapInput) => x.span ?? x.height
  const sorted = [...items].sort((a, b) => a.top - b.top || b.height - a.height)

  const clusters: OverlapInput[][] = []
  let clusterEnd = -Infinity
  for (const item of sorted) {
    if (item.top >= clusterEnd - TOUCH_EPS_PX) {
      clusters.push([])
      clusterEnd = -Infinity
    }
    clusters[clusters.length - 1]!.push(item)
    clusterEnd = Math.max(clusterEnd, item.top + span(item))
  }

  for (const cluster of clusters) {
    const order = longFirst ? [...cluster].sort((a, b) => span(b) - span(a) || a.top - b.top) : cluster
    const columns: { top: number; bottom: number }[][] = []
    const placed: { id: string; col: number }[] = []
    for (const item of order) {
      const range = { top: item.top, bottom: item.top + span(item) }
      let col = columns.findIndex((c) => c.every((r) => r.bottom <= range.top + TOUCH_EPS_PX || range.bottom <= r.top + TOUCH_EPS_PX))
      if (col < 0) col = columns.push([]) - 1
      columns[col]!.push(range)
      placed.push({ id: item.id, col })
    }
    for (const p of placed) result.set(p.id, { col: p.col, cols: columns.length })
  }
  return result
}

/** 狭い列（週表示など）で使う、重なりごとの右ずらし量 */
const CASCADE_STEP_PX = 14

/**
 * 列割り当てを absolute 配置の left/width にする。
 * `laneStart`/`laneWidth` は親の幅に対する %（予定=左半分 などのレーン指定用）。
 * - `columns`: 等幅で横に並べる（1 日表示など列が広いとき）
 * - `cascade`: 少しずつ右へずらして後のものを上に重ねる（週表示など列が狭いとき。
 *   等分すると 1 文字ずつ折り返して読めなくなるため）。重ね順は layoutPlanAndLog が決める
 */
export function overlapSlotStyle(
  slot: OverlapSlot | undefined,
  laneStart = 0,
  laneWidth = 100,
  gapPx = 2,
  mode: 'columns' | 'cascade' = 'columns',
): CSSProperties {
  const cols = slot?.cols ?? 1
  const col = slot?.col ?? 0
  if (mode === 'cascade') {
    const shift = col * CASCADE_STEP_PX
    return {
      left: `calc(${laneStart}% + ${gapPx + shift}px)`,
      width: `calc(${laneWidth}% - ${gapPx * 2 + shift}px)`,
    }
  }
  const w = laneWidth / cols
  return {
    left: `calc(${laneStart + col * w}% + ${gapPx}px)`,
    width: `calc(${w}% - ${gapPx * 2}px)`,
  }
}

/**
 * 予定とログを一緒に並べるときの横位置。時間が重なる塊ごとに、
 * 予定とログが混ざっていれば 予定=左半分 / ログ=右半分、片方だけなら全幅を使う
 * （1 日のどこかにログがあるだけで全体を半分にすると、空いた右半分が無駄になる）。
 * `fixedLanes` なら常に 予定=左半分 / ログ=右半分。ただし `full` に当たる塊は全幅:
 * - `fromTop` より下だけの塊（記録を置けない未来）
 * - 片方の列だけで、`ids` のもの（記録した予定と 1 つにまとめた記録のタイル、#724）を含む塊。
 *   記録だけの塊では、まとめたタイルが全幅（2 列にまたがる）で、重なるほかの記録は記録の列（右半分）にタイルの上に重ねる
 *   （全幅を等分すると、まとめたタイルが予定の列だけに寄って予定に見える、#766）
 */
export function layoutPlanAndLog(
  plans: readonly OverlapInput[],
  logs: readonly OverlapInput[],
  mode: 'columns' | 'cascade',
  fixedLanes = false,
  full: { fromTop?: number; ids?: ReadonlySet<string> } = {},
): Map<string, CSSProperties> {
  const all = [...plans.map((p) => ({ ...p, isLog: false })), ...logs.map((l) => ({ ...l, isLog: true }))].sort((a, b) => a.top - b.top)

  const clusters: (typeof all)[] = []
  let clusterEnd = -Infinity
  for (const item of all) {
    if (item.top >= clusterEnd - TOUCH_EPS_PX) {
      clusters.push([])
      clusterEnd = -Infinity
    }
    clusters[clusters.length - 1]!.push(item)
    clusterEnd = Math.max(clusterEnd, item.top + (item.span ?? item.height))
  }

  const styles = new Map<string, CSSProperties>()
  /** 重ねる記録の下に敷く、まとめたタイル */
  const underlays = new Set<string>()
  for (const cluster of clusters) {
    const p = cluster.filter((x) => !x.isLog)
    const l = cluster.filter((x) => x.isLog)
    const fullWidth =
      (full.fromTop !== undefined && cluster.every((x) => x.top >= full.fromTop!)) ||
      (l.length === 0 && p.some((x) => full.ids?.has(x.id))) ||
      (p.length === 0 && l.some((x) => full.ids?.has(x.id)))
    const split = fixedLanes ? !fullWidth : p.length > 0 && l.length > 0
    const place = (items: typeof cluster, start: number, width: number) => {
      const slots = layoutOverlaps(items, mode === 'cascade')
      for (const it of items) styles.set(`${it.isLog ? 'log' : 'plan'}:${it.id}`, overlapSlotStyle(slots.get(it.id), start, width, 2, mode))
    }
    const tiles = p.length === 0 ? l.filter((x) => full.ids?.has(x.id)) : []
    const others = l.filter((x) => !tiles.includes(x))
    if (tiles.length > 0 && others.length > 0) {
      place(tiles, 0, 100)
      place(others, 50, 50)
      for (const x of tiles) underlays.add(`log:${x.id}`)
      continue
    }
    place(p, 0, split ? 50 : 100)
    place(l, split ? 50 : 0, split ? 50 : 100)
  }

  // 重ね順。塊の中は、ずらし重ね（週表示）なら短いものほど上（長い予定の下に隠れないように）、
  // 同じ高さなら後のものが上。最小高さで引き伸ばした短い項目が次の塊にかぶるときは、
  // 後の塊を上に出す（タイトルが隠れないように）
  let visualEnd = -Infinity
  let lastTop = 0
  for (const cluster of clusters) {
    const base = cluster[0]!.top < visualEnd ? lastTop + 1 : 0
    const sorted = mode === 'cascade' ? [...cluster].sort((a, b) => b.height - a.height || a.top - b.top) : cluster
    // まとめたタイルを先（下）に、その上に重ねる記録
    const under = (x: (typeof cluster)[number]) => (underlays.has(`log:${x.id}`) ? 0 : 1)
    const order = [...sorted].sort((a, b) => under(a) - under(b))
    order.forEach((item, i) => {
      const key = `${item.isLog ? 'log' : 'plan'}:${item.id}`
      const z = Math.min(base + i, MAX_STACK_Z)
      if (z > 0) styles.set(key, { ...styles.get(key)!, zIndex: z })
      lastTop = z
    })
    for (const item of cluster) visualEnd = Math.max(visualEnd, item.top + item.height)
  }
  return styles
}

/** ドラッグのプレビュー（z-20）より下に収める */
const MAX_STACK_Z = 19
