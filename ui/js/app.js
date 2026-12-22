/* ═══════════════════════════════════════════════════════════
   SerotoninMP3 — логика приложения
   ═══════════════════════════════════════════════════════════ */

// ───────────────────────── состояние ─────────────────────────
const ACCENTS = [
  { id: 'ice', name: 'Голубое стекло', c1: '120,205,255', c2: '60,130,255' },
  { id: 'teal', name: 'Бирюзовое стекло', c1: '80,238,216', c2: '20,150,175' },
  { id: 'violet', name: 'Фиолетовое стекло', c1: '176,146,255', c2: '112,72,232' },
  { id: 'water', name: 'Прозрачное', c1: '236,246,255', c2: '164,198,226' },
  { id: 'pink', name: 'Розовое стекло', c1: '255,128,196', c2: '214,62,152' },
  { id: 'red', name: 'Красное стекло', c1: '255,96,96', c2: '204,40,64' },
  { id: 'green', name: 'Зелёное стекло', c1: '112,242,152', c2: '40,170,104' },
  { id: 'yellow', name: 'Жёлтое стекло', c1: '255,216,92', c2: '232,164,30' },
];

const HOTKEY_ACTIONS = [
  ['playpause', 'Играть / пауза'], ['next', 'Следующий трек'], ['prev', 'Предыдущий трек'],
  ['volUp', 'Громче'], ['volDown', 'Тише'], ['mute', 'Выключить звук'],
  ['shuffle', 'Перемешать'], ['repeat', 'Режим повтора'], ['seekFwd', 'Перемотка +10 с'],
  ['seekBack', 'Перемотка −10 с'], ['like', 'В избранное / убрать'], ['toggleWindow', 'Показать / скрыть окно'],
];

function defaultLib() { return { v: 1, library: {}, folders: [], playlists: [], favTracks: [], favLists: [] }; }
function defaultPrefs() {
  return {
    v: 2,
    settings: {
      accent: 'ice', crossfade: 0, gap: 1, normalize: false, speed: 1, eqCustom: {}, autoNext: true, closeToTray: false, viz: true, fx: 'full', showQueue: true,
      volume: 0.8, shuffle: false, repeat: 'off', eqPreset: 'Плоский', eqGains: new Array(10).fill(0), eqPre: 0, hotkeys: {},
    },
    stats: { total: 0, days: {}, plays: {}, artists: {}, ctx: {} },
    loud: {},
    last: { path: null, pos: 0, ctx: 'all' },
  };
}

let L = defaultLib();       // библиотека, папки, плейлисты, избранное
let P = defaultPrefs();     // настройки, статистика, последний трек
let favSet = new Set();
let favListSet = new Set();

const ROW = 76;
const U = {                 // состояние интерфейса
  view: 'all', search: '', sort: { key: null, dir: 1 }, selected: new Set(), lastClicked: null,
  list: [], vlist: null, heroCanvas: null, heroKey: '', sleepEnd: 0, sleepMode: null, sleepTimer: 0,
  smart: 'new', dupGroups: [], covers: new Map(), thumbs: new Map(), thumbQ: [], thumbPending: new Set(), thumbBusy: 0, mini: false, capturing: null, syncing: new Set(),
};

const engine = new Engine();

const Q = {                 // логика очереди
  ctxList: [], order: [], idx: -1, upNext: [], hist: [], current: null, listenAcc: 0, counted: false, playing: false, pendingPos: 0, loading: false, gapTok: 0, ctxId: null, ctxActive: false,
};

const saveLib = debounce(() => { invoke('save_blob', { name: 'library', data: JSON.stringify(L) }).catch(() => { }); }, 700);
const savePrefs = debounce(() => { invoke('save_blob', { name: 'prefs', data: JSON.stringify(P) }).catch(() => { }); }, 1200);
function rebuildFav() { favSet = new Set(L.favTracks); favListSet = new Set(L.favLists); }

// ───────────────────────── утилиты данных ─────────────────────────
const track = (p) => L.library[p];
const folderById = (id) => L.folders.find((f) => f.id === id);
const playlistById = (id) => L.playlists.find((p) => p.id === id);
const sumDur = (paths) => paths.reduce((s, p) => s + ((L.library[p] && L.library[p].duration) || 0), 0);

function viewTracks(view) {
  if (view === 'all') return Object.keys(L.library);
  if (view === 'fav') return L.favTracks.filter((p) => L.library[p]);
  if (view.startsWith('folder:')) { const f = folderById(view.slice(7)); return f ? f.tracks.filter((p) => L.library[p]) : []; }
  if (view.startsWith('pl:')) { const pl = playlistById(view.slice(3)); return pl ? pl.tracks.filter((p) => L.library[p]) : []; }
  if (view === 'smart') return smartTracks();
  return [];
}

function viewMeta(view) {
  if (view === 'all') return { title: 'Все треки', hero: 'Медиатека', eyebrow: 'Личное пространство', badge: 'Моя музыка', sub: 'Вся музыка на этом компьютере — в одном месте.' };
  if (view === 'fav') return { title: 'Избранное', hero: 'Избранное', eyebrow: 'Личное пространство', badge: 'Любимое', sub: 'Треки и плейлисты, к которым хочется возвращаться.' };
  if (view === 'smart') { const k = SMART[U.smart]; return { title: 'Умные списки', hero: k.name, eyebrow: 'Личное пространство', badge: 'Умный список', sub: k.sub }; }
  if (view === 'dups') return { title: 'Дубликаты', eyebrow: 'Личное пространство' };
  if (view === 'stats') return { title: 'Статистика', eyebrow: 'Личное пространство' };
  if (view === 'settings') return { title: 'Настройки', eyebrow: 'Личное пространство' };
  if (view.startsWith('folder:')) { const f = folderById(view.slice(7)); return { title: f ? f.name : 'Папка', hero: f ? f.name : 'Папка', eyebrow: 'Подключённая папка', badge: 'Папка', sub: f ? f.path : '' }; }
  if (view.startsWith('pl:')) { const p = playlistById(view.slice(3)); return { title: p ? p.name : 'Плейлист', hero: p ? p.name : 'Плейлист', eyebrow: 'Плейлист', badge: 'Плейлист', sub: 'Собранный вручную набор треков.' }; }
  return { title: '' };
}

