import * as L from './logic.js';
import { openStore, changesBetween } from './db.js';
import { createSync } from './sync.js';
import { createReminder } from './reminder.js';
import { FIREBASE, REMINDER } from './config.js';

const DB = openStore('pkr-finance-tracker');

const { FUNDS, INCOME_FIELDS, MONTHS, WEEKDAYS, money, formatNumber } = L;
let data;
let tab = 'day';
let date = L.todayISO();
let lastToday = date;
let live = []; // functions that refresh totals after each keystroke, without redrawing the inputs

/* ---------- small helpers ---------- */
const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const ICONS = {
  rent: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  groceries: 'M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01',
  utilities: 'M13 3L5 14h6l-1 7 8-11h-6l1-7z',
  internet: 'M4 9.5a12 12 0 0116 0M7 13a7.5 7.5 0 0110 0M10 16.5a3 3 0 014 0M12 20h.01',
  transport: 'M5 16V11l2-5h10l2 5v5M3 16h18M5 11h14M7 16v3M17 16v3',
  mobile: 'M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zM11 18h2',
  parents: 'M12 20s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.500-7 10-7 10z',
  personal: 'M12 12a4 4 0 100-8 4 4 0 000 8zM5 20a7 7 0 0114 0',
  outings: 'M6 3v7a2 2 0 004 0V3M8 12v9M17 3c-2 1-3 3.500-3 6.500V13h3M17 3v18',
  shopping: 'M5 8h14l1 12H4L5 8zM9 8V7a3 3 0 016 0v1',
  snooker: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 15a3.500 3.500 0 100-7 3.500 3.500 0 000 7z',
  others: 'M5 12h.01M12 12h.01M19 12h.01',
  custom: 'M4 4h8l8 8-8 8-8-8V4zM8 8h.01', remove: 'M6 6l12 12M18 6L6 18',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', plus: 'M12 5v14M5 12h14',
};
function icon(id) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[id] || ICONS.custom); s.append(p);
  return s;
}
const nameOf = (item) => data.settings.names?.[item.id] || item.name;
const shown = () => L.categories(data).filter((c) => !L.isHidden(data, c.id));
const budgetOf = (id) => (L.isHidden(data, id) ? 0 : data.settings.budgets[id] || 0);
const refresh = () => live.forEach((f) => f());
const liveText = (fn, cls = '', tag = 'span') => {
  const e = h(tag, { class: cls });
  const f = () => { const v = fn(); if (Array.isArray(v)) { e.textContent = v[0]; e.className = `${cls} ${v[1]}`; } else e.textContent = v; };
  live.push(f); f();
  return e;
};
const signed = (v) => [money(v), v < 0 ? 'bad' : v > 0 ? 'good' : ''];
const shortDate = (d) => { const p = L.parts(d); return `${p.d} ${MONTHS[p.m - 1].slice(0, 3)}`; };

/* ---------- saving ---------- */
let pending = 0, failed = false;
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('pkr-finance-tracker') : null;
function showSaved() {
  const s = $('#saved');
  const c = cloud.state();
  const [text, cls] = failed ? ['Not saved', 'fail'] : pending ? ['Saving…', 'busy']
    : { busy: ['Saving to cloud…', 'busy'], done: ['Saved to cloud', 'done'], error: ['Cloud problem', 'fail'], signin: ['Sign in again', 'fail'] }[c.status] || ['Saved on phone', 'done'];
  s.textContent = text; s.className = cls;
}

/* ---------- cloud ---------- */
let edits = 0, redraw = false;
/** Loads the newest records after another phone or tab changed them, without disturbing typing. */
async function reload() {
  let seen, fresh;
  do { seen = edits; fresh = await DB.loadAll(); } while (seen !== edits);
  data = fresh; refresh(); redraw = true; redrawWhenFree();
}
function redrawWhenFree() {
  if (!redraw || $('#sheet').open || document.activeElement?.matches('#view input')) return;
  redraw = false; const y = scrollY; render(); scrollTo(0, y);
}
document.addEventListener('focusout', () => setTimeout(redrawWhenFree, 0));
const cloud = createSync({ store: DB, config: FIREBASE,
  onData: async () => { await reload(); channel?.postMessage('changed'); },
  onState: () => { showSaved(); refresh(); } });
