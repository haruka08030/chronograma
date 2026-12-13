// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { useTaskStore } from './taskStore'
import { readViewState } from './viewState'
import { openTodoFilter } from '../lib/todoSurfaceView'
import { setupUrlHistory } from '../lib/urlHistory'

/** To-Do 一覧のじょうごは、リスト・ビュー・色ラベルごとに覚える（#737） */
const s = () => useTaskStore.getState()
const open = () => openTodoFilter(s())

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  useTaskStore.setState({ todoFilterByKey: {}, selectedView: 'all', selectedListId: null, filterColor: null })
})

describe('To-Do 一覧の絞り込み', () => {
  it('ビュー・色ラベルごとに別で、戻ると残っている', () => {
    s().setTodoFilter({ tag: '統計学' })
    s().setTodoFilter({ priority: 'high' })
    s().selectView('today')
    expect(open()).toEqual({ tag: null, priority: null, estimate: null })
    s().selectColor('#d50000')
    expect(open().tag).toBeNull()
    s().selectView('all')
    expect(open()).toEqual({ tag: '統計学', priority: 'high', estimate: null })
  })

  it('全部外すと鍵ごと消える', () => {
    s().setTodoFilter({ tag: '統計学' })
    s().setTodoFilter({ tag: null })
    expect(s().todoFilterByKey).toEqual({})
  })

  it('一覧でない画面の行のタグを押すと「すべて」を絞って開く', () => {
    s().selectView('calendar')
    s().filterByTag('統計学')
    expect(s().selectedView).toBe('all')
    expect(open().tag).toBe('統計学')
  })

  it('タグは URL に載り、URL のタグで開く', () => {
    window.history.replaceState(null, '', '/?view=all&tag=ES')
    s().setTodoFilter({ priority: 'high' })
    setupUrlHistory()
    expect(open()).toEqual({ tag: 'ES', priority: 'high', estimate: null })
    s().setTodoFilter({ tag: null })
    expect(window.location.search).toBe('?view=all')
    s().selectView('today')
    s().filterByTag('ゼミ')
    expect(new URLSearchParams(window.location.search).get('tag')).toBe('ゼミ')
  })

  it('保存した形を確かめて読み、合わない値は捨てる', () => {
    expect(
      readViewState({
        todoFilterByKey: { 'view:all': { tag: 'ES', priority: 'x' }, 'view:today': { priority: 'x' }, bad: 1 },
        calendarDockFilter: { color: 'NONE', estimate: 30 },
      }),
    ).toEqual({
      todoFilterByKey: { 'view:all': { tag: 'ES', priority: null, estimate: null } },
      calendarDockFilter: { color: 'NONE', tag: null, priority: null, estimate: 30 },
    })
  })
})
