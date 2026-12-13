import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useRowSwipe, type RowSwipeAction } from './useRowSwipe'

function Row({ left, leftButtons, right }: { left?: RowSwipeAction; leftButtons?: RowSwipeAction[]; right?: RowSwipeAction }) {
  const ref = useRef<HTMLDivElement>(null)
  const swipe = useRowSwipe(ref, { left, leftButtons, right })
  return (
    <div className="relative">
      {swipe.backdrop}
      <div ref={ref} data-testid="row" data-open={swipe.open ? '' : undefined} onClickCapture={swipe.onClickCapture}>
        row
      </div>
    </div>
  )
}

const touch = (x: number, y = 0) => ({ touches: [{ clientX: x, clientY: y }] })
function swipe(el: HTMLElement, dx: number) {
  fireEvent.touchStart(el, touch(200))
  fireEvent.touchMove(el, touch(200 + Math.sign(dx) * 12))
  fireEvent.touchMove(el, touch(200 + dx))
  fireEvent.touchEnd(el, { touches: [] })
}

const action = (label: string, run = vi.fn()): RowSwipeAction => ({ label, icon: null, tone: 'date', run })

describe('useRowSwipe', () => {
  it('左へ少し払うとボタンが出て止まり、押すとその操作をして閉じる', () => {
    const tomorrow = action('明日へ')
    const del = action('削除')
    render(<Row left={tomorrow} leftButtons={[tomorrow, del]} />)
    const row = screen.getByTestId('row')
    act(() => swipe(row, -90))
    expect(row.hasAttribute('data-open')).toBe(true)
    expect(tomorrow.run).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(del.run).toHaveBeenCalledTimes(1)
    expect(row.hasAttribute('data-open')).toBe(false)
  })

  it('大きく払い切ると、ボタンを出さずに最初の操作（明日へ）をする', () => {
    const tomorrow = action('明日へ')
    const del = action('削除')
    render(<Row left={tomorrow} leftButtons={[tomorrow, del]} />)
    const row = screen.getByTestId('row')
    act(() => swipe(row, -260))
    expect(tomorrow.run).toHaveBeenCalledTimes(1)
    expect(del.run).not.toHaveBeenCalled()
    expect(row.hasAttribute('data-open')).toBe(false)
  })

  it('開いた行は行を押すと閉じるだけで、行を押した扱いにしない', () => {
    const onRowClick = vi.fn()
    const del = action('削除')
    render(
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 行を押した扱いが届くかだけを見る
      <div onClick={onRowClick}>
        <Row leftButtons={[del]} />
      </div>,
    )
    const row = screen.getByTestId('row')
    act(() => swipe(row, -90))
    expect(row.hasAttribute('data-open')).toBe(true)
    act(() => {
      fireEvent.touchStart(row, touch(100))
      fireEvent.touchEnd(row, { touches: [] })
    })
    fireEvent.click(row)
    expect(row.hasAttribute('data-open')).toBe(false)
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('外を押すと閉じる', () => {
    render(
      <>
        <Row leftButtons={[action('削除')]} />
        <button type="button">外</button>
      </>,
    )
    const row = screen.getByTestId('row')
    act(() => swipe(row, -90))
    expect(row.hasAttribute('data-open')).toBe(true)
    act(() => {
      fireEvent.touchStart(screen.getByRole('button', { name: '外' }), touch(0))
    })
    expect(row.hasAttribute('data-open')).toBe(false)
  })

  it('右へ払うのは今までどおり、払い切ると実行して戻る', () => {
    const done = action('完了')
    render(<Row right={done} leftButtons={[action('削除')]} />)
    const row = screen.getByTestId('row')
    act(() => swipe(row, 120))
    expect(done.run).toHaveBeenCalledTimes(1)
    expect(row.hasAttribute('data-open')).toBe(false)
  })
})
