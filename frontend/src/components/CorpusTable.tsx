/**
 * CorpusTable — the corpus list, rendered from the zodal collection.
 *
 * The columns and per-cell renderers are derived from `corpusCollection`
 * (a single Zod schema) via `@zodal/ui`'s `toColumnDefs` and the
 * `@zodal/ui-shadcn` renderer set — no hand-written column list.
 */
import { useRef } from 'react';
import { toColumnDefs } from '@zodal/ui';
import { createShadcnRegistry } from '@zodal/ui-shadcn';
import { corpusCollection } from '@/schemas/corpus';
import type { CorpusInfo } from '@/api/schema';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Data columns inferred from the schema (the select column has no key). */
const columns = toColumnDefs(corpusCollection).filter(
  (c) => c.accessorKey != null,
);

/** Renderer registry resolving a cell component per field. */
const renderers = createShadcnRegistry();

export interface CorpusTableProps {
  rows: CorpusInfo[];
  selectedId: string | null;
  /** The ids ticked for a bulk action (not the same as the active `selectedId`). */
  checkedIds: readonly string[];
  /** Tick or untick these ids (a Shift-click passes the whole range). */
  onCheck: (ids: string[], checked: boolean) => void;
  onSelect: (corpusId: string) => void;
  onDelete: (corpusId: string) => void;
}

export function CorpusTable({
  rows,
  selectedId,
  checkedIds,
  onCheck,
  onSelect,
  onDelete,
}: CorpusTableProps) {
  const anchor = useRef<string | null>(null);
  const checked = new Set(checkedIds);
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.corpus_id));
  const someChecked = checkedIds.length > 0 && !allChecked;

  /** Tick one row; with Shift, the whole range from the last ticked row. */
  const toggle = (id: string, shift: boolean) => {
    const want = !checked.has(id);
    const ids = rows.map((r) => r.corpus_id);
    const from = anchor.current ? ids.indexOf(anchor.current) : -1;
    const to = ids.indexOf(id);
    const range =
      shift && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
    onCheck(range, want);
    anchor.current = id;
  };

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        No corpora yet. Create one to start searching.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left">
          <tr>
            <th className="w-10 px-3 py-2">
              <input
                type="checkbox"
                aria-label="Select all corpora"
                className="h-4 w-4"
                checked={allChecked}
                ref={(el) => {
                  if (el) el.indeterminate = someChecked;
                }}
                onChange={() =>
                  onCheck(
                    rows.map((r) => r.corpus_id),
                    !allChecked,
                  )
                }
              />
            </th>
            {columns.map((col) => (
              <th
                key={col.id}
                className="px-3 py-2 font-medium text-muted-foreground"
              >
                {col.header}
              </th>
            ))}
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isSelected = row.corpus_id === selectedId;
            const record = row as unknown as Record<string, unknown>;
            return (
              <tr
                key={row.corpus_id}
                onClick={() => onSelect(row.corpus_id)}
                className={cn(
                  'cursor-pointer border-t border-border transition-colors hover:bg-accent/50',
                  isSelected && 'bg-accent',
                )}
              >
                <td className="w-12 p-0" onClick={(e) => e.stopPropagation()}>
                  {/* The whole 48px cell is the tap target; the label forwards the tap to the box. */}
                  <label className="flex h-12 w-12 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.corpus_id}`}
                      className="h-4 w-4"
                      checked={checked.has(row.corpus_id)}
                      onChange={() => undefined}
                      onClick={(e) => toggle(row.corpus_id, e.shiftKey)}
                    />
                  </label>
                </td>
                {columns.map((col) => {
                  const field = corpusCollection.fieldAffordances[col.id];
                  const Cell = field
                    ? renderers.resolve(field, { mode: 'cell' })
                    : null;
                  const value = record[col.accessorKey as string];
                  return (
                    <td key={col.id} className="px-3 py-2">
                      {Cell ? (
                        <Cell value={value} config={col} row={record} />
                      ) : (
                        String(value ?? '')
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(row.corpus_id);
                    }}
                  >
                    Delete
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
