import { useAutoBackup } from './hooks/useAutoBackup'
import { AccountSyncLoader } from './components/AccountSyncLoader'
import { usePersistLocalData } from './hooks/usePersistLocalData'
import { Suspense, useState, useRef } from 'react'
import { ErrorBoundary, PartBoundary } from './components/ui/ErrorBoundary'
import { OverlaySuspense } from './components/ui/OverlaySuspense'
import { lazyNamed } from './lib/lazyComponent'
import { useTaskStore } from './store/taskStore'
import { Sidebar } from './components/Sidebar'
import { TodoNavPanel } from './components/TodoNavPanel'
import { TodayPlannerView } from './components/TodayPlannerView'
import { UndoToast } from './components/UndoToast.tsx'
import { MoveToast } from './components/MoveToast'
import { CanvasSubmittedToast } from './components/CanvasSubmittedToast'
import { ToastStack } from './components/ui/Toast'
import { StorageFullBanner } from './components/StorageFullBanner'
import { DndTaskDragShell } from './components/DndTaskDragShell'
import { TimerDropZone } from './components/TimerDropZone'
import { TooltipHost } from './components/ui/Tooltip'
import { OverlayHost } from './components/OverlayHost'
import { SearchBox } from './components/SearchBox'
import { DragOverlayTaskRow } from './components/DragOverlayTaskRow'
import { MobileBottomNav } from './components/MobileBottomNav'
import { RecordPromptHost } from './components/RecordPromptHost'
import { isTodoNavView, isTodoSurfaceView } from './lib/todoSurfaceView'
import { taskListCollision } from './lib/dndCollision'
import { useIsDesktop, useIsLargeScreen } from './hooks/useMediaQuery'
import { useSwipeNav } from './hooks/useSwipeNav'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useShortcutsHelpRequest } from './lib/shortcuts'
import { useAppDnd } from './hooks/useAppDnd'
import { useAppTheme } from './hooks/useAppTheme'
import { MobileSyncNotice } from './components/MobileSyncNotice'
import { useSignedOutNotice } from './lib/signedOutNotice'
import { usePushLost } from './lib/pushLost'
import { useReminders } from './hooks/useReminders'
import { useFollowToday } from './hooks/useFollowToday'
import { useQuickStartLaunch } from './hooks/useQuickStartLaunch'
import { HabitEditHost } from './components/habits/HabitEditHost'
import { DndContext, DragOverlay } from '@dnd-kit/core'

// 最初に開く「今日の計画」以外の画面は、開いたときに読み込む（最初の読み込みを軽くする）
const CalendarHubView = lazyNamed(() => import('./components/CalendarHubView'), 'CalendarHubView')
const StatsView = lazyNamed(() => import('./components/StatsView'), 'StatsView')
const HabitsView = lazyNamed(() => import('./components/HabitsView'), 'HabitsView')
const TaskBinView = lazyNamed(() => import('./components/TaskBinView'), 'TaskBinView')
const CompletedTasksView = lazyNamed(() => import('./components/CompletedTasksView'), 'CompletedTasksView')
// 記録中・止めた直後の確かめ・勝手にログアウトしたときだけ使うので、起動時には読まない（#768）
const PushLostNotice = lazyNamed(() => import('./components/PushLostNotice'), 'PushLostNotice')
const SignedOutNotice = lazyNamed(() => import('./components/SignedOutNotice'), 'SignedOutNotice')
const FloatingTimer = lazyNamed(() => import('./components/FloatingTimer'), 'FloatingTimer')
const SettingsView = lazyNamed(() => import('./components/SettingsView'), 'SettingsView')
const AddonsView = lazyNamed(() => import('./components/addons/AddonsView'), 'AddonsView')
const SleepView = lazyNamed(() => import('./components/SleepView'), 'SleepView')
const TaskList = lazyNamed(() => import('./components/TaskList'), 'TaskList')
const SearchResults = lazyNamed(() => import('./components/SearchResults'), 'SearchResults')
const ShortcutsHelp = lazyNamed(() => import('./components/ShortcutsHelp'), 'ShortcutsHelp')
/** ⌘K の検索パレット（開いたときだけ読む） */
const SearchPalette = lazyNamed(() => import('./components/SearchPalette'), 'SearchPalette')

