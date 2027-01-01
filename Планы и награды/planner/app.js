/* app.js: экраны и действия. Сохранение записей находится в storage.js. */
(() => {
'use strict';

const $ = id => document.getElementById(id);

/* ===== Даты (неделя начинается с понедельника) ===== */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d = 1] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const today = () => iso(new Date());
const nowStamp = () => { const d = new Date(); return `${iso(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (ym, n) => { const d = parse(ym); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const monthOf = s => s.slice(0, 7);
const mondayOf = s => addDays(s, -((parse(s).getDay() + 6) % 7));
const periodOf = (type, day) => type === 'week' ? mondayOf(day) : type === 'month' ? monthOf(day) : day;
const periodStart = date => date.length === 7 ? date + '-01' : date;
const fmt = (s, o) => parse(s).toLocaleDateString('ru-RU', o);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const dayWord = day => {
  const t = today();
  return day === t ? 'сегодня' : day === addDays(t, 1) ? 'завтра' : day === addDays(t, -1) ? 'вчера' : fmt(day, { day: 'numeric', month: 'short' });
};

/* ===== Сроки ===== */
// У дела на день начало это сам день (date). У целей и шагов своя дата начала.
const startDay = i => i.type === 'day' ? i.date : i.startDate || '';
const startAt = i => startDay(i) ? `${startDay(i)}T${i.startTime || '00:00'}` : '';
const endAt = i => i.endDate ? `${i.endDate}T${i.endTime || '23:59'}` : '';

// '' ничего особенного, 'now' пора делать, 'late' срок прошёл
function timing(i) {
  if (i.status || i.type === 'chain') return '';
  const now = nowStamp(), from = startAt(i), to = endAt(i);
  if (to && now > to) return 'late';
  if ((to || i.startTime) && now >= from) return 'now';
  return '';
}

function deadlineText(i) {
  const s = startDay(i), e = i.endDate || '';
  if (s && s === e && i.startTime && i.endTime) return `${cap(dayWord(s))}, ${i.startTime} – ${i.endTime}`;
  const parts = [];
  if (s && (i.startTime || i.type !== 'day' || (e && s !== e))) parts.push(`Начать: ${dayWord(s)}${i.startTime ? ' в ' + i.startTime : ''}`);
  if (e) parts.push('Закончить: ' + (i.endTime ? (e === s ? '' : dayWord(e) + ' ') + 'до ' + i.endTime : dayWord(e)));
  return parts.join(' · ');
}

const bySchedule = (a, b) =>
  (startDay(a) || '9999').localeCompare(startDay(b) || '9999') ||
  (a.startTime || '99').localeCompare(b.startTime || '99') ||
  (a.created || 0) - (b.created || 0);

/* ===== Свой порядок в списке ===== */
// Расставленные вручную идут первыми, остальные (новые) после них по времени.
const rankOf = (item, key) => item.rank && typeof item.rank[key] === 'number' ? item.rank[key] : null;
function arrange(list, key) {
  return [...list].sort((a, b) => {
    const x = rankOf(a, key), y = rankOf(b, key);
    if (x !== null && y !== null) return x - y || bySchedule(a, b);
    if (x !== null) return -1;
    if (y !== null) return 1;
    return bySchedule(a, b);
  });
}

// Читает поля сроков из формы (prefix '' или 'edit-').
// ownDay это день, с которого дело на день начинается и без даты начала.
function readTerms(prefix, ownDay) {
  let startDate = $(prefix + 'start-date').value;
  const startTime = $(prefix + 'start-time').value;
  let endDate = $(prefix + 'end-date').value;
  const endTime = $(prefix + 'end-time').value;
  if (startTime && !startDate) startDate = ownDay || today();
  if (endTime && !endDate) endDate = startDate || ownDay || today();
  const start = startDate || ownDay;
  const error = endDate && start && `${endDate}T${endTime || '23:59'}` < `${start}T${startTime || '00:00'}`
    ? 'Окончание получается раньше начала. Проверьте даты и время.' : '';
  return { error, terms: { startDate, startTime, endDate, endTime } };
}

/* ===== Данные для экрана ===== */
const ui = { view: 'day', cursor: today(), justDone: null };
let data = { items: [], chains: [], info: new Map() };
let drag = null; // карточка, которую сейчас перетаскивают

// Собирает цепочки: шаги по порядку, сколько сделано и какой шаг следующий.
function load() {
  const all = Store.items();
  const info = new Map(); // id шага -> место в цепочке и какой шаг надо сделать раньше
  const chains = all.filter(i => i.type === 'chain').sort((a, b) => b.created - a.created).map(chain => {
    const steps = all.filter(i => i.type === 'step' && i.chain === chain.id).sort((a, b) => a.order - b.order || a.created - b.created);
    let blocker = 0;
    steps.forEach((s, n) => {
      info.set(s.id, { chain, pos: n + 1, total: steps.length, wait: s.status ? 0 : blocker });
      if (!blocker && s.status !== 'done') blocker = n + 1;
    });
    const done = steps.filter(s => s.status === 'done').length;
    return { chain, steps, done, complete: steps.length > 0 && done === steps.length, current: steps.find(s => s.status !== 'done') };
  });
  // Шаги удалённых цепочек не показываем.
  data = { items: all.filter(i => i.type !== 'step' || info.has(i.id)).sort(bySchedule), chains, info };
}

const chainOf = id => data.chains.find(c => c.chain.id === id);
const goals = (type, date) => data.items.filter(i => i.type === type && i.date === date);
const isTask = i => i.type === 'day' || i.type === 'step';
// Дела и шаги, у которых в этот день начало или срок.
const itemsOn = day => data.items.filter(i => isTask(i) && (startDay(i) === day || i.endDate === day));

/* ===== Действия ===== */
const claim = (item, claimed) => Store.change(item, { claimed });

function mark(item, status) {
  if (status === 'done' && item.reward) ui.justDone = { id: item.id, at: Date.now() };
  Store.change(item, status === 'done' ? { status } : { status, claimed: false });
  const step = data.info.get(item.id);
  const line = step && chainOf(step.chain.id);
  if (line) {
    if (status !== 'done' && line.chain.claimed) claim(line.chain, false);
    if (status === 'done' && line.complete) {
      if (line.chain.reward) toast(`Цепочка пройдена! Награда: ${line.chain.reward}`, 'Забрать', () => claim(line.chain, true));
      else toast('Цепочка пройдена!');
      return;
    }
  }
  if (status === 'done' && item.reward) toast(`Награда ваша: ${item.reward}`, 'Забрать', () => claim(item, true));
}

// Куда перенести несделанное: на следующий период, но не в прошлое.
function carryTarget(item) {
  const t = today();
  if (item.type === 'day') {
    const next = addDays(item.date, 1), date = next < t ? t : next;
    return { date, label: date === t ? 'на сегодня' : date === addDays(t, 1) ? 'на завтра' : 'на следующий день' };
  }
  if (item.type === 'week') {
    const next = addDays(item.date, 7), now = mondayOf(t), date = next < now ? now : next;
    return { date, label: date === now ? 'на эту неделю' : 'на следующую неделю' };
  }
  const next = addMonths(item.date, 1), now = monthOf(t), date = next < now ? now : next;
  return { date, label: date === now ? 'на этот месяц' : 'на следующий месяц' };
}

function carry(item) {
  const { date, label } = carryTarget(item);
  const shift = daysBetween(periodStart(item.date), periodStart(date));
  const moved = d => d ? addDays(d, shift) : '';
  Store.add({
    title: item.title, reward: item.reward || '', type: item.type, date,
    startDate: moved(item.startDate), startTime: item.startTime || '',
    endDate: moved(item.endDate), endTime: item.endTime || ''
  });
  Store.change(item, { moved: true });
  toast(`Перенесено ${label}`);
}

// Шаг цепочки не копируется: снимаем отметку и, если срок прошёл, сдвигаем его.
function retryStep(item) {
  const fields = { status: '' };
  if (item.endDate && item.endDate < today()) {
    const shift = daysBetween(item.startDate || item.endDate, today());
    if (item.startDate) fields.startDate = addDays(item.startDate, shift);
    fields.endDate = addDays(item.endDate, shift);
  }
  Store.change(item, fields);
}

/* ===== Элементы страницы ===== */
// Текст пользователя попадает на страницу только как текст, не как HTML.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(Boolean));
const link = (text, onclick) => h('button', { type: 'button', class: 'link', disabled: !Store.ready, onclick }, text);
const empty = text => h('p', { class: 'empty' }, text);
const sticker = (kind, reward, label, pop) =>
  h('span', { class: `sticker ${kind}${pop ? ' pop' : ''}` }, h('small', null, label), h('span', { class: 'txt' }, reward));

function row(item, sortKey) {
  const done = item.status === 'done', missed = item.status === 'missed';
  const step = data.info.get(item.id);
  const wait = step ? step.wait : 0;
  let state = timing(item);
  if (wait && state === 'now') state = '';

  const button = (status, glyph, label) => h('button', {
    type: 'button', class: 'mark ' + status, title: label, disabled: !Store.ready || wait > 0,
    'data-key': item.id + ':' + status,
    'aria-pressed': String(item.status === status), 'aria-label': `${label}: ${item.title}`,
    onclick: () => mark(item, item.status === status ? '' : status)
  }, glyph);

  let reward = null;
  if (item.reward) {
    const kind = done ? (item.claimed ? 'claimed' : 'open') : missed ? 'lost' : 'locked';
    const pop = kind === 'open' && ui.justDone && ui.justDone.id === item.id && Date.now() - ui.justDone.at < 500;
    reward = sticker(kind, item.reward, done ? (item.claimed ? 'Получено' : 'Ура!') : 'Награда', pop);
  }

  let follow = null;
  if (missed && item.type === 'step') follow = link('Попробовать ещё раз', () => retryStep(item));
  else if (missed) follow = item.moved ? h('span', { class: 'note' }, 'Перенесено') : link('Перенести ' + carryTarget(item).label, () => carry(item));

  const when = deadlineText(item);
  // За эту «ручку» карточку перетаскивают
  const grip = sortKey ? h('button', {
    type: 'button', class: 'grip', disabled: !Store.ready, title: 'Перетащить',
    'data-key': `${sortKey}:${item.id}:grip`, 'aria-label': `Переместить: ${item.title}. Стрелки вверх и вниз`
  }) : null;
  const classes = ['task', sortKey && 'sortable', done && 'is-done', missed && 'is-missed', wait && 'is-waiting', state === 'late' && 'is-late'];
  return h('li', { class: classes.filter(Boolean).join(' '), 'data-id': item.id },
    grip,
    button('done', '✓', 'Сделано'),
    button('missed', '✕', 'Не сделано'),
    h('div', { class: 'what' },
      step ? h('span', { class: 'note' }, ui.view === 'chains' ? `Шаг ${step.pos}` : `${step.chain.title} · шаг ${step.pos} из ${step.total}`) : null,
      h('span', { class: 'name' }, item.title),
      when ? h('span', { class: 'when' }, when) : null,
      state ? h('span', { class: 'flag ' + state }, state === 'late' ? 'Просрочено' : 'Пора делать') : null,
      wait ? h('span', { class: 'note' }, `Сначала шаг ${wait}`) : null,
      reward, follow),
    h('button', { type: 'button', class: 'more', disabled: !Store.ready, 'aria-label': 'Изменить: ' + item.title, title: 'Изменить', onclick: () => openSheet({ item }) }, '⋯'));
}
// sortKey: 'd' + день, 'w' + неделя, 'm' + месяц или 'steps' для шагов цепочки.
// Без sortKey список не переставляется.
function tasks(list, sortKey) {
  const key = list.length > 1 ? sortKey : null;
  const own = key && key !== 'steps';
  const shown = own ? arrange(list, key) : list;
  const ul = h('ul', { class: 'tasks', 'data-sort': key }, shown.map(item => row(item, key)));
  const manual = own && list.some(i => rankOf(i, key) !== null) && list.some(i => i.startTime);
  return [ul, manual ? link('Расставить по времени', () => Store.changeMany(
    list.filter(i => rankOf(i, key) !== null).map(i => [i, { rank: { ...i.rank, [key]: null } }]))) : null];
}
const section = (title, list, cls, sortKey) => list.length ? [h('h2', { class: cls }, title), tasks(list, sortKey)] : null;

/* ===== Экраны ===== */
function progress(list, label) {
  $('progress').hidden = !list.length;
  if (!list.length) return;
  const done = list.filter(i => i.status === 'done').length;
  const missed = list.filter(i => i.status === 'missed').length;
  const left = list.length - done - missed;
  $('bar-done').style.width = done / list.length * 100 + '%';
  $('bar-miss').style.width = missed / list.length * 100 + '%';
  $('progress-text').textContent = `${label}: сделано ${done} из ${list.length}` + (missed ? `, не\u00a0сделано\u00a0${missed}` : '') + (left ? `, осталось\u00a0${left}` : '');
}

function composerText(label, placeholder) {
  $('composer-label').textContent = label;
  $('title').placeholder = placeholder;
}

function setHeading(title, sub, isNow) {
  $('heading').textContent = title;
  $('subheading').textContent = sub;
  $('today').hidden = isNow;
}

function emptyDay() {
  if (!Store.ready) return null;
  if (data.items.length) return empty('На этот день пока ничего нет. Запишите дело выше.');
  return [
    empty('Пример, он не сохранён. Так будет выглядеть ваше дело:'),
    h('ul', { class: 'tasks' }, h('li', { class: 'task example' },
      h('span', { class: 'mark' }, '✓'), h('span', { class: 'mark' }, '✕'),
      h('div', { class: 'what' },
        h('span', { class: 'name' }, 'Сделать зарядку'),
        h('span', { class: 'when' }, 'Сегодня, 09:00 – 09:15'),
        sticker('locked', 'вкусный кофе', 'Награда')),
      h('span'))),
    empty('✓ значит «сделано», ✕ значит «не сделано». Запишите своё первое дело выше.')
  ];
}

function renderDay() {
  const c = ui.cursor, t = today();
  setHeading(cap(fmt(c, { weekday: 'long', day: 'numeric', month: 'long' })),
    c === t ? 'Сегодня' : c === addDays(t, 1) ? 'Завтра' : c === addDays(t, -1) ? 'Вчера' : String(parse(c).getFullYear()),
    c === t);
  composerText('Новое дело', 'Что нужно сделать?');

  const onDay = itemsOn(c);
  const running = data.items.filter(i => isTask(i) && !i.status && i.endDate && startDay(i) && startDay(i) < c && c < i.endDate);
  const week = goals('week', mondayOf(c)), month = goals('month', monthOf(c));
  // «Просрочено» и «Следующие шаги» показываем только на сегодняшней странице.
  const late = c === t ? data.items.filter(i => timing(i) === 'late' && ![...onDay, ...week, ...month].includes(i)).sort((a, b) => endAt(a).localeCompare(endAt(b))) : [];
  const shown = new Set([...onDay, ...running, ...late]);
  const next = c === t ? data.chains.map(x => x.current).filter(s => s && !shown.has(s) && (!s.startDate || s.startDate <= t)) : [];

  progress(onDay, 'За день');
  const others = late.length + running.length + next.length;
  fill($('list'),
    section('Просрочено', late, 'alert'),
    onDay.length ? section('Дела на день', onDay, null, 'd' + c) : others ? empty('Новых дел на этот день нет.') : emptyDay(),
    section('Сейчас в работе', running),
    section('Следующие шаги по цепочкам', next));
  fill($('extra'),
    section('Цели этой недели', week, null, 'w' + mondayOf(c)),
    section('Цели этого месяца', month, null, 'm' + monthOf(c)));
}

function daySection(date, list) {
  const done = list.filter(i => i.status === 'done').length;
  const isToday = date === today();
  return h('section', { class: 'day' + (isToday ? ' is-today' : '') },
    h('div', { class: 'day-head' },
      h('button', { type: 'button', class: 'day-name', onclick: () => go('day', date) }, cap(fmt(date, { weekday: 'short', day: 'numeric', month: 'short' }))),
      isToday ? h('span', { class: 'now' }, 'сегодня') : null,
      h('span', { class: 'count' }, list.length ? `${done} из ${list.length}` : 'пусто'),
      h('button', { type: 'button', class: 'link', onclick: () => go('day', date, true) }, '+ дело')),
    list.length ? tasks(list, 'd' + date) : null);
}

function renderWeek() {
  const start = mondayOf(ui.cursor), end = addDays(start, 6);
  const isNow = start === mondayOf(today());
  const range = monthOf(start) === monthOf(end)
    ? `${parse(start).getDate()}–${fmt(end, { day: 'numeric', month: 'long' })}`
    : `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(end, { day: 'numeric', month: 'short' })}`;
  setHeading(range, isNow ? 'Эта неделя' : String(parse(end).getFullYear()), isNow);
  composerText('Новая цель на неделю', 'Чего хотите добиться за неделю?');

  const weekGoals = goals('week', start);
  const dates = [0, 1, 2, 3, 4, 5, 6].map(n => addDays(start, n));
  const byDay = dates.map(itemsOn);
  progress([...weekGoals, ...new Set(byDay.flat())], 'За неделю');
  fill($('list'), h('h2', null, 'Цели недели'), weekGoals.length ? tasks(weekGoals, 'w' + start) : empty('Целей на эту неделю пока нет.'));
  fill($('extra'), h('h2', null, 'По дням'), dates.map((date, n) => daySection(date, byDay[n])));
}

function renderMonth() {
  const ym = monthOf(ui.cursor), t = today();
  const [y, m] = ym.split('-').map(Number);
  const isNow = ym === monthOf(t);
  setHeading(`${MONTHS[m - 1]} ${y}`, isNow ? 'Этот месяц' : '', isNow);
  composerText('Новая цель на месяц', 'Что главное в этом месяце?');

  const monthGoals = goals('month', ym);
  const others = data.items.filter(i => i.type === 'week' ? monthOf(i.date) === ym : isTask(i) && monthOf(startDay(i)) === ym);
  progress([...monthGoals, ...others], 'За месяц');
  fill($('list'), h('h2', null, 'Цели месяца'), monthGoals.length ? tasks(monthGoals, 'm' + ym) : empty('Целей на этот месяц пока нет.'));

  const cells = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(w => h('span', { class: 'wd' }, w));
  const lead = (parse(ym).getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) cells.push(h('span'));
  const count = new Date(y, m, 0).getDate();
  for (let n = 1; n <= count; n++) {
    const date = `${ym}-${pad(n)}`;
    const list = itemsOn(date);
    const done = list.filter(i => i.status === 'done').length;
    const missed = list.filter(i => i.status === 'missed').length;
    const due = data.items.some(i => i.type !== 'chain' && !i.status && i.endDate === date);
    cells.push(h('button', {
      type: 'button', class: 'cell' + (date === t ? ' is-today' : ''),
      'aria-label': `${fmt(date, { day: 'numeric', month: 'long' })}: ` + (list.length ? `сделано ${done} из ${list.length}` : 'дел нет') + (due ? ', заканчивается срок' : ''),
      onclick: () => go('day', date)
    },
      h('span', { class: 'num' }, String(n)),
      due ? h('span', { class: 'due' }) : null,
      list.length ? h('span', { class: 'ratio' }, `${done}/${list.length}`) : null,
      list.length ? h('span', { class: 'bar' },
        h('i', { class: 'd', style: `width:${done / list.length * 100}%` }),
        h('i', { class: 'm', style: `width:${missed / list.length * 100}%` })) : null));
  }
  fill($('extra'),
    h('h2', null, 'Календарь'),
    h('div', { class: 'cal' }, cells),
    h('p', { class: 'legend' }, h('span', { class: 'due' }), 'в этот день заканчивается срок'));
}

function chainCard({ chain, steps, done, complete }) {
  const kind = complete ? (chain.claimed ? 'claimed' : 'open') : 'locked';
  return h('article', { class: 'chain' },
    h('div', { class: 'chain-head' },
      h('h3', null, chain.title),
      h('span', { class: 'count' }, steps.length ? `${done} из ${steps.length}` : 'нет шагов'),
      h('button', { type: 'button', class: 'more', disabled: !Store.ready, 'aria-label': 'Изменить цепочку: ' + chain.title, title: 'Изменить цепочку', onclick: () => openSheet({ item: chain }) }, '⋯')),
    h('div', { class: 'bar' }, h('i', { class: 'd', style: `width:${steps.length ? done / steps.length * 100 : 0}%` })),
    chain.reward ? sticker(kind, chain.reward, complete ? (chain.claimed ? 'Получено' : 'Ура!') : 'За всю цепочку') : null,
    steps.length ? tasks(steps, 'steps') : null,
    link('+ Добавить шаг', () => openSheet({ chain })));
}

function renderChains() {
  composerText('Новая цепочка', 'Например: подготовиться к экзамену');
  $('progress').hidden = true;
  fill($('list'), data.chains.length ? data.chains.map(chainCard)
    : empty('Цепочка — это дела по порядку: следующий шаг открывается, когда сделан предыдущий.'));
  fill($('extra'));
}

function when(item) {
  if (item.type === 'chain' || item.type === 'step') return '';
  if (item.type === 'month') { const [y, m] = item.date.split('-').map(Number); return `${MONTHS[m - 1].toLowerCase()} ${y}`; }
  const day = fmt(item.date, { day: 'numeric', month: 'long' }).replace(/ /g, '\u00a0');
  return item.type === 'week' ? 'неделя с ' + day : day;
}

const isComplete = item => item.type === 'chain' ? !!(chainOf(item.id) || {}).complete : item.status === 'done';
const isPending = item => item.type === 'chain' ? !isComplete(item) : !item.status;

function prizes(list, kind) {
  const what = { chain: 'цепочку', step: 'шаг', day: 'дело', week: 'цель', month: 'цель' };
  return h('ul', { class: 'tasks' }, list.map(item => h('li', { class: 'prize' },
    h('div', { class: 'what' },
      h('span', { class: 'sticker ' + (kind === 'ready' ? 'open' : kind === 'ahead' ? 'locked' : 'claimed') }, item.reward),
      h('span', { class: 'note' }, [`${kind === 'ahead' ? 'Когда сделаете' : 'За ' + what[item.type]}: ${item.title}`, when(item)].filter(Boolean).join(' · '))),
    kind === 'ready' ? h('button', { type: 'button', class: 'primary', disabled: !Store.ready, onclick: () => claim(item, true) }, 'Забрать') : null,
    kind === 'got' ? link('Вернуть', () => claim(item, false)) : null)));
}

function renderRewards() {
  const byDate = (a, b) => periodStart(a.date).localeCompare(periodStart(b.date));
  const withReward = data.items.filter(i => i.reward).sort(byDate);
  const ready = withReward.filter(i => isComplete(i) && !i.claimed);
  const ahead = withReward.filter(isPending);
  const got = withReward.filter(i => isComplete(i) && i.claimed).reverse();
  $('progress').hidden = true;
  fill($('list'),
    h('h2', null, 'Можно забрать'),
    ready.length ? prizes(ready, 'ready') : empty('Пока нечего забирать. Добавьте дело с наградой и отметьте его галочкой ✓.'),
    ahead.length ? [h('h2', null, 'Впереди'), prizes(ahead, 'ahead')] : null,
    got.length ? [h('h2', null, `Уже получено: ${got.length}`), prizes(got, 'got')] : null);
  fill($('extra'));
}

function renderChips() {
  const recent = [...data.items].sort((a, b) => b.created - a.created).map(i => i.reward).filter(Boolean);
  const options = [...new Set([...recent, 'вкусный кофе', 'сладкое', 'серия сериала', 'час игр', 'прогулка'])].slice(0, 5);
  const key = options.join('\n');
  if ($('chips').dataset.list === key) return;
  $('chips').dataset.list = key;
  fill($('chips'), options.map(text => h('button', { type: 'button', class: 'chip', onclick: () => { $('reward').value = text; } }, text)));
}

function renderStatus() {
  let text;
  if (Store.error) text = Store.error;
  else if (!Store.ready) text = 'Загружаю ваши записи…';
  else if (Store.mode === 'local') text = 'Записи сохраняются только в этом браузере.';
  else if (Store.saving) text = 'Сохраняю…';
  else text = 'Всё сохранено. Ваши записи видны только вам.';
  $('status-text').textContent = text;
  $('retry').hidden = !(Store.error && Store.mode === 'db');
}

const SCREENS = { day: renderDay, week: renderWeek, month: renderMonth, chains: renderChains, rewards: renderRewards };
const TITLES = { chains: 'Цепочки задач', rewards: 'Мои награды' };

function render() {
  // пока карточку тащат, список не перерисовываем
  if (drag) {
    if (drag.active) return;
    drag = null;
  }
  load();
  const view = ui.view;
  const focused = document.activeElement && document.activeElement.dataset.key;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  const waiting = data.items.filter(i => i.reward && isComplete(i) && !i.claimed).length;
  $('badge').textContent = waiting;
  $('badge').hidden = !waiting;

  $('datebar').hidden = !!TITLES[view];
  $('page-title').hidden = !TITLES[view];
  $('page-title').textContent = TITLES[view] || '';
  const chains = view === 'chains';
  $('composer').hidden = view === 'rewards';
  $('steps').hidden = !chains;
  $('terms').hidden = chains;
  $('reward').placeholder = chains ? 'Награда за всю цепочку' : 'Награда за это (по желанию)';
  $('add-btn').textContent = chains ? 'Создать цепочку' : 'Добавить';
  $('add-btn').disabled = !Store.ready;

  SCREENS[view]();
  renderChips();
  renderStatus();
  updateOrder();
  if (focused) {
    const el = document.querySelector(`[data-key="${CSS.escape(focused)}"]`);
    if (el) el.focus({ preventScroll: true });
  }
}

function go(view, date, focus) {
  ui.view = view;
  if (date) ui.cursor = date;
  $('form-error').hidden = true;
  render();
  window.scrollTo(0, 0);
  if (focus) $('title').focus();
}

/* ===== Всплывающее сообщение ===== */
let toastTimer;
function toast(text, label, action) {
  $('toast-text').textContent = text;
  const btn = $('toast-btn');
  btn.hidden = !label;
  btn.textContent = label || '';
  btn.onclick = () => { $('toast').hidden = true; if (action) action(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

/* ===== Окно изменения: { item } правит запись, { chain } добавляет шаг ===== */
let sheet = null;

function showError(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function openSheet(target) {
  sheet = target;
  $('toast').hidden = true; // чтобы сообщение не закрывало кнопки окна
  $('edit-title').placeholder = '';
  const item = target.item;
  const kind = item ? item.type : 'step';
  const names = { day: 'дело', week: 'цель недели', month: 'цель месяца', chain: 'цепочку', step: 'шаг' };
  $('sheet-title').textContent = item ? 'Изменить ' + names[kind] : `Новый шаг: ${target.chain.title}`;
  $('edit-title').value = item ? item.title : '';
  $('edit-reward').value = (item && item.reward) || '';
  $('edit-start-date').value = item ? startDay(item) : '';
  $('edit-start-time').value = (item && item.startTime) || '';
  $('edit-end-date').value = (item && item.endDate) || '';
  $('edit-end-time').value = (item && item.endTime) || '';
  $('edit-terms').hidden = kind === 'chain';
  $('edit-order').hidden = !(item && kind === 'step');
  $('edit-more').hidden = !!item;
  $('edit-delete').hidden = !item;
  $('edit-submit').textContent = item ? 'Сохранить' : 'Добавить шаг';
  showError('edit-error', '');
  updateOrder();
  $('sheet').hidden = false;
  $('edit-title').focus();
}

function closeSheet() {
  $('sheet').hidden = true;
  sheet = null;
}

function saveSheet(addAnother) {
  const title = $('edit-title').value.trim();
  if (!sheet || !Store.ready) return;
  if (!title) return $('edit-title').focus();
  const { item, chain } = sheet;
  const kind = item ? item.type : 'step';
  const fields = { title, reward: $('edit-reward').value.trim() };
  if (kind !== 'chain') {
    const { error, terms } = readTerms('edit-', kind === 'day' ? item.date : '');
    if (error) return showError('edit-error', error);
    if (kind === 'day') {
      // дата начала дела на день это и есть его день
      fields.date = terms.startDate || item.date;
      terms.startDate = '';
    } else if ((kind === 'week' || kind === 'month') && terms.startDate) {
      fields.date = periodOf(kind, terms.startDate);
    }
    Object.assign(fields, terms);
  }
  if (item) Store.change(item, fields);
  else {
    const line = chainOf(chain.id);
    const order = line ? line.steps.reduce((max, s) => Math.max(max, s.order + 1), 0) : 0;
    Store.add({ ...fields, type: 'step', chain: chain.id, order, date: today() });
    if (line && line.chain.claimed) claim(line.chain, false);
  }
  if (addAnother) {
    openSheet({ chain });
    $('edit-title').placeholder = `«${title}» добавлен. Следующий шаг?`;
  } else closeSheet();
}

function updateOrder() {
  if (!sheet || !sheet.item || sheet.item.type !== 'step') return;
  const step = data.info.get(sheet.item.id);
  if (!step) return;
  $('step-pos').textContent = `Шаг ${step.pos} из ${step.total}`;
  $('step-up').disabled = step.pos === 1;
  $('step-down').disabled = step.pos === step.total;
}

function moveStep(direction) {
  const step = data.info.get(sheet.item.id);
  const steps = [...chainOf(step.chain.id).steps];
  const from = step.pos - 1, to = from + direction;
  if (to < 0 || to >= steps.length) return;
  [steps[from], steps[to]] = [steps[to], steps[from]];
  Store.changeMany(steps.map((s, n) => [s, { order: n }]).filter(([s, f]) => s.order !== f.order));
}

/* ===== Перетаскивание карточек ===== */
const ids = list => [...list.children].map(li => li.dataset.id);

// Запоминает порядок, в котором карточки стоят в списке сейчас.
function saveOrder(list) {
  load();
  const key = list.dataset.sort;
  const byId = new Map(data.items.map(i => [i.id, i]));
  const changes = [];
  ids(list).forEach((id, n) => {
    const item = byId.get(id);
    if (!item) return;
    if (key === 'steps') { if (item.order !== n) changes.push([item, { order: n }]); }
    else if (rankOf(item, key) !== n) changes.push([item, { rank: { ...item.rank, [key]: n } }]);
  });
  Store.changeMany(changes);
}

// Соседей переставляем вокруг карточки: сама она не покидает страницу и не «выпадает» из-под пальца.
function place() {
  const { row: card, list, y, grab } = drag;
  const middle = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  const top = y - grab, bottom = top + card.offsetHeight;
  while (card.previousElementSibling && top < middle(card.previousElementSibling)) list.insertBefore(card.previousElementSibling, card.nextSibling);
  while (card.nextElementSibling && bottom > middle(card.nextElementSibling)) list.insertBefore(card.nextElementSibling, card);
  card.style.transform = '';
  card.style.transform = `translateY(${top - card.getBoundingClientRect().top}px)`;
}

// У края экрана страница прокручивается сама.
function autoScroll() {
  if (!drag || !drag.active) return;
  const edge = 60;
  const over = drag.y < edge ? drag.y - edge : drag.y > innerHeight - edge ? drag.y - (innerHeight - edge) : 0;
  if (over) { scrollBy(0, over / 5); place(); }
  requestAnimationFrame(autoScroll);
}

function dropCard(save) {
  const { row: card, list, active, before } = drag;
  drag = null;
  if (!active) return;
  card.classList.remove('dragging');
  card.style.transform = '';
  document.body.classList.remove('is-sorting');
  if (save && ids(list).join() !== before) saveOrder(list);
  render();
}

const main = document.querySelector('main');
main.addEventListener('pointerdown', e => {
  if (drag || !Store.ready || e.button !== 0) return;
  const card = e.target.closest('.task.sortable');
  if (!card) return;
  // пальцем тянем только за ручку, чтобы страница прокручивалась; мышью можно за всю карточку
  if (!e.target.closest('.grip') && (e.pointerType !== 'mouse' || e.target.closest('button'))) return;
  e.preventDefault();
  drag = { row: card, list: card.parentElement, pointer: e.pointerId, start: e.clientY, y: e.clientY, grab: e.clientY - card.getBoundingClientRect().top, active: false };
});
addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pointer) return;
  if (e.pointerType === 'mouse' && !e.buttons) return dropCard(true); // кнопку отпустили вне окна
  drag.y = e.clientY;
  if (!drag.active) {
    if (Math.abs(e.clientY - drag.start) < 5) return;
    drag.active = true;
    drag.before = ids(drag.list).join();
    drag.row.classList.add('dragging');
    document.body.classList.add('is-sorting');
    requestAnimationFrame(autoScroll);
  }
  place();
});
addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pointer) dropCard(true); });
addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointer) dropCard(false); });
addEventListener('blur', () => { if (drag) dropCard(false); }); // переключились в другое окно

// С клавиатуры: выбрать ручку и нажимать стрелки
main.addEventListener('keydown', e => {
  const grip = e.target.closest('.grip');
  if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const card = grip.closest('li'), list = card.parentElement;
  const other = e.key === 'ArrowUp' ? card.previousElementSibling : card.nextElementSibling;
  if (!other) return;
  const key = grip.dataset.key;
  list.insertBefore(other, e.key === 'ArrowUp' ? card.nextSibling : card);
  saveOrder(list);
  const again = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (again) again.focus();
});

/* ===== Форма добавления ===== */
const FIELDS = ['title', 'steps', 'reward', 'start-date', 'start-time', 'end-date', 'end-time'];

function clearComposer() {
  FIELDS.forEach(id => { $(id).value = ''; });
  $('terms').open = false;
  showError('form-error', '');
}

$('add').addEventListener('submit', e => {
  e.preventDefault();
  if (!Store.ready) return;
  const title = $('title').value.trim();
  if (!title) return $('title').focus();
  const reward = $('reward').value.trim();

  if (ui.view === 'chains') {
    const lines = $('steps').value.split('\n').map(s => s.trim()).filter(Boolean);
    const chain = Store.add({ title, reward, type: 'chain', date: today() });
    lines.forEach((text, order) => Store.add({ title: text, reward: '', type: 'step', chain, order, date: today() }));
    clearComposer();
    return;
  }

  const type = ui.view;
  const { error, terms } = readTerms('', type === 'day' ? ui.cursor : '');
  if (error) return showError('form-error', error);
  const date = periodOf(type, terms.startDate || ui.cursor);
  if (type === 'day') terms.startDate = '';
  const elsewhere = date !== periodOf(type, ui.cursor);
  Store.add({ title, reward, type, date, ...terms });
  clearComposer();
  if (elsewhere) toast('Добавлено на другую дату', 'Показать', () => go(type, periodStart(date)));
  $('title').focus();
});

/* ===== Кнопки ===== */
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));

function turnPage(direction) {
  if (ui.view === 'day') ui.cursor = addDays(ui.cursor, direction);
  else if (ui.view === 'week') ui.cursor = addDays(ui.cursor, 7 * direction);
  else {
    const ym = addMonths(monthOf(ui.cursor), direction);
    ui.cursor = ym === monthOf(today()) ? today() : ym + '-01';
  }
  render();
}
$('prev').addEventListener('click', () => turnPage(-1));
$('next').addEventListener('click', () => turnPage(1));
$('today').addEventListener('click', () => { ui.cursor = today(); render(); });
$('retry').addEventListener('click', () => Store.retry());

$('edit-form').addEventListener('submit', e => { e.preventDefault(); saveSheet(false); });
$('edit-more').addEventListener('click', () => saveSheet(true));
$('edit-cancel').addEventListener('click', closeSheet);
$('step-up').addEventListener('click', () => moveStep(-1));
$('step-down').addEventListener('click', () => moveStep(1));
$('edit-delete').addEventListener('click', () => {
  const item = sheet.item;
  closeSheet();
  Store.change(item, { deleted: true });
  toast(item.type === 'chain' ? 'Цепочка удалена' : 'Удалено', 'Вернуть', () => Store.change(item, { deleted: false }));
});
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (drag) dropCard(false);
  else closeSheet();
});

/* ===== Время идёт: новый день и сроки ===== */
let lastToday = today();
function tick() {
  const t = today();
  if (t !== lastToday) {
    if (ui.cursor === lastToday) ui.cursor = t;
    lastToday = t;
  }
  if (Store.ready && !document.hidden) render();
}
document.addEventListener('visibilitychange', tick);
setInterval(tick, 30000);

/* ===== Запуск (вкладка и набранный текст переживают обновление страницы) ===== */
function start(saved) {
  if (saved && saved.view) {
    ui.view = saved.view;
    ui.cursor = saved.cursor || ui.cursor;
    const fields = saved.fields || saved;
    FIELDS.forEach(id => { $(id).value = fields[id] || ''; });
  }
  render();
  Store.init({
    change: render,
    notice: text => showError('notice', text),
    fail: message => toast(message, 'Повторить', Store.retry)
  });
}
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) hot.snapshot(() => ({ view: ui.view, cursor: ui.cursor, fields: Object.fromEntries(FIELDS.map(id => [id, $(id).value])) }));
if (hot && hot.ready) hot.ready(start);
else start((hot && hot.data) || {});
})();
