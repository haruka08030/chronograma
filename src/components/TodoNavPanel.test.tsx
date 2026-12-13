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