const reminder = createReminder({ store: DB, config: REMINDER, getToken: () => cloud.idToken() });
async function persist(promise) {
  pending++; showSaved();
  edits++;
  try { await promise; failed = false; channel?.postMessage('changed'); cloud.soon(); return true; }
  catch (e) { failed = true; console.error(e); toast('This change could not be saved. Check that your phone has free space, then type it again.', true); return false; }
  finally { pending--; showSaved(); }
}
let toastTimer;
function toast(text, bad) {
  const t = $('#toast'); t.textContent = text; t.className = bad ? 'show bad' : 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 7000 : 2600);
}
function setDay(d, cat, value) {
  const rec = data.days.get(d) || { d, a: {} };
  const a = { ...rec.a }; if (value > 0) a[cat] = value; else delete a[cat];
  const next = { d, a }; data.days.set(d, next);
  persist(DB.save('d_' + d, { [cat]: value > 0 ? value : null })); refresh();
}
function setMonth(key, field, value) {
  const next = { ...(data.months.get(key) || {}), m: key }; if (value > 0) next[field] = value; else delete next[field];
  data.months.set(key, next); persist(DB.save('m_' + key, { [field]: value > 0 ? value : null })); refresh();
}
function setSetting(change) {
  const next = { ...data.settings, ...change }, changes = changesBetween('s', data.settings, next);
  data.settings = next; persist(DB.save('s_main', changes)); refresh();
}

