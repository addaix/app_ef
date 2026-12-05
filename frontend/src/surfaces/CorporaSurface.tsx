/**
 * CorporaSurface — create, list, select and delete corpora.
 */
import { registry } from '@/commands/registry';
import { appContext, selectedCorpus, useAppStore } from '@/state/store';
import { CorpusTable } from '@/components/CorpusTable';
import { CorpusDetail } from '@/components/CorpusDetail';
import { Button } from '@/components/ui/button';

export function CorporaSurface() {
  const corpora = useAppStore((s) => s.corpora);
  const selectedId = useAppStore((s) => s.selectedCorpusId);
  const selected = useAppStore(selectedCorpus);
  const checked = useAppStore((s) => s.checkedCorpusIds);
  const busy = useAppStore((s) => s.busy);

  const check = (ids: string[], on: boolean) =>
    useAppStore.setState((s) => {
      const rest = s.checkedCorpusIds.filter((id) => !ids.includes(id));
      // Keep table order, so "the first of N" means the same to the person and to a tool.
      const next = on ? [...rest, ...ids] : rest;
      const order = s.corpora.map((c) => c.corpus_id);
      return {
        checkedCorpusIds: order.filter((id) => next.includes(id)),
      };
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Corpora</h2>
          <p className="text-sm text-muted-foreground">
            A corpus is a set of documents — segmented, embedded, and indexed
            for search. Create one, then select it to search.
          </p>
        </div>
        <Button onClick={() => useAppStore.setState({ createModalOpen: true })}>
          Create corpus
        </Button>
      </div>
      {selected && <CorpusDetail corpus={selected} />}
      {checked.length > 0 && (
        <div
          role="region"
          aria-label="Selection"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm"
        >
          <span>{checked.length} selected</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => useAppStore.setState({ checkedCorpusIds: [] })}
            >
              Clear
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy != null}
              data-command="app.corpus.deleteSelected"
              onClick={() => {
                void registry.dispatch(
                  'app.corpus.deleteSelected',
                  {},
                  appContext(),
                );
              }}
            >
              Delete {checked.length} {checked.length === 1 ? 'corpus' : 'corpora'}
            </Button>
          </div>
        </div>
      )}
      <CorpusTable
        rows={corpora}
        selectedId={selectedId}
        checkedIds={checked}
        onCheck={check}
        onSelect={(id) => {
          void registry.dispatch(
            'app.corpus.select',
            { corpusId: id },
            appContext(),
          );
        }}
        onDelete={(id) => {
          // A delete of one is a selection of one, through the same command and the same question.
          void registry.dispatch(
            'app.corpus.deleteSelected',
            { selection: { kind: 'ids', ids: [id] } },
            appContext(),
          );
        }}
      />
    </div>
  );
}
