"use client"

import { memo, useCallback, type ReactElement, type ReactNode } from "react"

import { DataTableCheckbox, type DataTableColumn } from "@/components/ui/data-table-parts"
import { NavigableCell, useCellNavigationActive } from "@/components/ui/cell-navigation"
import { NavigableRow } from "@/components/ui/row-navigation"
import { Empty } from "@/components/ui/empty"
import { SkeletonLine } from "@/components/ui/skeleton"
import { TableCell, TableRow } from "@/components/ui/table"
import { assumeType } from "@/lib/narrow"
import { cn } from "@/lib/utils"

// Perf: plain values and stable callbacks only, so `memo` skips a row when the table re-renders for a scroll, a sort
// or another row's selection.
type DataTableRowProps<Row> = {
  row: Row
  id: string
  columns: readonly DataTableColumn<Row>[]
  /** The checkbox's name; without it the row has no checkbox. */
  selectLabel?: string
  selected?: boolean
  /** A press on the row opens it. */
  pressable?: boolean
  /** Checks or unchecks the row by id; undefined `checked` flips it. */
  onToggle?: (id: string, checked?: boolean, event?: Event) => void
  /** The row's place among all rows, while the table is virtualized. */
  index?: number
  /** The row's place among the rows shown, for cell navigation. */
  position: number
  /** The virtualizer's ref for a row; it returns the cleanup that stops measuring. */
  measure?: (node: HTMLElement | null) => (() => void) | undefined
}

// Spec: a table row draws no box-shadow, and an outer outline would be clipped by the scroller, so the ring is inset. A
// column the app pins (`sticky` cells) paints over its row's outline, so a layer above the cells repeats it.
// Perf: the layer is there unfocused too. One that came with the focus laid out the table on every arrow key.
const rowClassName = cn(
  "relative isolate scroll-mt-(--control-height) outline-none data-selected:bg-muted focus-visible:bg-muted/70",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
  "after:pointer-events-none after:absolute after:inset-0 after:z-10 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
)

const cellClassName =
  "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"

const cellAlignment = "data-[align=center]:text-center data-[align=end]:text-end not-last:data-[align=end]:pe-section"

type GenericDataTableRow = <Row>(props: DataTableRowProps<Row>) => ReactNode

// Workaround: `memo` drops the row's type parameter; this gives it back.
const DataTableRow = assumeType<GenericDataTableRow>(
  memo(function DataTableRow<Row>(props: DataTableRowProps<Row>) {
    const cells = useCellNavigationActive()
    if (cells) return <DataTableRowElement {...props} cells />
    return <NavigableRow id={props.id} render={<DataTableRowElement {...props} />} />
  }),
)

function assignRef(ref: unknown, node: HTMLElement | null): unknown {
  if (typeof ref === "function") {
    const cleanup: unknown = Reflect.apply(ref, undefined, [node])
    return cleanup
  }
  if (ref && typeof ref === "object") Reflect.set(ref, "current", node)
  return undefined
}

function DataTableRowElement<Row>({
  row,
  id,
  columns,
  selectLabel,
  selected = false,
  pressable = false,
  onToggle,
  index,
  position,
  measure,
  cells = false,
  ref,
  ...props
}: DataTableRowProps<Row> & { ref?: unknown; cells?: boolean } & Record<string, unknown>) {
  const rowRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      const cleanup = assignRef(ref, node)
      const unmeasure = measure?.(node)
      return () => {
        if (typeof unmeasure === "function") unmeasure()
        if (typeof cleanup === "function") Reflect.apply(cleanup, undefined, [])
        else assignRef(ref, null)
      }
    },
    [ref, measure],
  )
  const cellAt = (col: number, cell: ReactElement) =>
    cells ? <NavigableCell key={cell.key ?? col} row={position} col={col} render={cell} /> : cell
  return (
    <TableRow
      {...props}
      ref={rowRef}
      data-index={index}
      aria-rowindex={index === undefined ? undefined : index + 2}
      data-row-id={id}
      data-selected={selected ? "" : undefined}
      className={cn(rowClassName, pressable && "cursor-pointer")}
    >
      {selectLabel !== undefined &&
        cellAt(
          0,
          <TableCell className="w-0">
            <DataTableCheckbox
              label={selectLabel}
              checked={selected}
              tabIndex={cells ? -1 : undefined}
              onChange={(checked, event) => onToggle?.(id, checked, event)}
            />
          </TableCell>,
        )}
      {columns.map((column, col) =>
        cellAt(
          col + (selectLabel === undefined ? 0 : 1),
          <TableCell
            key={column.id}
            data-align={column.align}
            wrap={column.wrap}
            className={cn(cellAlignment, cells && cellClassName, column.cellClassName)}
          >
            {column.cell(row)}
          </TableCell>,
        ),
      )}
    </TableRow>
  )
}

function DataTableGapRow({ columns, size, children }: { columns: number; size: number; children?: ReactNode }) {
  return (
    <tr aria-hidden="true" data-slot="data-table-gap" style={{ height: size }}>
      <td colSpan={columns} className="p-0">
        {children}
      </td>
    </tr>
  )
}

function DataTableEmptyRow({ columns, children }: { columns: number; children?: ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={columns} className="max-w-none">
        {children !== undefined && <Empty className="border-0">{children}</Empty>}
      </TableCell>
    </TableRow>
  )
}

function DataTableLoadingRows({ rows, columns }: { rows: number; columns: number }) {
  return Array.from({ length: rows }, (_, row) => (
    <TableRow key={`loading-${row}`} data-slot="data-table-loading-row" className="hover:bg-transparent">
      {Array.from({ length: columns }, (_cell, column) => (
        <TableCell key={column}>
          <SkeletonLine className="max-w-40" />
        </TableCell>
      ))}
    </TableRow>
  ))
}

type DataTableTotalsRowProps<Row> = {
  columns: readonly DataTableColumn<Row>[]
  totals: Readonly<Record<string, ReactNode>>
  label: string
  selectable: boolean
}

function DataTableTotalsRow<Row>({ columns, totals, label, selectable }: DataTableTotalsRowProps<Row>) {
  return (
    <TableRow data-slot="data-table-totals" className="hover:bg-transparent">
      {selectable && <TableCell className="w-0" />}
      {columns.map((column, col) =>
        col === 0 && totals[column.id] === undefined ? (
          <th
            key={column.id}
            scope="row"
            data-slot="table-cell"
            className="px-inset-item py-inset-item text-start font-medium"
          >
            {label}
          </th>
        ) : (
          <TableCell key={column.id} data-align={column.align} className={cn("tabular-nums", cellAlignment)}>
            {totals[column.id]}
          </TableCell>
        ),
      )}
    </TableRow>
  )
}

export { DataTableEmptyRow, DataTableGapRow, DataTableLoadingRows, DataTableRow, DataTableTotalsRow }
export type { DataTableRowProps }
