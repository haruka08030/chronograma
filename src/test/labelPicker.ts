import { within } from '@testing-library/react'

/**
 * 記録のラベルの欄で今選んでいるラベル（#750）。よく使うラベルのチップを選んでいればそのチップの名前、
 * そうでなければ「色とラベル」のボタンの文字
 */
export function currentLabelText(scope: HTMLElement, pickerName: string | RegExp): string {
  const s = within(scope)
  const pressed = s.queryAllByRole('button', { pressed: true })
  if (pressed.length > 0) return pressed.map((b) => b.textContent ?? '').join(' ')
  return s.getByRole('button', { name: pickerName }).textContent ?? ''
}
