/**
 * ConfirmDialog — the person's yes or no for what cannot be undone.
 *
 * It renders `confirmRequest` from the store, which `acture/selection`'s
 * `confirm` seam fills (see `commands/selection.ts`). The button names the
 * verb with the count, never "OK"; Cancel has focus, so a held Enter cannot
 * confirm; when the request asks for it (irreversible and many), the person
 * types the count before the button enables. Escape and a backdrop click say no.
 */
import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { useAppStore } from '@/state/store';

export function ConfirmDialog() {
  const request = useAppStore((s) => s.confirmRequest);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    setTyped('');
  }, [request]);

  if (!request) return null;
  const ready = !request.typeToConfirm || typed.trim() === String(request.count);

  return (
    <Modal key={request.id} open onClose={() => request.resolve(false)} className="max-w-md">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-question"
        className="space-y-4 p-5"
      >
        <p id="confirm-question" className="text-sm">
          {request.question}
        </p>
        {request.typeToConfirm && (
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">
              Type {request.count} to confirm
            </span>
            <Input
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button autoFocus variant="outline" onClick={() => request.resolve(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!ready}
            onClick={() => request.resolve(true)}
          >
            {request.confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
