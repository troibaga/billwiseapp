import { database } from './auth';
import { loadPlan, planStorageKey, validPlan } from './storage';
import { isDarkMode, setDarkMode } from './theme';
import type { Bill, Plan, Settings } from './planner';

interface Change {
  settings?: Partial<Settings>;
  bills?: Bill[];
  removed?: string[];
  dark?: boolean;
}

function applyChange(plan: Plan, change: Change): Plan {
  const bills = new Map(plan.bills.map(bill => [bill.id, bill]));
  for (const id of change.removed ?? []) bills.delete(id);
  for (const bill of change.bills ?? []) bills.set(bill.id, bill);
  return { settings: { ...plan.settings, ...change.settings }, bills: [...bills.values()] };
}

// A separate pending record for each edit lets tabs queue changes independently.
export class AccountPlan {
  readonly cache: string;
  readonly prefix: string;
  private memory = new Map<string, Change>();
  private legacy: string;
  private running = false;
  private again = false;
  private active = false;
  private sequence = 0;
  private listeners = new Set<() => void>();
  private initial: Plan;
  private initialDark: boolean;
  private snapshot: { plan: Plan; status: string };

  constructor(private userId: string) {
    this.legacy = planStorageKey(userId);
    this.cache = this.legacy + '.synced';
    this.prefix = this.cache + '.pending.';
    this.initial = loadPlan(this.legacy);
    this.initialDark = isDarkMode();
    let plan = this.initial;
    try {
      if (localStorage.getItem(this.cache)) this.initial = plan = loadPlan(this.cache);
      for (const change of this.pending().values()) plan = applyChange(plan, change);
    } catch { /* Use memory if storage is unavailable. */ }
    this.snapshot = { plan, status: 'Checking account…' };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  read = () => this.snapshot;
  private show(plan: Plan, status: string) {
    this.snapshot = { plan, status };
    this.listeners.forEach(listener => listener());
  }
  private pending() {
    const entries = new Map(this.memory);
    try {
      for (const key of Object.keys(localStorage).filter(k => k.startsWith(this.prefix))) {
        const raw = localStorage.getItem(key);
        if (raw) entries.set(key, JSON.parse(raw));
      }
    } catch { /* In-memory edits can still sync. */ }
    return new Map([...entries].sort(([a], [b]) => a.localeCompare(b)));
  }
  private queue(change: Change) {
    const key = this.prefix + Date.now() + '.' + String(this.sequence++).padStart(8, '0') + '.' + crypto.randomUUID();
    try { localStorage.setItem(key, JSON.stringify(change)); }
    catch { this.memory.set(key, change); }
    if (change.dark !== undefined) setDarkMode(change.dark);
    this.show(applyChange(this.snapshot.plan, change), 'Saving to account…');
    void this.sync();
  }
  save(before: Plan, next: Plan) {
    const previous = new Map(before.bills.map(bill => [bill.id, JSON.stringify(bill)]));
    const ids = new Set(next.bills.map(bill => bill.id));
    this.queue({
      settings: Object.fromEntries(Object.entries(next.settings).filter(([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(before.settings[key as keyof Settings]))),
      bills: next.bills.filter(bill => previous.get(bill.id) !== JSON.stringify(bill)),
      removed: before.bills.filter(bill => !ids.has(bill.id)).map(bill => bill.id),
    });
  }
  saveTheme = (dark: boolean) => this.queue({ dark });
  start = () => {
    this.active = true;
    void this.sync();
    const refresh = () => { void this.sync(); };
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      this.active = false;
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  };
  sync = async () => {
    if (!database || !this.active) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      do {
        this.again = false;
        const table = database.from('account_plans');
        const { data: row, error } = await table.select('revision,plan,dark_mode').eq('user_id', this.userId).maybeSingle();
        if (!this.active) return;
        if (error) throw error;
        if (row && !validPlan(row.plan)) throw new Error('Invalid account plan');
        const changes = this.pending();
        let plan: Plan = row?.plan ?? this.initial;
        let dark: boolean = row?.dark_mode ?? this.initialDark;
        for (const change of changes.values()) {
          plan = applyChange(plan, change);
          dark = change.dark ?? dark;
        }
        // A first visit on a new device must not upload its sample plan.
        let migrate = false;
        try { migrate = !row && !!localStorage.getItem(this.legacy); } catch { /* No legacy plan. */ }
        if (changes.size || migrate) {
          const values = { plan, dark_mode: dark, revision: crypto.randomUUID() };
          const result = row
            ? await table.update(values).eq('user_id', this.userId).eq('revision', row.revision).select('revision').maybeSingle()
            : await table.insert({ user_id: this.userId, ...values }).select('revision').single();
          if (!this.active) return;
          if (result.error?.code === '23505' || (!result.error && !result.data)) { this.again = true; continue; }
          if (result.error) throw result.error;
          for (const key of changes.keys()) {
            this.memory.delete(key);
            try { localStorage.removeItem(key); } catch { /* Storage is unavailable. */ }
          }
        }
        try { localStorage.setItem(this.cache, JSON.stringify(plan)); } catch { /* Cloud copy is available. */ }
        if (this.again) continue;
        setDarkMode(dark);
        this.show(plan, '');
      } while (this.active && this.again);
    } catch {
      if (this.active) this.show(this.snapshot.plan, this.memory.size
        ? 'Account sync unavailable. Keep this page open and retry to save your edits.'
        : 'Account sync unavailable. Reconnect and retry to sync this device.');
    } finally { this.running = false; }
  };
}