function toast(text, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  const box = $('#toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, ms);
}

// ───────────────────────── библиотека ─────────────────────────
function addTracksToLibrary(infos, src) {
  let added = 0;
  for (const t of infos) {
    if (!L.library[t.path]) added++;
    L.library[t.path] = { path: t.path, title: t.title, artist: t.artist, album: t.album, duration: t.duration, size: t.size, src: (L.library[t.path] && L.library[t.path].src) || src || 'file', added: (L.library[t.path] && L.library[t.path].added) || Date.now() };
  }
  return added;
}

async function addFilesFlow() {
  const files = await invoke('pick_files');
  if (!files || !files.length) return;
  await importPaths(files);
}

async function importPaths(paths) {
  toast('Читаю файлы…');
  const infos = await invoke('scan_paths', { paths });
  if (!infos.length) { toast('Аудиофайлов не найдено'); return; }
  const added = addTracksToLibrary(infos, 'file');
  afterLibraryChange();
  toast(added ? `Добавлено: ${nTracks(added)}` : 'Эти треки уже в библиотеке');
}

async function importFolderOnce(path) {
  path = path || await invoke('pick_folder');
  if (!path) return;
  toast('Читаю папку…');
  const infos = await invoke('scan_paths', { paths: [path] });
  if (!infos.length) { toast('В папке нет аудиофайлов'); return; }
  addTracksToLibrary(infos, 'file');
  const name = baseName(path) || 'Импорт';
  const pl = { id: uid(), name, tracks: infos.map((t) => t.path) };
  L.playlists.push(pl);
  afterLibraryChange();
  go('pl:' + pl.id);
  toast(`Плейлист «${name}»: ${nTracks(infos.length)}`);
}

async function connectFolder(path) {
  path = path || await invoke('pick_folder');
  if (!path) return;
  if (L.folders.some((f) => f.path.toLowerCase() === path.toLowerCase())) { toast('Эта папка уже подключена'); return; }
  const f = { id: uid(), name: baseName(path) || path, path, tracks: [], missing: false, synced: 0 };
  L.folders.push(f);
  go('folder:' + f.id);
  toast('Подключаю папку…');
  await syncFolder(f, true);
  invoke('watch_folder', { path: f.path }).catch(() => { });
}

async function syncFolder(f, first) {
  if (U.syncing.has(f.id)) return;
  U.syncing.add(f.id);
  try {
    const exists = await invoke('path_exists', { path: f.path });
    if (!exists) { f.missing = true; renderSidebar(); return; }
    f.missing = false;
    const found = await invoke('scan_paths', { paths: [f.path] });
    const newSet = new Set(found.map((t) => t.path));
    const old = new Set(f.tracks);
    let added = 0, removed = 0;
    for (const t of found) {
      if (!old.has(t.path)) added++;
      const prev = L.library[t.path];
      L.library[t.path] = { path: t.path, title: t.title, artist: t.artist, album: t.album, duration: t.duration || (prev && prev.duration) || 0, size: t.size, src: f.id, added: (prev && prev.added) || Date.now() };
    }
    const gone = [];
    for (const p of old) if (!newSet.has(p)) { removed++; gone.push(p); }
    if (gone.length) purgeTracks(gone, true);
    f.tracks = found.map((t) => t.path);
    f.synced = Date.now();
    afterLibraryChange(true);
    if (first) toast(`Папка «${f.name}»: ${nTracks(found.length)}`);
    else if (added || removed) toast(`Папка «${f.name}»: ${added ? '+' + added : ''}${added && removed ? ' / ' : ''}${removed ? '−' + removed : ''}`);
  } catch (e) {
    toast('Не удалось прочитать папку');
  } finally { U.syncing.delete(f.id); }
}

/** Убирает треки из библиотеки, плейлистов, избранного и очереди (файлы на диске не трогает) */
function purgeTracks(paths, silent) {
  const set = new Set(paths);
  for (const p of paths) delete L.library[p];
  L.playlists.forEach((pl) => { pl.tracks = pl.tracks.filter((p) => !set.has(p)); });
  L.folders.forEach((f) => { f.tracks = f.tracks.filter((p) => !set.has(p)); });
  L.favTracks = L.favTracks.filter((p) => !set.has(p));
  Q.upNext = Q.upNext.filter((p) => !set.has(p));
  Q.ctxList = Q.ctxList.filter((p) => !set.has(p));
  const curPath = Q.current;
  Q.order = Q.order.filter((p) => !set.has(p) || p === curPath);
  if (Q.current) Q.idx = Q.order.indexOf(Q.current);
  U.selected.forEach((p) => { if (set.has(p)) U.selected.delete(p); });
  if (!silent) afterLibraryChange();
}

function afterLibraryChange(keepScroll) {
  rebuildFav();
  saveLib();
  renderSidebar();
  if (!isPageView(U.view)) refreshList(keepScroll);
  else if (U.view === 'stats' || U.view === 'dups') renderView();
  renderQueue();
}

async function removeFolder(f) {
  const ok = await modal({ title: 'Отключить папку?', text: `Папка «${f.name}» исчезнет из плеера. Файлы на диске останутся нетронутыми.`, ok: 'Отключить', danger: true });
  if (!ok) return;
  invoke('unwatch_folder', { path: f.path }).catch(() => { });
  const paths = f.tracks.slice();
  L.folders = L.folders.filter((x) => x.id !== f.id);
  L.favLists = L.favLists.filter((id) => id !== f.id);
  purgeTracks(paths, true);
  if (U.view === 'folder:' + f.id) go('all'); else afterLibraryChange();
}

async function deletePlaylist(pl) {
  const ok = await modal({ title: 'Удалить плейлист?', text: `Плейлист «${pl.name}» будет удалён. Сами треки останутся в библиотеке.`, ok: 'Удалить', danger: true });
  if (!ok) return;
  L.playlists = L.playlists.filter((p) => p.id !== pl.id);
  L.favLists = L.favLists.filter((id) => id !== pl.id);
  if (U.view === 'pl:' + pl.id) go('all'); else afterLibraryChange();
}

async function newPlaylist(initial) {
  const name = await modal({ title: 'Новый плейлист', input: '', placeholder: 'Название', ok: 'Создать' });
  if (!name || !String(name).trim()) return null;
  const pl = { id: uid(), name: String(name).trim(), tracks: initial ? initial.slice() : [] };
  L.playlists.push(pl);
  afterLibraryChange();
  toast(`Плейлист «${pl.name}» создан`);
  return pl;
}

async function renamePlaylist(pl) {
  const name = await modal({ title: 'Переименовать', input: pl.name, ok: 'Сохранить' });
  if (!name || !String(name).trim()) return;
  pl.name = String(name).trim();
  afterLibraryChange();
  if (U.view === 'pl:' + pl.id) renderView();
}

function addToPlaylist(pl, paths) {
  const have = new Set(pl.tracks);
  let n = 0;
  for (const p of paths) if (!have.has(p)) { pl.tracks.push(p); n++; }
  afterLibraryChange(true);
  toast(n ? `В «${pl.name}»: +${n}` : 'Уже в плейлисте');
}

async function deleteFromDisk(paths) {
  const n = paths.length;
  const ok = await modal({ title: 'Удалить с диска?', text: n === 1 ? `Файл «${(track(paths[0]) || {}).title || baseName(paths[0])}» будет перемещён в Корзину и исчезнет из папки.` : `${nTracks(n)} будут перемещены в Корзину и исчезнут из папок.`, ok: 'В Корзину', danger: true });
  if (!ok) return;
  const failed = await invoke('trash_files', { paths });
  const done = paths.filter((p) => !failed.includes(p));
  purgeTracks(done);
  toast(failed.length ? `Не удалось удалить: ${failed.length}` : `Удалено в Корзину: ${done.length}`);
}

function toggleFav(path) {
  if (favSet.has(path)) L.favTracks = L.favTracks.filter((p) => p !== path); else L.favTracks.push(path);
  rebuildFav(); saveLib();
  if (U.view === 'fav') refreshList(true); else patchHearts();
  updatePlayerHeart();
}
function toggleFavList(id) {
  if (favListSet.has(id)) L.favLists = L.favLists.filter((x) => x !== id); else L.favLists.push(id);
  rebuildFav(); saveLib();
  if (U.view === 'fav' || U.view === 'folder:' + id || U.view === 'pl:' + id) renderView();
}

// ───────────────────────── плеер: очередь и переходы ─────────────────────────
function startPlayback(list, startPath, opts = {}) {
  Q.ctxId = opts.noCtx ? null : ctxIdOf(U.view);
  Q.ctxList = list.slice();
  if (P.settings.shuffle) {
    const rest = shuffled(list.filter((p) => p !== startPath));
    Q.order = [startPath, ...rest];
  } else Q.order = list.slice();
  Q.idx = Q.order.indexOf(startPath);
  return playPath(startPath, opts);
}

async function playPath(path, opts = {}) {
  Q.gapTok++;
  if (!track(path)) { toast('Трек не найден в библиотеке'); return false; }
  Q.current = path;
  { const rec = P.stats.plays[path] || (P.stats.plays[path] = { c: 0, s: 0 }); rec.t = Date.now(); }
  refreshCtxActive();
  Q.listenAcc = 0; Q.counted = false; Q.pendingPos = 0;
  if (Q.hist[Q.hist.length - 1] !== path) { Q.hist.push(path); if (Q.hist.length > 300) Q.hist.shift(); }
  setPlayingUi(true, true);
  updatePlayerUi();
  loadCover(path).then(() => { if (Q.current === path) updatePlayerUi(); });
  const ok = await engine.playTrack(path, { fade: opts.fade, fadeIn: opts.fadeIn, position: opts.position || 0 });
  if (ok) Q.errStreak = 0;
  updateAnalyserLink();
  syncMediaSession();
  return ok;
}

function nextPath(consume) {
  if (Q.upNext.length) return consume ? Q.upNext.shift() : Q.upNext[0];
  if (P.settings.repeat === 'one' && Q.current) return Q.current;
  if (!Q.order.length) return null;
  if (Q.idx + 1 < Q.order.length) { const p = Q.order[Q.idx + 1]; if (consume) Q.idx++; return p; }
  if (P.settings.repeat === 'all') {
    if (!consume) return Q.order[0] || null;
    if (P.settings.shuffle) {
      const last = Q.current;
      const fresh = shuffled(Q.ctxList.filter((p) => L.library[p]));
      if (fresh.length > 1 && fresh[0] === last) fresh.push(fresh.shift());
      Q.order = fresh;
    }
    Q.idx = 0;
    return Q.order[0] || null;
  }
  return null;
}

/** mode: 'ended' — трек доиграл сам (пауза тишины), 'xfade' — перекрытие, иначе ручной переход */
async function advance(auto, mode) {
  const tk = ++Q.gapTok;
  if (auto) {
    if (!P.settings.autoNext && P.settings.repeat !== 'one') { stopAtEnd(); return; }
    const hasNext = Q.upNext.length || P.settings.repeat !== 'off' || Q.idx + 1 < Q.order.length;
    if (!hasNext) { stopAtEnd(); return; }
    if (mode === 'ended' && P.settings.gap > 0) {
      await new Promise((r) => setTimeout(r, P.settings.gap * 1000));
      if (tk !== Q.gapTok) return;   // пользователь вмешался во время паузы
    }
  }
  const p = nextPath(true);
  if (!p) { stopAtEnd(); return; }
  let opts = { fade: 0.18 };
  if (auto && mode === 'xfade') opts = { fade: Math.min(P.settings.crossfade, 12) };
  else if (auto) opts = { fade: 0, fadeIn: P.settings.gap > 0 ? 0.7 : 0 };
  await playPath(p, opts);
  renderQueue();
  markCurrentRow();
}

function stopAtEnd() {
  engine.pause(); setPlayingUi(false);
  engine.seek(0);
  updateSeekUi(0);
}

async function prevTrack() {
  if (!Q.current) return;
  if (engine.position > 3 || Q.hist.length < 2) { engine.seek(0); return; }
  Q.hist.pop();
  const prev = Q.hist.pop();
  if (!prev || !track(prev)) { engine.seek(0); return; }
  const at = Q.order.indexOf(prev);
  if (at >= 0) Q.idx = at;
  await playPath(prev, { fade: 0.18 });
  renderQueue(); markCurrentRow();
}

async function togglePlay() {
  Q.gapTok++;
  if (!Q.current) {
    const list = U.list.length ? U.list : Object.keys(L.library);
    if (!list.length) { toast('Сначала добавьте музыку'); return; }
    startPlayback(list, list[0]);
    return;
  }
  if (engine.playing) { engine.pause(); setPlayingUi(false); savePosition(); return; }
  engine.init();
  const d = engine.deck;
  if (!d.path || d.path !== Q.current || !d.ready) {
    await playPath(Q.current, { position: Q.pendingPos || 0, fade: 0 });
  } else {
    const ok = await engine.resume();
    if (ok) setPlayingUi(true);
    updateAnalyserLink();
  }
}

function setShuffle(v) {
  P.settings.shuffle = v;
  if (Q.current && Q.ctxList.length) {
    if (v) Q.order = [Q.current, ...shuffled(Q.ctxList.filter((p) => p !== Q.current && L.library[p]))], Q.idx = 0;
    else { Q.order = Q.ctxList.filter((p) => L.library[p] || p === Q.current); Q.idx = Q.order.indexOf(Q.current); }
  }
  updateModeButtons(); renderQueue(); savePrefs();
  toast(v ? 'Случайный порядок включён' : 'Порядок по списку');
}
function cycleRepeat() {
  const m = { off: 'all', all: 'one', one: 'off' };
  P.settings.repeat = m[P.settings.repeat] || 'off';
  updateModeButtons(); savePrefs();
  toast({ off: 'Повтор выключен', all: 'Повтор всего списка', one: 'Повтор одного трека' }[P.settings.repeat]);
}

function setVolume(v, silent) {
  P.settings.volume = clamp(v, 0, 1);
  engine.setVolume(P.settings.volume);
  if (P.settings.volume > 0 && engine.muted) { engine.setMuted(false); }
  updateVolumeUi(); savePrefs();
}
function toggleMute() { engine.setMuted(!engine.muted); updateVolumeUi(); }

// статистика прослушивания
function onEngineTick(dt) {
  const s = P.stats;
  s.total += dt;
  const day = todayKey();
  s.days[day] = (s.days[day] || 0) + dt;
  if (Q.ctxActive && Q.ctxId) {
    if (!s.ctx) s.ctx = {};
    s.ctx[Q.ctxId] = (s.ctx[Q.ctxId] || 0) + dt;
    const ce = $('#ctxListened');
    if (ce) { const tt = fmtLong(s.ctx[Q.ctxId]); if (ce.textContent !== tt) ce.textContent = tt; }
  }
  const tr = track(Q.current);
  if (tr) {
    const rec = s.plays[Q.current] || (s.plays[Q.current] = { c: 0, s: 0 });
    rec.s += dt;
    if (tr.artist) s.artists[tr.artist] = (s.artists[tr.artist] || 0) + dt;
    Q.listenAcc += dt;
    if (!Q.counted && Q.listenAcc >= Math.min(30, (tr.duration || 60) * 0.5)) { Q.counted = true; rec.c += 1; }
  }
  const el = $('#totalListened');
  if (el) { const t = fmtLong(s.total); if (el.textContent !== t) el.textContent = t; }
  if ((s.__n = (s.__n || 0) + 1) % 40 === 0) { savePosition(); }
  if (U.view === 'stats' && (s.__n % 20 === 0)) renderStatsLive();
}

function savePosition() {
  P.last.path = Q.current; P.last.pos = engine.position; P.last.ctx = U.view;
  savePrefs();
}

// ───────────────────────── обложки ─────────────────────────
async function loadCover(path) {
  if (U.covers.has(path)) return U.covers.get(path);
  U.covers.set(path, null);
  try {
    const url = await invoke('get_cover', { path });
    if (!url) return null;
    const small = await downscale(url, 360);
    const tint = await avgColor(small);
    const rec = { url: small, tint };
    U.covers.set(path, rec);
    if (U.covers.size > 60) U.covers.delete(U.covers.keys().next().value);
    return rec;
  } catch (e) { return null; }
}
function downscale(url, size) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, size / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      try { res(c.toDataURL('image/jpeg', 0.82)); } catch (e) { res(url); }
    };
    img.onerror = () => res(url);
    img.src = url;
  });
}
function avgColor(url) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data;
      let r = 0, gg = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const lum = d[i] + d[i + 1] + d[i + 2]; if (lum > 90 && lum < 690) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; } }
      if (!n) return res(null);
      res([Math.round(r / n), Math.round(gg / n), Math.round(b / n)]);
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}
// ── миниатюры для списков: ленивая загрузка с ограничением параллелизма ──
function requestThumb(p) {
  if (!p || U.thumbs.has(p) || U.thumbPending.has(p)) return;
  U.thumbPending.add(p); U.thumbQ.push(p); pumpThumbs();
}
function pumpThumbs() {
  while (U.thumbBusy < 3 && U.thumbQ.length) {
    const p = U.thumbQ.shift();
    U.thumbBusy++;
    invoke('get_cover', { path: p })
      .then((url) => (url ? downscale(url, 120) : null))
      .catch(() => null)
      .then((res) => {
        U.thumbs.set(p, res || false);
        U.thumbPending.delete(p); U.thumbBusy--;
        if (U.thumbs.size > 900) U.thumbs.delete(U.thumbs.keys().next().value);
        if (res) applyThumb(p, res);
        pumpThumbs();
      });
  }
}
function applyThumb(p, url) {
  $$('[data-tp]').forEach((el) => {
    if (el.dataset.tp === p) { el.classList.remove('gem-art', 'art-pend'); el.style.backgroundImage = `url(${url})`; }
  });
}
function thumbAttrs(path) {
  const u = U.thumbs.get(path);
  if (u) return { cls: '', style: `background-image:url(${u})` };
  return { cls: u === false ? 'gem-art' : 'art-pend', style: '' };
}
function artStyle(path) {
  const tr = track(path);
  return `--h:${hueOf((tr && (tr.album || tr.artist || tr.title)) || path)}`;
}

// ───────────────────────── отрисовка: боковая панель ─────────────────────────
function navCard(o) {
  const first = o.first;
  if (first && !o.avatar) requestThumb(first);
  const th = o.avatar ? { cls: '', style: `background-image:url(${o.avatar})` } : first ? thumbAttrs(first) : { cls: 'gem-art', style: '' };
  return `<button class="nav-card${o.active ? ' active' : ''}${o.missing ? ' missing' : ''}" data-view="${o.view}" data-ctx="${o.kind}" data-id="${o.id}">
    <span class="tile ${th.cls}" ${first && !o.avatar ? `data-tp="${esc(first)}"` : ''} style="${th.style}"></span>
    <span class="ni-body"><span class="ni-name">${esc(o.name)}</span><span class="ni-sub">${o.sub}</span></span><span class="count">${o.count}</span></button>`;
}

function renderSidebar() {
  $$('[data-view]').forEach((b) => { if (!b.dataset.ctx) b.classList.toggle('active', b.dataset.view === U.view); });
  const lib = $('.rail-btn[data-rail="lib"]');
  if (lib) lib.classList.toggle('active', !['fav', 'stats', 'settings', 'smart', 'dups'].includes(U.view));
  $('#cntAll').textContent = Object.keys(L.library).length;
  $('#cntFav').textContent = L.favTracks.filter((p) => L.library[p]).length;
  $('#folderList').innerHTML = L.folders.length ? L.folders.map((f) => navCard({
    view: 'folder:' + f.id, kind: 'folder', id: f.id, name: f.name, first: f.tracks[0], avatar: f.avatar, count: f.tracks.length, missing: f.missing,
    active: U.view === 'folder:' + f.id, sub: f.missing ? 'недоступна' : '≈ ' + fmtLong(sumDur(f.tracks)),
  })).join('') : '<div class="nav-empty">Подключите папку — плеер сам следит за новыми и удалёнными файлами.</div>';
  $('#playlistList').innerHTML = L.playlists.length ? L.playlists.map((p) => navCard({
    view: 'pl:' + p.id, kind: 'pl', id: p.id, name: p.name, first: p.tracks[0], avatar: p.avatar, count: p.tracks.length,
    active: U.view === 'pl:' + p.id, sub: '≈ ' + fmtLong(sumDur(p.tracks)),
  })).join('') : '<div class="nav-empty">Плейлистов пока нет.</div>';
  const el = $('#totalListened'); if (el) el.textContent = fmtLong(P.stats.total);
  updateCtxCard();
}

// ───────────────────────── навигация и вид ─────────────────────────
function go(view) {
  U.view = view; U.search = ''; $('#searchInput').value = ''; U.selected.clear(); U.sort = { key: null, dir: 1 };
  renderSidebar(); renderView();
  P.last.ctx = view;
}

function renderView() {
  const v = U.view, meta = viewMeta(v);
  $('#viewTitle').textContent = meta.title || '';
  $('.search').style.display = isPageView(v) ? 'none' : '';
  const root = $('#view');
  root.style.animation = 'none'; void root.offsetWidth; root.style.animation = '';
  U.vlist = null;
  if (U.heroEl && U.heroEl._ro) U.heroEl._ro.disconnect();
  U.heroEl = null;
  Viz.attach(null, null);
  if (v === 'stats') { renderStats(root); return; }
  if (v === 'settings') { renderSettings(root); return; }
  if (v === 'dups') { renderDups(root); return; }
  root.innerHTML = '';
  root.appendChild(buildHero(v, meta));
  const box = document.createElement('div');
  box.className = 'tracks-wrap';
  box.innerHTML = `
    <div class="list-tools">${v === 'smart' ? smartChipsHtml() : ''}<span class="count-pill" id="countPill"></span><span class="grow"></span>
      <span id="sortChips" style="display:flex;gap:6px"><button class="chip" data-sort="num">По порядку</button><button class="chip" data-sort="title">Название</button><button class="chip" data-sort="album">Альбом</button><button class="chip" data-sort="dur">Время</button></span></div>
    <div class="vlist" id="vlist"><div class="vlist-in" id="vlistIn"></div></div>`;
  if (v === 'fav') { const lists = favListsHtml(); if (lists) root.insertBefore(lists, root.children[1] || null); }
  root.appendChild(box);
  initVList();
  refreshList();
  updateSortUi();
  attachHeroViz();
}

