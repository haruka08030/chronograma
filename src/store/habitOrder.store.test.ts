import { beforeEach, describe, expect, it } from 'vitest'
import { selectHabitsByDay, useTaskStore } from './taskStore'

const add = (title: string) =>
  useTaskStore.getState().addHabit({
    title,
    color: '#7986CB',
    timeMode: 'none',
    startTime: null,
    endTime: null,
    frequency: { type: 'daily' },
  } as Parameters<ReturnType<typeof useTaskStore.getState>['addHabit']>[0])

describe('習慣の並べ替え（#753）', () => {
  beforeEach(() => useTaskStore.setState({ habits: [] }))

  it('上・下へ動かすと並びが変わり、あとから足した習慣はいちばん下。元に戻せる', () => {
    const a = add('朝ラン')
    const b = add('読書')
    const titles = () => selectHabitsByDay(useTaskStore.getState()).map((h) => h.title)
    useTaskStore.getState().moveHabit(b, -1)
    expect(titles()).toEqual(['読書', '朝ラン'])
    add('日記')
    expect(titles()).toEqual(['読書', '朝ラン', '日記'])
    useTaskStore.getState().moveHabit(a, 5)
    expect(titles()).toEqual(['読書', '朝ラン', '日記'])
    useTaskStore.getState().undoLastOperation()
    useTaskStore.getState().undoLastOperation()
    expect(titles()).toEqual(['朝ラン', '読書'])
  })
})
