/** 記録（時間ログ）・タイマー・睡眠 */
import { withCountTags } from '../../lib/countTags'
import i18n from '../../i18n/config'
import { logLabelFromTask } from '../../lib/logCategoryColors'
import { timerRecordTimes } from '../../lib/timerRecord'
import { taskPlacementDate } from '../../lib/taskTimeRange'
import { asSleepIfNamed, overlappingSleep, sleepSpan } from '../../lib/sleep'
import { sleepFromTimer, type SleepTimer } from '../../lib/sleepTimer'
import { zonedNow } from '../../lib/timeZone'
import { INBOX_ID } from '../storeConstants'
import { logColorNames, withInferredCategory } from '../storeDefaults'
import { completedRecordPatch, makeTask } from '../taskHelpers'
import type { ActiveTimer, TaskState } from '../storeTypes'
import type { SliceContext } from './sliceTypes'
import { toDateKey } from '../../lib/dateKey'
import { clockOf } from '../../lib/clockTime'
import { endsAfter, normalizeEndsAt } from '../../lib/timerLength'
import { isLogTask, isTodoTask, type Task } from '../../types/task'

type TimeLogsActions = Pick<
  TaskState,
  | 'addCompletedTaskWithTime'
  | 'addTimeLog'
  | 'logSleep'
  | 'goToBed'
  | 'wakeUp'
  | 'cancelSleep'
  | 'restoreCancelledSleep'
  | 'startTimer'
  | 'setTimerEnd'
  | 'editActiveTimer'
  | 'resolveStaleTimer'
  | 'discardActiveTimer'
  | 'restoreDiscardedTimer'
  | 'askComplete'
  | 'dismissCompletePrompt'
  | 'dismissLabelPrompt'
  | 'stopTimer'
  | 'openRecordPrompt'
  | 'logPlanAsPlanned'
>

/**
 * タイマーを指定の終了時刻までの記録にする（取り残したタイマー・別の端末で知らずに 2 つ動いていたときの負けたほう）。
 * 1 分未満は記録にしない（null）
 */
export function timerLogTask(timer: ActiveTimer, endedAt: string, tasks: readonly Task[]): Task | null {
  const times = timerRecordTimes(timer.startedAt, endedAt)
  if (!times) return null
  const maxOrder = Math.max(0, ...tasks.map((t) => t.order))
  return asSleepIfNamed(
    makeTask(
      {
        title: timer.taskTitle,
        listId: INBOX_ID,
        ...times,
        kind: 'log',
        completed: true,
        tags: timer.tags,
        color: timer.color ?? null,
        sourceTaskId: timer.taskId ?? null,
        habitId: timer.habitId ?? null,
      },
      maxOrder + 1,
    ),
  )
}

/** 数えるタグを付けるのに見るもの */
const countState = (s: Pick<TaskState, 'tasks' | 'habits' | 'addons'>) => ({
  tasks: s.tasks,
  habits: s.habits,
  counted: s.addons.countedTags ?? [],
})

