// Trang điều khiển TV mở từ mã QR. Chỉ nói chuyện với /api/tv/<token>/... —
// token nằm trong đường dẫn, không cần đăng nhập bằng key trên điện thoại.
// Chạm một phim là gửi lệnh phát; phim bộ hiện thêm bảng chọn tập.

const $ = (id) => document.getElementById(id);

const els = {
  status: $('tvStatus'),
  statusText: $('tvStatusText'),
  expired: $('tvExpired'),
  main: $('tvMain'),
  now: $('tvNow'),
  nowTitle: $('tvNowTitle'),
  form: $('tvSearch'),
  q: $('q'),
  goBtn: $('goBtn'),
  presets: $('tvPresets'),
  home: $('tvHome'),
  shelves: $('tvShelves'),
  results: $('tvResults'),
  back: $('tvBack'),
  resultsTitle: $('tvResultsTitle'),
  resultsSub: $('tvResultsSub'),
  grid: $('tvGrid'),
  moreWrap: $('tvMoreWrap'),
  more: $('tvMore'),
  sheetWrap: $('tvSheetWrap'),
  sheetTitle: $('tvSheetTitle'),
  sheetNote: $('tvSheetNote'),
  sheetVersions: $('tvSheetVersions'),
  sheetEps: $('tvSheetEps'),
  sheetClose: $('tvSheetClose'),
  sheetFallback: $('tvSheetFallback'),
  toast: $('tvToast'),
};

const pathParts = location.pathname.split('/').filter(Boolean);
const token = decodeURIComponent(pathParts[pathParts.length - 1] || '');

const PRESETS = [
  { id: 'new', label: 'Mới cập nhật', type: 'all' },
  { id: 'series', label: 'Phim bộ', type: 'series' },
  { id: 'single', label: 'Phim lẻ', type: 'single' },
  { id: '4k', label: 'Phim 4K', type: 'all', genre: 'phim-4k' },
  { id: 'action', label: 'Hành động', type: 'all', genre: 'hanh-dong' },
  { id: 'horror', label: 'Kinh dị', type: 'all', genre: 'kinh-di' },
  { id: 'romance', label: 'Tình cảm', type: 'all', genre: 'tinh-cam' },
  { id: 'anime', label: 'Hoạt hình', type: 'all', genre: 'hoat-hinh' },
  { id: 'kdrama', label: 'Hàn Quốc', type: 'all', region: 'han-quoc' },
  { id: 'cdrama', label: 'Trung Quốc', type: 'all', region: 'trung-quoc' },
  { id: 'vietnam', label: 'Việt Nam', type: 'all', region: 'viet-nam' },
];

const state = {
  expired: false,
  view: 'home',
  activePreset: '',
  session: null,
  shelves: [],
  items: new Map(),
  seq: 0,
  list: null,
  lastSearch: '',
  sheetItem: null,
  sheetFallback: null,
  sheetVersions: [],
  sheetVersionIndex: 0,
  sending: false,
  homeScroll: 0,
};

/* ------------------------------------------------------------------ */
/* tiện ích                                                            */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function foldTitle(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function firstLang(value) {
  return String(value || '').split('+')[0].trim();
}

function cleanTitle(title) {
  const head = String(title || '').split('|')[0].trim();
  return head || 'Phim';
}

function episodeNote(episode) {
  const value = String(episode || '').trim();
  if (!value || /^full$/i.test(value)) return '';
  return value;
}

let toastTimer = 0;
function showToast(message, good = true) {
  els.toast.textContent = message;
  els.toast.classList.toggle('bad', !good);
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4200);
}

