// Pure calculations. No screen or database code here.
// The rules match the Excel workbook "2027 Finance Tracker - Daily Table.xlsx".

export const CATEGORIES = [
  { id: 'rent', name: 'House Rent' },
  { id: 'groceries', name: 'Groceries' },
  { id: 'utilities', name: 'Electricity, Gas & Water' },
  { id: 'internet', name: 'Internet' },
  { id: 'transport', name: 'Petrol / Transport' },
  { id: 'mobile', name: 'Mobile' },
  { id: 'parents', name: 'Parents Support' },
  { id: 'personal', name: 'Personal Stuff' },
  { id: 'outings', name: 'Outings + Outside Food' },
  { id: 'shopping', name: "Wife's Clothing / Shopping Fund" },
  { id: 'snooker', name: 'Snooker' },
  { id: 'others', name: 'Others' },
];

/* Categories the person adds get an id like "xm3k9a2b7q"; their names are kept in settings.names.
   Removed categories are listed in settings.hidden, so amounts entered earlier still count. */
const BUILT_IN = new Set(CATEGORIES.map((c) => c.id));
export const isCustom = (id) => /^x[0-9a-z]{6,14}$/.test(id);
export const isCategory = (id) => BUILT_IN.has(id) || isCustom(id);
export const newCategoryId = (now = Date.now()) => 'x' + now.toString(36) + Math.random().toString(36).slice(2, 5).padEnd(3, '0');
export const isHidden = (data, id) => !!data.settings.hidden?.[id];
/** Every category: the built-in ones, then the added ones (oldest first), with Others last. */
export function categories(data) {
  const added = new Set(Object.keys(data.settings.names || {}).filter(isCustom));
  for (const r of data.days.values()) for (const id in r.a) if (r.a[id] > 0 && isCustom(id)) added.add(id);
  const list = [...added].sort().map((id) => ({ id, name: 'Unnamed category' }));
  return [...CATEGORIES.slice(0, -1), ...list, CATEGORIES[CATEGORIES.length - 1]];
}
export const isUsed = (data, id) => [...data.days.values()].some((r) => r.a?.[id] > 0);

export const FUNDS = [
  { id: 'general', name: 'General & Emergency Savings' },
  { id: 'clothing', name: "Wife's Clothing / Shopping Fund" },
  { id: 'otherSavings', name: 'Other Savings' },
];

export const INCOME_FIELDS = [
  { id: 'salary', name: 'Salary' },
  { id: 'profit', name: 'Trading profit' },
  { id: 'loss', name: 'Trading loss' },
  { id: 'fees', name: 'Trading fees' },
  { id: 'bonus', name: 'Bonus' },
  { id: 'freelance', name: 'Freelance income' },
  { id: 'other', name: 'Other income' },
];

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function defaultSettings() {
  return { id: 'main', names: {}, hidden: {}, budgets: {}, targets: {}, opening: {}, nearLimit: 80, highDay: 10000, lastBackup: '' };
}

/* ---------- dates (always local calendar dates, never UTC) ---------- */
const p2 = (n) => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
export const monthKey = (y, m) => `${y}-${p2(m)}`;
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
export function todayISO(now = new Date()) { return iso(now.getFullYear(), now.getMonth() + 1, now.getDate()); }
export function parts(date) { const [y, m, d] = date.split('-').map(Number); return { y, m, d }; }
export function addDays(date, n) {
  const { y, m, d } = parts(date);
  const t = new Date(y, m - 1, d + n, 12);
  return iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const t = new Date(y, m - 1 + n, 1, 12);
  return monthKey(t.getFullYear(), t.getMonth() + 1);
}
export function weekdayIndex(date) { const { y, m, d } = parts(date); return (new Date(y, m - 1, d, 12).getDay() + 6) % 7; } // Mon = 0

