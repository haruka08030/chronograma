import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { makeTask } from '../../store/taskHelpers'
import { INBOX_LIST_ID } from '../../store/storeConstants'
import { appTodayKey } from '../../lib/timeZone'
import { DreamStepsField } from './DreamStepsField'

const SOMEDAY = 'someday-list'

describe('夢の詳細の予定にした一歩（#759）', () => {
  beforeEach(() => {
    const dream = { ...makeTask({ title: 'HSK 4級', listId: SOMEDAY }, 0), id: 'dream', somedayTier: 'dream' as const }
    const step = {
      ...makeTask({ title: '過去問 1 回分', listId: INBOX_LIST_ID, scheduledDate: '2099-01-10' }, 0),
      id: 'step',
      dreamId: 'dream',
    }
    useTaskStore.setState({ tasks: [dream, step] })
  })

  it('予定にした一歩を並べ、次の一歩を足すと夢の一歩として選んだ日（既定は今日）に予定する', () => {
    const dream = useTaskStore.getState().tasks.find((x) => x.id === 'dream')!
    render(<DreamStepsField task={dream} />)
    expect(screen.getByText('過去問 1 回分')).toBeInTheDocument()
    const input = screen.getByPlaceholderText('Schedule the next step')
    fireEvent.change(input, { target: { value: '単語 100 個' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const added = useTaskStore.getState().tasks.find((x) => x.title === '単語 100 個')!
    expect(added).toMatchObject({ dreamId: 'dream', parentId: null, listId: INBOX_LIST_ID, scheduledDate: appTodayKey() })
    expect(screen.getByText('単語 100 個')).toBeInTheDocument()
  })
})
