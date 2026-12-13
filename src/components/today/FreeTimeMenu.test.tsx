import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { makeTask } from '../../store/taskHelpers'
import { INBOX_LIST_ID } from '../../store/storeConstants'
import { FreeTimeMenu } from './FreeTimeMenu'

const DAY = '2099-10-07'

describe('FreeTimeMenu (#741)', () => {
  it('lists the gaps of the day; opening one shows fitting to-dos and places the picked one at its start', async () => {
    useTaskStore.setState({
      calendarEvents: [],
      tasks: [
        {
          ...makeTask({ title: 'Class', listId: INBOX_LIST_ID, scheduledDate: DAY, startTime: '10:00', endTime: '22:00' }, 0),
          id: 'c',
          kind: 'event',
        },
        { ...makeTask({ title: 'Report', listId: INBOX_LIST_ID, estimateMinutes: 30, dueDate: '2099-10-08' }, 1), id: 'r' },
        { ...makeTask({ title: 'Long read', listId: INBOX_LIST_ID, estimateMinutes: 90 }, 2), id: 'l' },
        { ...makeTask({ title: 'Mail', listId: INBOX_LIST_ID }, 3), id: 'm' },
      ],
    })
    const view = render(<FreeTimeMenu x={0} y={0} dateKey={DAY} onClose={() => {}} />)
    // 先の日は 9:00 から: 9:00–10:00 と 22:00–
    const gaps = await view.findAllByRole('menuitem')
    expect(gaps[0]!.textContent).toMatch(/09:00/)
    fireEvent.click(gaps[0]!)
    const names = (await view.findAllByRole('menuitem')).map((el) => el.textContent ?? '')
    expect(names.some((n) => n.includes('Report'))).toBe(true)
    expect(names.some((n) => n.includes('Mail') && n.includes('No estimate'))).toBe(true)
    expect(names.some((n) => n.includes('Long read'))).toBe(false)
    fireEvent.click((await view.findAllByRole('menuitem')).find((el) => el.textContent?.includes('Report'))!)
    expect(useTaskStore.getState().tasks.find((t) => t.id === 'r')).toMatchObject({
      scheduledDate: DAY,
      startTime: '09:00',
      endTime: '09:30',
    })
  })
})