/* ---------- amounts ---------- */
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** "1,250", "200+150" or "" -> number. Returns NaN when the text is not an amount. */
export function parseAmount(text) {
  const s = String(text ?? '').replace(/[,\s]/g, '');
  if (s === '') return 0;
  if (!/^(\d+\.?\d*|\.\d+)(\+(\d+\.?\d*|\.\d+)?)*$/.test(s)) return NaN;
  const total = round2(s.split('+').filter(Boolean).reduce((a, b) => a + Number(b), 0));
  return total <= 1e10 ? total : NaN;
}
export function formatNumber(n) {
  return round2(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
export function money(n) { const v = round2(n); return (v < 0 ? '-' : '') + 'PKR ' + formatNumber(Math.abs(v)); }
export function compact(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return round2(n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (a >= 1e4) return Math.round(n / 1e3) + 'K';
  return formatNumber(Math.round(n));
}

/* ---------- totals ---------- */
export function dayTotal(rec) {
  return rec ? round2(Object.entries(rec.a || {}).reduce((s, [id, v]) => s + (isCategory(id) ? num(v) : 0), 0)) : 0;
}

/** data = { days: Map(date -> {d, a}), months: Map('YYYY-MM' -> {m, ...}), settings } */
export function monthSummary(data, key) {
  const [y, m] = key.split('-').map(Number);
  const n = daysInMonth(y, m);
  const cats = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0]));
  const daily = [];
  for (let d = 1; d <= n; d++) {
    const date = iso(y, m, d);
    const rec = data.days.get(date);
    if (rec) for (const [id, v] of Object.entries(rec.a || {})) if (isCategory(id)) cats[id] = round2((cats[id] || 0) + num(v));
    daily.push({ date, total: dayTotal(rec) });
  }
  const expenses = round2(daily.reduce((s, x) => s + x.total, 0));

  // Weeks run Monday to Sunday, cut at the month's edges.
  const weeks = [];
  for (const x of daily) {
    if (!weeks.length || weekdayIndex(x.date) === 0) weeks.push({ from: x.date, to: x.date, total: 0 });
    const w = weeks[weeks.length - 1];
    w.to = x.date; w.total = round2(w.total + x.total);
  }

  const r = data.months.get(key) || {};
  const salary = num(r.salary);
  const trading = round2(num(r.profit) - Math.abs(num(r.loss)) - Math.abs(num(r.fees)));
  const other = round2(num(r.bonus) + num(r.freelance) + num(r.other));
  const income = round2(salary + trading + other);
  const saved = round2(FUNDS.reduce((s, f) => s + num(r['saved_' + f.id]), 0));
  const withdrawn = round2(FUNDS.reduce((s, f) => s + num(r['out_' + f.id]), 0));
  return {
    key, cats, daily, weeks, expenses, salary, trading, other, income, saved, withdrawn,
    remaining: round2(income - expenses - saved), // savings are taken off once and are never an expense
    savingsRate: income > 0 ? saved / income : 0,
  };
}

/** Balance at the end of a month: opening + everything saved - everything withdrawn up to then. */
export function fundBalance(data, fundId, key) {
  let b = num(data.settings.opening?.[fundId]);
  for (const [k, r] of data.months) if (k <= key) b += num(r['saved_' + fundId]) - num(r['out_' + fundId]);
  return round2(b);
}

export function yearSummary(data, y) {
  const months = MONTHS.map((_, i) => monthSummary(data, monthKey(y, i + 1)));
  const sum = (f) => round2(months.reduce((s, x) => s + x[f], 0));
  const cats = {};
  for (const x of months) for (const [id, v] of Object.entries(x.cats)) cats[id] = round2((cats[id] || 0) + v);
  const active = months.filter((x) => Math.abs(x.salary) + Math.abs(x.trading) + Math.abs(x.other) + x.expenses + x.saved > 0).length;
  const t = { salary: sum('salary'), trading: sum('trading'), other: sum('other'), income: sum('income'),
    expenses: sum('expenses'), saved: sum('saved'), withdrawn: sum('withdrawn'), remaining: sum('remaining') };
  return { year: y, months, cats, ...t, active,
    avgIncome: active ? round2(t.income / active) : 0, avgExpenses: active ? round2(t.expenses / active) : 0,
    savings: round2(FUNDS.reduce((s, f) => s + fundBalance(data, f.id, monthKey(y, 12)), 0)) };
}

