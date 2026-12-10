import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { colorLabelEditRows, colorLabelText, type TodoColorLabel } from '../../lib/todoColorLabels'
import { ActionMenu, type ActionEntry } from '../ui/ActionMenu'
import { ChevronDownIcon, ChevronUpIcon, PencilIcon, TrashIcon } from '../icons'

const ICON = 'h-4 w-4 flex-shrink-0'

/**
 * To‑Do ナビの色ラベルの ⋯（右クリックも同じ）のメニュー: 名前と色（丸を押したときと同じカード）・上へ・下へ・削除。
 * 並び順は設定のラベルと同じもの。名前の無い色はラベルではないので、名前と色だけ。
 * ナビに出ていないラベル（まだどの To-Do にも付けていない）は飛ばして、見えている隣と入れ替える
 */
export function ColorLabelMenu({
  x,
  y,
  hex,
  labels,
  onEdit,
  onClose,
}: {
  x: number
  y: number
  hex: string
  /** ナビに出ているラベル（上から） */
  labels: readonly TodoColorLabel[]
  onEdit: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const colors = useTaskStore((s) => s.logCategoryColors)
  const moveLogCategory = useTaskStore((s) => s.moveLogCategory)
  const saveLogLabels = useTaskStore((s) => s.saveLogLabels)
  const named = labels.flatMap((l) => (l.name ? [l.name] : []))
  const name = labels.find((l) => l.hex === hex)?.name ?? null
  const at = name ? named.indexOf(name) : -1
  const move = (id: string, label: string, icon: ReactNode, neighbor: string | undefined): ActionEntry[] =>
    name && neighbor
      ? [{ kind: 'leaf', id, label, icon, run: () => moveLogCategory(name, presets.indexOf(neighbor) - presets.indexOf(name)) }]
      : []
  const entries: ActionEntry[] = [
    { kind: 'leaf', id: 'edit', label: t('labels.editOne'), icon: <PencilIcon className={ICON} strokeWidth={1.75} />, run: onEdit },
    ...move('up', t('labels.moveUp'), <ChevronUpIcon className={ICON} />, named[at - 1]),
    ...move('down', t('labels.moveDown'), <ChevronDownIcon className={ICON} />, at < 0 ? undefined : named[at + 1]),
    ...(name
      ? [
          {
            kind: 'leaf',
            id: 'delete',
            divider: true,
            label: t('labels.remove'),
            icon: <TrashIcon className={ICON} />,
            danger: true,
            run: () => saveLogLabels(colorLabelEditRows(hex, null, presets, colors)),
          } satisfies ActionEntry,
        ]
      : []),
  ]
  return <ActionMenu x={x} y={y} header={colorLabelText(hex, presets, colors, t)} entries={entries} onClose={onClose} searchable={false} />
}
