import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DueDatePopover } from './DueDatePopover'

function open(onChange = vi.fn(), min?: string) {
  render(
    <DueDatePopover
      kind="date"
      value="2026-12-19"
      min={min}
      onChange={onChange}
      trigger={({ toggle }) => (
        <button type="button" onClick={toggle}>
          open
        </button>
      )}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'open' }))
  return onChange
}

describe('日付を打つ欄（#798）', () => {
  it('打った日を読み、Enter で決める', () => {
    const onChange = open()
    const input = screen.getByRole('textbox', { name: 'Type a date' })
    fireEvent.change(input, { target: { value: '2027/1/8' } })
    expect(screen.getByRole('status')).toHaveTextContent(/2027/)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('2027-01-08')
  })

  it('読めない文字・選べない日は知らせて決めない', () => {
    const onChange = open(vi.fn(), '2027-01-01')
    const input = screen.getByRole('textbox', { name: 'Type a date' })
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(screen.getByRole('status')).toHaveTextContent(/Can't read this date/)
    fireEvent.change(input, { target: { value: '2026/12/25' } })
    expect(screen.getByRole('status')).toHaveTextContent(/can't be chosen/)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()
  })
})