/* ---------- amount box: saves on every keystroke ---------- */
function amountInput(label, value, onChange, opts = {}) {
  const input = h('input', { class: 'amount', type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done',
    placeholder: opts.placeholder || '0', 'aria-label': label, value: value > 0 ? formatNumber(value) : '' });
  let good = value || 0;
  input.addEventListener('focus', () => { if (good > 0) input.value = String(good); input.select(); });
  input.addEventListener('input', () => {
    let v = L.parseAmount(input.value);
    if (opts.max && v > opts.max) v = NaN;
    const bad = Number.isNaN(v);
    input.classList.toggle('invalid', bad); input.setAttribute('aria-invalid', bad);
    if (!bad && v !== good) { good = v; onChange(v); }
  });
  input.addEventListener('blur', () => {
    if (input.classList.contains('invalid')) toast('That was not a valid amount, so the last good one was kept.', true);
    input.classList.remove('invalid'); input.removeAttribute('aria-invalid');
    input.value = good > 0 ? formatNumber(good) : '';
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  input.setAmount = (v) => { good = v; input.value = v > 0 ? formatNumber(v) : ''; };
  return input;
}

/* ---------- pop-up ---------- */
function sheet(title, body, okText, onOk, danger) {
  const dlg = $('#sheet');
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); if (onOk() !== false) dlg.close(); } },
    h('h2', { id: 'sheetTitle' }, title), body,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn plain', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'submit', class: danger ? 'btn danger' : 'btn' }, okText)));
  dlg.replaceChildren(form); dlg.showModal();
  dlg.querySelector('input')?.focus();
}
function addMore(cat, input) {
  const forDate = date, before = data.days.get(forDate)?.a?.[cat.id] || 0;
  const box = h('input', { class: 'amount big', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-label': 'Amount to add' });
  const total = h('p', { class: 'hint' }, `Already entered: ${money(before)}`);
  box.addEventListener('input', () => { const v = L.parseAmount(box.value); total.textContent = Number.isNaN(v) ? 'Type numbers only' : `New total: ${money(before + v)}`; });
  sheet(`Add to ${nameOf(cat)}`, h('div', {}, box, total), 'Add', () => {
    const v = L.parseAmount(box.value);
    if (!(v > 0)) { total.textContent = 'Type an amount first'; box.focus(); return false; }
    const sum = L.parseAmount(String(before) + '+' + String(v));
    if (Number.isNaN(sum)) { total.textContent = 'That amount is too large'; return false; }
    input.setAmount(sum); setDay(forDate, cat.id, sum); return true;
  });
}

/* ---------- shared pieces ---------- */
function head(title, sub, prev, next, extra) {
  return h('div', { class: 'head' },
    h('button', { class: 'round', 'aria-label': 'Previous', onclick: prev }, icon('left')),
    h('div', { class: 'headText' }, title, sub),
    h('button', { class: 'round', 'aria-label': 'Next', onclick: next }, icon('right')), extra);
}
function monthHead() {
  const { y, m } = L.parts(date);
  const go = (n) => () => {
    const [ny, nm] = L.addMonths(L.monthKey(y, m), n).split('-').map(Number);
    date = L.iso(ny, nm, Math.min(L.parts(date).d, L.daysInMonth(ny, nm))); render();
  };
  return head(h('strong', {}, MONTHS[m - 1]), h('span', {}, String(y)), go(-1), go(1));
}
const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', {}, title), ...kids);
const row = (label, value, cls = '') => h('div', { class: 'row ' + cls }, h('span', {}, label), value);
const stat = (label, fn, sub) => h('div', { class: 'stat' }, h('span', { class: 'label' }, label), liveText(fn, 'value', 'strong'), sub && liveText(sub, 'sub'));

/** Single-series column chart. Tap a column to read it; the first tap never leaves the page. */
function columns(items, labels, aria, openText) {
  const max = Math.max(...items.map((i) => i.total), 0);
  const readout = h('div', { class: 'readout', 'aria-live': 'polite' }, max ? 'Tap a bar to see the amount' : 'Nothing entered yet');
  const bars = items.map((it) => h('button', { class: 'col', 'aria-label': `${it.label}: ${money(it.total)}`, onclick: (e) => {
    bars.forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on');
    readout.replaceChildren(h('span', {}, `${it.label}: `, h('strong', {}, money(it.total))), h('button', { class: 'link', onclick: it.open }, openText));
  } }, h('i', { style: `height:${max ? Math.max(it.total ? 2 : 0, (it.total / max) * 100) : 0}%` })));
  return h('div', { class: 'chart' }, readout,
    h('div', { class: 'plot', role: 'group', 'aria-label': aria }, max > 0 && h('span', { class: 'max' }, L.compact(max)), h('div', { class: 'cols' }, bars)),
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, labels.map((t) => h('span', {}, t))));
}

/* ---------- screens ---------- */
function dayView() {
  const { y, m, d } = L.parts(date), today = L.todayISO(), key = L.monthKey(y, m);
  const summary = () => L.monthSummary(data, key);
  let cached = summary(); live.push(() => { cached = summary(); });
  const picker = h('input', { type: 'date', class: 'picker', value: date, 'aria-label': 'Choose a date', onchange: (e) => { if (/^\d{4}-/.test(e.target.value)) { date = e.target.value; render(); } } });
  const title = h('label', { class: 'dateTitle' }, h('strong', {}, date === today ? 'Today' : `${d} ${MONTHS[m - 1]}`), h('span', {}, date === today ? `${WEEKDAYS[L.weekdayIndex(date)]}, ${d} ${MONTHS[m - 1]} ${y}` : `${WEEKDAYS[L.weekdayIndex(date)]}, ${y}`), picker);
  picker.addEventListener('click', () => { try { picker.showPicker(); } catch { /* the phone opens it by itself */ } });
  const move = (n) => () => { date = L.addDays(date, n); render(); };
  const monday = L.addDays(date, -L.weekdayIndex(date));
  const strip = h('div', { class: 'strip' }, WEEKDAYS.map((w, i) => {
    const x = L.addDays(monday, i);
    const b = h('button', { class: x === date ? 'on' : '', 'aria-label': `${w} ${shortDate(x)}`, 'aria-current': x === date ? 'date' : null, onclick: () => { date = x; render(); } },
      h('small', {}, w), h('b', { class: x === today ? 'today' : '' }, String(L.parts(x).d)));
    const f = () => b.classList.toggle('has', L.dayTotal(data.days.get(x)) > 0); live.push(f); f();
    return b;
  }));
  const total = () => L.dayTotal(data.days.get(date));
  // A removed category still shows on days where it has an amount, so the list always adds up to the total.
  const list = L.categories(data).filter((c) => !L.isHidden(data, c.id) || data.days.get(date)?.a?.[c.id] > 0).map((c) => {
    const input = amountInput(nameOf(c), data.days.get(date)?.a?.[c.id], (v) => setDay(date, c.id, v));
    const plus = h('button', { class: 'plus', 'aria-label': `Add more to ${nameOf(c)}`, onclick: () => addMore(c, input) }, icon('plus'));
    const f = () => { plus.hidden = !(data.days.get(date)?.a?.[c.id] > 0); }; live.push(f); f();
    return h('div', { class: 'cat' }, h('span', { class: 'ico' }, icon(c.id)),
      h('div', { class: 'catName', onclick: () => input.focus() }, h('span', {}, nameOf(c)),
        liveText(() => {
          const spent = cached.cats[c.id] || 0, b = budgetOf(c.id), s = L.budgetStatus(spent, b, data.settings.nearLimit);
          if (!spent && !b) return '';
          if (!b) return `${formatNumber(spent)} this month`;
          return [spent > b ? `Over by ${formatNumber(spent - b)}` : spent === b ? 'Budget used up' : `${s.id === 'near' ? 'Only ' : ''}${formatNumber(b - spent)} left`, 't-' + s.id];
        }, 'sub')), plus, input);
  });
  return [
    head(title, null, move(-1), move(1)), strip,
    h('section', { class: 'hero' }, h('div', {}, h('span', {}, date === today ? 'Spent today' : 'Spent this day'), liveText(() => money(total()), 'big', 'strong'),
      liveText(() => (data.settings.highDay > 0 && total() >= data.settings.highDay ? 'High spending day' : ''), 'flag')),
    h('div', { class: 'side' }, h('span', {}, MONTHS[m - 1]), liveText(() => money(cached.expenses), '', 'strong'))),
    date !== today && h('button', { class: 'btn soft wide', onclick: () => { date = today; render(); } }, 'Go to today'),
    !cloud.state().user && h('button', { class: 'btn soft wide', onclick: () => go('settings') }, 'Turn on cloud saving'),
    h('section', { class: 'card list' }, list.length ? list : h('p', { class: 'empty' }, 'No categories yet. Add one below.')),
    h('div', { class: 'pair' }, h('button', { class: 'btn soft', onclick: addCategory }, '+ Add category'), h('button', { class: 'btn soft', onclick: () => go('cats') }, 'Edit categories')),
    h('p', { class: 'note' }, 'Amounts are in PKR and save as you type. Leave a box empty if you spent nothing.'),
  ];
}

function monthView() {
  const { y, m } = L.parts(date), key = L.monthKey(y, m), s = L.monthSummary(data, key), st = data.settings;
  const budget = shown().reduce((a, c) => a + budgetOf(c.id), 0);
  const items = s.daily.map((x) => ({ total: x.total, label: shortDate(x.date), open: () => { date = x.date; go('day'); } }));
  const n = s.daily.length, ticks = Array.from({ length: n }, (_, i) => ([0, 7, 14, 21, 28].includes(i) ? String(i + 1) : ''));
  const ranked = L.categories(data).map((c) => ({ c, spent: s.cats[c.id] || 0, b: budgetOf(c.id) })).filter((x) => x.spent || x.b).sort((a, b) => b.spent - a.spent);
  const top = Math.max(...ranked.map((x) => x.spent), 1);
  return [
    monthHead(),
    h('section', { class: 'hero' }, h('div', {}, h('span', {}, 'Remaining balance'), h('strong', { class: 'big' + (s.remaining < 0 ? ' neg' : '') }, money(s.remaining)), h('span', {}, 'Income minus expenses and savings'))),
    h('div', { class: 'stats' }, stat('Income', () => money(s.income)), stat('Expenses', () => money(s.expenses)), stat('Saved', () => [money(s.saved), s.saved ? 'good' : '']), stat('Average a day', () => money(Math.round(s.expenses / n)))),
    card('Spending each day', columns(items, ticks, `Spending each day in ${MONTHS[m - 1]}`, 'Open day')),
    card('Where the money went',
      budget > 0 && meterRow('All budgets', s.expenses, budget, st.nearLimit),
      ranked.length ? ranked.map((x) => (x.b ? meterRow(nameOf(x.c), x.spent, x.b, st.nearLimit) : h('div', { class: 'meterRow' },
        h('div', { class: 'row' }, h('span', {}, nameOf(x.c)), h('strong', {}, money(x.spent))),
        h('div', { class: 'meter bare' }, h('i', { style: `width:${(x.spent / top) * 100}%` }))))) : h('p', { class: 'empty' }, 'Your spending will show here once you add some.'),
      budget === 0 && h('button', { class: 'btn soft wide', onclick: () => go('settings') }, 'Set monthly budgets')),
    card('Weekly totals', s.weeks.map((w, i) => row(`Week ${i + 1} · ${shortDate(w.from)}${w.from === w.to ? '' : ` to ${shortDate(w.to)}`}`, h('strong', {}, money(w.total)))), row('Month total', h('strong', {}, money(s.expenses)), 'sum')),
  ];
}
function meterRow(label, spent, budget, near) {
  const s = L.budgetStatus(spent, budget, near);
  return h('div', { class: 'meterRow' }, h('div', { class: 'row' }, h('span', {}, label), h('strong', {}, money(spent))),
    h('div', { class: 'meter ' + s.id }, h('i', { style: `width:${Math.min(100, (spent / budget) * 100)}%` })),
    h('div', { class: 'row small' }, h('span', { class: 't-' + s.id }, `${s.label} · ${Math.round((spent / budget) * 100)}%`), h('span', {}, spent > budget ? `${money(spent - budget)} over` : `${money(budget - spent)} left`)));
}

function moneyView() {
  const { y, m } = L.parts(date), key = L.monthKey(y, m);
  const rec = () => data.months.get(key) || {}, sum = () => L.monthSummary(data, key);
  const field = (label, id) => h('label', { class: 'field' }, h('span', {}, label), amountInput(label, rec()[id], (v) => setMonth(key, id, v)));
  const f = Object.fromEntries(INCOME_FIELDS.map((x) => [x.id, field(x.name, x.id)]));
  return [
    monthHead(),
    card('Income', f.salary, f.bonus, f.freelance, f.other),
    card('Trading', f.profit, f.loss, f.fees, row('Net trading result', liveText(() => signed(sum().trading), '', 'strong'), 'sum'),
      h('p', { class: 'note in' }, 'Type losses and fees as normal amounts. They are subtracted for you.')),
    h('section', { class: 'hero slim' }, h('div', {}, h('span', {}, 'Total income'), liveText(() => money(sum().income), 'big', 'strong')), h('div', { class: 'side' }, h('span', {}, 'Remaining'), liveText(() => money(sum().remaining), '', 'strong'))),
    ...FUNDS.map((x) => card(nameOf(x), field('Saved this month', 'saved_' + x.id), field('Withdrawn this month', 'out_' + x.id),
      row('Balance', liveText(() => signed(L.fundBalance(data, x.id, key)), '', 'strong'), 'sum'),
      liveText(() => { const t = data.settings.targets[x.id] || 0, v = rec()['saved_' + x.id] || 0; return t ? `${Math.round((v / t) * 100)}% of your ${money(t)} monthly target` : ''; }, 'note in', 'p'))),
    h('p', { class: 'note' }, 'Savings are never counted as expenses. When you shop with money from a fund, enter it as Withdrawn here and not on the Daily screen.'),
  ];
}

function yearView() {
  const { y } = L.parts(date), s = L.yearSummary(data, y);
  const move = (n) => () => { const p = L.parts(date); date = L.iso(p.y + n, p.m, Math.min(p.d, L.daysInMonth(p.y + n, p.m))); render(); };
  const open = (i) => () => { date = L.iso(y, i + 1, 1); go('month'); };
  const items = s.months.map((x, i) => ({ total: x.expenses, label: MONTHS[i], open: open(i) }));
  const cells = (x) => [x.salary, x.trading, x.other, x.income, x.expenses, x.saved, x.remaining].map((v) => h('td', { class: v < 0 ? 'bad' : '' }, v ? formatNumber(v) : '-'));
  const cats = L.categories(data).map((c) => ({ c, v: s.cats[c.id] || 0 })).filter((x) => x.v).sort((a, b) => b.v - a.v), top = cats[0]?.v || 1;
  return [
    head(h('strong', {}, String(y)), h('span', {}, 'Year overview'), move(-1), move(1)),
    h('section', { class: 'hero' }, h('div', {}, h('span', {}, 'Total savings balance'), h('strong', { class: 'big' }, money(s.savings)), h('span', {}, `${money(s.saved)} added this year`))),
    h('div', { class: 'stats' }, stat('Total income', () => money(s.income)), stat('Total expenses', () => money(s.expenses)),
      stat('Salary', () => money(s.salary)), stat('Trading result', () => signed(s.trading)),
      stat('Average income', () => money(s.avgIncome), () => 'per month with entries'), stat('Average expenses', () => money(s.avgExpenses), () => 'per month with entries')),
    card('Expenses each month', columns(items, MONTHS.map((x) => x[0]), `Expenses each month in ${y}`, 'Open month')),
    card('Categories this year', cats.length ? cats.map((x) => h('div', { class: 'meterRow' }, row(nameOf(x.c), h('strong', {}, money(x.v))), h('div', { class: 'meter bare' }, h('i', { style: `width:${(x.v / top) * 100}%` })))) : h('p', { class: 'empty' }, 'Your spending will show here once you add some.')),
    card('Month by month (PKR)', h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Month by month table' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Month', 'Salary', 'Trading', 'Other', 'Income', 'Expenses', 'Saved', 'Remaining'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, s.months.map((x, i) => h('tr', {}, h('th', { scope: 'row' }, h('button', { class: 'link', onclick: open(i) }, MONTHS[i].slice(0, 3))), cells(x)))),
      h('tfoot', {}, h('tr', {}, h('th', { scope: 'row' }, 'Total'), cells(s)))))),
  ];
}

