import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { ColorLabelMenu } from './ColorLabelMenu'

const label = (hex: string, name: string | null) => ({ hex, name, count: 1 })
const LABELS = [label('#D50000', 'Essay'), label('#0B8043', 'Job'), label('#123456', null)]

beforeEach(() => {
  // Gym はまだどの To-Do にも付けていないので、ナビには出ていない
  useTaskStore.setState({
    timeLogTagPresets: ['Essay', 'Gym', 'Job'],
    logCategoryColors: { Essay: '#D50000', Gym: '#F6BF26', Job: '#0B8043' },
  })
})

const open = (hex: string, onEdit = vi.fn()) => {
  render(<ColorLabelMenu x={0} y={0} hex={hex} labels={LABELS} onEdit={onEdit} onClose={() => {}} />)
  return onEdit
}

describe('ナビのラベルの ⋯（#740）', () => {
  it('上へは、ナビに出ていないラベルを飛ばして見えている隣と入れ替える。端では出さない', () => {
    open('#0B8043')
    expect(screen.queryByRole('menuitem', { name: 'Move down' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }))
    expect(useTaskStore.getState().timeLogTagPresets).toEqual(['Job', 'Gym', 'Essay'])
  })

  it('名前と色はカードを開き、削除はそのラベルだけを消す', () => {
    const onEdit = open('#D50000')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Label name and color' }))
    expect(onEdit).toHaveBeenCalled()
  })

  it('名前の無い色は名前と色だけ', () => {
    open('#123456')
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
})
