import { invoke } from "@tauri-apps/api/core";

export type Workspace = { revision: number; order: string[]; labels: Record<string, string> };
type Response = { state: Workspace; conflict: boolean };
export type Tab = { id: string; characterId: string };
export const slots = "mugi sora yuzu nagi haru kiri rune void kiku".split(" ");

export async function exchange(update: Workspace | {revision: number; close: string} | null = null) {
  const result = await invoke<Response>("workspace", { update });
  return validate(result);
}

export function validate(result: Response) {
  const { order, labels } = result.state;
  if (!order?.length || !order.every(id => slots.includes(id)) ||
      new Set(order).size !== order.length ||
      !slots.every(id => slots.includes(labels[id])) || new Set(Object.values(labels)).size !== slots.length) {
    throw new Error("ホストのタブ設定が読み込めません");
  }
  return result;
}

export function tabs(state: Workspace): Tab[] {
  return state.order.map(id => ({ id, characterId: state.labels[id] }));
}

// Keep the permutation for hidden slots too. Assigning a character never changes a PTY id.
export function encode(base: Workspace, next: Tab[]): Workspace {
  const labels = { ...base.labels };
  for (const {id, characterId} of next) {
    const owner = slots.find(key => labels[key] === characterId);
    if (!owner) throw new Error("Unknown character");
    labels[owner] = labels[id];
    labels[id] = characterId;
  }
  return { revision: base.revision, labels, order: next.map(t => t.id) };
}

export class Sync {
  stopped = false;
  private pending?: Tab[];
  private busy = false;
  private current: string;
  constructor(private base: Workspace, private apply: (state: Workspace) => void,
              private report: (message: string) => void) {
    this.current = JSON.stringify(tabs(base));
  }

  changed(next: Tab[]) {
    const key = JSON.stringify(next);
    if (key === this.current) return;
    this.current = key;
    this.pending = next;
    void this.poll();
  }

  private closing?: string;

  close(id: string) {
    if (this.closing) return;
    this.closing = id;
    void this.poll();
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      do {
        const next = this.pending;
        const closing = next ? undefined : this.closing;
        const update = next ? encode(this.base, next) : null;
        const result = closing
          ? await exchange({revision: this.base.revision, close: closing})
          : await exchange(update);
        const {state, conflict} = result;
        if (this.stopped) return;
        if (closing || conflict || (!next && !this.pending && state.revision !== this.base.revision)) {
          this.current = JSON.stringify(tabs(state));
          this.pending = undefined;
          this.closing = undefined;
          this.apply(state);
          if (conflict) window.alert("別の端末でタブが変更されました。ホストの状態を反映しました。");
        }
        if (next === this.pending) this.pending = undefined;
        if (next || !this.pending) this.base = state;
        this.report("");
      } while (this.pending || this.closing);
    } catch {
      if (this.closing) {
        this.closing = undefined;
        window.alert("終了を確認できません。接続とタブの状態を確認してください。");
      }
      this.report(this.pending ? "タブの保存を再試行中" : "ホストに再接続中");
    } finally {
      this.busy = false;
    }
  }
}