/* ---------- categories ---------- */
const nameField = (item) => h('label', { class: 'field grow' }, h('input', { class: 'text', type: 'text', maxlength: '40', value: nameOf(item), 'aria-label': `Name for ${nameOf(item)}`,
  oninput: (e) => {
    const n = { ...data.settings.names }, v = e.target.value.trim();
    if (v && (v !== item.name || L.isCustom(item.id))) n[item.id] = v; else if (!L.isCustom(item.id)) delete n[item.id];
    setSetting({ names: n });
  },
  onblur: (e) => { e.target.value = nameOf(item); } }));
function hide(id, on) { const x = { ...data.settings.hidden }; if (on) x[id] = 1; else delete x[id]; setSetting({ hidden: x }); }
function addCategory() {
  const box = h('input', { class: 'text', type: 'text', maxlength: '40', autocomplete: 'off', placeholder: 'For example: School fees', 'aria-label': 'Category name' });
  const msg = h('p', { class: 'hint', role: 'status' }, 'It will appear on every day, and in your month and year totals.');
  sheet('New category', h('div', {}, box, msg), 'Add', () => {
    const name = box.value.trim().replace(/\s+/g, ' ');
    if (!name) { msg.textContent = 'Type a name first'; box.focus(); return false; }
    const same = L.categories(data).filter((c) => nameOf(c).toLowerCase() === name.toLowerCase());
    if (same.some((c) => !L.isHidden(data, c.id))) { msg.textContent = 'You already have this category'; box.focus(); return false; }
    if (same.length) hide(same[0].id, false); // removed earlier: bring it back with its old amounts
    else setSetting({ names: { ...data.settings.names, [L.newCategoryId()]: name } });
    render(); toast(`${name} added`); return true;
  });
}
function removeCategory(c) {
  const name = nameOf(c), used = L.isUsed(data, c.id), erase = L.isCustom(c.id) && !used;
  sheet(`Remove ${name}?`, h('p', { class: 'hint' }, used ? 'It will no longer be listed for new spending. Amounts you already entered stay in your totals, and you can bring it back at any time.'
    : erase ? 'It has no amounts, so it will be deleted.' : 'It will no longer be listed. You can bring it back at any time.'), 'Remove', () => {
    if (erase) {
      const drop = (o) => { const x = { ...o }; delete x[c.id]; return x; };
      setSetting({ names: drop(data.settings.names), budgets: drop(data.settings.budgets), hidden: drop(data.settings.hidden) });
    } else hide(c.id, true);
    render(); toast(`${name} removed`); return true;
  }, true);
}
function catsView() {
  const gone = L.categories(data).filter((c) => L.isHidden(data, c.id));
  return [
    h('div', { class: 'head' }, h('button', { class: 'round', 'aria-label': 'Back', onclick: () => go('day') }, icon('left')), h('div', { class: 'headText' }, h('strong', {}, 'Categories')), h('span', { class: 'round ghost' })),
    h('button', { class: 'btn wide', onclick: addCategory }, '+ Add category'),
    card('Your categories', h('p', { class: 'note in' }, 'Tap a name to change it. Tap × to remove a category.'), shown().map((c) => h('div', { class: 'catEdit' }, h('span', { class: 'ico' }, icon(c.id)), nameField(c),
      h('button', { class: 'plus bad', 'aria-label': `Remove ${nameOf(c)}`, onclick: () => removeCategory(c) }, icon('remove'))))),
    gone.length > 0 && card('Removed', gone.map((c) => h('div', { class: 'catEdit' }, h('span', { class: 'grow' }, nameOf(c)),
      h('button', { class: 'link', 'aria-label': `Bring back ${nameOf(c)}`, onclick: () => { hide(c.id, false); render(); toast(`${nameOf(c)} is back`); } }, 'Bring back')))),
  ];
}