function favListsHtml() {
  const items = [];
  L.favLists.forEach((id) => {
    const f = folderById(id), p = playlistById(id);
    if (f) items.push({ view: 'folder:' + f.id, name: f.name, n: f.tracks.length, kind: 'Папка', h: hueOf(f.name), av: f.avatar });
    else if (p) items.push({ view: 'pl:' + p.id, name: p.name, n: p.tracks.length, kind: 'Плейлист', h: hueOf(p.name), av: p.avatar });
  });
  if (!items.length) return null;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="sect-title">Плейлисты и папки</div><div class="cards">${items.map((i) => `<button class="pcard" data-go="${i.view}"><span class="thumb-art ${i.av ? '' : 'gem-art'}" style="${i.av ? `background-image:url(${i.av})` : ''}"></span><span style="min-width:0"><b>${esc(i.name)}</b><span>${i.kind} · ${nTracks(i.n)}</span></span></button>`).join('')}</div>`;
  wrap.style.flex = 'none';
  return wrap;
}

function buildHero(v, meta) {
  const h = document.createElement('div');
  h.className = 'hero';
  const tracks = viewTracks(v);
  const dur = sumDur(tracks);
  const f = v.startsWith('folder:') ? folderById(v.slice(7)) : null;
  const pl = v.startsWith('pl:') ? playlistById(v.slice(3)) : null;
  const isListFav = (f && favListSet.has(f.id)) || (pl && favListSet.has(pl.id));
  let sub = `${nTracks(tracks.length)} · ≈ ${fmtLong(dur)}`;
  if (f) sub += f.missing ? ' · папка недоступна' : (f.synced ? ' · синхронизировано' : '');
  { const cid = f ? f.id : pl ? pl.id : null; if (cid && (P.stats.ctx[cid] || 0) > 0) sub += ' · прослушано ' + fmtLong(P.stats.ctx[cid]); }
  const title = esc(meta.hero || meta.title);
  const actions = [`<button class="drop primary" id="heroPlay">${ic('play')}Воспроизвести</button>`,
    `<button class="drop sec" id="heroShuffle">${ic('shuffle')}Перемешать</button>`];
  if (f || pl) actions.push(`<button class="drop round sm ghost${isListFav ? ' on' : ''}" id="heroFav" title="В избранное">${ic('heart')}</button>`);
  if (f) actions.push(`<button class="drop round sm ghost" id="heroSync" title="Обновить сейчас">${ic('refresh')}</button>`, `<button class="drop round sm ghost" id="heroRemove" title="Отключить папку">${ic('close')}</button>`);
  if (pl) actions.push(`<button class="drop round sm ghost" id="heroRename" title="Переименовать">${ic('edit')}</button>`, `<button class="drop round sm ghost" id="heroDelete" title="Удалить плейлист">${ic('trash')}</button>`);
  h.innerHTML = `
    <canvas class="ice"></canvas><canvas class="viz"></canvas><div class="hero-shine"></div>
    <div class="hero-body">
      <span class="badge">${ic('spark')}${esc(meta.badge || '')}</span>
      <h2 class="ca-text">${title}</h2>
      <p>${esc(sub)}${f ? '<br><span class="hint2">' + esc(f.path) + '</span>' : '<br><span class="hint2">Нажмите на трек, чтобы включить · правый клик — меню</span>'}</p>
      <div class="hero-actions">${actions.join('')}</div>
    </div>
    <div class="frozen" id="frozen"><div class="frozen-glow"></div><div class="frozen-in" id="frozenIn"><div class="img gem-art" id="frozenImg"></div></div></div>`;
  U.heroEl = h;
  requestAnimationFrame(() => { paintHero(); updateFrozen(); });
  const ro = new ResizeObserver(debounce(() => { if (U.heroEl === h && h.isConnected) { paintHero(); Viz.resize(); } }, 160));
  ro.observe(h);
  h._ro = ro;
  h.addEventListener('mousemove', (e) => {
    const r = h.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    const fi = $('#frozenIn'); if (fi && !document.body.classList.contains('lite')) fi.style.transform = `rotateY(${x * 16}deg) rotateX(${-y * 14}deg)`;
  });
  h.addEventListener('mouseleave', () => { const fi = $('#frozenIn'); if (fi) fi.style.transform = ''; });
  return h;
}

function paintHero() {
  const h = U.heroEl; if (!h || !h.isConnected) return;
  const r = h.getBoundingClientRect();
  if (r.width < 10) return;
  const cv = $('canvas.ice', h);
  const seed = strHash(U.view) || 1;
  const size = clamp(window.innerHeight * 0.18, 110, 160);
  const impactX = clamp((r.width * 0.91 - size / 2) / r.width, 0.55, 0.9);
  const src = Ice.hero(r.width, r.height, seed, impactX);
  cv.width = src.width; cv.height = src.height;
  cv.getContext('2d').drawImage(src, 0, 0);
}

function updateFrozen() {
  const img = $('#frozenImg'); if (!img) return;
  const path = Q.current;
  const rec = path && U.covers.get(path);
  const frozen = $('#frozen');
  if (rec && rec.url) {
    img.classList.remove('gem-art'); img.style.backgroundImage = `url(${rec.url})`;
    if (rec.tint) frozen.style.setProperty('--tint', rec.tint.join(','));
  } else {
    img.classList.add('gem-art'); img.style.backgroundImage = '';
    img.style.setProperty('--h', path ? hueOf((track(path) || {}).album || path) : 200);
    frozen.style.removeProperty('--tint');
  }
}

function attachHeroViz() {
  const cv = $('canvas.viz', U.heroEl || document);
  if (!cv || !engine.ctx) { if (cv) Viz.attach(cv, null); return; }
  Viz.attach(cv, engine.analyser);
  if (Q.playing) Viz.start();
}
function updateAnalyserLink() {
  const cv = $('canvas.viz', U.heroEl || document);
  if (cv) { Viz.attach(cv, engine.analyser); if (Q.playing) Viz.start(); }
}

// ───────────────────────── виртуальный список ─────────────────────────
function initVList() {
  const el = $('#vlist');
  U.vlist = { el, inner: $('#vlistIn'), first: -1, last: -1 };
  el.addEventListener('scroll', () => renderRows(), { passive: true });
  new ResizeObserver(() => renderRows(true)).observe(el);
  el.addEventListener('click', onListClick);
  el.addEventListener('contextmenu', onListContext);
  $('#sortChips').addEventListener('click', (e) => {
    const s = e.target.closest('[data-sort]'); if (!s) return;
    const key = s.dataset.sort;
    if (key === 'num') { U.sort = { key: null, dir: 1 }; } else if (U.sort.key === key) { if (U.sort.dir === 1) U.sort.dir = -1; else U.sort = { key: null, dir: 1 }; } else U.sort = { key, dir: 1 };
    refreshList(); updateSortUi();
  });
}

function updateSortUi() {
  $$('#sortChips [data-sort]').forEach((s) => { s.classList.toggle('sorted', s.dataset.sort === U.sort.key || (s.dataset.sort === 'num' && !U.sort.key)); });
}

function refreshList(keepScroll) {
  if (!U.vlist) return;
  let list = viewTracks(U.view);
  const q = U.search.trim().toLowerCase();
  if (q) list = list.filter((p) => { const t = L.library[p]; return (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(q); });
  if (U.sort.key) {
    const k = U.sort.key, d = U.sort.dir;
    list = list.slice().sort((a, b) => {
      const A = L.library[a], B = L.library[b];
      if (k === 'dur') return (A.duration - B.duration) * d;
      const sa = k === 'album' ? (A.album || folderLabel(a)) : A.title, sb = k === 'album' ? (B.album || folderLabel(b)) : B.title;
      return sa.localeCompare(sb, 'ru') * d;
    });
  }
  U.list = list;
  const pill = $('#countPill');
  if (pill) pill.textContent = nTracks(list.length) + (list.length ? ' · ≈ ' + fmtLong(sumDur(list)) : '');
  const vl = U.vlist;
  const hasAny = Object.keys(L.library).length > 0;
  vl.inner.style.height = list.length * ROW + 'px';
  const wrap = vl.el;
  const oldEmpty = wrap.parentElement.querySelector('.empty'); if (oldEmpty) oldEmpty.remove();
  if (!list.length) {
    wrap.style.display = 'none';
    const em = document.createElement('div'); em.className = 'empty';
    em.innerHTML = emptyHtml(hasAny, !!q);
    wrap.parentElement.appendChild(em);
    return;
  }
  wrap.style.display = '';
  if (!keepScroll) wrap.scrollTop = 0;
  vl.first = vl.last = -1;
  renderRows(true);
}

function emptyHtml(hasAny, searching) {
  if (searching) return `<div><div class="big">Ничего не найдено</div><p>Попробуйте изменить запрос.</p></div>`;
  if (U.view === 'smart') return `<div><div class="big">Пока пусто</div><p>${U.smart === 'top' ? 'Послушайте музыку — здесь появятся самые частые треки.' : U.smart === 'old' ? 'Все треки звучали недавно.' : 'Добавьте музыку.'}</p></div>`;
  if (U.view === 'fav') return `<div><div class="big">Здесь пока пусто</div><p>Нажмите на сердечко рядом с треком, папкой или плейлистом — и они появятся здесь.</p></div>`;
  if (U.view.startsWith('pl:')) return `<div><div class="big">Плейлист пуст</div><p>Правый клик по треку → «Добавить в плейлист».</p></div>`;
  if (U.view.startsWith('folder:')) return `<div><div class="big">В папке нет аудиофайлов</div><p>Как только они появятся, плеер подхватит их автоматически.</p></div>`;
  return `<div><div class="big">Добавьте музыку</div><p>Перетащите файлы или папку в окно, либо выберите вариант ниже.</p>
    <div class="btns"><button class="drop" data-act="addFiles">${ic('music')}Файлы</button><button class="drop sec" data-act="connectFolder">${ic('link')}Подключить папку</button><button class="drop sec" data-act="importFolder">${ic('import')}Импорт папки</button></div></div>`;
}

const folderLabel = (p) => { const t = track(p); if (!t) return ''; const f = t.src && folderById(t.src); return f ? f.name : baseName(dirName(p)); };

function rowHtml(i, path) {
  const t = L.library[path];
  const cur = path === Q.current;
  const fav = favSet.has(path);
  const sel = U.selected.has(path);
  const th = thumbAttrs(path);
  return `<div class="vrow${cur ? ' cur' : ''}${sel ? ' sel' : ''}" data-i="${i}" data-p="${esc(path)}" style="top:${i * ROW}px">
    <span class="thumb-art ${th.cls}" data-tp="${esc(path)}" style="${th.style}"><span class="eqov"><span class="eqbars"><i></i><i></i><i></i></span></span></span>
    <span class="vtxt"><b>${esc(t.title)}</b><span>${esc(t.artist || 'Неизвестный исполнитель')}</span></span>
    <span class="valbum">${esc(t.album || folderLabel(path))}</span>
    <span class="vdur">${t.duration ? fmtTime(t.duration) : '—'}</span>
    <button class="vheart${fav ? ' on' : ''}" data-heart="1">${ic('heart')}</button></div>`;
}

function renderRows(force) {
  const vl = U.vlist; if (!vl) return;
  const el = vl.el, n = U.list.length;
  const H = el.clientHeight || 400, top = el.scrollTop;
  const first = Math.max(0, Math.floor(top / ROW) - 6);
  const last = Math.min(n - 1, Math.ceil((top + H) / ROW) + 6);
  if (!force && first === vl.first && last === vl.last) return;
  vl.first = first; vl.last = last;
  let html = '';
  U.thumbQ.forEach((p) => U.thumbPending.delete(p)); U.thumbQ = [];
  for (let i = first; i <= last; i++) html += rowHtml(i, U.list[i]);
  vl.inner.innerHTML = html;
  for (let i = first; i <= last; i++) requestThumb(U.list[i]);
}

function markCurrentRow() { if (U.vlist) { renderRows(true); } }
function patchHearts() {
  if (!U.vlist) return;
  $$('.vrow', U.vlist.inner).forEach((r) => { const b = $('.vheart', r); if (b) b.classList.toggle('on', favSet.has(r.dataset.p)); });
}

function onListClick(e) {
  const row = e.target.closest('.vrow'); if (!row) return;
  const path = row.dataset.p, i = +row.dataset.i;
  if (e.target.closest('[data-heart]')) { toggleFav(path); return; }
  if (e.shiftKey && U.lastClicked != null) {
    const a = Math.min(U.lastClicked, i), b = Math.max(U.lastClicked, i);
    U.selected.clear(); for (let k = a; k <= b; k++) U.selected.add(U.list[k]);
  } else if (e.ctrlKey || e.metaKey) {
    if (U.selected.has(path)) U.selected.delete(path); else U.selected.add(path);
    U.lastClicked = i;
  } else {
    U.selected.clear(); U.lastClicked = i;
    startPlayback(U.list, path);
  }
  renderRows(true);
}
function onListDbl(e) {
  const row = e.target.closest('.vrow'); if (!row || e.target.closest('[data-heart]')) return;
  U.selected.clear();
  startPlayback(U.list, row.dataset.p);
  renderRows(true);
}
function onListContext(e) {
  const row = e.target.closest('.vrow'); if (!row) return;
  e.preventDefault();
  const path = row.dataset.p;
  if (!U.selected.has(path)) { U.selected.clear(); U.selected.add(path); U.lastClicked = +row.dataset.i; renderRows(true); }
  trackMenu(e.clientX, e.clientY, Array.from(U.selected));
}

// ───────────────────────── интерфейс плеера ─────────────────────────
function setPlayingUi(playing) {
  Q.playing = playing;
  document.body.classList.toggle('playing', playing);
  const ico = ic(playing ? 'pause' : 'play');
  $('#btnPlay').innerHTML = ico; $('#mPlay').innerHTML = ico;
  if (playing) Viz.start(); else Viz.stop();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  if (U.vlist) markCurrentRow();
}

function coverStyle(el, path) {
  const rec = path && U.covers.get(path);
  if (rec && rec.url) { el.classList.remove('gem-art'); el.style.backgroundImage = `url(${rec.url})`; }
  else { el.classList.add('gem-art'); el.style.backgroundImage = ''; el.style.setProperty('--h', path ? hueOf((track(path) || {}).album || path) : 200); }
}

function updatePlayerUi() {
  const t = track(Q.current);
  const title = t ? t.title : 'Ничего не играет', artist = t ? (t.artist || 'Неизвестный исполнитель') : 'Выберите трек';
  $('#plTitle').textContent = title; $('#plArtist').textContent = artist;
  $('#miniTitle').textContent = title; $('#miniArtist').textContent = artist;
  coverStyle($('#plCover'), Q.current); coverStyle($('#miniCover'), Q.current);
  $('#tDur').textContent = fmtTime(t ? (engine.duration || t.duration) : 0);
  updateFrozen(); updatePlayerHeart(); renderQueue(); updateCtxCard();
  document.title = t ? `${title} — SerotoninMP3` : 'SerotoninMP3';
  if (U.vlist) markCurrentRow();
}

function updatePlayerHeart() {
  const on = !!Q.current && favSet.has(Q.current);
  $('#plHeart').classList.toggle('on', on);
}

function updateModeButtons() {
  $('#btnShuffle').classList.toggle('on', !!P.settings.shuffle);
  const r = P.settings.repeat;
  $('#btnRepeat').classList.toggle('on', r !== 'off');
  $('#btnRepeat').innerHTML = ic(r === 'one' ? 'repeat1' : 'repeat');
  $('#swAuto').checked = !!P.settings.autoNext;
}

function updateVolumeUi() {
  const v = engine.muted ? 0 : P.settings.volume;
  setSlider($('#vol'), v);
  $('#btnMute').innerHTML = ic(v === 0 ? 'mute' : v < 0.45 ? 'vollow' : 'vol');
}

function setSlider(el, frac) { el.style.setProperty('--p', (clamp(frac, 0, 1) * 100).toFixed(2) + '%'); }

function bindSlider(el, onInput) {
  let drag = false;
  const calc = (e) => { const r = el.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); };
  el.addEventListener('pointerdown', (e) => { drag = true; el.classList.add('drag'); el.setPointerCapture(e.pointerId); setSlider(el, calc(e)); onInput(calc(e), false); });
  el.addEventListener('pointermove', (e) => { if (drag) { setSlider(el, calc(e)); onInput(calc(e), false); } });
  const end = (e) => { if (!drag) return; drag = false; el.classList.remove('drag'); onInput(calc(e), true); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.isDragging = () => drag;
}

let lastSecShown = -1;
function updateSeekUi(pos) {
  const dur = engine.duration || (track(Q.current) || {}).duration || 0;
  const f = dur ? pos / dur : 0;
  for (const id of ['#seek', '#miniSeek']) { const s = $(id); if (!s.isDragging || !s.isDragging()) setSlider(s, f); }
  const sec = Math.floor(pos);
  if (sec !== lastSecShown) { lastSecShown = sec; $('#tCur').textContent = fmtTime(pos); $('#tDur').textContent = fmtTime(dur); }
}

setInterval(() => { if (Q.playing && !document.hidden) updateSeekUi(engine.position); }, 250);

// ───────────────────────── очередь ─────────────────────────
function qItem(path, cls, x, attrs) {
  const t = track(path); if (!t) return '';
  const th = thumbAttrs(path); requestThumb(path);
  return `<div class="qitem ${cls || ''}" ${attrs}><span class="thumb-art ${th.cls}" data-tp="${esc(path)}" style="${th.style}"></span>
    <span class="vtxt"><b>${esc(t.title)}</b><span>${esc(t.artist || 'Неизвестный исполнитель')}</span></span>${x ? `<button class="x" data-x="1">${ic('close')}</button>` : ''}</div>`;
}
function renderQueue() {
  if (!document.body.classList.contains('q-open')) return;
  const body = $('#queueBody');
  let html = '';
  if (Q.current && track(Q.current)) html += `<div class="q-sec">Сейчас играет</div>${qItem(Q.current, 'cur', false, 'data-q="cur"')}`;
  if (Q.upNext.length) html += `<div class="q-sec">Далее в очереди</div>` + Q.upNext.map((p, i) => qItem(p, '', true, `data-q="up" data-i="${i}"`)).join('');
  const rest = Q.order.slice(Q.idx + 1, Q.idx + 41);
  if (rest.length) html += `<div class="q-sec">${P.settings.shuffle ? 'Далее (вперемешку)' : 'Далее из списка'}</div>` + rest.map((p, i) => qItem(p, '', false, `data-q="ord" data-i="${Q.idx + 1 + i}"`)).join('');
  if (!html) html = `<div class="q-empty">Очередь пуста. Выберите трек или добавьте в очередь через правый клик.</div>`;
  body.innerHTML = html;
}

function setQueueOpen(open) {
  document.body.classList.toggle('q-open', open);
  P.settings.showQueue = open;
  $('#btnQueue').classList.toggle('on', open);
  if (open) renderQueue();
  savePrefs();
}

// ───────────────────────── статистика ─────────────────────────
function lastDays(n) {
  const out = [], now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ key, label: d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', ''), v: P.stats.days[key] || 0 });
  }
  return out;
}
const bigTime = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h}<small>ч</small>${m}<small>мин</small>`; };

