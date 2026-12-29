// 保存先。小さいデータは localStorage に全件をその場で書き、IndexedDB にも案件ごとに書く。
// 大きいデータは IndexedDB だけに置き、localStorage には更新の印（rev）だけを残す。別のタブは、この印で更新に気付く。
export const FORMAT = 2;
const ROWS = 4000; // この行数までは localStorage にも全件を書く
const CHARS = 1500000; // 同じく文字数
const UNDO_LS = 800000;
const UNDO_DB = 30000000;
const wait = (r) =>
  new Promise((ok, ng) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ng(r.error);
  });
const done = (tx) =>
  new Promise((ok, ng) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => ng(tx.error);
    tx.onabort = () => ng(tx.error || new Error('中断'));
  });
const within = (ms, p) =>
  Promise.race([
    p,
    new Promise((_, ng) => {
      setTimeout(() => ng(new Error('時間切れ')), ms);
    }),
  ]);
/** 文字列の短い識別値（FNV-1a）。改ざんの検知ではなく、取り違えと欠けの検知に使う。 */
export function mark(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${s.length}`;
}
/** 案件に入っている行の数 */
export const rowsOf = (p) =>
  Object.values(p || {}).reduce((s, v) => s + (Array.isArray(v) ? v.length : 0), 0) +
  (Array.isArray(p?.metrics?.queue) ? p.metrics.queue.length : 0);

/** key は localStorage のキー、name は IndexedDB の名前と、消去するキーの接頭辞。onStatus は保存の成否が変わるたびに呼ぶ。 */
export function createStore({ key, name, onStatus = () => {} }) {
  const undoKey = `${key}:undo`;
  const tab = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const texts = new WeakMap(); // 小さい案件の JSON
  const ids = new WeakMap(); // 案件（変更のたびに新しいオブジェクトになる）→ IndexedDB のキー
  const sizes = new Map();
  let count = 0;
  let large = [];
  let known = null; // 最後に読んだか書いた localStorage の内容。違っていれば、別のタブが保存している
  let db = null;
  let noDb = false;
  let rev = 0;
  let epoch = 0;
  let erased = 0; // この番号より前の保存は、全消去の前のもの
  let want = null; // まだ IndexedDB に書いていない最新の状態
  let running = null;
  let timer = 0;
  const status = { ok: true, pending: false, mirrored: false, where: '', savedAt: 0 };
  const tell = (x) => {
    Object.assign(status, x);
    onStatus(status);
  };
  const mine = (k) => k === name || k.startsWith(`${name}:`);
  // 案件の文字列は項目ごとに作ってつなぐ。1項目だけの変更で、変わっていない大きい一覧を作り直さない
  const joined = (o) =>
    `{${Object.entries(o)
      .map(([k, v]) => [k, Array.isArray(v) ? text(v) : JSON.stringify(v)])
      .filter(([, s]) => s !== undefined)
      .map(([k, s]) => `${JSON.stringify(k)}:${s}`)
      .join(',')}}`;
  const text = (o) => {
    const t = texts.get(o);
    if (t !== undefined) return t;
    const hit = large.find((x) => x.o === o);
    if (hit) return hit.s;
    const s = Array.isArray(o) ? JSON.stringify(o) : joined(o);
    if (s.length < 200000) texts.set(o, s);
    else large = [{ o, s }, ...large].slice(0, 3); // 大きい一覧の文字列は、直近の3つだけを覚える
    return s;
  };
  const idOf = (o) => {
    if (!ids.has(o)) {
      count += 1;
      ids.set(o, `${tab}-${count}`);
    }
    return ids.get(o);
  };
  async function open() {
    if (db) return db;
    if (noDb || !globalThis.indexedDB) throw new Error('IndexedDB が使えない');
    const r = globalThis.indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('items');
      r.result.createObjectStore('meta');
    };
    const d = await wait(r);
    // 別のタブが全消去するときに、消去を止めない
    d.onversionchange = () => {
      d.close();
      if (db === d) db = null;
    };
    d.onclose = () => {
      if (db === d) db = null;
    };
    db = d;
    return d;
  }
  const fullText = (state) => {
    const { projects, ...rest } = state;
    return `${JSON.stringify({ ...rest, v: FORMAT, rev }).slice(0, -1)},"projects":[${projects.map(text).join(',')}]}`;
  };
  // 取消しの履歴。いまの状態と同じ案件は番号で指し、違う案件だけを書く
  const undoText = (state, past, future, main) => {
    const pool = [];
    const at = new Map(state.projects.map((p, i) => [p, `c${i}`]));
    let used = 0;
    const pack = (s) => {
      const { projects, ...rest } = s;
      const add = projects.filter((p) => !at.has(p));
      const cost = add.reduce((n, p) => n + text(p).length, JSON.stringify(rest).length);
      if (used + cost > UNDO_LS) return null;
      used += cost;
      for (const p of add) {
        at.set(p, `p${pool.length}`);
        pool.push(text(p));
      }
      return { rest, projects: projects.map((p) => at.get(p)) };
    };
    const take = (l) => {
      const out = [];
      for (const s of l) {
        const x = pack(s);
        if (!x) break;
        out.push(x);
      }
      return out;
    };
    const back = take([...past].reverse()).reverse();
    const ahead = take(future);
    return `${JSON.stringify({ of: mark(main), past: back, future: ahead }).slice(0, -1)},"pool":[${pool.join(',')}]}`;
  };
  const readUndo = (local, parsed) => {
    try {
      const u = JSON.parse(globalThis.localStorage.getItem(undoKey));
      if (!u || u.of !== mark(local)) return { past: [], future: [] };
      const get = (k) => (k[0] === 'c' ? parsed.projects : u.pool)[Number(k.slice(1))];
      const un = (x) => ({ ...x.rest, projects: x.projects.map(get) });
      return { past: u.past.map(un), future: u.future.map(un) };
    } catch {
      return { past: [], future: [] };
    }
  };
  const writeLocal = (state, past, future) => {
    const main = fullText(state);
    const ls = globalThis.localStorage;
    ls.setItem(key, main);
    known = main;
    try {
      if (past.length || future.length) ls.setItem(undoKey, undoText(state, past, future, main));
      else ls.removeItem(undoKey);
    } catch {
      ls.removeItem(undoKey); // 履歴だけを諦める
    }
  };
  async function writeDb(job) {
    const d = await open();
    const tx = d.transaction(['items', 'meta'], 'readwrite');
    const end = done(tx);
    end.catch(() => {});
    const items = tx.objectStore('items');
    const meta = tx.objectStore('meta');
    const [old, keys] = await Promise.all([wait(meta.get('main')), wait(items.getAllKeys())]);
    // 別のタブが後から保存していたら、古い状態で上書きしない
    if (old && old.rev > job.rev) return;
    const have = new Set(keys);
    const live = new Set();
    let extra = 0;
    const put = (s, cap) => {
      const { projects, cases, ...rest } = s;
      const news = [...projects, cases].filter((o) => !live.has(idOf(o))).map((o) => [idOf(o), have.has(idOf(o)) ? null : text(o)]);
      const cost = news.reduce((n, [k, t]) => n + (t === null ? sizes.get(k) || 0 : t.length), 0);
      if (cap && extra + cost > cap) return null;
      if (cap) extra += cost;
      for (const [k, t] of news) {
        live.add(k);
        if (t !== null) {
          items.put(t, k);
          have.add(k);
          sizes.set(k, t.length);
        }
      }
      return { rest, projects: projects.map(idOf), cases: idOf(cases) };
    };
    const take = (l) => {
      const out = [];
      for (const s of l) {
        const x = put(s, UNDO_DB);
        if (!x) break;
        out.push(x);
      }
      return out;
    };
    const now = put(job.state, 0);
    const past = take([...job.past].reverse()).reverse();
    const future = take(job.future);
    for (const k of keys)
      if (!live.has(k)) {
        items.delete(k);
        sizes.delete(k);
      }
    meta.put({ v: FORMAT, rev: job.rev, now, past, future }, 'main');
    await end;
  }
  /** IndexedDB の内容を読む。読み終わるまで1つの処理として扱い、別のタブの書込みと混ざらない。 */
  async function readDb() {
    const d = await open();
    const tx = d.transaction(['items', 'meta'], 'readonly');
    const items = tx.objectStore('items');
    const [meta, keys, values] = await Promise.all([
      wait(tx.objectStore('meta').get('main')),
      wait(items.getAllKeys()),
      wait(items.getAll()),
    ]);
    if (!meta) return null;
    const raw = new Map(keys.map((k, i) => [k, values[i]]));
    const objs = new Map();
    const get = (k) => {
      if (!objs.has(k)) {
        const o = JSON.parse(raw.get(k));
        objs.set(k, o);
        ids.set(o, k);
        sizes.set(k, raw.get(k).length);
      }
      return objs.get(k);
    };
    const un = (x) => ({ ...x.rest, projects: x.projects.map(get), cases: get(x.cases) });
    const list = (l) => {
      try {
        return l.map(un);
      } catch {
        return []; // 履歴だけを諦める
      }
    };
    return { rev: meta.rev, state: un(meta.now), past: list(meta.past), future: list(meta.future) };
  }
  // 知らせが届く前に、別のタブが全消去したか
  const wiped = () => {
    try {
      return known !== null && globalThis.localStorage.getItem(key) === null;
    } catch {
      return false;
    }
  };
  // 全消去と行き違いに書いた内容を消す。その後に別の保存があれば、触らない
  async function unwrite(job) {
    try {
      const tx = (await open()).transaction(['items', 'meta'], 'readwrite');
      const end = done(tx);
      end.catch(() => {});
      const main = await wait(tx.objectStore('meta').get('main'));
      if (main?.rev === job.rev) for (const s of ['items', 'meta']) tx.objectStore(s).clear();
      await end;
    } catch {
      /* 保存先がもうない */
    }
  }
  async function writeJob(job) {
    let where = 'both';
    const old = () => job.epoch < erased || wiped();
    if (old()) {
      if (!want) tell({ pending: false });
      return;
    }
    try {
      await writeDb(job);
      if (old()) {
        await unwrite(job);
        if (!want) tell({ pending: false });
        return;
      }
      if (job.epoch !== epoch) return;
      if (!job.mirrored) {
        where = 'idb';
        // IndexedDB に書き終えてから印を替える。途中で閉じても、前の内容が残る
        try {
          const sign = JSON.stringify({ v: FORMAT, rev: job.rev, store: 'idb' });
          globalThis.localStorage.setItem(key, sign);
          known = sign;
          globalThis.localStorage.removeItem(undoKey);
        } catch {
          /* 印を残せなくても、rev の新しい方を読む */
        }
      }
    } catch {
      if (job.epoch !== epoch || old()) return;
      where = 'local';
      if (!job.mirrored)
        try {
          writeLocal(job.state, job.past, job.future);
        } catch {
          where = '';
        }
    }
    if (!want) tell({ ok: !!where, pending: false, where, savedAt: where ? Date.now() : status.savedAt });
  }
  const flush = () => {
    clearTimeout(timer);
    running ||= (async () => {
      while (want) {
        const job = want;
        want = null;
        await writeJob(job);
      }
      running = null;
    })();
    return running;
  };
  const save = (state, past, future) => {
    rev = Math.max(rev + 1, Date.now());
    const hasDb = !noDb && !!globalThis.indexedDB;
    const small = () =>
      state.projects.reduce((s, p) => s + rowsOf(p), 0) <= ROWS && state.projects.reduce((s, p) => s + text(p).length, 0) <= CHARS;
    let mirrored = false;
    try {
      if (!hasDb || small()) {
        writeLocal(state, past, future);
        mirrored = true;
      }
    } catch {
      /* 容量が足りない。IndexedDB があれば、そちらに書く */
    }
    if (!hasDb) {
      tell({ ok: mirrored, pending: false, mirrored, where: mirrored ? 'local' : '', savedAt: mirrored ? Date.now() : status.savedAt });
      return;
    }
    want = { state, past, future, rev, mirrored, epoch };
    tell({ pending: true, mirrored, ...(mirrored ? { ok: true } : {}) });
    clearTimeout(timer);
    timer = setTimeout(flush, 30);
  };
  const cancel = (all = false) => {
    epoch += 1;
    if (all) erased = epoch;
    want = null;
    clearTimeout(timer);
    tell({ pending: false });
  };
  /** 保存した内容を読む。raw は localStorage にあった元の文字列。何も残っていなければ null を返す。 */
  async function load() {
    let local = null;
    try {
      local = globalThis.localStorage.getItem(key);
      known = local;
    } catch {
      tell({ ok: false });
    }
    let parsed = null;
    try {
      parsed = JSON.parse(local);
    } catch {
      /* 壊れた内容は、raw で返す */
    }
    const pointer = parsed?.store === 'idb';
    const full = !!parsed && !pointer;
    let kept = null;
    try {
      await within(4000, open());
      tell({ ok: true });
      const meta = await wait(db.transaction('meta', 'readonly').objectStore('meta').get('main'));
      if (meta && (!full || (Number.isFinite(parsed.rev) && meta.rev > parsed.rev))) kept = await readDb();
    } catch {
      if (!db) noDb = true;
    }
    if (kept) {
      rev = kept.rev;
      tell({ where: 'idb' });
      return { ...kept, from: 'idb', raw: local && !parsed ? local : null };
    }
    if (full) {
      rev = Number(parsed.rev) || 0;
      tell({ where: 'local', mirrored: true });
      return { state: parsed, ...readUndo(local, parsed), from: parsed.v === FORMAT ? 'local' : 'old', raw: local };
    }
    return local ? { state: null, past: [], future: [], from: pointer ? 'lost' : 'bad', raw: local } : null;
  }
  /** このツールが端末に残したものをすべて消す。消せずに残ったものの名前を返す。 */
  async function wipe() {
    cancel(true);
    await running;
    db?.close();
    db = null;
    const left = [];
    for (const box of ['localStorage', 'sessionStorage'])
      try {
        // 本体は最後に消す。別のタブが消去に気付いたときには、設定も消えている
        for (const k of Object.keys(globalThis[box]).sort((a, b) => (a === key) - (b === key))) if (mine(k)) globalThis[box].removeItem(k);
      } catch {
        /* 使えない保存先には、何も残っていない */
      }
    if (globalThis.indexedDB) {
      const l = await Promise.resolve(globalThis.indexedDB.databases?.()).catch(() => []);
      for (const d of new Set([name, ...(l || []).map((x) => x.name).filter(mine)]))
        try {
          await within(5000, wait(globalThis.indexedDB.deleteDatabase(d)));
        } catch {
          if (!noDb) left.push(d);
        }
    }
    rev = 0;
    known = null;
    tell({ ok: true, pending: false, mirrored: false, where: '', savedAt: 0 });
    return left;
  }
  /** 使っている量（バイト）と、ブラウザが許す量のめやす */
  async function usage() {
    let used = 0;
    try {
      const l = globalThis.localStorage;
      for (const k of Object.keys(l)) if (mine(k)) used += (k.length + l.getItem(k).length) * 2;
    } catch {
      /* 使えない保存先は数えない */
    }
    try {
      const s = (await open()).transaction('items', 'readonly').objectStore('items');
      const keys = await wait(s.getAllKeys());
      // 自分で書いたか読んだ案件は、長さを覚えている。文字は1字2バイトで数える
      const len = await Promise.all(keys.map(async (k) => sizes.get(k) ?? (await wait(s.get(k))).length));
      keys.forEach((k, x) => sizes.set(k, len[x]));
      used += len.reduce((n, x) => n + x * 2, 0);
    } catch {
      /* 使えない保存先は数えない */
    }
    const e = await Promise.resolve(globalThis.navigator?.storage?.estimate?.()).catch(() => null);
    return { used, quota: noDb ? 10485760 : e?.quota || null, where: status.where };
  }
  /** 別のタブの保存を、通知に頼らずに確かめる。変わっていなければ undefined、変わっていれば新しい内容（消えていれば null）を返す。 */
  const peek = () => {
    try {
      const x = globalThis.localStorage.getItem(key);
      if (x === known) return undefined;
      known = x;
      return x;
    } catch {
      return undefined;
    }
  };
  /** 通知で届いた内容を、読んだことにする */
  const heard = (x) => {
    known = x;
  };
  const size = () => known?.length || 0;
  const see = (r) => {
    rev = Math.max(rev, r || 0);
  };
  return { size, peek, heard, save, load, flush, wipe, cancel, usage, readDb, status, rev: () => rev, see };
}
