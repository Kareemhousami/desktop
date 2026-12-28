import assert from 'node:assert'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import * as React from 'react'

import {
  IFilterListGroup,
  IFilterListItem,
} from '../../../src/ui/lib/filter-list'
import { SectionFilterList } from '../../../src/ui/lib/section-filter-list'
import { fireEvent, render, screen, waitFor } from '../../helpers/ui/render'

const LIST_HEIGHT = 360
const LIST_WIDTH = 365
const ROW_HEIGHT = 29

/**
 * A ResizeObserver test double that reports a fixed size to the observed
 * element and invokes the callback synchronously, mirroring the pattern used
 * by the other react-virtualized backed component tests.
 */
class TestListResizeObserver implements ResizeObserver {
  public constructor(private readonly callback: ResizeObserverCallback) {}

  public observe(target: Element) {
    Object.defineProperty(target, 'offsetWidth', {
      configurable: true,
      value: LIST_WIDTH,
    })
    Object.defineProperty(target, 'offsetHeight', {
      configurable: true,
      value: LIST_HEIGHT,
    })

    const contentRect = {
      x: 0,
      y: 0,
      width: LIST_WIDTH,
      height: LIST_HEIGHT,
      top: 0,
      right: LIST_WIDTH,
      bottom: LIST_HEIGHT,
      left: 0,
      toJSON: () => ({}),
    }

    this.callback(
      [
        {
          target,
          contentRect,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this
    )
  }

  public unobserve() {}

  public disconnect() {}
}

let hadGlobalResizeObserver = false
let originalGlobalResizeObserver: typeof ResizeObserver | undefined
let hadWindowResizeObserver = false
let originalWindowResizeObserver: typeof ResizeObserver | undefined

beforeEach(() => {
  // jsdom has no layout, and without a height the list scrolls past the row
  mock.method(HTMLElement.prototype, 'getBoundingClientRect', () => ({
    width: LIST_WIDTH,
    height: LIST_HEIGHT,
  }))

  hadGlobalResizeObserver = 'ResizeObserver' in globalThis
  originalGlobalResizeObserver = globalThis.ResizeObserver
  hadWindowResizeObserver =
    typeof window !== 'undefined' && 'ResizeObserver' in window
  originalWindowResizeObserver =
    typeof window !== 'undefined' ? window.ResizeObserver : undefined

  Object.assign(globalThis, { ResizeObserver: TestListResizeObserver })
  if (typeof window !== 'undefined') {
    Object.assign(window, { ResizeObserver: TestListResizeObserver })
  }
})

afterEach(() => {
  mock.restoreAll()

  if (hadGlobalResizeObserver) {
    Object.assign(globalThis, { ResizeObserver: originalGlobalResizeObserver })
  } else {
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
  }

  if (typeof window !== 'undefined') {
    if (hadWindowResizeObserver) {
      Object.assign(window, { ResizeObserver: originalWindowResizeObserver })
    } else {
      Reflect.deleteProperty(window, 'ResizeObserver')
    }
  }
})

interface ITestListProps {
  readonly groups: Readonly<Record<string, ReadonlyArray<string>>>
  readonly filterText?: string
}

interface ITestListState {
  readonly selectedItem: IFilterListItem | null
}

/** Stores the selected item like the repository list does. */
class TestList extends React.Component<ITestListProps, ITestListState> {
  public state: ITestListState = { selectedItem: null }

  public render() {
    const names = Object.keys(this.props.groups)
    const groups = names.map<IFilterListGroup<IFilterListItem>>(identifier => ({
      identifier,
      items: this.props.groups[identifier].map(id => ({ id, text: [id] })),
    }))

    return (
      <SectionFilterList<IFilterListItem>
        rowHeight={ROW_HEIGHT}
        groups={groups}
        selectedItem={this.state.selectedItem}
        filterText={this.props.filterText ?? ''}
        renderItem={this.renderItem}
        renderGroupHeader={this.renderGroupHeader}
        getItemAriaLabel={this.getItemAriaLabel}
        // eslint-disable-next-line react/jsx-no-bind
        getGroupAriaLabel={group => names[group]}
        onSelectionChanged={this.onSelectionChanged}
        invalidationProps={groups}
      />
    )
  }

  private renderItem = (item: IFilterListItem) => <div>{item.id}</div>

  private renderGroupHeader = (identifier: string) => <div>{identifier}</div>

  private getItemAriaLabel = (item: IFilterListItem) => item.id

  private onSelectionChanged = (selectedItem: IFilterListItem | null) =>
    this.setState({ selectedItem })
}

const groups = { recent: ['b', 'd'], owner: ['a', 'b', 'c', 'd'] }

const getFilter = () => screen.getByRole('textbox')

const isFilterFocused = () => document.activeElement === getFilter()

const getFocusedRow = () => document.activeElement?.getAttribute('aria-label')

const waitForFocusedRow = (row: string) =>
  waitFor(() => assert.strictEqual(getFocusedRow(), row))

const getSelectedRows = () =>
  screen
    .getAllByRole('option', { selected: true })
    .map(row => row.getAttribute('aria-label'))

function press(key: 'ArrowDown' | 'ArrowUp') {
  assert.ok(document.activeElement)
  fireEvent.keyDown(document.activeElement, { key })
}

async function renderList(props: ITestListProps) {
  const view = render(<TestList {...props} />)
  await screen.findAllByRole('option')
  getFilter().focus()
  return view
}

describe('SectionFilterList keyboard navigation', () => {
  it('moves through items that are in more than one group', async () => {
    await renderList({ groups })

    const expected = [
      'b, recent',
      'd, recent',
      'a, owner',
      'b, owner',
      'c, owner',
      'd, owner',
    ]

    for (const row of expected) {
      press('ArrowDown')
      assert.strictEqual(getFocusedRow(), row)
      assert.deepStrictEqual(getSelectedRows(), [row])
    }

    for (const row of expected.slice(0, -1).reverse()) {
      press('ArrowUp')
      assert.strictEqual(getFocusedRow(), row)
      assert.deepStrictEqual(getSelectedRows(), [row])
    }
  })

  it('returns to the first item after going back to the filter', async () => {
    // The owner group is longer than the visible part of the list
    const owner = Array.from({ length: 50 }, (_, i) => `repo ${i}`)
    await renderList({ groups: { recent: ['repo 40', 'repo 45'], owner } })

    press('ArrowDown')
    await waitForFocusedRow('repo 40, recent')

    press('ArrowUp')
    await waitFor(() => assert.ok(isFilterFocused()))

    press('ArrowDown')
    await waitForFocusedRow('repo 40, recent')

    press('ArrowDown')
    await waitForFocusedRow('repo 45, recent')
    assert.deepStrictEqual(getSelectedRows(), ['repo 45, recent'])
  })

  it('moves through items that are in more than one group after filtering', async () => {
    const names = ['app 1', 'app 2']
    const listGroups = { recent: names, owner: ['api', ...names, 'web'] }
    const { rerender } = await renderList({ groups: listGroups })
    rerender(<TestList groups={listGroups} filterText="app" />)

    const expected = [
      'app 1, recent',
      'app 2, recent',
      'app 1, owner',
      'app 2, owner',
    ]

    for (const row of expected) {
      press('ArrowDown')
      assert.strictEqual(getFocusedRow(), row)
      assert.deepStrictEqual(getSelectedRows(), [row])
    }

    press('ArrowDown')
    assert.ok(isFilterFocused())
  })

  it('keeps the selected row when the groups are updated', async () => {
    const { rerender } = await renderList({ groups })

    press('ArrowDown')
    press('ArrowDown')
    rerender(<TestList groups={{ ...groups, recent: ['a', 'b', 'd'] }} />)
    assert.deepStrictEqual(getSelectedRows(), ['d, recent'])

    rerender(<TestList groups={{ ...groups, recent: ['a', 'b'] }} />)
    assert.deepStrictEqual(getSelectedRows(), ['d, owner'])
  })

  it('stays in the group of an item that becomes a recent item', async () => {
    const { rerender } = await renderList({ groups: { owner: ['a', 'b'] } })

    press('ArrowDown')
    assert.deepStrictEqual(getSelectedRows(), ['a, owner'])

    rerender(<TestList groups={{ recent: ['a'], owner: ['a', 'b'] }} />)
    assert.deepStrictEqual(getSelectedRows(), ['a, owner'])
  })
})