let installEvent = null;
function settingsView() {
  const st = () => data.settings;
  const group = (name, id) => (v) => { const g = { ...st()[name] }; if (v > 0) g[id] = v; else delete g[id]; setSetting({ [name]: g }); };
  const field = (label, value, fn, opts) => h('label', { class: 'field' }, h('span', {}, label), amountInput(label, value, fn, opts));
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); } });
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const { y } = L.parts(date);
  return [
    h('div', { class: 'head' }, h('button', { class: 'round', 'aria-label': 'Back', onclick: () => go('day') }, icon('left')), h('div', { class: 'headText' }, h('strong', {}, 'Settings')), h('span', { class: 'round ghost' })),
    !standalone && card('Put the app on your phone', installEvent
      ? h('button', { class: 'btn wide', onclick: async () => { installEvent.prompt(); await installEvent.userChoice; installEvent = null; render(); } }, 'Install app')
      : h('p', { class: 'note in' }, ios ? 'In Safari, tap the Share button, then “Add to Home Screen”. Do this before you enter data: the Home Screen app keeps its own separate records.' : 'In Chrome, tap the ⋮ menu, then “Add to Home screen” or “Install app”.')),
    cloudCard(), reminderCard(ios, standalone),
    card('Backup', h('p', { class: 'note in' }, cloud.state().user ? 'Your records are also in the cloud. A backup file is an extra copy, useful if you delete something by mistake.' : 'Your records are kept only on this device. If you lose the phone or clear the browser’s data, they are gone unless you have a backup. Turn on cloud saving above, or save a backup every week.'),
      liveText(() => (st().lastBackup ? `Last backup: ${shortDate(st().lastBackup)} ${st().lastBackup.slice(0, 4)}` : 'Last backup: never'), 'hint', 'p'),
      h('button', { class: 'btn wide', onclick: backup }, 'Save a backup'),
      h('button', { class: 'btn soft wide', onclick: () => file.click() }, 'Restore from a backup'),
      h('button', { class: 'btn soft wide', onclick: () => share(`daily-expenses-${y}.csv`, L.toCSV(data, y, nameOf), 'text/csv') }, `Export ${y} for Excel`), file),
    card('Categories', h('p', { class: 'note in' }, 'Add your own, rename them, or remove the ones you do not use.'), h('button', { class: 'btn soft wide', onclick: () => go('cats') }, 'Edit categories')),
    card('Monthly budgets', shown().map((c) => field(nameOf(c), st().budgets[c.id], group('budgets', c.id))),
      row('Total', liveText(() => money(shown().reduce((a, c) => a + budgetOf(c.id), 0)), '', 'strong'), 'sum')),
    card('Alerts', field('Near-limit warning at (% of budget)', st().nearLimit, (v) => { if (v >= 10) setSetting({ nearLimit: v }); }, { max: 100 }), field('High spending day from', st().highDay, (v) => setSetting({ highDay: v }))),
    card('Savings: opening balance', FUNDS.map((f) => field(nameOf(f), st().opening[f.id], group('opening', f.id)))),
    card('Savings: monthly target', FUNDS.map((f) => field(nameOf(f), st().targets[f.id], group('targets', f.id)))),
    card('Rename savings funds', FUNDS.map(nameField)),
  ];
}

