import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TimeInput } from './TimeInput'

// 指で操作するスマホ幅
vi.mock('../hooks/useMediaQuery', () => ({ useIsCoarsePointer: () => true, useIsDesktop: () => false }))

describe('スマホの時刻の欄（#796）', () => {
  it('押すとキーボードを出さず下からのシートで選び、選んだら閉じる', async () => {
    const onChange = vi.fn()
    render(<TimeInput value="19:00" onChange={onChange} ariaLabel="終了" durationFrom="18:00" />)
    const input = screen.getByRole('combobox', { name: '終了' })
    expect(input).toHaveAttribute('readonly')
    expect(input).toHaveAttribute('inputmode', 'none')
    await userEvent.click(input)
    const sheet = await screen.findByRole('dialog', { name: '終了' })
    expect(sheet).toHaveTextContent('from 18:00')
    await userEvent.click(screen.getByRole('option', { name: /20:00/ }))
    expect(onChange).toHaveBeenCalledWith('20:00')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('シートの欄に打っても決められ、読めなければ知らせる', async () => {
    const onChange = vi.fn()
    render(<TimeInput value="19:00" onChange={onChange} ariaLabel="開始" />)
    await userEvent.click(screen.getByRole('combobox', { name: '開始' }))
    const typed = await screen.findByRole('textbox', { name: 'Type a time' })
    await userEvent.type(typed, 'abc')
    expect(screen.getByRole('status')).toHaveTextContent(/Can't read this time/)
    await userEvent.clear(typed)
    await userEvent.type(typed, '9p{Enter}')
    expect(onChange).toHaveBeenCalledWith('21:00')
  })
})
