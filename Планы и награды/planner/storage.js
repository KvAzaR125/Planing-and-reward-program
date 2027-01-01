/* storage.js: где хранятся записи.

   В приложении на claude.ai записи лежат в личном хранилище аккаунта
   (один документ на месяц). Если открыть файлы на своём компьютере,
   они сохраняются в памяти браузера (localStorage).

   Одна запись:
   { title, reward, type, date, status, claimed, moved, deleted, created,
     startDate, startTime, endDate, endTime, chain, order, rank }

   rank:   место в списке после ручной перестановки, например { 'd2027-01-01': 0 }

   type:   'day' дело на день, 'week' цель недели, 'month' цель месяца,
           'chain' цепочка, 'step' шаг цепочки
   status: '' ещё не отмечено, 'done' сделано, 'missed' не сделано */
const Store = (() => {
  'use strict';

  const LOCAL_KEY = 'plans-and-rewards.v1';
  const remote = new Map();   // что уже в хранилище: документ -> записи
  const queued = new Map();   // изменения, ждущие отправки
  const sending = new Map();  // изменения, которые отправляются сейчас
  const existing = new Set(); // какие документы уже созданы
  let local = {};
  let collection = null;
  let mode = 'loading';
  let ready = false;
  let error = '';
  let on = { change() {}, notice() {}, fail() {} };

  const merge = (target, patches) => {
    for (const id in patches) target[id] = { ...target[id], ...patches[id] };
    return target;
  };
  const docOf = date => 'm-' + date.slice(0, 7);
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* Все записи, кроме удалённых. Поле doc помнит, в каком документе лежит запись. */
  function items() {
    const map = {};
    const take = (doc, group) => {
      for (const id in group) map[id] = { ...map[id], ...group[id], id, doc };
    };
    if (mode === 'local') take(null, local);
    else {
      for (const [doc, group] of remote) take(doc, group);
      for (const pending of [sending, queued]) for (const [doc, group] of pending) take(doc, group);
    }
    return Object.values(map).filter(i => !i.deleted && i.title && i.date);
  }

  function put(id, doc, fields) {
    if (mode === 'local') merge(local, { [id]: fields });
    else queued.set(doc, merge({ ...queued.get(doc) }, { [id]: fields }));
  }

  function commit() {
    if (mode === 'local') {
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(local)); error = ''; }
      catch { error = 'Браузер не даёт сохранить записи.'; }
    } else [...queued.keys()].forEach(flush);
    on.change();
  }

  function write(id, doc, fields) {
    if (!ready) return;
    put(id, doc, fields);
    commit();
  }

  function add(fields) {
    const id = newId();
    write(id, docOf(fields.date), { created: Date.now(), status: '', claimed: false, ...fields });
    return id;
  }

  function change(item, fields) {
    write(item.id, item.doc || docOf(item.date), fields);
  }

  // Сразу несколько записей, например после перестановки: [[запись, поля], ...]
  function changeMany(changes) {
    if (!ready || !changes.length) return;
    changes.forEach(([item, fields]) => put(item.id, item.doc || docOf(item.date), fields));
    commit();
  }

  /* В каждый документ пишем по очереди; новые изменения ждут в queued. */
  async function flush(doc) {
    if (sending.has(doc) || !queued.has(doc)) return;
    const batch = queued.get(doc);
    queued.delete(doc);
    sending.set(doc, batch);
    let failure = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const ref = collection.doc(doc);
        let exists = existing.has(doc);
        if (!exists) {
          const snap = await ref.get();
          if (!snap.exists && snap.metadata && snap.metadata.fromCache) throw { code: 'unavailable' };
          exists = snap.exists;
        }
        if (exists) await ref.update({ items: batch });
        else await ref.set({ items: batch });
        existing.add(doc);
        failure = null;
        break;
      } catch (e) {
        failure = e;
        if (e && e.code !== 'unavailable') break;
        await new Promise(resolve => setTimeout(resolve, 800 + Math.random() * 800));
      }
    }
    sending.delete(doc);
    if (!failure) {
      remote.set(doc, merge({ ...remote.get(doc) }, batch));
      error = '';
      flush(doc);
    } else {
      queued.set(doc, merge({ ...batch }, queued.get(doc)));
      error = failure.code === 'quota_exceeded' ? 'Место для записей закончилось.' : 'Не получилось сохранить.';
      on.fail(error);
    }
    on.change();
  }

  function retry() {
    error = '';
    [...queued.keys()].forEach(flush);
    on.change();
  }

  function useLocal() {
    mode = 'local';
    try { local = JSON.parse(localStorage.getItem(LOCAL_KEY)) || {}; } catch { local = {}; }
    ready = true;
    on.change();
  }

  async function init(handlers) {
    on = handlers;
    if (!window.claude || !window.claude.use) return useLocal();
    const slow = setTimeout(() => on.notice('Записи долго не загружаются. Проверьте интернет: они появятся, когда будет связь.'), 10000);
    const settled = () => { clearTimeout(slow); on.notice(''); };
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      const uid = db && user ? await user.id() : null;
      if (!uid) { settled(); return useLocal(); }
      mode = 'db';
      collection = db.collection('data/users/' + uid);
      collection.onSnapshot(snap => {
        remote.clear();
        existing.clear();
        snap.docs.forEach(d => { remote.set(d.id, d.data().items || {}); existing.add(d.id); });
        if (!snap.metadata.fromCache) { ready = true; settled(); }
        on.change();
      }, () => {
        clearTimeout(slow);
        ready = false;
        on.notice('Связь с вашими записями потеряна. Обновите страницу.');
        on.change();
      });
    } catch {
      clearTimeout(slow);
      on.notice('Не удалось открыть ваши записи. Обновите страницу.');
    }
  }

  return {
    init, items, add, change, changeMany, retry,
    get ready() { return ready; },
    get mode() { return mode; },
    get error() { return error; },
    get saving() { return sending.size + queued.size > 0; }
  };
})();