function renderStats(root) {
  const s = P.stats;
  const plays = Object.entries(s.plays).filter(([p, r]) => track(p) && (r.s > 0 || r.c > 0)).sort((a, b) => b[1].s - a[1].s);
  const ctxRank = Object.entries(s.ctx || {}).map(([id, sec]) => [ctxInfo(id), sec]).filter(([c, sec]) => c && sec > 0).sort((a, b) => b[1] - a[1]);
  const artists = Object.entries(s.artists).sort((a, b) => b[1] - a[1]);
  const totalPlays = Object.values(s.plays).reduce((n, r) => n + r.c, 0);
  const days = lastDays(14);
  const maxDay = Math.max(1, ...days.map((d) => d.v));
  const topTrack = plays[0] ? track(plays[0][0]) : null;
  const libDur = sumDur(Object.keys(L.library));
  const bestDay = days.reduce((a, b) => (b.v > a.v ? b : a), days[0]);
  root.innerHTML = `<div class="page">
    <div class="stat-hero slab"><div><div class="big ca-text" id="statTotal">${bigTime(s.total)}</div><div class="cap">музыки прослушано за всё время</div></div>
      <div class="drop-glass" style="padding:14px 20px;border-radius:22px;text-align:right"><div style="color:var(--faint);font-size:12px">Сегодня</div><div style="font-size:24px;font-weight:800;letter-spacing:-.6px" id="statToday">${fmtLong(s.days[todayKey()] || 0)}</div></div></div>
    <div class="stat-grid">
      <div class="stat-card slab"><small>Треков в медиатеке</small><b>${Object.keys(L.library).length}</b><span>≈ ${fmtLong(libDur)} музыки</span></div>
      <div class="stat-card slab"><small>Воспроизведений</small><b>${totalPlays}</b><span>трек засчитывается после 30 секунд</span></div>
      <div class="stat-card slab"><small>Самый популярный трек</small><b>${topTrack ? esc(topTrack.title) : '—'}</b><span>${topTrack ? esc(topTrack.artist || 'Неизвестный исполнитель') : 'пока нет данных'}</span></div>
      <div class="stat-card slab"><small>Любимый исполнитель</small><b>${artists[0] ? esc(artists[0][0]) : '—'}</b><span>${artists[0] ? fmtLong(artists[0][1]) + ' прослушано' : 'пока нет данных'}</span></div>
    </div>
    <div class="two">
      <div class="panel slab"><h3>Последние 14 дней</h3><div class="bars">${days.map((d, i) => `<div class="bar" title="${esc(d.label)}: ${fmtLong(d.v)}"><i style="height:${Math.max(3, d.v / maxDay * 100)}%;animation-delay:${i * 28}ms"></i><small>${d.label.split(' ')[0]}</small></div>`).join('')}</div>
        <div class="hint">${bestDay && bestDay.v > 0 ? `Больше всего — ${esc(bestDay.label)}: ${fmtLong(bestDay.v)}` : 'Включите музыку, и здесь появится график.'}</div></div>
      <div class="panel slab"><h3>Топ треков</h3><div class="rank">${plays.length ? plays.slice(0, 5).map(([p, r], i) => { const t = track(p); return `<div class="rank-i"><span class="n">${i + 1}</span><span class="vtxt"><b>${esc(t.title)}</b><span>${esc(t.artist || 'Неизвестный исполнитель')}</span></span><em>${r.c} ${plural(r.c, 'раз', 'раза', 'раз')} · ${fmtLong(r.s)}</em></div>`; }).join('') : '<div class="hint">Пока пусто.</div>'}</div></div>
    </div>
    <div class="panel slab"><h3>Исполнители по времени</h3><div class="rank">${artists.length ? artists.slice(0, 5).map(([a, sec], i) => `<div class="rank-i"><span class="n">${i + 1}</span><span class="vtxt"><b>${esc(a)}</b></span><em>${fmtLong(sec)}</em></div>`).join('') : '<div class="hint">Пока пусто.</div>'}</div></div>
  </div>`;
  if (ctxRank.length) {
    const pg = $('.page', root);
    const d = document.createElement('div'); d.className = 'panel slab';
    d.innerHTML = `<h3>Папки и плейлисты</h3><div class="rank">${ctxRank.slice(0, 8).map(([c, sec], i) => `<div class="rank-i"><span class="n">${i + 1}</span><span class="vtxt"><b>${esc(c.name)}</b><span>≈ ${fmtLong(sumDur(c.tracks))} в списке</span></span><em>${fmtLong(sec)}</em></div>`).join('')}</div>`;
    pg.appendChild(d);
  }
}
function renderStatsLive() {
  const a = $('#statTotal'), b = $('#statToday');
  if (a) a.innerHTML = bigTime(P.stats.total);
  if (b) b.textContent = fmtLong(P.stats.days[todayKey()] || 0);
}

// ───────────────────────── настройки ─────────────────────────
function prettyCombo(c) { return c.replace(/\+/g, ' + ').replace('Super', 'Win').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→'); }

function renderSettings(root) {
  const S = P.settings;
  const sw = (id, on) => `<label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></label>`;
  root.innerHTML = `<div class="page">
    <div class="set-card slab"><h3>Оформление</h3>
      <div class="set-row"><div class="lbl">Оттенок стекла<small>Меняет цвет всего интерфейса</small></div>
        <div class="swatches">${ACCENTS.map((a) => `<button class="swatch${S.accent === a.id ? ' on' : ''}" data-accent="${a.id}" title="${a.name}" style="--c1:${a.c1};--c2:${a.c2}"></button>`).join('')}</div></div>
      <div class="set-row"><div class="lbl">Визуализатор спектра<small>Стеклянные грани в шапке списка</small></div>${sw('setViz', S.viz)}</div>
      <div class="set-row"><div class="lbl">Лёгкий режим анимаций<small>Меньше размытия и эффектов — для слабых компьютеров</small></div>${sw('setLite', S.fx === 'lite')}</div>
    </div>
    <div class="set-card slab"><h3>Звук</h3>
      <div class="set-row"><div class="lbl">Перекрытие треков (crossfade)<small>0 — выключено. Следующий трек начинается до конца текущего</small></div>
        <div style="display:flex;align-items:center;gap:14px"><div class="slider range" id="cfSlider"><div class="track"><div class="fill"></div></div><div class="thumb"></div></div><span class="range-val" id="cfVal"></span></div></div>
      <div class="set-row"><div class="lbl">Пауза между треками<small>Конец трека плавно затухает, затем тишина. Работает, если перекрытие выключено</small></div>
        <div style="display:flex;align-items:center;gap:14px"><div class="slider range" id="gapSlider"><div class="track"><div class="fill"></div></div><div class="thumb"></div></div><span class="range-val" id="gapVal"></span></div></div>
      <div class="set-row"><div class="lbl">Автопереход<small>Включать следующий трек автоматически</small></div>${sw('setAuto', S.autoNext)}</div>
      <div class="set-row"><div class="lbl">Выравнивание громкости<small>Тихие треки чуть громче, громкие — тише. Новый трек анализируется один раз</small></div>${sw('setNorm', S.normalize)}</div>
      <div class="set-row"><div class="lbl">Эквалайзер<small>10 полос, пресеты и свои пресеты</small></div><button class="drop sec" id="setEqBtn">${ic('eq')}Открыть</button></div>
    </div>
    <div class="set-card slab"><h3>Окно</h3>
      <div class="set-row"><div class="lbl">Прятаться в трей при закрытии<small>Музыка продолжит играть, управлять можно из трея</small></div>${sw('setTray', S.closeToTray)}</div>
      <div class="set-row"><div class="lbl">Мини-режим<small>Компактное окно поверх остальных</small></div><button class="drop sec" id="setMiniBtn">${ic('mini')}Включить</button></div>
    </div>
    <div class="set-card slab"><h3>Горячие клавиши</h3>
      <div class="hint" style="padding:0 0 8px">По умолчанию не назначены. Нажмите на поле и введите сочетание, например Ctrl + Пробел. Работают даже когда окно свёрнуто. Backspace — очистить, Esc — отмена.</div>
      <div class="hk-grid">${HOTKEY_ACTIONS.map(([id, name]) => { const c = S.hotkeys[id]; return `<div class="hk"><span>${name}</span><span class="hk-wrap"><button class="keycap${c ? '' : ' empty'}" data-hk="${id}">${c ? esc(prettyCombo(c)) : 'Не задано'}</button><button class="clr" data-hkclr="${id}" title="Очистить">${ic('close')}</button></span></div>`; }).join('')}</div>
    </div>
    <div class="set-card slab"><h3>Данные</h3>
      <div class="set-row"><div class="lbl">Плейлисты M3U<small>Перенос плейлистов в другие плееры и обратно</small></div><span style="display:flex;gap:8px"><button class="drop sec" id="setImportM3u">${ic('import')}Импорт</button><button class="drop sec" id="setExportM3u">${ic('copy')}Экспорт</button></span></div>
      <div class="set-row"><div class="lbl">Резервная копия<small>Библиотека, плейлисты, избранное, статистика и настройки в одном файле</small></div><span style="display:flex;gap:8px"><button class="drop sec" id="setBackup">Создать</button><button class="drop sec" id="setRestore">Восстановить</button></span></div>
      <div class="set-row"><div class="lbl">Сбросить статистику<small>Обнулит часы прослушивания и топы</small></div><button class="drop danger" id="setResetStats">${ic('trash')}Сбросить</button></div>
    </div>
    <div class="set-card slab"><h3>О программе</h3>
      <div class="set-row"><div class="lbl">SerotoninMP3<small id="aboutVer">Версия…</small></div><button class="drop sec" id="setCheckUpd">${ic('refresh')}Проверить обновления</button></div>
    </div>
  </div>`;
  invoke('app_version').then((v) => { const e = $('#aboutVer'); if (e) e.textContent = 'Версия ' + v + ' · обновления проверяются при запуске и раз в несколько часов'; }).catch(() => { });
  const cf = $('#cfSlider');
  const showCf = () => { $('#cfVal').textContent = P.settings.crossfade ? P.settings.crossfade + ' с' : 'выкл.'; };
  setSlider(cf, S.crossfade / 12); showCf();
  bindSlider(cf, (f) => { P.settings.crossfade = Math.round(f * 12); engine.crossfade = P.settings.crossfade; showCf(); savePrefs(); });
  const gp = $('#gapSlider');
  const showGp = () => { $('#gapVal').textContent = P.settings.gap ? P.settings.gap + ' с' : 'нет'; };
  setSlider(gp, S.gap / 5); showGp();
  bindSlider(gp, (f) => { P.settings.gap = Math.round(f * 10) / 2; engine.gap = P.settings.gap; showGp(); savePrefs(); });
}

// ───────────────────────── горячие клавиши ─────────────────────────
function codeToKey(e) {
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^Numpad\d$/.test(c)) return c;
  if (/^F([1-9]|1\d|2[0-4])$/.test(c)) return c;
  const map = {
    Space: 'Space', Enter: 'Enter', Tab: 'Tab', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Minus: 'Minus', Equal: 'Equal',
    BracketLeft: 'BracketLeft', BracketRight: 'BracketRight', Comma: 'Comma', Period: 'Period', Slash: 'Slash', Backslash: 'Backslash',
    Semicolon: 'Semicolon', Quote: 'Quote', Backquote: 'Backquote', MediaPlayPause: 'MediaPlayPause', MediaTrackNext: 'MediaTrackNext', MediaTrackPrevious: 'MediaTrackPrevious',
  };
  return map[c] || null;
}

