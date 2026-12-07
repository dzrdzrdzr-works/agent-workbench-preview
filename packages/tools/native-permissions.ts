import { Store, id, requireThat, type Row } from '../storage/store.ts';
import { safeError } from '../adapters/process.ts';
import { redactProcessText } from '../contracts/process.ts';
import { processSecrets } from '../adapters/process-events.ts';

export type PermissionOutcome = {
  outcome: { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string };
};
const cancelled: PermissionOutcome = { outcome: { outcome: 'cancelled' } };
type PermissionOption = { optionId: string; name: string; kind: 'allow_once' | 'reject_once' };
type Pending = {
  id: string;
  options: PermissionOption[];
  finish: (decision: string) => void;
  active: () => void;
};

// Live requests are scoped to the current adapter lease and expire on stop or restart.
export class NativePermissions {
  private pending = new Map<string, Pending>();
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  list(): Row[] {
    return this.store
      .all(
        "SELECT id,root,run,turn,title,options,expires,details FROM native_permissions WHERE state='waiting' AND expires>? ORDER BY expires",
        Date.now(),
      )
      .filter((r) => { try { const pending = this.pending.get(r.id); if (!pending) return false; pending.active(); return true; } catch { return false; } })
      .map((r) => ({ ...r, options: JSON.parse(r.options), details: JSON.parse(r.details) }));
  }
  wait(
    job: Row,
    turn: string,
    params: Row,
    signal: AbortSignal,
    assertActive: () => void,
  ): Promise<PermissionOutcome> {
    if (signal.aborted) return Promise.resolve(cancelled);
    const options = (Array.isArray(params.options) ? params.options : [])
      .filter(
        (o) => o && typeof o.optionId === 'string' && ['allow_once', 'reject_once'].includes(o.kind),
      )
      .map((o) => ({
        optionId: o.optionId,
        name: safeError(o.name ?? o.kind),
        kind: o.kind,
      })) as PermissionOption[];
    if (!options.some((o) => o.kind === 'allow_once')) return Promise.resolve(cancelled);
    const request = id(),
      title = safeError(redactProcessText(String(params.toolCall?.title ?? '原生工具请求'), processSecrets())),
      refs = { ...job, turn };
    const details = (Array.isArray(params.toolCall?.locations) ? params.toolCall.locations : [])
      .filter((l: any) => typeof l?.path === 'string')
      .slice(0, 12)
      .map((l: any) => safeError(redactProcessText(l.path, processSecrets())));
    assertActive();
    this.store.tx(() => {
      this.store.exec(
        "INSERT INTO native_permissions VALUES(?,?,?,?,?,?,?,'waiting',?)",
        request,
        job.root,
        job.run,
        turn,
        title,
        JSON.stringify(options),
        Date.now() + 60000,
        JSON.stringify(details),
      );
      this.store.event('native.permission.requested', refs, { request, title });
    });
    return new Promise((resolve) => {
      const cancel = () => finish('cancelled');
      const finish = (decision: string) => {
        if (!this.pending.delete(request)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        let selected = options.find((o) => o.optionId === decision);
        if (selected)
          try {
            assertActive();
            signal.throwIfAborted();
          } catch {
            selected = undefined;
          }
        this.store.tx(() => {
          this.store.exec(
            'UPDATE native_permissions SET state=? WHERE id=?',
            selected?.kind ?? 'cancelled',
            request,
          );
          this.store.event('native.permission.completed', refs, {
            request,
            decision: selected?.kind ?? 'cancelled',
          });
        });
        resolve(
          selected && !signal.aborted
            ? { outcome: { outcome: 'selected', optionId: selected.optionId } }
            : cancelled,
        );
      };
      const timer = setTimeout(cancel, 60000);
      signal.addEventListener('abort', cancel, { once: true });
      this.pending.set(request, { id: request, options, finish, active: assertActive });
      if (signal.aborted) cancel();
    });
  }
  respond(request: string, option: string) {
    const pending = this.pending.get(request);
    requireThat(
      pending && pending.options.some((x) => x.optionId === option),
      'PERMISSION_EXPIRED',
      '工具请求已结束或选项无效',
    );
    const row = this.store.need(
      'SELECT * FROM native_permissions WHERE id=? AND expires>?',
      request,
      Date.now(),
    );
    requireThat(row.state === 'waiting', 'PERMISSION_EXPIRED', '工具请求已结束');
    pending.active();
    // Resolve after the command transaction commits, so a rollback cannot authorize a native tool.
    this.store.afterCommit(() => pending.finish(option));
    return { id: request };
  }
  cancelAll() {
    for (const p of this.pending.values()) p.finish('cancelled');
  }
}