function reminderCard(ios, standalone) {
  const note = (t) => h('p', { class: 'note in' }, t), title = 'Daily reminder', can = reminder.support(ios, standalone);
  if (can === 'install') return card(title, note('To get reminders on iPhone, add this app to your Home Screen, open it from there, and come back to this page.'));
  if (can === 'no') return card(title, note('This browser cannot show notifications. On iPhone you need iOS 16.4 or newer.'));
  if (!cloud.state().user) return card(title, note('Turn on cloud saving first. Then you can choose a time to be reminded every day.'));
  const on = reminder.state(), msg = h('p', { class: 'hint', role: 'status' }, on ? 'On. It may arrive a few minutes after this time.' : 'Get a notification every day to add your spending.');
  const time = h('input', { class: 'text time', type: 'time', value: on?.time || '21:00', required: true, 'aria-label': 'Reminder time' });
  const attempt = async (job, done) => {
    const all = box.querySelectorAll('button, input');
    all.forEach((b) => { b.disabled = true; }); msg.textContent = 'Please wait…';
    try { await job(); if (tab === 'settings') { const y = scrollY; render(); scrollTo(0, y); } toast(done); }
    catch (e) { console.error(e); msg.textContent = e.message; all.forEach((b) => { b.disabled = false; }); }
  };
  const save = () => { if (!time.value) { msg.textContent = 'Choose a time first'; return; } attempt(() => (on ? reminder.setTime(time.value) : reminder.turnOn(time.value)), `Reminder set for ${time.value}`); };
  const box = card(title, h('label', { class: 'field' }, h('span', {}, 'Remind me every day at'), time), msg,
    h('button', { class: 'btn wide', onclick: save }, on ? 'Save new time' : 'Turn on reminder'),
    on && h('button', { class: 'btn soft wide', onclick: () => attempt(() => reminder.test(), 'Sent. It should appear in a few seconds.') }, 'Send a test notification'),
    on && h('button', { class: 'btn soft wide', onclick: () => attempt(() => reminder.turnOff(), 'Reminder turned off') }, 'Turn off'));
  return box;
}

