import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { TimerButton, TomorrowButton } from './PlannerRowActions'

function seed() {
  const id = useTaskStore.getState().addTask('Read chapter 3')!
  return useTaskStore.getState().tasks.find((t) => t.id === id)!
}

describe('今日の計画の行の ▶（#772）', () => {
  it('記録を始めても同じ場所に ■ を残し、押すと止まる（隣の「明日へ回す」がずれてこない）', async () => {
    const task = seed()
    const user = userEvent.setup()
    const { rerender } = render(
      <div>
        <TomorrowButton task={task} tomorrowKey="2026-12-15" viewingToday />
        <TimerButton task={task} />
      </div>,
    )
    const buttons = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(buttons()).toEqual(['Move to tomorrow', 'Start logging this task'])
    await user.click(screen.getByRole('button', { name: 'Start logging this task' }))
    expect(useTaskStore.getState().activeTimer?.taskId).toBe(task.id)
    rerender(
      <div>
        <TomorrowButton task={task} tomorrowKey="2026-12-15" viewingToday />
        <TimerButton task={task} />
      </div>,
    )
    expect(buttons()).toEqual(['Move to tomorrow', 'Stop logging'])
    await user.click(screen.getByRole('button', { name: 'Stop logging' }))
    expect(useTaskStore.getState().activeTimer).toBeNull()
    expect(useTaskStore.getState().tasks.find((t) => t.id === task.id)!.scheduledDate).not.toBe('2026-12-15')
  })
})