export function budgetStatus(spent, budget, nearLimit = 80) {
  if (!(budget > 0)) return { id: 'none', label: 'No budget set' };
  if (spent > budget) return { id: 'over', label: 'Over budget' };
  if (spent >= (budget * nearLimit) / 100) return { id: 'near', label: 'Near limit' };
  return { id: 'ok', label: 'Within budget' };
}

/* ---------- backup ---------- */
export function makeBackup(data, when = new Date()) {
  return { app: 'finance-tracker', version: 1, exportedAt: when.toISOString(),
    days: [...data.days.values()], months: [...data.months.values()], settings: data.settings };
}

/** Checks a backup file and keeps only fields the app knows. Throws a readable error if it is not usable. */
export function readBackup(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('This file is not a tracker backup.'); }
  if (!j || j.app !== 'finance-tracker' || !Array.isArray(j.days) || !Array.isArray(j.months)) throw new Error('This file is not a tracker backup.');
  if (j.version !== 1) throw new Error('This backup was made by a newer version of the app.');
  const amount = (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e10) throw new Error('This backup has a damaged amount in it. Nothing was changed.');
    return v;
  };
  const pick = (o, ids) => Object.fromEntries(ids.filter((i) => o && o[i] !== undefined).map((i) => [i, amount(o[i])]));
  const pickCats = (o) => pick(o, Object.keys(o || {}).filter(isCategory));
  const fids = FUNDS.map((f) => f.id);
  const mids = [...INCOME_FIELDS.map((f) => f.id), ...fids.flatMap((f) => ['saved_' + f, 'out_' + f])];
  const days = j.days.map((r) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(r?.d) || addDays(r.d, 0) !== r.d) throw new Error('This backup has a damaged date in it. Nothing was changed.');
    return { d: r.d, a: pickCats(r.a) };
  });
  const months = j.months.map((r) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(r?.m)) throw new Error('This backup has a damaged month in it. Nothing was changed.');
    return { m: r.m, ...pick(r, mids) };
  });
  const s = j.settings || {}, base = defaultSettings();
  const names = {}, hidden = {};
  for (const [i, v] of Object.entries(s.names || {})) if ((isCategory(i) || fids.includes(i)) && typeof v === 'string') names[i] = v.slice(0, 40);
  for (const [i, v] of Object.entries(s.hidden || {})) if (isCategory(i) && v) hidden[i] = 1;
  const settings = { ...base, names, hidden, budgets: pickCats(s.budgets), targets: pick(s.targets, fids), opening: pick(s.opening, fids),
    nearLimit: s.nearLimit >= 10 && s.nearLimit <= 100 ? s.nearLimit : base.nearLimit,
    highDay: typeof s.highDay === 'number' && s.highDay >= 0 ? s.highDay : base.highDay,
    lastBackup: typeof j.exportedAt === 'string' ? j.exportedAt.slice(0, 10) : '' };
  return { days, months, settings };
}

/** Daily table for Excel: one row per date, one column per category (removed ones only if used that year). */
export function toCSV(data, y, nameOf) {
  const q = (v) => {
    let s = String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const { cats } = yearSummary(data, y), cols = categories(data).filter((c) => !isHidden(data, c.id) || cats[c.id] > 0);
  const rows = [['Date', 'Day', ...cols.map((c) => nameOf(c)), 'Daily Total'].map(q).join(',')];
  for (let m = 1; m <= 12; m++) for (let d = 1; d <= daysInMonth(y, m); d++) {
    const date = iso(y, m, d), rec = data.days.get(date);
    rows.push([date, WEEKDAYS[weekdayIndex(date)], ...cols.map((c) => num(rec?.a?.[c.id]) || ''), dayTotal(rec)].join(','));
  }
  return '\uFEFF' + rows.join('\r\n');
}