async function applyHotkeys() {
  try {
    const failed = await invoke('set_hotkeys', { map: P.settings.hotkeys });
    if (failed && failed.length) {
      const names = failed.map((id) => (HOTKEY_ACTIONS.find((a) => a[0] === id) || [id, id])[1]);
      toast('Не удалось назначить: ' + names.join(', ') + '. Возможно, сочетание занято.', 4200);
    }
  } catch (e) { }
}

function startCapture(action, btn) {
  if (U.capturing) return;
  U.capturing = action;
  btn.classList.remove('empty', 'bad'); btn.classList.add('rec'); btn.textContent = 'Нажмите сочетание…';
  invoke('set_hotkeys', { map: {} }).catch(() => { });
  const finish = async (save) => {
    window.removeEventListener('keydown', onKey, true);
    U.capturing = null;
    if (save) savePrefs();
    await applyHotkeys();
    if (U.view === 'settings') renderView();
  };
  const onKey = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { finish(false); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { delete P.settings.hotkeys[action]; finish(true); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const key = codeToKey(e);
    if (!key) { btn.classList.add('bad'); btn.textContent = 'Клавиша не поддерживается'; return; }
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift'); if (e.metaKey) mods.push('Super');
    const combo = [...mods, key].join('+');
    for (const [a, c] of Object.entries(P.settings.hotkeys)) if (c === combo && a !== action) delete P.settings.hotkeys[a];
    P.settings.hotkeys[action] = combo;
    finish(true);
  };
  window.addEventListener('keydown', onKey, true);
}

function runAction(a) {
  switch (a) {
    case 'playpause': case 'playpause_': togglePlay(); break;
    case 'next': advance(false); break;
    case 'prev': prevTrack(); break;
    case 'volUp': setVolume(P.settings.volume + 0.05); break;
    case 'volDown': setVolume(P.settings.volume - 0.05); break;
    case 'mute': toggleMute(); break;
    case 'shuffle': setShuffle(!P.settings.shuffle); break;
    case 'repeat': cycleRepeat(); break;
    case 'seekFwd': engine.seek(engine.position + 10); break;
    case 'seekBack': engine.seek(engine.position - 10); break;
    case 'like': if (Q.current) { toggleFav(Q.current); toast(favSet.has(Q.current) ? 'Добавлено в избранное' : 'Убрано из избранного'); } break;
    case 'toggleWindow': invoke('win_toggle_visible'); break;
  }
}

// ───────────────────────── всплывающие слои ─────────────────────────
function closeLayer() { $('#layer').innerHTML = ''; }

function openPop(anchor, html, cls, place) {
  closeLayer();
  const layer = $('#layer');
  const scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.style.background = 'transparent'; scrim.style.backdropFilter = 'none';
  scrim.addEventListener('mousedown', closeLayer);
  const pop = document.createElement('div'); pop.className = 'pop ' + (cls || ''); pop.innerHTML = html;
  layer.append(scrim, pop);
  const r = anchor.getBoundingClientRect();
  if (place === 'below') { pop.style.top = (r.bottom + 10) + 'px'; } else { pop.style.bottom = (window.innerHeight - r.top + 12) + 'px'; }
  const w = pop.offsetWidth;
  pop.style.left = clamp(r.right - w, 10, window.innerWidth - w - 10) + 'px';
  return pop;
}

function openCtx(x, y, items) {
  closeLayer();
  const layer = $('#layer');
  const scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.style.background = 'transparent'; scrim.style.backdropFilter = 'none';
  scrim.addEventListener('mousedown', closeLayer); scrim.addEventListener('contextmenu', (e) => { e.preventDefault(); closeLayer(); });
  const m = document.createElement('div'); m.className = 'ctx';
  const build = (list, parent) => {
    list.forEach((it) => {
      if (it === 'hr') { parent.appendChild(document.createElement('hr')); return; }
      const b = document.createElement('button');
      if (it.danger) b.className = 'danger';
      b.innerHTML = (it.icon ? ic(it.icon) : '<span style="width:16px"></span>') + `<span style="flex:1">${esc(it.label)}</span>` + (it.sub ? ic('chev') : '');
      if (it.sub) {
        const box = document.createElement('div'); box.className = 'sub'; box.style.display = 'none';
        b.addEventListener('click', () => { box.style.display = box.style.display === 'none' ? '' : 'none'; });
        parent.append(b, box); build(it.sub, box);
      } else {
        b.addEventListener('click', () => { closeLayer(); it.fn && it.fn(); });
        parent.appendChild(b);
      }
    });
  };
  build(items, m);
  layer.append(scrim, m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = clamp(x, 8, window.innerWidth - w - 8) + 'px';
  m.style.top = clamp(y, 8, window.innerHeight - h - 8) + 'px';
}

function modal(o) {
  return new Promise((resolve) => {
    closeLayer();
    const layer = $('#layer');
    const scrim = document.createElement('div'); scrim.className = 'scrim';
    const m = document.createElement('div'); m.className = 'modal';
    const hasInput = typeof o.input === 'string';
    const buttons = o.buttons || [{ id: 'ok', label: o.ok || 'ОК', cls: o.danger ? 'danger' : '' }];
    m.innerHTML = `<h3>${esc(o.title)}</h3>${o.text ? `<p>${esc(o.text)}</p>` : ''}${hasInput ? `<input class="txt" type="text" placeholder="${esc(o.placeholder || '')}" value="${esc(o.input)}" spellcheck="false">` : ''}
      <div class="btns"><button class="drop ghost" data-m="cancel">${o.cancel || 'Отмена'}</button>${buttons.map((b) => `<button class="drop ${b.cls || ''}" data-m="${b.id}">${esc(b.label)}</button>`).join('')}</div>`;
    layer.append(scrim, m);
    const input = $('input', m);
    if (input) { input.focus(); input.select(); }
    const done = (id) => {
      document.removeEventListener('keydown', onKey, true);
      closeLayer();
      if (id === 'cancel') return resolve(o.buttons ? null : (hasInput ? null : false));
      if (hasInput) return resolve(input.value);
      resolve(o.buttons ? id : true);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done('cancel'); } else if (e.key === 'Enter') { e.preventDefault(); done(buttons[0].id); } };
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('mousedown', () => done('cancel'));
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) done(b.dataset.m); });
  });
}

function trackMenu(x, y, paths) {
  const one = paths.length === 1;
  const allFav = paths.every((p) => favSet.has(p));
  const loose = paths.filter((p) => (track(p) || {}).src === 'file');
  const conn = paths.filter((p) => (track(p) || {}).src && track(p).src !== 'file');
  const items = [
    { icon: 'play', label: one ? 'Воспроизвести' : `Воспроизвести (${paths.length})`, fn: () => startPlayback(one ? U.list : paths, paths[0], one ? {} : { noCtx: true }) },
    { icon: 'playnext', label: 'Играть следующим', fn: () => { Q.upNext.unshift(...paths); renderQueue(); toast('Будет играть следующим'); } },
    { icon: 'addq', label: 'Добавить в очередь', fn: () => { Q.upNext.push(...paths); renderQueue(); toast('Добавлено в очередь'); } },
    'hr',
    {
      icon: 'playlist', label: 'Добавить в плейлист', sub: [
        { icon: 'plus', label: 'Новый плейлист…', fn: async () => { const pl = await newPlaylist(paths); if (pl) toast(`В «${pl.name}»: ${nTracks(paths.length)}`); } },
        ...L.playlists.map((pl) => ({ icon: 'playlist', label: pl.name, fn: () => addToPlaylist(pl, paths) })),
      ],
    },
    { icon: 'heart', label: allFav ? 'Убрать из избранного' : 'В избранное', fn: () => { paths.forEach((p) => { if (allFav === favSet.has(p)) toggleFav(p); }); } },
  ];
  const targets = L.folders.filter((f) => !f.missing);
  if (conn.length && targets.length) {
    items.push({ icon: 'move', label: 'Переместить в папку', sub: targets.map((f) => ({ icon: 'folder', label: f.name, fn: () => moveTracksTo(conn, f) })) });
  }
  if (U.view.startsWith('pl:') && !U.sort.key && !U.search.trim()) {
    items.push('hr', { icon: 'up', label: 'Переместить выше', fn: () => reorderInPlaylist(-1) }, { icon: 'down', label: 'Переместить ниже', fn: () => reorderInPlaylist(1) });
  }
  items.push('hr');
  if (one) {
    items.push(
      { icon: 'tag', label: 'Редактировать теги…', fn: () => editTags(paths[0]) },
      { icon: 'folder', label: 'Показать в проводнике', fn: () => invoke('reveal_in_explorer', { path: paths[0] }) },
      { icon: 'copy', label: 'Копировать путь', fn: () => copyText(paths[0]).then(() => toast('Путь скопирован')) },
      'hr',
    );
  }
  if (U.view.startsWith('pl:')) {
    const pl = playlistById(U.view.slice(3));
    if (pl) items.push({ icon: 'close', label: 'Убрать из плейлиста', fn: () => { pl.tracks = pl.tracks.filter((p) => !paths.includes(p)); U.selected.clear(); afterLibraryChange(true); } });
  }
  if (loose.length) items.push({ icon: 'close', label: 'Убрать из библиотеки', fn: () => { purgeTracks(loose); } });
  items.push({ icon: 'trash', label: 'Удалить с диска (в Корзину)', danger: true, fn: () => deleteFromDisk(paths) });
  openCtx(x, y, items);
}

function sidebarMenu(e, kind, id) {
  e.preventDefault();
  const o = kind === 'folder' ? folderById(id) : playlistById(id);
  if (!o) return;
  const avatar = [
    'hr',
    { icon: 'image', label: 'Сменить аватарку…', fn: () => avatarFromFile(kind, id) },
    { icon: 'copy', label: 'Вставить аватарку из буфера', fn: () => avatarFromClipboard(kind, id) },
  ];
  if (o.avatar) avatar.push({ icon: 'close', label: 'Убрать аватарку', fn: () => setAvatar(kind, id, null) });
  const fav = { icon: 'heart', label: favListSet.has(id) ? 'Убрать из избранного' : 'В избранное', fn: () => toggleFavList(id) };
  if (kind === 'folder') {
    openCtx(e.clientX, e.clientY, [
      { icon: 'refresh', label: 'Обновить сейчас', fn: () => syncFolder(o) }, fav, ...avatar,
      'hr', { icon: 'close', label: 'Отключить папку', danger: true, fn: () => removeFolder(o) },
    ]);
  } else {
    openCtx(e.clientX, e.clientY, [
      { icon: 'edit', label: 'Переименовать', fn: () => renamePlaylist(o) }, fav, ...avatar,
      'hr', { icon: 'trash', label: 'Удалить плейлист', danger: true, fn: () => deletePlaylist(o) },
    ]);
  }
}

function addMenu() {
  const html = `<h4>Добавить музыку</h4>
    <button class="opt" data-add="files">${ic('music')}<span>Файлы…</span></button>
    <button class="opt" data-add="connect">${ic('link')}<span>Подключить папку<br><small style="color:var(--faint)">следит за новыми и удалёнными файлами</small></span></button>
    <button class="opt" data-add="import">${ic('import')}<span>Импортировать папку<br><small style="color:var(--faint)">один раз, в виде плейлиста</small></span></button>
    <button class="opt" data-add="playlist">${ic('plus')}<span>Новый плейлист</span></button>`;
  const pop = openPop($('#btnAdd'), html, '', 'below');
  pop.style.width = '300px';
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    closeLayer();
    ({ files: addFilesFlow, connect: () => connectFolder(), import: () => importFolderOnce(), playlist: () => newPlaylist() })[b.dataset.add]();
  });
}