/** 離したときの動き。速さと動き方は他の出入りと同じ（index.css の --ease-standard） */
const DROP_ANIMATION = { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

export default function App() {
  // 同期（ログインしてから読む `AccountSyncLoader`）より先に呼ぶ（その日の控えを、サーバーの内容が反映される前に取る）
  useAutoBackup()
  usePersistLocalData()
  useAppTheme()

  const selectedView = useTaskStore((s) => s.selectedView)
  const searchQuery = useTaskStore((s) => s.searchQuery)
  const selectedList = useTaskStore((s) => (s.selectedListId ? (s.lists.find((l) => l.id === s.selectedListId) ?? null) : null))
  const setSearchQuery = useTaskStore((s) => s.setSearchQuery)
  const isLargeScreen = useIsLargeScreen()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const isDesktop = useIsDesktop()
  const mainRef = useRef<HTMLDivElement>(null)
  const { sensors, dragOverlayTask, dragActiveRef, handleDragStart, handleDragEnd, handleDragCancel } = useAppDnd()

  // ⌘K の検索パレット（打った文字を取りこぼさないよう、別ファイルにせずすぐ出す）
  const [showPalette, setShowPalette] = useState(false)
  useGlobalShortcuts({ searchRef, onShowHelp: () => setShowShortcuts(true), onOpenPalette: () => setShowPalette(true) })
  useShortcutsHelpRequest(() => setShowShortcuts(true))
  useReminders()
  useFollowToday()
  useQuickStartLaunch()

  const isTodoSurface = isTodoSurfaceView(selectedView)
  const hideGlobalHeader = !isTodoSurface && !searchQuery.trim()
  // 細い To‑Do パネルは lg 以上のみ。それ未満は置く幅がないのでサイドバー内に畳み込む
  const showTodoNavPanel = isLargeScreen && isTodoNavView(selectedView)

  // スマホの To-Do は、画面のどこからでも右へ払うとドロワー（リスト）が出る。
  // 画面の左端からは OS・ブラウザの「戻る」が先に取るので、端に頼らない
  useSwipeNav(
    mainRef,
    !isDesktop && isTodoSurface && !searchQuery.trim()
      ? (dir) => {
          if (dir === -1) setSidebarOpen(true)
        }
      : undefined,
    () => dragActiveRef.current,
    { follow: false },
  )

  const mainContent = (() => {
    if (searchQuery.trim()) return <SearchResults />
    switch (selectedView) {
      case 'planner':
        return <TodayPlannerView />
      case 'calendar':
        return <CalendarHubView />
      case 'stats':
        return <StatsView />
      case 'sleep':
        return <SleepView />
      case 'habits':
        return <HabitsView />
      case 'completed':
        return <CompletedTasksView />
      case 'archived':
        return <TaskBinView mode="archived" />
      case 'deleted':
        return <TaskBinView mode="deleted" />
      case 'settings':
        return <SettingsView />
      case 'addons':
        return <AddonsView />
      default:
        // いつか・チェックリストも To-Do と同じ一覧（違いは TaskItem・TaskList がリストの種類で出し分ける）
        return <TaskList onOpenNav={() => setSidebarOpen(true)} />
    }
  })()

  /** 画面が替わったら、落ちて消えていた部品を描き直す（空にならないよう | でつなぐ） */
  const partKey = `${selectedView ?? ''}|${selectedList?.id ?? ''}|${searchQuery.trim()}`

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={taskListCollision}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className="h-dvh min-h-0 flex overflow-hidden bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-sans">
        <PartBoundary name="sidebar" resetKey={partKey}>
          <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        </PartBoundary>

        {showTodoNavPanel ? (
          <PartBoundary name="todoNav" resetKey={partKey}>
            <TodoNavPanel />
          </PartBoundary>
        ) : null}

        <div
          ref={mainRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0"
        >
          {/* 保存できていないときのバナー。画面の上に重ねると題名・日付の切り替えが隠れるので、画面の上に並べて押し下げる */}
          <PartBoundary name="storageFull" resetKey={partKey}>
            <StorageFullBanner />
          </PartBoundary>
          {/* 自分でログアウトしていないのにログアウトしたときの理由と、ログインし直したら控えから戻す（#468） */}
          <PartBoundary name="signedOutNotice" resetKey={partKey}>
            <SignedOutNoticeHost />
          </PartBoundary>
          {/* 閉じていても届いていた通知が届かなくなった（#470） */}
          <PartBoundary name="pushLostNotice" resetKey={partKey}>
            <PushLostNoticeHost />
          </PartBoundary>
          {/* スマホの同期の問題（PC はサイドバーの SyncIndicator） */}
          <PartBoundary name="syncNotice" resetKey={partKey}>
            <MobileSyncNotice />
          </PartBoundary>
          {!hideGlobalHeader && (
            <PartBoundary name="search" resetKey={partKey}>
              <SearchBox inputRef={searchRef} />
            </PartBoundary>
          )}

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <ErrorBoundary
              scope="screen"
              resetKey={partKey}
              // 今日の画面そのものが落ちたときは「今日を開く」を出さない（押しても同じ画面）。「もう一度」は常に出る
              onLeave={
                selectedView === 'planner' && !searchQuery.trim()
                  ? undefined
                  : () => {
                      setSearchQuery('')
                      useTaskStore.getState().selectView('planner')
                    }
              }
            >
              {/* 画面を切り替えたら、空白から急に変わらずふわっと出す（リストを替えただけでは作り直さない） */}
              <div key={searchQuery.trim() ? 'search' : (selectedView ?? 'list')} className="flex min-h-0 flex-1 flex-col animate-fade-in">
                <Suspense fallback={<div className="flex-1" />}>{mainContent}</Suspense>
              </div>
            </ErrorBoundary>
          </div>
        </div>

        {showPalette && (
          <PartBoundary name="palette" onCrash={() => setShowPalette(false)}>
            <OverlaySuspense onLoadFailed={() => setShowPalette(false)}>
              <SearchPalette onClose={() => setShowPalette(false)} />
            </OverlaySuspense>
          </PartBoundary>
        )}
        {showShortcuts && (
          <PartBoundary name="shortcuts" onCrash={() => setShowShortcuts(false)}>
            <OverlaySuspense>
              <ShortcutsHelp onClose={() => setShowShortcuts(false)} />
            </OverlaySuspense>
          </PartBoundary>
        )}
        <OverlayHost />
        <AccountSyncLoader />
        {/* 画面の外の部品は 1 つずつ包む。落ちたらその部品だけ消え、画面を替えると戻る */}
        {/* トーストは 1 つの置き場に下から積む（同時に出ても重ならない） */}
        <ToastStack>
          <PartBoundary name="undoToast" resetKey={partKey}>
            <UndoToast />
          </PartBoundary>
          <PartBoundary name="moveToast" resetKey={partKey}>
            <MoveToast />
          </PartBoundary>
          <PartBoundary name="canvasSubmitted" resetKey={partKey}>
            <CanvasSubmittedToast />
          </PartBoundary>
        </ToastStack>
        <PartBoundary name="tooltip" resetKey={partKey}>
          <TooltipHost />
        </PartBoundary>
        <PartBoundary name="timer" resetKey={partKey}>
          <TimerHost />
        </PartBoundary>
        <PartBoundary name="recordPrompt" resetKey={partKey}>
          <RecordPromptHost />
        </PartBoundary>
        <PartBoundary name="habitEdit" resetKey={partKey}>
          <HabitEditHost />
        </PartBoundary>
        <PartBoundary name="bottomNav" resetKey={partKey}>
          <MobileBottomNav onNavigate={() => setSidebarOpen(false)} />
        </PartBoundary>
      </div>

      {/* 離したら置いた場所へすっと収まる（急に別の場所に現れない） */}
      <DragOverlay dropAnimation={DROP_ANIMATION}>
        {dragOverlayTask ? (
          <PartBoundary name="dragOverlay" resetKey={partKey}>
            <DragOverlayTaskRow
              taskId={dragOverlayTask.taskId}
              isSubtask={dragOverlayTask.isSubtask}
              count={dragOverlayTask.count}
              lift={dragOverlayTask.lift}
            />
          </PartBoundary>
        ) : null}
      </DragOverlay>

      <PartBoundary name="dragShell" resetKey={partKey}>
        <DndTaskDragShell />
      </PartBoundary>
      <PartBoundary name="timerDrop" resetKey={partKey}>
        <TimerDropZone />
      </PartBoundary>
    </DndContext>
  )
}

/** 浮くタイマー（記録中）と、止めた直後の「完了にしますか？」「ラベルは？」。どれも無い間は読まない */
function TimerHost() {
  const shown = useTaskStore((s) => s.activeTimer != null || s.completePromptTaskId != null || s.labelPromptLogId != null)
  if (!shown) return null
  return (
    <OverlaySuspense>
      <FloatingTimer />
    </OverlaySuspense>
  )
}

/** 自分でログアウトしていないのにログアウトしたときの知らせ。知らせが無い間は読まない */
function SignedOutNoticeHost() {
  if (!useSignedOutNotice()) return null
  return (
    <OverlaySuspense>
      <SignedOutNotice />
    </OverlaySuspense>
  )
}

/** 閉じていても届いていた通知が届かなくなったときの 1 行。届かなくなっていない間は読まない（届き方は常に覚える） */
function PushLostNoticeHost() {
  if (!usePushLost().lost) return null
  return (
    <OverlaySuspense>
      <PushLostNotice />
    </OverlaySuspense>
  )
}
