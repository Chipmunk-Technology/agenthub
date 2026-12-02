import type { ReactNode } from "react";

/**
 * A table on wide windows, a list of cards on phones. Same data, same markup source: each row renders twice
 * (one is hidden by CSS), so only use it for short lists such as admin tables.
 * shortcut: rows render twice instead of one adaptive layout; switch to container queries (U1.13) if a list grows past ~100 rows.
 */
export type Column<T> = { key: string; header: string; cell: (row: T) => ReactNode };

export function DataList<T>({ rows, columns, rowKey, caption }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; caption: string }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="text-muted">
              {columns.map((c) => (
                <th key={c.key} scope="col" className="px-4 py-2 font-medium">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-t border-line">
                {columns.map((c) => (
                  <td key={c.key} className="px-4 py-3">
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className="card space-y-1 p-4">
            {columns.map((c) => (
              <div key={c.key} className="flex justify-between gap-4 text-sm">
                <span className="text-muted">{c.header}</span>
                <span className="text-right">{c.cell(row)}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}