function cloudCard() {
  const s = cloud.state();
  if (s.user && s.status !== 'signin') {
    return card('Cloud saving is on', row('Account', h('span', { class: 'wrap' }, s.user)),
      liveText(() => { const c = cloud.state(); return { busy: 'Saving to the cloud…', done: 'Everything is saved to the cloud.', offline: `Saved on this phone. It will go to the cloud by itself later. ${c.message}`, error: c.message, signin: c.message }[c.status] || ''; }, 'hint', 'p'),
      h('button', { class: 'btn soft wide', onclick: () => cloud.sync() }, 'Update now'),
      h('button', { class: 'btn soft wide', onclick: async (e) => { e.currentTarget.disabled = true; await cloud.signOut(); render(); toast('Signed out. Your records are still on this phone.'); } }, 'Sign out'));
  }
  const email = h('input', { class: 'text', type: 'email', name: 'email', autocomplete: 'username', placeholder: 'Email', 'aria-label': 'Email', required: true, value: s.user || null });
  const pass = h('input', { class: 'text', type: 'password', name: 'password', autocomplete: 'current-password', placeholder: 'Password (6 or more characters)', 'aria-label': 'Password', required: true, minlength: '6' });
  const msg = h('p', { class: 'hint', role: 'status' }, s.status === 'signin' ? s.message : '');
  const attempt = async (job) => {
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; }); msg.textContent = 'Please wait…';
    try { const text = await job(); if (text) msg.textContent = text; else render(); } catch (e) { msg.textContent = e.message; if (!e.code) console.error(e); }
    form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  };
  const enter = (fn) => attempt(async () => ((await fn(email.value.trim(), pass.value, mayReplace)) ? (toast('Cloud saving is on'), '') : 'Not signed in. Nothing was changed.'));
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); enter(cloud.signIn); } }, email, pass, msg,
    h('button', { type: 'submit', class: 'btn wide' }, 'Sign in'),
    h('button', { type: 'button', class: 'btn soft wide', onclick: () => { if (form.reportValidity()) enter(cloud.signUp); } }, 'Create a new account'),
    h('button', { type: 'button', class: 'link', onclick: () => { if (email.reportValidity()) attempt(async () => { await cloud.resetPassword(email.value.trim()); return 'If this email has an account, a reset link is on its way.'; }); } }, 'Forgot password?'));
  return card('Cloud saving', h('p', { class: 'note in' }, 'Sign in to save your records in your own Firebase database. They will be safe if you lose the phone, and the same on every phone or computer where you sign in.'), form);
}
/** Another account was used on this phone before. Resolves true only if the person agrees to replace its records. */
function mayReplace() {
  return new Promise((resolve) => {
    let yes = false;
    sheet('This is a different account', h('p', { class: 'hint' }, 'The records on this phone belong to another account. They will be removed from this phone and replaced with the records of the account you are signing in to.'), 'Replace', () => { yes = true; }, true);
    $('#sheet').addEventListener('close', () => resolve(yes), { once: true });
  });
}

