import { BASELINE_KEY_PREFIX, writeStored } from './dataStore'

/*
 * 同期の id と前回同期の控えの置き場所。起動時（ストア・自動の控え・ログアウト）にも要るので、
 * 合わせ方（`syncMerge`、起動時には読まない）から分けて置く
 */

/** 未分類のリストの、サーバーでの id */
export const SYNC_INBOX_LIST_ID = '__inbox__'

/** 最初から作る「いつか」「買い物」の id。どの端末・どの言語で作っても同じ id にして、同期で 2 つにならないように */
export const DEFAULT_LIST_IDS = { someday: 'default-someday', checklist: 'default-shopping' } as const

/** 前回同期の控えの置き場所 */
export const baselineKey = (userId: string) => `${BASELINE_KEY_PREFIX}${userId}`

/** 前回同期の控えを消す（次の同期は初回と同じ、両方を残す合わせ方になる） */
export function clearBaseline(userId: string) {
  try {
    writeStored(baselineKey(userId), null)
  } catch {
    /* ignore */
  }
}