export function createTimeLogsSlice({ set, get, undo }: SliceContext): TimeLogsActions {
  const { pushUndo } = undo
  /** 破棄した記録（1 つだけ。メモリ上だけ） */
  let discardedTimer: ActiveTimer | null = null
  /** 止めた睡眠のタイマー（1 つだけ。メモリ上だけ） */
  let cancelledSleep: SleepTimer | null = null
  return {
    addCompletedTaskWithTime: (title, dueDate, startTime, endTime, color) => {
      pushUndo()
      set((s) => completedRecordPatch(s, { title, dueDate, startTime, endTime, color }, logColorNames()))
    },
    addTimeLog: (title, date, startTime, endTime, tags, description, endDateArg, color, sourceTaskId, habitId) => {
      const maxOrder = Math.max(0, ...get().tasks.map((t) => t.order))
      const endDate = endDateArg !== undefined && endDateArg !== null && endDateArg !== date ? endDateArg : null
      const made = makeTask(
        {
          title,
          listId: INBOX_ID,
          dueDate: date,
          endDate,
          startTime,
          endTime,
          kind: 'log',
          completed: true,
          tags: color ? (tags ?? []) : withInferredCategory(tags ?? [], get(), title, { taskId: sourceTaskId }),
          color: color ?? null,
          sourceTaskId: sourceTaskId ?? null,
          habitId: habitId ?? null,
        },
        maxOrder + 1,
      )
      // 題名かラベルが「睡眠」なら睡眠（#519・#651）。元の To-Do・習慣の数えるタグを付ける（#763）
      const log: Task = withCountTags(asSleepIfNamed(made), countState(get()))
      if (description !== undefined) {
        log.description = description
      }
      pushUndo()
      set((s) => ({ tasks: [...s.tasks, log] }))
      return log.id
    },
    logSleep: (wakeDateKey, bedTime, wakeTime, id) => {
      if (bedTime === wakeTime) return
      const { dueDate, endDate } = sleepSpan(wakeDateKey, bedTime, wakeTime)
      const tasks = get().tasks
      const existing =
        (id ? tasks.find((t) => t.id === id) : undefined) ??
        overlappingSleep(tasks, { dueDate, endDate, startTime: bedTime, endTime: wakeTime })
      pushUndo()
      if (existing) {
        const now = new Date().toISOString()
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === existing.id ? { ...t, dueDate, endDate, startTime: bedTime, endTime: wakeTime, updatedAt: now } : t,
          ),
        }))
        return
      }
      const maxOrder = Math.max(0, ...get().tasks.map((t) => t.order))
      const log = makeTask(
        {
          title: i18n.t('sleep.title'),
          listId: INBOX_ID,
          dueDate,
          endDate,
          startTime: bedTime,
          endTime: wakeTime,
          kind: 'sleep',
          completed: true,
        },
        maxOrder + 1,
      )
      set((s) => ({ tasks: [...s.tasks, log] }))
    },
    goToBed: () => {
      if (get().sleepTimer) return
      const previous = get().activeTimer
      if (previous) {
        // 寝るときに記録のタイマーを止め忘れない。記録にして閉じてから寝る（startTimer の切り替えと同じ知らせ）
        const saved = timerRecordTimes(previous.startedAt, new Date().toISOString()) !== null
        // 1 分未満は stopTimer の「元に戻す」を出さず、ここの知らせだけにする
        if (saved) get().stopTimer()
        else set({ activeTimer: null, completePromptTaskId: null })
        get().showMoveBanner({ key: saved ? 'sleep.timerStopped' : 'quickLog.switchedUnsaved', params: { title: previous.taskTitle } })
      }
      set({ sleepTimer: { startedAt: new Date().toISOString() } })
    },
    wakeUp: () => {
      const timer = get().sleepTimer
      if (!timer) return null
      const nowIso = new Date().toISOString()
      const sleep = sleepFromTimer(timer, nowIso)
      if (!sleep) {
        if (Date.parse(nowIso) - Date.parse(timer.startedAt) > 60_000) return 'long'
        set({ sleepTimer: null })
        return 'short'
      }
      get().logSleep(sleep.wakeDateKey, sleep.bedTime, sleep.wakeTime)
      set({ sleepTimer: null })
      return 'saved'
    },
    cancelSleep: (notify) => {
      const timer = get().sleepTimer
      if (!timer) return
      cancelledSleep = notify ? timer : null
      set({
        sleepTimer: null,
        ...(notify ? { undoBanner: { text: { key: 'sleep.timerCancelled' }, at: Date.now(), restoreSleepTimer: true } } : {}),
      })
    },
    restoreCancelledSleep: () => {
      const timer = cancelledSleep
      cancelledSleep = null
      if (!timer || get().sleepTimer) return false
      set({ sleepTimer: timer })
      return true
    },
    startTimer: (title, tags, taskId, color, options) => {
      // 走っているものを黙って捨てると記録が消える。先に記録にして閉じてから始め、切り替えたことを知らせる
      const previous = get().activeTimer
      if (previous) {
        // 1 分未満は記録に残らない（stopTimer と同じ判定）ので「保存して」とは言わない
        const saved = timerRecordTimes(previous.startedAt, new Date().toISOString()) !== null
        if (saved) get().stopTimer()
        else set({ activeTimer: null, completePromptTaskId: null })
        get().showMoveBanner({ key: saved ? 'quickLog.switched' : 'quickLog.switchedUnsaved', params: { title: previous.taskTitle } })
      }
      const nowMs = Date.now()
      const startedAt = new Date(nowMs).toISOString()
      // 「あと何分」を付けて始める（#290）。付けなければ今までどおり数え上げ（項目ごと持たない）
      const endsAt = options?.minutes ? normalizeEndsAt(endsAfter(options.minutes, nowMs), startedAt) : null
      set({
        activeTimer: {
          taskTitle: title,
          startedAt,
          tags: color ? (tags ?? []) : withInferredCategory(tags ?? [], get(), title, { taskId }),
          taskId: taskId ?? null,
          color: color ?? null,
          ...(options?.habitId ? { habitId: options.habitId } : {}),
          ...(endsAt ? { endsAt } : {}),
        },
        completePromptTaskId: null,
        labelPromptLogId: null,
      })
    },
    setTimerEnd: (endsAt) => {
      const timer = get().activeTimer
      if (!timer) return
      const next = endsAt === null ? null : normalizeEndsAt(endsAt, timer.startedAt)
      // 始めた時刻より前・1 日より先の終わりは付けない（DB でも断る）
      if (endsAt !== null && next === null) return
      if ((timer.endsAt ?? null) === next) return
      const { endsAt: _drop, ...rest } = timer
      void _drop
      set({ activeTimer: next ? { ...rest, endsAt: next } : rest })
    },
    editActiveTimer: ({ taskTitle, tags, color }) => {
      const timer = get().activeTimer
      if (!timer) return
      const next = { ...timer }
      const title = taskTitle?.trim()
      if (title && title !== timer.taskTitle) next.taskTitle = title
      // ラベルを選び直したら色も選んだもの（名前の無い色）に。ラベルだけなら色は外す
      if (tags && (tags.join('\n') !== timer.tags.join('\n') || (color ?? null) !== (timer.color ?? null))) {
        next.tags = tags
        next.color = color ?? null
      }
      if (next.taskTitle === timer.taskTitle && next.tags === timer.tags) return
      set({ activeTimer: next })
    },
    /** 取り残したタイマーを、指定の終了時刻までの記録にして閉じる */
    resolveStaleTimer: (endedAt) => {
      const timer = get().activeTimer
      if (!timer) return
      const log = timerLogTask(timer, endedAt, get().tasks)
      if (!log) {
        set({ activeTimer: null, completePromptTaskId: null })
        return
      }
      pushUndo()
      set((s) => ({
        activeTimer: null,
        completePromptTaskId: null,
        tasks: [...s.tasks, log],
      }))
    },
    discardActiveTimer: () => {
      const timer = get().activeTimer
      if (!timer) return
      // ⌘Z の履歴には入れない（タイマーは取り消しの対象外）。1 つだけ取っておき、トーストから戻す
      discardedTimer = timer
      set({
        activeTimer: null,
        completePromptTaskId: null,
        undoBanner: {
          text: timer.taskTitle.trim()
            ? { key: 'undo.timerDiscarded', params: { title: timer.taskTitle.trim() } }
            : { key: 'undo.timerDiscardedUntitled' },
          at: Date.now(),
          restoreTimer: true,
        },
      })
    },
    restoreDiscardedTimer: () => {
      const timer = discardedTimer
      discardedTimer = null
      // ほかの記録を始めていたら戻さない（今の記録を消さない）
      if (!timer || get().activeTimer) return false
      set({ activeTimer: timer })
      return true
    },
    askComplete: (taskId) => {
      const task = get().tasks.find((t) => t.id === taskId)
      if (task && !task.completed && isTodoTask(task)) set({ completePromptTaskId: taskId, labelPromptLogId: null })
    },
    dismissCompletePrompt: () => set({ completePromptTaskId: null }),
    dismissLabelPrompt: () => set({ labelPromptLogId: null }),

    stopTimer: () => {
      const timer = get().activeTimer
      if (!timer) return
      // 1 分未満は誤操作とみなして記録しない（`timerRecordTimes` が null を返す）
      const times = timerRecordTimes(timer.startedAt, new Date().toISOString())
      if (!times) {
        // 黙って消すと記録されなかったことに気づけない（#773）。押し間違いなら「元に戻す」で同じ開始時刻のまま続ける
        discardedTimer = timer
        const title = timer.taskTitle.trim()
        set({
          activeTimer: null,
          completePromptTaskId: null,
          undoBanner: {
            text: title ? { key: 'undo.timerTooShort', params: { title } } : { key: 'undo.timerTooShortUntitled' },
            at: Date.now(),
            restoreTimer: true,
          },
        })
        return
      }
      const { dueDate, endDate, startTime, endTime } = times
      const maxOrder = Math.max(0, ...get().tasks.map((t) => t.order))
      const linked = timer.taskId ? get().tasks.find((t) => t.id === timer.taskId) : null
      // 題名かラベルが「睡眠」なら睡眠（#651）。元の To-Do・習慣の数えるタグを付ける（#763）
      const log = withCountTags(
        asSleepIfNamed(
          makeTask(
            {
              title: timer.taskTitle,
              listId: INBOX_ID,
              dueDate,
              endDate,
              startTime,
              endTime,
              kind: 'log',
              completed: true,
              tags: timer.tags,
              color: timer.color ?? null,
              // 元の To-Do・予定を覚える（止めたあとに題名を直しても、計画どおりかの突き合わせで元の予定と組にする）
              sourceTaskId: timer.taskId ?? null,
              // 習慣の ▶ なら習慣（題名ではなくこの印で習慣と組にする）
              habitId: timer.habitId ?? null,
            },
            maxOrder + 1,
          ),
        ),
        countState(get()),
      )
      // 予定（完了の無いもの）から始めた記録は、止めても完了を聞かない
      const completePromptTaskId = linked && !linked.completed && isTodoTask(linked) ? linked.id : null
      // ラベルなしで止めたら、その場でラベルを聞く（統計の 1 位が「ラベルなし」にならないように）。
      // 同じ位置に出る「完了にしますか？」を優先し、睡眠には聞かない
      const unlabeled = !log.category && !log.color && log.kind === 'log'
      // 数えるタグがあるのに記録に何も付いていなければ、同じ所でチップを出す（#763。入力は増やさず 1 回押すだけ）
      const uncounted = log.kind === 'log' && (get().addons.countedTags?.length ?? 0) > 0 && !log.countTags?.length
      pushUndo()
      set((s) => ({
        activeTimer: null,
        completePromptTaskId,
        labelPromptLogId: (unlabeled || uncounted) && !completePromptTaskId ? log.id : null,
        tasks: [...s.tasks, log],
      }))
    },

    openRecordPrompt: (taskId) => set({ recordPromptTaskId: taskId }),
    logPlanAsPlanned: (taskId) => {
      const task = get().tasks.find((t) => t.id === taskId)
      const date = task ? taskPlacementDate(task) : null
      if (!task || task.completed || isLogTask(task) || !date || !task.startTime || !task.endTime) return
      const now = zonedNow()
      const today = toDateKey(now)
      const nowHm = clockOf(now)
      if (date > today || (date === today && task.startTime >= nowHm)) return
      const end = date === today && task.endTime > nowHm ? nowHm : task.endTime
      get().asOneUndo(() => {
        const { timeLogTagPresets, logCategoryColors } = get()
        const label = logLabelFromTask(task, timeLogTagPresets, logCategoryColors)
        get().addTimeLog(task.title, date, task.startTime!, end, label.tags, undefined, null, label.color, task.id)
        get().toggleTask(task.id)
      })
    },
  }
}