function setBusy(busy) {
  els.goBtn.disabled = busy;
  els.goBtn.textContent = busy ? 'Đang tìm…' : 'Tìm';
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

class TvApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function tvFetch(path, options) {
  if (state.expired) throw new TvApiError('Mã QR đã hết hạn', 404);
  let res;
  try {
    res = await fetch(`/api/tv/${encodeURIComponent(token)}${path}`, options);
  } catch (err) {
    throw new TvApiError('Không kết nối được máy chủ', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 404 || res.status === 410 || data?.expired) {
    markExpired();
    throw new TvApiError(data?.error || 'Mã QR đã hết hạn', res.status);
  }
  if (!res.ok || !data?.ok) {
    throw new TvApiError(data?.error || `HTTP ${res.status}`, res.status);
  }
  return data;
}

function postJson(path, body) {
  return tvFetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function markExpired() {
  if (state.expired) return;
  state.expired = true;
  clearInterval(state.sessionTimer);
  closeSheet();
  els.main.hidden = true;
  els.expired.hidden = false;
  els.now.hidden = true;
  setStatus('offline', 'Mã hết hạn');
}

/* ------------------------------------------------------------------ */
/* trạng thái TV                                                       */
/* ------------------------------------------------------------------ */

function setStatus(kind, text) {
  els.status.classList.toggle('online', kind === 'online');
  els.status.classList.toggle('offline', kind === 'offline');
  els.statusText.textContent = text;
}

function updateNow(playing) {
  if (!playing || !playing.title) {
    els.now.hidden = true;
    els.nowTitle.textContent = '';
    return;
  }
  const extra = episodeNote(playing.episode);
  els.nowTitle.textContent = `${playing.title}${extra ? ` · ${extra}` : ''}`;
  els.now.hidden = false;
}

async function refreshSession() {
  if (state.expired) return;
  try {
    const session = await tvFetch('/session');
    state.session = session;
    setStatus(session.online ? 'online' : 'offline', session.online ? 'TV trực tuyến' : 'TV ngoại tuyến');
    updateNow(session.playing);
  } catch (err) {
    if (!state.expired) setStatus('offline', 'Mất kết nối');
  }
}

/* ------------------------------------------------------------------ */
/* thẻ phim + danh mục                                                 */
/* ------------------------------------------------------------------ */

function cardHtml(item) {
  state.seq += 1;
  const id = state.seq;
  state.items.set(id, item);

  const metaParts = [];
  if (item.year) metaParts.push(item.year);
  const lang = firstLang(item.lang);
  if (lang) metaParts.push(lang);
  const badge = item.episode || item.quality || '';
  const poster = item.poster
    ? `<img src="${escapeHtml(item.poster)}" alt="" loading="lazy" decoding="async">`
    : '<span class="card-noimg" aria-hidden="true">▤</span>';

  return `<button class="card" type="button" data-tvcard="${id}">
    <span class="card-poster">
      ${badge ? `<span class="card-badge">${escapeHtml(badge)}</span>` : ''}
      ${poster}
      <span class="card-play" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M8 5.2v13.6a1 1 0 0 0 1.53.85l10.4-6.8a1 1 0 0 0 0-1.7L9.53 4.35A1 1 0 0 0 8 5.2z"/>
        </svg>
      </span>
    </span>
    <span class="card-body">
      <span class="card-title">${escapeHtml(item.title)}</span>
      <span class="card-meta">${escapeHtml(metaParts.join(' · '))}</span>
    </span>
  </button>`;
}

function skeletonCards(count) {
  return Array.from({ length: count }, () => '<div class="sk sk-poster"></div>').join('');
}

function renderPresets() {
  els.presets.innerHTML = PRESETS.map(
    (preset) =>
      `<button class="cat${preset.id === state.activePreset ? ' active' : ''}" type="button" data-preset="${escapeHtml(preset.id)}">${escapeHtml(preset.label)}</button>`
  ).join('');
}

function renderHomeSkeleton() {
  els.shelves.innerHTML = [0, 1].map(() => `<div class="sk-row">${skeletonCards(6)}</div>`).join('');
}

async function loadHome() {
  renderHomeSkeleton();
  try {
    const data = await tvFetch('/home');
    state.shelves = data.shelves || [];
    renderShelves();
  } catch (err) {
    if (state.expired) return;
    els.shelves.innerHTML = `<p class="empty-note">Chưa tải được danh mục. <button class="link-btn" type="button" data-retry-home>Thử lại</button></p>`;
  }
}

function renderShelves() {
  if (!state.shelves.length) {
    els.shelves.innerHTML = '<p class="empty-note">Danh mục đang trống.</p>';
    return;
  }
  els.shelves.innerHTML = state.shelves
    .map(
      (shelf) => `<section class="shelf">
        <div class="shelf-head"><h2>${escapeHtml(shelf.label)}</h2></div>
        <div class="shelf-row">${(shelf.items || []).map(cardHtml).join('')}</div>
      </section>`
    )
    .join('');
}

function showHome() {
  state.view = 'home';
  state.activePreset = '';
  renderPresets();
  els.home.hidden = false;
  els.results.hidden = true;
  if (!state.shelves.length) loadHome();
  window.scrollTo({ top: state.homeScroll || 0, behavior: 'auto' });
}

function showResults() {
  if (state.view === 'home') state.homeScroll = window.scrollY || 0;
  els.home.hidden = true;
  els.results.hidden = false;
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function presetById(id) {
  return PRESETS.find((preset) => preset.id === id) || null;
}

async function browse(preset) {
  state.activePreset = preset.id;
  state.view = 'browse';
  renderPresets();
  state.list = {
    preset,
    page: 0,
    hasMore: true,
    loading: false,
    seen: new Set(),
  };
  showResults();
  els.resultsTitle.textContent = preset.label;
  els.resultsSub.textContent = 'Đang tải…';
  els.grid.innerHTML = skeletonCards(12);
  els.moreWrap.hidden = true;
  await loadMore();
}

async function loadMore() {
  const list = state.list;
  if (!list || list.loading || !list.hasMore) return;

  list.loading = true;
  els.more.disabled = true;
  els.more.textContent = 'Đang tải…';
  const page = list.page + 1;

  try {
    const params = new URLSearchParams({ type: list.preset.type || 'all', page: String(page) });
    if (list.preset.genre) params.set('genre', list.preset.genre);
    if (list.preset.region) params.set('region', list.preset.region);
    if (list.preset.year) params.set('year', list.preset.year);

    const data = await tvFetch(`/list?${params.toString()}`);
    if (state.list !== list) return;

    const fresh = [];
    for (const item of data.items || []) {
      const key = foldTitle(item.title);
      if (!key || list.seen.has(key)) continue;
      list.seen.add(key);
      fresh.push(item);
    }
    list.page = page;
    list.hasMore = Boolean(data.hasMore);

    if (page === 1) els.grid.innerHTML = '';
    els.grid.insertAdjacentHTML('beforeend', fresh.map(cardHtml).join(''));

    if (!list.seen.size) {
      els.grid.innerHTML = '<p class="empty-note" style="grid-column:1/-1">Không có phim nào ở mục này.</p>';
      els.resultsSub.textContent = '';
    } else {
      els.resultsSub.textContent = data.total
        ? `${Number(data.total).toLocaleString('vi-VN')} phim`
        : `${list.seen.size} phim`;
    }
    els.moreWrap.hidden = !list.hasMore;
  } catch (err) {
    if (state.expired || state.list !== list) return;
    if (!list.seen.size) {
      els.grid.innerHTML =
        '<p class="empty-note" style="grid-column:1/-1">Không tải được danh sách. <button class="link-btn" type="button" data-retry-more>Thử lại</button></p>';
    }
    showToast(`Không tải được danh sách: ${err.message}`, false);
  } finally {
    list.loading = false;
    els.more.disabled = false;
    els.more.textContent = 'Tải thêm';
  }
}

async function runSearch(query) {
  if (!query) return;
  if (state.view === 'home') state.homeScroll = window.scrollY || 0;
  state.activePreset = '';
  state.view = 'search';
  state.lastSearch = query;
  state.list = null;
  renderPresets();
  showResults();
  els.resultsTitle.textContent = `“${query}”`;
  els.resultsSub.textContent = 'Đang tìm…';
  els.grid.innerHTML = skeletonCards(12);
  els.moreWrap.hidden = true;
  setBusy(true);

  try {
    const data = await tvFetch(`/search?q=${encodeURIComponent(query)}`);
    if (state.view !== 'search' || state.lastSearch !== query) return;
    const items = data.items || [];
    els.grid.innerHTML = items.length
      ? items.map(cardHtml).join('')
      : '<p class="empty-note" style="grid-column:1/-1">Không có kết quả nào — thử tên khác.</p>';
    els.resultsSub.textContent = items.length ? `${items.length} phim` : '';
  } catch (err) {
    if (state.expired || state.lastSearch !== query) return;
    els.grid.innerHTML = `<p class="empty-note" style="grid-column:1/-1">Không tìm được phim. <button class="link-btn" type="button" data-retry-search>Thử lại</button></p>`;
    els.resultsSub.textContent = '';
    showToast(`Không tìm được: ${err.message}`, false);
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* chọn phim → gửi lệnh phát                                           */
/* ------------------------------------------------------------------ */

function openSheet(item, note) {
  state.sheetItem = item;
  state.sheetFallback = null;
  state.sheetVersions = [];
  state.sheetVersionIndex = 0;
  els.sheetTitle.textContent = item.title;
  els.sheetNote.textContent = note;
  els.sheetVersions.innerHTML = '';
  els.sheetVersions.hidden = true;
  els.sheetEps.innerHTML = '';
  els.sheetFallback.hidden = true;
  els.sheetWrap.hidden = false;
  document.body.classList.add('sheet-open');
}

function closeSheet() {
  state.sheetItem = null;
  state.sheetFallback = null;
  state.sheetVersions = [];
  state.sheetVersionIndex = 0;
  els.sheetWrap.hidden = true;
  els.sheetVersions.innerHTML = '';
  els.sheetVersions.hidden = true;
  els.sheetEps.innerHTML = '';
  els.sheetFallback.hidden = true;
  document.body.classList.remove('sheet-open');
}

function sheetLoading(item) {
  openSheet(item, 'Đang lấy danh sách phiên bản…');
  els.sheetEps.innerHTML =
    '<div class="tv-sheet-loading"><span class="spinner"></span><span>Đang kiểm tra các phiên bản phát được…</span></div>';
}

function normalizeVersions(info) {
  const out = [];
  for (const version of Array.isArray(info?.versions) ? info.versions : []) {
    const episodes = (Array.isArray(version?.episodes) ? version.episodes : []).filter((ep) => ep && ep.url);
    if (!episodes.length) continue;
    out.push({
      label: String(version.label || '').trim() || 'Mặc định',
      episodes,
    });
  }
  if (!out.length) {
    const episodes = (Array.isArray(info?.episodes) ? info.episodes : []).filter((ep) => ep && ep.url);
    if (episodes.length) out.push({ label: '', episodes });
  }
  return out;
}

function renderSheetVersion() {
  const item = state.sheetItem;
  const versions = state.sheetVersions;
  if (!item || !versions.length) return;
  const index = Math.min(Math.max(0, state.sheetVersionIndex), versions.length - 1);
  state.sheetVersionIndex = index;
  const current = versions[index];
  const multi = versions.length > 1;

  els.sheetVersions.hidden = !multi;
  els.sheetVersions.innerHTML = multi
    ? versions
        .map(
          (version, i) =>
            `<button class="pill tv-version${i === index ? ' active' : ''}" type="button" data-version-index="${i}">${escapeHtml(version.label)}<span class="tv-version-count">${version.episodes.length} tập</span></button>`
        )
        .join('')
    : '';

  const isSeries =
    current.episodes.length > 1 ||
    current.episodes.some((ep) => !/^full$/i.test(String(ep.label || '').trim()));
  els.sheetNote.textContent = multi
    ? `Chọn phiên bản rồi chọn tập để phát trên TV (${versions.length} phiên bản).`
    : isSeries
      ? `Chọn tập để phát trên TV (${current.episodes.length} tập).`
      : 'Chạm để phát phiên bản này trên TV.';

  els.sheetEps.innerHTML = current.episodes
    .map(
      (episode) =>
        `<button class="pill${episode.active ? ' active' : ''}" type="button" data-ep-url="${escapeHtml(episode.url)}" data-ep-label="${escapeHtml(episode.label || '')}" data-server="${escapeHtml(current.label)}">${escapeHtml(episode.label || 'Tập')}</button>`
    )
    .join('');
}

function sheetEmpty(item, message) {
  openSheet(item, message);
  els.sheetEps.innerHTML = '<p class="empty-note" style="margin:0">Không có bản nào phát trực tiếp được trong app.</p>';
}

function sheetInfo(item, info) {
  const versions = normalizeVersions(info);
  if (!versions.length) {
    sheetEmpty(item, 'Phim này chưa có phiên bản nào phát được trên app.');
    return;
  }

  // Phim lẻ chỉ có đúng một phiên bản: gửi luôn cho tiện như trước.
  if (versions.length === 1 && versions[0].episodes.length === 1) {
    const ep = versions[0].episodes[0];
    closeSheet();
    sendPlay(item, ep.url, ep.label || item.episode || '', versions[0].label);
    return;
  }

  openSheet(item, '');
  state.sheetVersions = versions;
  const defaultLabel = String(info?.defaultSource || '').trim();
  const defaultIndex = versions.findIndex((version) => version.label === defaultLabel);
  state.sheetVersionIndex = defaultIndex >= 0 ? defaultIndex : 0;
  renderSheetVersion();
}

function sheetFallback(item, message) {
  openSheet(item, message);
  els.sheetFallback.hidden = false;
  state.sheetFallback = () => {
    closeSheet();
    sendPlay(item, item.url, item.episode || '');
  };
}

async function onPick(item) {
  if (!item?.url) return;
  if (state.sending) return;

  // Luôn hỏi server các phiên bản phát được: phim lẻ có thể có nhiều bản
  // (Vietsub / Thuyết Minh / Lồng Tiếng / 4K Song Ngữ…).
  sheetLoading(item);
  try {
    const info = await postJson('/info', { url: item.url });
    if (state.sheetItem !== item) return;
    sheetInfo(item, info);
  } catch (err) {
    if (state.expired || state.sheetItem !== item) return;
    sheetFallback(item, `Không lấy được danh sách phiên bản (${err.message}). Vẫn có thể phát bản mặc định.`);
  }
}

async function sendPlay(item, url, episodeLabel, server = '') {
  if (state.sending) return { ok: false, status: 0 };
  state.sending = true;
  showToast('Đang kiểm tra và gửi tới TV…', true);

  const title = cleanTitle(item.title);
  try {
    const res = await postJson('/play', {
      url,
      title,
      poster: item.poster || '',
      year: item.year || '',
      quality: item.quality || '',
      lang: item.lang || '',
      server: server || '',
      episode: episodeLabel || item.episode || '',
    });
    if (res.playing) updateNow(res.playing);
    if (state.session) state.session.online = Boolean(res.online);
    if (res.online) {
      setStatus('online', 'TV trực tuyến');
      const extra = episodeNote(res.episode);
      showToast(`Đã phát trên TV: ${title}${extra ? ` · ${extra}` : ''}`, true);
    } else {
      setStatus('offline', 'TV ngoại tuyến');
      showToast('TV đang offline — đã xếp hàng, TV sẽ phát khi bật lại.', true);
    }
    return { ok: true, status: 200 };
  } catch (err) {
    if (!state.expired) showToast(`Không gửi được: ${err.message}`, false);
    return { ok: false, status: err.status || 0 };
  } finally {
    state.sending = false;
  }
}

/* ------------------------------------------------------------------ */
/* sự kiện                                                             */
/* ------------------------------------------------------------------ */

els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = els.q.value.trim();
  if (!query) return;
  els.q.blur();
  runSearch(query);
});

els.presets.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-preset]');
  if (!btn) return;
  const preset = presetById(btn.dataset.preset);
  if (preset) browse(preset);
});

els.back.addEventListener('click', showHome);
els.more.addEventListener('click', loadMore);

document.addEventListener('click', (event) => {
  const card = event.target.closest('[data-tvcard]');
  if (card) {
    const item = state.items.get(Number(card.dataset.tvcard));
    if (item) onPick(item);
    return;
  }

  const versionBtn = event.target.closest('[data-version-index]');
  if (versionBtn && state.sheetItem) {
    state.sheetVersionIndex = Number(versionBtn.dataset.versionIndex) || 0;
    renderSheetVersion();
    return;
  }

  const episodeBtn = event.target.closest('[data-ep-url]');
  if (episodeBtn && state.sheetItem) {
    if (episodeBtn.disabled) return;
    const item = state.sheetItem;
    const url = episodeBtn.dataset.epUrl;
    const label = episodeBtn.dataset.epLabel || '';
    const server = episodeBtn.dataset.server || '';
    sendPlay(item, url, label, server).then((result) => {
      if (result.ok) {
        if (state.sheetItem === item) closeSheet();
        return;
      }
      if (state.sheetItem === item && state.sheetVersions.length && result.status === 422) {
        episodeBtn.disabled = true;
        episodeBtn.classList.add('is-unplayable');
        episodeBtn.title = 'Không phát được trên app';
      }
    });
    return;
  }

  if (event.target.closest('[data-retry-home]')) {
    loadHome();
    return;
  }

  if (event.target.closest('[data-retry-more]')) {
    if (state.list) {
      state.list.loading = false;
      loadMore();
    }
    return;
  }

  if (event.target.closest('[data-retry-search]')) {
    runSearch(state.lastSearch);
  }
});

els.sheetClose.addEventListener('click', closeSheet);
els.sheetWrap.addEventListener('click', (event) => {
  if (event.target === els.sheetWrap) closeSheet();
});
els.sheetFallback.addEventListener('click', () => {
  const action = state.sheetFallback;
  if (typeof action === 'function') action();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !els.sheetWrap.hidden) closeSheet();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshSession();
});

/* ------------------------------------------------------------------ */
/* khởi động                                                           */
/* ------------------------------------------------------------------ */

renderPresets();
refreshSession();
loadHome();
state.sessionTimer = setInterval(refreshSession, 5000);