function eqPopup() {
  const S = P.settings;
  if (!S.eqCustom) S.eqCustom = {};
  const presetData = (n) => (EQ_PRESETS[n] ? { g: EQ_PRESETS[n], pre: 0 } : S.eqCustom[n]);
  const chip = (n, custom) => `<button class="chip${S.eqPreset === n ? ' on' : ''}" data-preset="${esc(n)}">${esc(n)}${custom ? `<span class="chip-x" data-delpreset="${esc(n)}" title="Удалить пресет">×</span>` : ''}</button>`;
  const html = `<div class="eq-top"><h4 style="margin:0">Эквалайзер</h4><span style="display:flex;gap:6px"><button class="chip" id="eqSave">Сохранить как…</button><button class="chip" id="eqReset">Сбросить</button></span></div>
    <div class="eq-presets">${Object.keys(EQ_PRESETS).map((n) => chip(n, false)).join('')}${Object.keys(S.eqCustom).map((n) => chip(n, true)).join('')}</div>
    <div class="eq-bands">
      <div class="eq-col"><span class="v" id="eqv-pre">${S.eqPre > 0 ? '+' : ''}${S.eqPre}</span><input type="range" min="-12" max="12" step="0.5" value="${S.eqPre}" data-band="pre"><small>Пре</small></div>
      ${EQ_LABELS.map((l, i) => `<div class="eq-col"><span class="v" id="eqv-${i}">${S.eqGains[i] > 0 ? '+' : ''}${S.eqGains[i]}</span><input type="range" min="-12" max="12" step="0.5" value="${S.eqGains[i]}" data-band="${i}"><small>${l}</small></div>`).join('')}
    </div>`;
  const pop = openPop($('#btnEq'), html, 'eq');
  const apply = () => { engine.setEq(S.eqGains, S.eqPre); savePrefs(); };
  pop.addEventListener('input', (e) => {
    const r = e.target.closest('[data-band]'); if (!r) return;
    const v = parseFloat(r.value), b = r.dataset.band;
    if (b === 'pre') S.eqPre = v; else S.eqGains[+b] = v;
    $('#eqv-' + b, pop).textContent = (v > 0 ? '+' : '') + v;
    S.eqPreset = 'Свой'; $$('.chip[data-preset]', pop).forEach((c) => c.classList.remove('on'));
    apply();
  });
  const setPreset = (name) => {
    const d = presetData(name); if (!d) return;
    S.eqGains = d.g.slice(); S.eqPreset = name; S.eqPre = d.pre || 0; apply();
    $$('[data-band]', pop).forEach((r) => { const b = r.dataset.band; const v = b === 'pre' ? S.eqPre : S.eqGains[+b]; r.value = v; $('#eqv-' + b, pop).textContent = (v > 0 ? '+' : '') + v; });
    $$('.chip[data-preset]', pop).forEach((c) => c.classList.toggle('on', c.dataset.preset === name));
  };
  pop.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-delpreset]');
    if (del) {
      e.stopPropagation();
      const n = del.dataset.delpreset; delete S.eqCustom[n];
      if (S.eqPreset === n) S.eqPreset = 'Свой';
      savePrefs(); del.closest('.chip').remove(); return;
    }
    const c = e.target.closest('[data-preset]'); if (c) { setPreset(c.dataset.preset); return; }
    if (e.target.closest('#eqReset')) { setPreset('Плоский'); return; }
    if (e.target.closest('#eqSave')) {
      const name = await modal({ title: 'Сохранить пресет', input: '', placeholder: 'Название пресета', ok: 'Сохранить' });
      if (!name || !String(name).trim()) return;
      const n = String(name).trim().slice(0, 24);
      if (EQ_PRESETS[n]) { toast('Это имя занято стандартным пресетом'); return; }
      S.eqCustom[n] = { g: S.eqGains.slice(), pre: S.eqPre };
      S.eqPreset = n; savePrefs(); toast(`Пресет «${n}» сохранён`);
      eqPopup();
    }
  });
}

// ───────────────────────── скорость воспроизведения ─────────────────────────
function speedPopup() {
  const S = P.settings, cur = S.speed || 1;
  const html = `<h4>Скорость воспроизведения</h4><div class="eq-presets">${[0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => `<button class="chip${cur === v ? ' on' : ''}" data-speed="${v}">${v}×</button>`).join('')}</div>`;
  const pop = openPop($('#btnSpeed'), html, '');
  pop.style.width = '320px';
  pop.addEventListener('click', (e) => {
    const c = e.target.closest('[data-speed]'); if (!c) return;
    S.speed = parseFloat(c.dataset.speed); engine.setSpeed(S.speed); updateSpeedUi(); savePrefs(); closeLayer();
    toast(S.speed === 1 ? 'Обычная скорость' : `Скорость ${S.speed}×`);
  });
}
function updateSpeedUi() {
  const b = $('#btnSpeed'); if (!b) return;
  const sp = P.settings.speed || 1;
  b.classList.toggle('on', sp !== 1);
  let tag = b.querySelector('.tag');
  if (sp === 1) { if (tag) tag.remove(); return; }
  if (!tag) { tag = document.createElement('span'); tag.className = 'tag'; b.appendChild(tag); }
  tag.textContent = sp + '×';
}

// ───────────────────────── таймер сна ─────────────────────────
function sleepPopup() {
  const active = !!U.sleepMode;
  const html = `<h4>Таймер сна</h4>
    ${[15, 30, 45, 60, 90].map((m) => `<button class="opt" data-sleep="${m}">${ic('moon')}<span>Через ${m} мин</span></button>`).join('')}
    <button class="opt" data-sleep="track">${ic('music')}<span>В конце этого трека</span></button>
    ${active ? `<button class="opt" data-sleep="off">${ic('close')}<span>Выключить таймер</span></button>` : ''}`;
  const pop = openPop($('#btnSleep'), html, '');
  pop.style.width = '240px';
  pop.addEventListener('click', (e) => { const b = e.target.closest('[data-sleep]'); if (!b) return; closeLayer(); setSleep(b.dataset.sleep); });
}
function setSleep(v) {
  engine.restoreSleep();
  U.sleepFading = false;
  if (v === 'off') { U.sleepMode = null; toast('Таймер сна выключен'); }
  else if (v === 'track') { U.sleepMode = 'track'; toast('Музыка остановится в конце трека'); }
  else { U.sleepMode = 'time'; U.sleepEnd = Date.now() + (+v) * 60000; toast(`Музыка выключится через ${v} мин`); }
  updateSleepUi();
}
function finishSleep() {
  U.sleepMode = null; U.sleepFading = false;
  engine.pause(); setPlayingUi(false); engine.restoreSleep();
  savePosition(); updateSleepUi();
  toast('Таймер сна: музыка остановлена');
}
function updateSleepUi() {
  const b = $('#btnSleep');
  b.classList.toggle('on', !!U.sleepMode);
  let tag = b.querySelector('.tag');
  if (!U.sleepMode) { if (tag) tag.remove(); return; }
  if (!tag) { tag = document.createElement('span'); tag.className = 'tag'; b.appendChild(tag); }
  if (U.sleepMode === 'track') tag.textContent = 'трек';
  else { const rem = Math.max(0, Math.round((U.sleepEnd - Date.now()) / 1000)); tag.textContent = fmtTime(rem); }
}
setInterval(() => {
  if (!U.sleepMode) return;
  if (U.sleepMode === 'time') {
    const rem = (U.sleepEnd - Date.now()) / 1000;
    if (rem <= 8 && !U.sleepFading && engine.playing) { U.sleepFading = true; engine.fadeOutSleep(Math.max(0.5, rem)); }
    if (rem <= 0) { finishSleep(); return; }
  } else if (engine.playing) {
    const rem = engine.duration - engine.position;
    if (rem <= 8 && rem > 0 && !U.sleepFading) { U.sleepFading = true; engine.fadeOutSleep(rem); }
  }
  updateSleepUi();
}, 1000);

// ───────────────────────── тема и эффекты ─────────────────────────
function applyTheme() {
  document.body.className = document.body.className.replace(/theme-\w+/g, '').trim();
  document.body.classList.add('theme-' + P.settings.accent);
  Ice.clearCache();
  if (U.heroEl && U.heroEl.isConnected) paintHero();
}
function applyFx() {
  document.body.classList.toggle('lite', P.settings.fx === 'lite');
  Viz.configure({ lite: P.settings.fx === 'lite', enabled: !!P.settings.viz });
  const cv = $('canvas.viz'); if (cv) cv.style.display = P.settings.viz ? '' : 'none';
  if (P.settings.viz && Q.playing) Viz.start();
}

// ───────────────────────── мини-режим ─────────────────────────
function setMini(on) {
  U.mini = on;
  document.body.classList.toggle('mini', on);
  invoke('set_mini', { mini: on }).catch(() => { });
  if (!on) setTimeout(() => { paintHero(); Viz.resize(); }, 250);
}

// ───────────────────────── перетаскивание файлов ─────────────────────────
async function handleDrop(paths) {
  if (!paths || !paths.length) return;
  const dirs = [], files = [];
  for (const p of paths) { if (await invoke('is_dir', { path: p })) dirs.push(p); else files.push(p); }
  if (files.length) await importPaths(files);
  if (dirs.length) {
    const choice = await modal({
      title: dirs.length === 1 ? `Папка «${baseName(dirs[0])}»` : `Папки: ${dirs.length}`,
      text: 'Подключить — плеер будет следить за изменениями в папке. Импортировать — добавить треки один раз в виде плейлиста.',
      buttons: [{ id: 'connect', label: 'Подключить', cls: '' }, { id: 'import', label: 'Импортировать', cls: 'sec' }],
    });
    if (choice === 'connect') for (const d of dirs) await connectFolder(d);
    else if (choice === 'import') for (const d of dirs) await importFolderOnce(d);
  }
}

// ───────────────────────── системные медиа-кнопки ─────────────────────────
function syncMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const t = track(Q.current); if (!t) return;
  const rec = U.covers.get(Q.current);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: t.album || '', artwork: rec && rec.url ? [{ src: rec.url, sizes: '360x360', type: 'image/jpeg' }] : [] });
  } catch (e) { }
}
function initMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const set = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { } };
  set('play', () => togglePlay()); set('pause', () => togglePlay());
  set('nexttrack', () => advance(false)); set('previoustrack', () => prevTrack());
}

// ═════════ умные списки, дубликаты, перенос, теги, аватарки, M3U, копия ═════════
const SMART = {
  new: { name: 'Недавно добавленные', sub: 'Последние 100 добавленных треков.' },
  top: { name: 'Часто слушаемые', sub: 'Треки с наибольшим числом прослушиваний.' },
  old: { name: 'Давно не слушал', sub: 'Не включали больше 14 дней или ни разу.' },
};
const isPageView = (v) => v === 'stats' || v === 'settings' || v === 'dups';
const ctxIdOf = (v) => { v = v || ''; return v.startsWith('folder:') ? v.slice(7) : v.startsWith('pl:') ? v.slice(3) : null; };
const ctxInfo = (id) => folderById(id) || playlistById(id);
function refreshCtxActive() { const c = Q.ctxId && ctxInfo(Q.ctxId); Q.ctxActive = !!(c && Q.current && c.tracks.includes(Q.current)); }
function updateCtxCard() {
  const box = $('#lcCtx'); if (!box) return;
  const c = Q.ctxId && ctxInfo(Q.ctxId);
  if (!c) { box.hidden = true; return; }
  box.hidden = false;
  $('#ctxName').textContent = c.name;
  $('#ctxTotal').textContent = '≈ ' + fmtLong(sumDur(c.tracks));
  $('#ctxListened').textContent = fmtLong((P.stats.ctx || {})[Q.ctxId] || 0);
}

function smartTracks() {
  const keys = Object.keys(L.library), plays = P.stats.plays;
  if (U.smart === 'top') return Object.entries(plays).filter(([p, r]) => L.library[p] && r.c > 0).sort((a, b) => b[1].c - a[1].c || b[1].s - a[1].s).slice(0, 100).map((e) => e[0]);
  if (U.smart === 'old') { const cut = Date.now() - 14 * 864e5; return keys.filter((p) => ((plays[p] || {}).t || 0) < cut).sort((a, b) => ((plays[a] || {}).t || 0) - ((plays[b] || {}).t || 0)).slice(0, 150); }
  return keys.map((p, i) => [p, i]).sort((a, b) => ((L.library[b[0]].added || 0) - (L.library[a[0]].added || 0)) || b[1] - a[1]).slice(0, 100).map((e) => e[0]);
}
function smartChipsHtml() {
  return `<span style="display:flex;gap:6px">${Object.entries(SMART).map(([k, v]) => `<button class="chip${U.smart === k ? ' on' : ''}" data-smart="${k}">${v.name}</button>`).join('')}</span>`;
}

// ── дубликаты ──
const normStr = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const fmtSize = (b) => (b / 1048576).toFixed(b > 10485760 ? 0 : 1) + ' МБ';
function findDuplicates() {
  const map = new Map();
  for (const p of Object.keys(L.library)) {
    const t = L.library[p];
    const title = normStr(t.title); if (title.length < 2) continue;
    const artist = normStr(t.artist);
    const key = title + '|' + artist + '|' + (artist ? '' : normStr(t.album));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(p);
  }
  const groups = [];
  for (const arr of map.values()) {
    if (arr.length < 2) continue;
    arr.sort((a, b) => (L.library[a].duration || 0) - (L.library[b].duration || 0));
    let cur = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
      const prev = L.library[cur[cur.length - 1]].duration || 0, d = L.library[arr[i]].duration || 0;
      if (!prev || !d || Math.abs(d - prev) <= 2) cur.push(arr[i]);
      else { if (cur.length > 1) groups.push(cur); cur = [arr[i]]; }
    }
    if (cur.length > 1) groups.push(cur);
  }
  return groups;
}
function renderDups(root) {
  const groups = findDuplicates(); U.dupGroups = groups;
  let extra = 0, files = 0;
  groups.forEach((g) => { const sizes = g.map((p) => track(p).size || 0); extra += sizes.reduce((a, b) => a + b, 0) - Math.max(...sizes); files += g.length - 1; });
  root.innerHTML = `<div class="page">
    <div class="panel slab"><div class="dup-head"><h3>Поиск дубликатов</h3><button class="drop sec" id="dupRescan">${ic('refresh')}Проверить заново</button></div>
      <div class="hint">${groups.length ? `Найдено групп: ${groups.length} · лишних файлов: ${files} · можно освободить ≈ ${fmtSize(extra)}` : 'Дубликатов не найдено. Ищутся треки с одинаковым названием и исполнителем и длительностью, различающейся не более чем на 2 секунды.'}</div></div>
    ${groups.slice(0, 200).map((g, gi) => `<div class="panel slab"><div class="dup-head"><h3>${esc(track(g[0]).title)} — ${esc(track(g[0]).artist || 'Неизвестный исполнитель')} <span class="count-pill">${g.length}</span></h3><button class="drop sec" data-dkeep="${gi}">Оставить лучший файл</button></div>
      ${g.map((p) => { const t = track(p); const th = thumbAttrs(p); requestThumb(p); return `<div class="dup-row"><span class="thumb-art ${th.cls}" data-tp="${esc(p)}" style="${th.style}"></span><span class="vtxt"><b>${esc(baseName(p))}</b><span>${esc(dirName(p))}</span></span><em>${fmtSize(t.size || 0)} · ${t.duration ? fmtTime(t.duration) : '—'}</em><button class="icon-btn" data-dplay="${esc(p)}" title="Слушать">${ic('play')}</button><button class="icon-btn" data-ddel="${esc(p)}" title="Удалить с диска">${ic('trash')}</button></div>`; }).join('')}</div>`).join('')}
  </div>`;
}

