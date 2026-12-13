import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DndContext } from '@dnd-kit/core'
import { describe, expect, it } from 'vitest'
import { useTaskStore } from '../store/taskStore'
import { openTodoFilter } from '../lib/todoSurfaceView'
import { TodoNavContent } from './TodoNavPanel'
import { QuickAdd } from './QuickAdd'
import { TaskList } from './TaskList'

describe('To-Do ナビのタグ（#767）', () => {
  it('タグの行を押すと「すべて」をそのタグで絞り、足した行にそのタグが付く。「すべて」を押すと外す', async () => {
    const user = userEvent.setup()
    const { addTask, updateTask } = useTaskStore.getState()
    for (const title of ['Essay', 'Slides']) {
      addTask(title)
      const id = useTaskStore.getState().tasks.find((t) => t.title === title)!.id
      updateTask(id, { tags: ['ゼミ'] })
    }
    useTaskStore.setState({ selectedView: 'calendar', selectedListId: null, filterColor: null })
    render(
      <DndContext>
        <TodoNavContent />
      </DndContext>,
    )

    const row = screen.getByRole('button', { name: /ゼミ\s*2/ })
    await user.click(row)
    expect(useTaskStore.getState().selectedView).toBe('all')
    expect(openTodoFilter(useTaskStore.getState()).tag).toBe('ゼミ')
    expect(row).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'All' })).not.toHaveAttribute('aria-current')

    const list = render(
      <DndContext>
        <TaskList />
      </DndContext>,
    )
    expect(screen.getByRole('heading', { name: '#ゼミ' })).toBeInTheDocument()
    list.unmount()
    render(<QuickAdd />)
    await user.type(screen.getByPlaceholderText('Add a to-do'), 'Notes{Enter}')
    expect(useTaskStore.getState().tasks.find((t) => t.title === 'Notes')?.tags).toEqual(['ゼミ'])

    await user.click(screen.getByRole('button', { name: 'All' }))
    expect(openTodoFilter(useTaskStore.getState()).tag).toBeNull()
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('To-Do ナビのセクションを出す・畳む（#788）', () => {
  it('リストを開くとセクションを出し、開いているリストをもう一度押すと畳む（名前のボタンの aria-expanded で伝える）', async () => {
    localStorage.removeItem('chronograma_nav_open_lists')
    const user = userEvent.setup()
    const s = useTaskStore.getState()
    s.addList('やりたいこと2', 'someday')
    const list = useTaskStore.getState().lists.find((l) => l.name === 'やりたいこと2')!
    useTaskStore.getState().addSection(list.id, '旅行')
    useTaskStore.setState({ selectedView: 'all', selectedListId: null })
    render(
      <DndContext>
        <TodoNavContent />
      </DndContext>,
    )
    // 初めは畳んでいる
    expect(screen.queryByRole('button', { name: '旅行' })).toBeNull()
    const row = screen.getByRole('button', { name: 'やりたいこと2' })
    await user.click(row)
    expect(useTaskStore.getState().selectedListId).toBe(list.id)
    expect(screen.getByRole('button', { name: '旅行' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'やりたいこと2' }))
    expect(screen.queryByRole('button', { name: '旅行' })).toBeNull()
    // 開いたままのリストは変わらない
    expect(useTaskStore.getState().selectedListId).toBe(list.id)
    const toggle = screen.getByRole('button', { name: 'やりたいこと2' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: '旅行' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('chronograma_nav_open_lists')!)).toContain(list.id)
  })
})
