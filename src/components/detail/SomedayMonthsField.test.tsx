import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { makeTask } from '../../store/taskHelpers'
import { TaskDetail } from '../TaskDetail'

function seed(listKind: 'someday' | 'checklist') {
  const s = useTaskStore.getState()
  s.addList('リスト', listKind)
  const list = useTaskStore.getState().lists.find((l) => l.name === 'リスト')!
  useTaskStore.setState({ tasks: [{ ...makeTask({ title: 'Napa', listId: list.id }, 0), id: 'napa' }] })
}

const current = () => useTaskStore.getState().tasks.find((t) => t.id === 'napa')!

describe('いつかの詳細の行きやすい月（#733）', () => {
  it('12 個のチップからいくつでも選べ、ぜんぶ外すと「いつでも」', async () => {
    seed('someday')
    const user = userEvent.setup()
    const { rerender } = render(<TaskDetail task={current()} onClose={() => {}} />)
    const group = screen.getByRole('group', { name: 'Best months' })
    expect(within(group).getAllByRole('button')).toHaveLength(12)
    expect(screen.getByText('Any time')).toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: 'Oct' }))
    rerender(<TaskDetail task={current()} onClose={() => {}} />)
    await user.click(within(group).getByRole('button', { name: 'Sep' }))
    expect(current().somedayMonths).toEqual([9, 10])
    rerender(<TaskDetail task={current()} onClose={() => {}} />)
    expect(within(group).getByRole('button', { name: 'Oct' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Any time')).toBeNull()
  })

  it('いつか以外の行には出さない', () => {
    seed('checklist')
    render(<TaskDetail task={current()} onClose={() => {}} />)
    expect(screen.queryByRole('group', { name: 'Best months' })).toBeNull()
  })
})