// ── перенос треков между подключёнными папками ──
function relocateTrack(oldP, newP, destId) {
  const t = L.library[oldP]; if (!t) return;
  delete L.library[oldP];
  L.library[newP] = Object.assign({}, t, { path: newP, src: destId });
  L.folders.forEach((f) => { f.tracks = f.tracks.filter((p) => p !== oldP); });
  const df = folderById(destId);
  if (df && !df.tracks.includes(newP)) df.tracks.push(newP);
  const swap = (arr) => arr.map((p) => (p === oldP ? newP : p));
  L.playlists.forEach((pl) => { pl.tracks = swap(pl.tracks); });
  L.favTracks = swap(L.favTracks);
  Q.upNext = swap(Q.upNext); Q.ctxList = swap(Q.ctxList); Q.order = swap(Q.order); Q.hist = swap(Q.hist);
  if (Q.current === oldP) Q.current = newP;
  if (P.last.path === oldP) P.last.path = newP;
  if (P.stats.plays[oldP]) { P.stats.plays[newP] = P.stats.plays[oldP]; delete P.stats.plays[oldP]; }
  if (P.loud[oldP] != null) { P.loud[newP] = P.loud[oldP]; delete P.loud[oldP]; }
  if (U.thumbs.has(oldP)) { U.thumbs.set(newP, U.thumbs.get(oldP)); U.thumbs.delete(oldP); }
  if (U.covers.has(oldP)) { U.covers.set(newP, U.covers.get(oldP)); U.covers.delete(oldP); }
  U.selected.delete(oldP);
  engine.decks.forEach((d) => { if (d.path === oldP) d.path = newP; });
  if (engine.current === oldP) engine.current = newP;
}

async function moveTracksTo(paths, folder) {
  const movable = paths.filter((p) => { const t = track(p); return t && t.src && t.src !== 'file'; });
  if (!movable.length) { toast('Переносить можно только треки из подключённых папок'); return; }
  let res;
  try { res = await invoke('move_files', { paths: movable, dest: folder.path }); } catch (e) { toast('Не удалось перенести: ' + e); return; }
  let ok = 0, exists = 0, err = 0;
  for (const r of res) {
    if (r.status === 'ok') { relocateTrack(r.from, r.to, folder.id); ok++; }
    else if (r.status === 'exists') exists++; else err++;
  }
  if (ok) { afterLibraryChange(true); updatePlayerUi(); }
  const msg = [];
  if (ok) msg.push(`Перенесено в «${folder.name}»: ${ok}`);
  if (exists) msg.push(exists === 1 && !ok && !err ? `В папке «${folder.name}» уже есть этот трек` : `Уже есть в папке «${folder.name}»: ${exists}`);
  if (err) msg.push(`Не удалось: ${err}`);
  toast(msg.join(' · '), 3800);
}

// ── порядок треков в плейлисте ──
function reorderInPlaylist(dir) {
  const pl = playlistById(U.view.slice(3)); if (!pl) return;
  const sel = U.selected, a = pl.tracks;
  if (dir < 0) { for (let i = 1; i < a.length; i++) if (sel.has(a[i]) && !sel.has(a[i - 1])) [a[i - 1], a[i]] = [a[i], a[i - 1]]; }
  else { for (let i = a.length - 2; i >= 0; i--) if (sel.has(a[i]) && !sel.has(a[i + 1])) [a[i + 1], a[i]] = [a[i], a[i + 1]]; }
  afterLibraryChange(true);
}

