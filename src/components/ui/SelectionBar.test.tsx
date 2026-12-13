import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SelectionBar } from './SelectionBar'

/** 中身（`SelectionBarBody`）は出すときに読むので、出るまで待つ */
const barShown = () => waitFor(() => expect(document.querySelector('[data-selection-bar]')).not.toBeNull())

describe('SelectionBar', () => {
  it('選んでいなければ出さない', () => {
    const { container } = render(<SelectionBar selectedIds={new Set()} onClear={vi.fn()} />)
    expect(container.querySelector('[data-selection-bar]')).toBeNull()
  })

  it('「選ぶ」で入ったら 0 件でも出し、「すべて選択」だけを出す', async () => {
    const onSelectAll = vi.fn()
    render(<SelectionBar selectedIds={new Set()} selecting onSelectAll={onSelectAll} onDelete={vi.fn()} onClear={vi.fn()} />)
    await barShown()
    expect(document.querySelector('[data-selection-delete]')).toBeNull()
    fireEvent.click(document.querySelector('[data-select-all]')!)
    expect(onSelectAll).toHaveBeenCalledTimes(1)
  })

  it('削除で選んだ行を消して選択を外す', async () => {
    const onDelete = vi.fn()
    const onClear = vi.fn()
    render(<SelectionBar selectedIds={new Set(['a', 'b'])} onDelete={onDelete} onClear={onClear} />)
    await barShown()
    fireEvent.click(document.querySelector('[data-selection-delete]')!)
    expect(onDelete).toHaveBeenCalledWith(['a', 'b'])
    expect(onClear).toHaveBeenCalled()
  })

  it('全部選んでいれば「すべて選択」を出さない', async () => {
    render(<SelectionBar selectedIds={new Set(['a'])} onSelectAll={vi.fn()} allSelected onClear={vi.fn()} />)
    await barShown()
    expect(screen.queryByText(/すべて選択|Select all/)).toBeNull()
  })
})