/* ---------- backup ---------- */
async function share(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(file), a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
async function backup() {
  const today = L.todayISO();
  if (await share(`finance-backup-${today}.json`, JSON.stringify(L.makeBackup(data)), 'application/json')) {
    data.settings = { ...data.settings, lastBackup: today }; await persist(DB.saveBackupDate(today)); refresh(); toast('Backup file created');
  }
}
async function restore(file) {
  let b;
  try { b = L.readBackup(await file.text()); } catch (e) { toast(e.message, true); return; }
  const text = `This backup has ${b.days.length} days and ${b.months.length} months. It will replace everything now in the app (${data.days.size} days and ${data.months.size} months)${cloud.state().user ? ', on this phone and in the cloud' : ''}. This cannot be undone.`;
  sheet('Replace all records?', h('p', { class: 'hint' }, text), 'Replace', () => {
    persist(DB.replaceAll(b)).then(async (ok) => { if (ok) { await reload(); toast('Backup restored'); } });
  }, true);
}

/* ---------- start ---------- */
const VIEWS = { day: dayView, month: monthView, money: moneyView, year: yearView, settings: settingsView, cats: catsView };
function render() {
  live = [];
  $('#view').replaceChildren(...VIEWS[tab]().filter(Boolean));
  document.querySelectorAll('nav button').forEach((b) => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
}
function go(t) { tab = t; render(); scrollTo(0, 0); }

async function start() {
  try { data = await DB.loadAll(); } catch (e) {
    console.error(e);
    $('#view').replaceChildren(card('The database could not be opened', h('p', { class: 'note in' }, 'If you are in a private or incognito window, open the app in a normal one. Otherwise close other tabs with this app and reload.')));
    return;
  }
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
  $('#gear').addEventListener('click', () => go('settings'));
  render();
  cloud.start().then(() => { reminder.start().catch((e) => console.error(e)).then(() => { if (tab === 'settings') { redraw = true; redrawWhenFree(); } }); if (tab === 'day' || tab === 'settings') { redraw = true; redrawWhenFree(); } });
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => console.error(e));
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (tab === 'settings') render(); });
document.addEventListener('visibilitychange', () => {
  const now = L.todayISO(); // left open overnight: move on to the new day
  if (!document.hidden && data && now !== lastToday) { if (date === lastToday) date = now; lastToday = now; render(); }
  if (data) cloud.sync(); // on leaving: send what is waiting; on coming back: fetch what is new
});
addEventListener('online', () => { if (data) cloud.sync(); });
setInterval(() => { if (data && !document.hidden) cloud.sync(); }, 60000);
if (channel) channel.onmessage = () => { if (data) reload(); };
start();