// ── теги ──
function tagModal(t) {
  return new Promise((resolve) => {
    closeLayer();
    const layer = $('#layer');
    const scrim = document.createElement('div'); scrim.className = 'scrim';
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<h3>Теги трека</h3><p>${esc(baseName(t.path))}</p>
      <label class="tag-field"><small>Название</small><input class="txt" data-f="title" value="${esc(t.title)}" spellcheck="false"></label>
      <label class="tag-field"><small>Исполнитель</small><input class="txt" data-f="artist" value="${esc(t.artist)}" spellcheck="false"></label>
      <label class="tag-field"><small>Альбом</small><input class="txt" data-f="album" value="${esc(t.album)}" spellcheck="false"></label>
      <div class="btns"><button class="drop ghost" data-m="cancel">Отмена</button><button class="drop primary" data-m="ok">Сохранить</button></div>`;
    layer.append(scrim, m);
    const first = $('input', m); first.focus(); first.select();
    const done = (save) => {
      document.removeEventListener('keydown', onKey, true);
      const vals = save ? { title: $('[data-f=title]', m).value, artist: $('[data-f=artist]', m).value, album: $('[data-f=album]', m).value } : null;
      closeLayer(); resolve(vals);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } else if (e.key === 'Enter') { e.preventDefault(); done(true); } };
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('mousedown', () => done(false));
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) done(b.dataset.m === 'ok'); });
  });
}
async function editTags(path) {
  const t = track(path); if (!t) return;
  const v = await tagModal(t); if (!v) return;
  const title = v.title.trim() || t.title;
  try {
    await invoke('write_tags', { path, title, artist: v.artist, album: v.album });
    t.title = title; t.artist = v.artist.trim(); t.album = v.album.trim();
    afterLibraryChange(true); updatePlayerUi(); syncMediaSession();
    toast('Теги сохранены');
  } catch (e) { toast('Не удалось записать теги: ' + e, 4200); }
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e2) { }
    ta.remove();
  }
}

// ── аватарки папок и плейлистов ──
function squareThumb(url, size) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas'); c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      try { res(c.toDataURL('image/webp', 0.86)); } catch (e) { res(url); }
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}
function setAvatar(kind, id, url) {
  const o = kind === 'folder' ? folderById(id) : playlistById(id); if (!o) return;
  if (url) o.avatar = url; else delete o.avatar;
  afterLibraryChange(true);
}
async function avatarFromFile(kind, id) {
  const raw = await invoke('pick_image'); if (!raw) return;
  const small = await squareThumb(raw, 256);
  if (!small) { toast('Не удалось прочитать картинку'); return; }
  setAvatar(kind, id, small); toast('Аватарка обновлена');
}
function blobToDataUrl(blob) { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(blob); }); }
function waitPaste() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return; done = true;
      document.removeEventListener('paste', onPaste, true);
      resolve(v);
      const c = $('#layer [data-m=cancel]'); if (c) c.click();
    };
    const onPaste = (e) => {
      const it = Array.from((e.clipboardData && e.clipboardData.items) || []).find((i) => i.type.startsWith('image/'));
      if (!it) return;
      e.preventDefault();
      blobToDataUrl(it.getAsFile()).then(finish);
    };
    document.addEventListener('paste', onPaste, true);
    modal({ title: 'Вставить картинку', text: 'Скопируйте картинку и нажмите Ctrl+V в этом окне.', ok: 'Закрыть' }).then(() => finish(null));
  });
}
async function avatarFromClipboard(kind, id) {
  let raw = null;
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) { const type = it.types.find((x) => x.startsWith('image/')); if (type) { raw = await blobToDataUrl(await it.getType(type)); break; } }
  } catch (e) { /* нет доступа к буферу — попросим вставить вручную */ }
  if (!raw) raw = await waitPaste();
  if (!raw) return;
  const small = await squareThumb(raw, 256);
  if (!small) { toast('Не удалось прочитать картинку'); return; }
  setAvatar(kind, id, small); toast('Аватарка обновлена');
}

// ── M3U и резервная копия ──
function m3uText(pl) {
  const lines = ['#EXTM3U'];
  pl.tracks.forEach((p) => { const t = track(p); if (!t) return; lines.push(`#EXTINF:${Math.round(t.duration || 0)},${t.artist ? t.artist + ' - ' : ''}${t.title}`, p); });
  return lines.join('\r\n') + '\r\n';
}
async function exportM3U(pl) {
  try {
    const ok = await invoke('export_text', { name: pl.name.replace(/[\\/:*?"<>|]/g, '_') + '.m3u8', ext: 'm3u8', content: m3uText(pl) });
    if (ok) toast(`Плейлист «${pl.name}» экспортирован`);
  } catch (e) { toast('Не удалось сохранить файл: ' + e); }
}
function exportM3UMenu(btn) {
  if (!L.playlists.length) { toast('Плейлистов пока нет'); return; }
  const r = btn.getBoundingClientRect();
  openCtx(r.left, r.bottom + 6, L.playlists.map((pl) => ({ icon: 'playlist', label: pl.name, fn: () => exportM3U(pl) })));
}
async function importM3U() {
  let txt;
  try { txt = await invoke('import_text', { exts: ['m3u', 'm3u8'] }); } catch (e) { toast('Не удалось прочитать файл'); return; }
  if (txt == null) return;
  const paths = txt.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!paths.length) { toast('В файле нет путей к трекам'); return; }
  const infos = await invoke('scan_paths', { paths });
  if (!infos.length) { toast('Ни один трек из файла не найден на диске'); return; }
  const name = await modal({ title: 'Импорт плейлиста', input: 'Импорт', placeholder: 'Название', ok: 'Создать' });
  if (!name || !String(name).trim()) return;
  addTracksToLibrary(infos, 'file');
  const pl = { id: uid(), name: String(name).trim(), tracks: infos.map((t) => t.path) };
  L.playlists.push(pl);
  afterLibraryChange(); go('pl:' + pl.id);
  toast(`Плейлист «${pl.name}»: ${nTracks(infos.length)}${infos.length < paths.length ? ` (не найдено: ${paths.length - infos.length})` : ''}`, 3800);
}
async function backupCreate() {
  savePosition();
  try {
    const ok = await invoke('export_text', { name: `SerotoninMP3-backup-${todayKey()}.json`, ext: 'json', content: JSON.stringify({ app: 'SerotoninMP3', v: 1, library: L, prefs: P }) });
    if (ok) toast('Резервная копия сохранена');
  } catch (e) { toast('Не удалось сохранить копию: ' + e); }
}
async function backupRestore() {
  let txt;
  try { txt = await invoke('import_text', { exts: ['json'] }); } catch (e) { toast('Не удалось прочитать файл'); return; }
  if (txt == null) return;
  let data;
  try { data = JSON.parse(txt); } catch (e) { toast('Это не файл резервной копии'); return; }
  if (!data || data.app !== 'SerotoninMP3' || !data.library || !data.prefs) { toast('Это не файл резервной копии SerotoninMP3'); return; }
  const ok = await modal({ title: 'Восстановить из копии?', text: 'Текущая библиотека, плейлисты, статистика и настройки будут заменены данными из файла. Музыкальные файлы на диске не затрагиваются.', ok: 'Восстановить', danger: true });
  if (!ok) return;
  await invoke('save_blob', { name: 'library', data: JSON.stringify(data.library) });
  await invoke('save_blob', { name: 'prefs', data: JSON.stringify(data.prefs) });
  location.reload();
}

// ═════════ автообновление (GitHub Releases) ═════════
const UPD = { info: null, prompted: false, busy: false };

function setUpdateBtn(info) {
  const b = $('#btnUpdate'); if (!b) return;
  if (!info) { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = `${ic('import')}Обновить до ${esc(info.version)}`;
  b.title = 'Доступна новая версия ' + info.version;
}

async function offerUpdate(info) {
  const notes = (info.notes || '').trim();
  const r = await modal({
    title: `Доступна версия ${info.version}`,
    text: `У вас установлена ${info.current}.` + (notes ? '\n\nЧто нового:\n' + notes : ''),
    buttons: [{ id: 'upd', label: 'Обновить', cls: 'primary' }],
    cancel: 'Позже',
  });
  if (r === 'upd') installUpdate();
}

/** opts.startup — показать окно (один раз за запуск); opts.manual — сообщить о результате; иначе — тихая проверка, только зелёная кнопка */
async function checkUpdates(opts = {}) {
  try {
    const info = await invoke('check_update');
    if (!info) { UPD.info = null; setUpdateBtn(null); if (opts.manual) toast('У вас последняя версия'); return; }
    UPD.info = info; setUpdateBtn(info);
    if (opts.manual) offerUpdate(info);
    else if (opts.startup && !UPD.prompted) { UPD.prompted = true; offerUpdate(info); }
  } catch (e) {
    if (opts.manual) toast('Не удалось проверить обновления: ' + e, 4600);
  }
}

async function installUpdate() {
  if (UPD.busy) return;
  UPD.busy = true;
  savePosition();
  await Promise.all([invoke('save_blob', { name: 'library', data: JSON.stringify(L) }), invoke('save_blob', { name: 'prefs', data: JSON.stringify(P) })]).catch(() => { });
  closeLayer();
  const layer = $('#layer');
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<h3>Обновление</h3><p id="updText">Скачиваю обновление…</p><div class="slider" id="updBar" style="pointer-events:none"><div class="track"><div class="fill"></div></div></div>`;
  layer.append(scrim, m);
  const un = await listen('update-progress', (e) => {
    const [done, total] = e.payload || [0, null];
    const t = $('#updText'); if (!t) return;
    if (total) { const f = done / total; setSlider($('#updBar'), f); t.textContent = `Скачиваю обновление… ${Math.round(f * 100)}%`; }
    else t.textContent = `Скачано ${(done / 1048576).toFixed(1)} МБ`;
  });
  try {
    await invoke('install_update');
    const t = $('#updText'); if (t) t.textContent = 'Устанавливаю и перезапускаюсь…';
  } catch (e) {
    closeLayer(); toast('Не удалось обновиться: ' + e, 5200);
  } finally { UPD.busy = false; un(); }
}

// ───────────────────────── запуск ─────────────────────────
function mergeDeep(base, extra) {
  for (const k of Object.keys(extra || {})) {
    if (extra[k] && typeof extra[k] === 'object' && !Array.isArray(extra[k]) && base[k] && typeof base[k] === 'object') mergeDeep(base[k], extra[k]);
    else base[k] = extra[k];
  }
  return base;
}

function buildStaticIcons() {
  $$('[data-ic]').forEach((el) => { el.innerHTML = ic(el.dataset.ic); });
  const set = (sel, name) => { const el = $(sel); if (el) el.innerHTML = ic(name); };
  set('#btnMini', 'mini'); set('#btnMin', 'min'); set('#btnMax', 'max'); set('#btnClose', 'close');
  set('#btnAddFolder', 'folder'); set('#btnImportFolder', 'import'); set('#btnAddPlaylist', 'plus'); set('#btnClearQueue', 'trash'); set('#btnHideQueue', 'close');
  set('#btnSpeed', 'speed'); set('#btnShuffle', 'shuffle'); set('#btnPrev', 'prev'); set('#btnNext', 'next'); set('#btnSleep', 'moon'); set('#btnEq', 'eq'); set('#btnQueue', 'queue');
  set('#plHeart', 'heart'); set('#icSearch', 'search'); set('#mPrev', 'prev'); set('#mNext', 'next'); set('#mExpand', 'expand');
  $('#btnAdd').innerHTML = `${ic('plus')}Добавить`;
}

async function boot() {
  buildStaticIcons();
  Ice.paintFrostBg($('#frost'));
  initMediaSession();

  let rawLib = null, rawPrefs = null;
  try { [rawLib, rawPrefs] = await Promise.all([invoke('load_blob', { name: 'library' }), invoke('load_blob', { name: 'prefs' })]); } catch (e) { }
  try { if (rawLib) L = Object.assign(defaultLib(), JSON.parse(rawLib)); } catch (e) { L = defaultLib(); }
  try { if (rawPrefs) P = mergeDeep(defaultPrefs(), JSON.parse(rawPrefs)); } catch (e) { P = defaultPrefs(); }
  try { const old = rawPrefs ? JSON.parse(rawPrefs) : null; if (old && (old.v || 1) < 2) { P.settings.crossfade = 0; P.settings.gap = 1; } } catch (e) { }
  P.v = 2;
  rebuildFav();
  if (!Array.isArray(P.settings.eqGains) || P.settings.eqGains.length !== 10) P.settings.eqGains = new Array(10).fill(0);

  engine.volume = P.settings.volume; engine.crossfade = P.settings.crossfade; engine.gap = P.settings.gap;
  engine.speed = P.settings.speed || 1; engine.normalize = !!P.settings.normalize; engine.loudCache = P.loud;
  engine.onLoud = () => savePrefs(); engine.canAnalyze = (p) => ((track(p) || {}).duration || 0) <= 900; engine.eqGains = P.settings.eqGains.slice(); engine.pre = P.settings.eqPre;
  engine.onTick = onEngineTick;
  engine.getNext = () => ((U.sleepMode === 'track' || !P.settings.autoNext) ? null : nextPath(false));
  engine.onAutoAdvance = () => advance(true, 'xfade');
  engine.onEnded = () => {
    if (U.sleepMode === 'track') { finishSleep(); return; }
    advance(true, 'ended');
  };
  Q.errStreak = 0;
  engine.onError = (path) => {
    toast('Не удалось воспроизвести: ' + ((track(path) || {}).title || baseName(path)));
    setPlayingUi(false);
    if (Q.errStreak++ < 3 && (Q.upNext.length || Q.idx + 1 < Q.order.length)) advance(false);
  };

  applyTheme(); applyFx();
  document.body.classList.toggle('q-open', !!P.settings.showQueue);
  $('#btnQueue').classList.toggle('on', !!P.settings.showQueue);
  updateModeButtons(); updateVolumeUi(); updateSleepUi(); updateSpeedUi();
  setPlayingUi(false);
  invoke('set_close_to_tray', { value: !!P.settings.closeToTray }).catch(() => { });
  applyHotkeys();

  const lastView = P.last.ctx;
  const okView = lastView && (['all', 'fav', 'stats', 'settings', 'smart', 'dups'].includes(lastView) || (lastView.startsWith('folder:') && folderById(lastView.slice(7))) || (lastView.startsWith('pl:') && playlistById(lastView.slice(3))));
  U.view = okView ? lastView : 'all';
  renderSidebar(); renderView();

  // восстановление последнего трека (без автозапуска)
  if (P.last.path && track(P.last.path)) {
    Q.current = P.last.path; Q.pendingPos = P.last.pos || 0;
    const list = viewTracks(okView && !isPageView(lastView) ? lastView : 'all');
    Q.ctxList = list.includes(Q.current) ? list : [Q.current];
    Q.order = P.settings.shuffle ? [Q.current, ...shuffled(Q.ctxList.filter((p) => p !== Q.current))] : Q.ctxList.slice();
    Q.idx = Q.order.indexOf(Q.current); Q.hist = [Q.current];
    Q.ctxId = okView ? ctxIdOf(lastView) : null; refreshCtxActive();
    updatePlayerUi();
    loadCover(Q.current).then(() => { updatePlayerUi(); });
    engine.prepare(Q.current, Q.pendingPos).then(() => { updateSeekUi(Q.pendingPos); updateAnalyserLink(); }).catch(() => { });
    updateSeekUi(Q.pendingPos);
  } else updatePlayerUi();

  bindEvents();
  setQueueOpen(!!P.settings.showQueue);
  invoke('app_version').then((v) => { const e = $('.ver'); if (e) e.textContent = 'v' + v; }).catch(() => { });
  $('#btnUpdate').onclick = () => { if (UPD.info) installUpdate(); };
  setTimeout(() => checkUpdates({ startup: true }), 5000);
  setInterval(() => checkUpdates({}), 4 * 3600 * 1000);

  // подключённые папки: слежение + синхронизация
  for (const f of L.folders) {
    invoke('watch_folder', { path: f.path }).catch(() => { });
  }
  (async () => { for (const f of L.folders.slice()) await syncFolder(f); })();
}

function bindEvents() {
  // окно
  $('#btnMin').onclick = () => invoke('win_minimize');
  $('#btnMax').onclick = () => invoke('win_toggle_max');
  $('#btnClose').onclick = async () => { savePosition(); await Promise.all([invoke('save_blob', { name: 'library', data: JSON.stringify(L) }), invoke('save_blob', { name: 'prefs', data: JSON.stringify(P) })]).catch(() => { }); invoke('win_close'); };
  $('#btnMini').onclick = () => setMini(true);
  $('#mExpand').onclick = () => setMini(false);

  // навигация
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-view]');
    if (nav && !nav.closest('#view')) { go(nav.dataset.view); return; }
    if (e.target.closest('[data-rail="lib"]')) { if (['fav', 'stats', 'settings', 'smart', 'dups'].includes(U.view)) go('all'); return; }
    if (e.target.closest('#railSearch')) { if (isPageView(U.view)) go('all'); const si = $('#searchInput'); si.focus(); si.select(); return; }
    if (e.target.closest('#railMini')) { setMini(true); }
  });
  $('#btnImportFolder').onclick = () => importFolderOnce();
  document.addEventListener('contextmenu', (e) => {
    const n = e.target.closest('[data-ctx]');
    if (n) sidebarMenu(e, n.dataset.ctx, n.dataset.id); else if (!e.target.closest('.search') && !e.target.closest('input')) e.preventDefault();
  });
  $('#btnAddFolder').onclick = () => connectFolder();
  $('#btnAddPlaylist').onclick = () => newPlaylist();
  $('#btnAdd').onclick = addMenu;

  // поиск
  $('#searchInput').addEventListener('input', debounce((e) => { U.search = e.target.value; refreshList(); }, 140));

  // обработчики видов
  $('#view').addEventListener('click', async (e) => {
    const g = e.target.closest('[data-go]'); if (g) { go(g.dataset.go); return; }
    const sm = e.target.closest('[data-smart]');
    if (sm) { U.smart = sm.dataset.smart; U.sort = { key: null, dir: 1 }; U.selected.clear(); renderView(); return; }
    const dp = e.target.closest('[data-dplay]');
    if (dp) { startPlayback([dp.dataset.dplay], dp.dataset.dplay, { noCtx: true }); return; }
    const dd = e.target.closest('[data-ddel]');
    if (dd) { deleteFromDisk([dd.dataset.ddel]); return; }
    const dk = e.target.closest('[data-dkeep]');
    if (dk) { const g = U.dupGroups[+dk.dataset.dkeep]; if (g) { const best = g.reduce((a, b) => ((track(b).size || 0) > (track(a).size || 0) ? b : a)); deleteFromDisk(g.filter((p) => p !== best)); } return; }
    const act = e.target.closest('[data-act]');
    if (act) { ({ addFiles: addFilesFlow, connectFolder: () => connectFolder(), importFolder: () => importFolderOnce() })[act.dataset.act](); return; }
    const sw = e.target.closest('[data-accent]');
    if (sw) { P.settings.accent = sw.dataset.accent; applyTheme(); savePrefs(); $$('.swatch').forEach((s) => s.classList.toggle('on', s === sw)); return; }
    const hk = e.target.closest('[data-hk]'); if (hk) { startCapture(hk.dataset.hk, hk); return; }
    const clr = e.target.closest('[data-hkclr]'); if (clr) { delete P.settings.hotkeys[clr.dataset.hkclr]; savePrefs(); await applyHotkeys(); renderView(); return; }
    const b = e.target.closest('button'); if (!b) return;
    const f = U.view.startsWith('folder:') ? folderById(U.view.slice(7)) : null;
    const pl = U.view.startsWith('pl:') ? playlistById(U.view.slice(3)) : null;
    const id = f ? f.id : pl ? pl.id : null;
    switch (b.id) {
      case 'heroPlay': { const list = viewTracks(U.view); if (list.length) startPlayback(list, list[0]); else toast('Здесь пока нет треков'); break; }
      case 'heroShuffle': { const list = viewTracks(U.view); if (!list.length) { toast('Здесь пока нет треков'); break; } P.settings.shuffle = true; updateModeButtons(); startPlayback(list, list[Math.floor(Math.random() * list.length)]); break; }
      case 'heroFav': if (id) { toggleFavList(id); } break;
      case 'heroSync': if (f) { toast('Обновляю…'); syncFolder(f); } break;
      case 'heroRemove': if (f) removeFolder(f); break;
      case 'heroRename': if (pl) renamePlaylist(pl); break;
      case 'heroDelete': if (pl) deletePlaylist(pl); break;
      case 'setEqBtn': eqPopup(); break;
      case 'setMiniBtn': setMini(true); break;
      case 'setCheckUpd': toast('Проверяю обновления…'); checkUpdates({ manual: true }); break;
      case 'setImportM3u': importM3U(); break;
      case 'setExportM3u': exportM3UMenu(b); break;
      case 'setBackup': backupCreate(); break;
      case 'setRestore': backupRestore(); break;
      case 'dupRescan': renderView(); break;
      case 'setResetStats': { if (await modal({ title: 'Сбросить статистику?', text: 'Часы прослушивания, топы и график обнулятся.', ok: 'Сбросить', danger: true })) { P.stats = defaultPrefs().stats; savePrefs(); renderSidebar(); toast('Статистика сброшена'); } break; }
    }
  });
  $('#view').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'setViz') { P.settings.viz = t.checked; applyFx(); }
    else if (t.id === 'setLite') { P.settings.fx = t.checked ? 'lite' : 'full'; applyFx(); }
    else if (t.id === 'setNorm') { P.settings.normalize = t.checked; engine.setNormalize(t.checked); }
    else if (t.id === 'setAuto') { P.settings.autoNext = t.checked; updateModeButtons(); }
    else if (t.id === 'setTray') { P.settings.closeToTray = t.checked; invoke('set_close_to_tray', { value: t.checked }); }
    else return;
    savePrefs();
  });
  $('#swAuto').addEventListener('change', (e) => { P.settings.autoNext = e.target.checked; savePrefs(); });

  // плеер
  $('#btnPlay').onclick = togglePlay; $('#mPlay').onclick = togglePlay;
  $('#btnNext').onclick = () => advance(false); $('#mNext').onclick = () => advance(false);
  $('#btnPrev').onclick = prevTrack; $('#mPrev').onclick = prevTrack;
  $('#btnShuffle').onclick = () => setShuffle(!P.settings.shuffle);
  $('#btnRepeat').onclick = cycleRepeat;
  $('#plHeart').onclick = () => { if (Q.current) toggleFav(Q.current); };
  $('#btnMute').onclick = toggleMute;
  $('#btnSpeed').onclick = speedPopup;
  $('#btnEq').onclick = eqPopup; $('#btnSleep').onclick = sleepPopup;
  $('#btnQueue').onclick = () => setQueueOpen(!document.body.classList.contains('q-open'));
  $('#btnHideQueue').onclick = () => setQueueOpen(false);
  $('#btnClearQueue').onclick = () => { Q.upNext = []; Q.order = Q.order.slice(0, Math.max(0, Q.idx) + 1); renderQueue(); toast('Очередь очищена'); };
  for (const id of ['#seek', '#miniSeek']) {
    bindSlider($(id), (f, final) => {
      const dur = engine.duration || (track(Q.current) || {}).duration || 0;
      if (!dur) return;
      $('#tCur').textContent = fmtTime(f * dur);
      if (final) { engine.seek(f * dur); lastSecShown = -1; }
    });
  }
  bindSlider($('#vol'), (f) => setVolume(f));
  $('#vol').addEventListener('wheel', (e) => { e.preventDefault(); setVolume(P.settings.volume + (e.deltaY < 0 ? 0.04 : -0.04)); }, { passive: false });

  // очередь
  $('#queueBody').addEventListener('click', (e) => {
    const it = e.target.closest('.qitem'); if (!it) return;
    const i = +it.dataset.i, kind = it.dataset.q;
    if (e.target.closest('[data-x]')) { Q.upNext.splice(i, 1); renderQueue(); return; }
    if (kind === 'up') { const p = Q.upNext.splice(i, 1)[0]; playPath(p, { fade: 0.18 }).then(renderQueue); }
    else if (kind === 'ord') { Q.idx = i; playPath(Q.order[i], { fade: 0.18 }).then(renderQueue); }
  });

  // события бэкенда
  listen('tauri://drag-enter', () => $('#dropOverlay').classList.add('show'));
  listen('tauri://drag-leave', () => $('#dropOverlay').classList.remove('show'));
  listen('tauri://drag-drop', (e) => { $('#dropOverlay').classList.remove('show'); handleDrop(e.payload && e.payload.paths); });
  listen('hotkey', (e) => runAction(e.payload));
  listen('tray-action', (e) => runAction(e.payload));
  const timers = {};
  listen('folder-changed', (e) => {
    const path = e.payload;
    clearTimeout(timers[path]);
    timers[path] = setTimeout(() => { const f = L.folders.find((x) => x.path === path); if (f) syncFolder(f); }, 900);
  });

  // клавиатура окна
  document.addEventListener('keydown', (e) => {
    if (U.capturing) return;
    if (e.key === 'Escape') { closeLayer(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { const s = $('#searchInput'); if (s.offsetParent) { e.preventDefault(); s.focus(); s.select(); } }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && U.vlist && !e.target.closest('input')) { e.preventDefault(); U.list.forEach((p) => U.selected.add(p)); renderRows(true); }
  });
  document.addEventListener('visibilitychange', () => { document.body.classList.toggle('hidden', document.hidden); if (!document.hidden) { Viz.resize(); } });
  window.addEventListener('resize', debounce(() => Viz.resize(), 200));
}

window.addEventListener('DOMContentLoaded', () => { boot().catch((e) => { console.error(e); toast('Ошибка запуска: ' + e); }); });
