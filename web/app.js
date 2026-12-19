// Giao diện bốn màn: trang chủ (kệ phim) → duyệt danh mục → tìm → xem.
// Không có tên nguồn, không có URL, không có log. Server đã chọn sẵn bản đẹp
// nhất ở /api/best; ở đây chỉ còn việc phát và đổi tập.

const $ = (id) => document.getElementById(id);

const els = {
  form: $('searchForm'),
  q: $('q'),
  goBtn: $('goBtn'),
  chips: $('chips'),
  homeBtn: $('homeBtn'),
  lockBtn: $('lockBtn'),

  catbar: $('catbar'),
  filterBtn: $('filterBtn'),
  filters: $('filters'),
  fGenre: $('fGenre'),
  fRegion: $('fRegion'),
  fYear: $('fYear'),
  fClear: $('fClear'),
  fApply: $('fApply'),

  hero: $('hero'),
  home: $('home'),
  shelves: $('shelves'),

  browse: $('browse'),
  browseTitle: $('browseTitle'),
  browseSub: $('browseSub'),
  browseGrid: $('browseGrid'),
  moreWrap: $('moreWrap'),
  moreBtn: $('moreBtn'),

  results: $('results'),
  resultsTitle: $('resultsTitle'),
  resultsSub: $('resultsSub'),
  grid: $('grid'),
  skGrid: $('skGrid'),

  watch: $('watch'),
  stage: $('stage'),
  player: $('player'),
  video: $('video'),
  adMask: $('adMask'),
  subCover: $('subCover'),
  subLayer: $('subLayer'),
  subLine: $('subLine'),
  ctl: $('ctl'),
  ctlPlay: $('ctlPlay'),
  ctlSeek: $('ctlSeek'),
  ctlTime: $('ctlTime'),
  ctlDur: $('ctlDur'),
  ctlMute: $('ctlMute'),
  ctlVol: $('ctlVol'),
  ctlSpeed: $('ctlSpeed'),
  ctlSub: $('ctlSub'),
  ctlFull: $('ctlFull'),
  cover: $('cover'),
  coverImg: $('coverImg'),
  coverNote: $('coverNote'),
  stageLoad: $('stageLoad'),
  playBig: $('playBig'),
  wTitle: $('wTitle'),
  wMeta: $('wMeta'),
  wDesc: $('wDesc'),

  subRow: $('subRow'),
  subItems: $('subItems'),
  subNote: $('subNote'),
  subFile: $('subFile'),

  epRow: $('epRow'),
  epItems: $('epItems'),
  langRow: $('langRow'),
  langItems: $('langItems'),

  toast: $('toast'),
};

const state = {
  view: 'home',
  prevView: 'home',
  payload: null,
  pending: null,
  lastItem: null,
  url: '',
  blockedUrl: '',
  viewToken: 0,
  playToken: 0,
  tried: new Set(),
  hls: null,
  playAbort: null,
  seeking: false,
  adMaskPlace: null,
  subs: {
    cues: [],
    current: null,
    job: null,
    poll: 0,
    raf: 0,
    ready: true,
    source: '',
  },

  tabs: [],
  activeTab: '',
  shelves: [],
  facets: null,

  browse: {
    type: 'all',
    genre: '',
    region: '',
    year: '',
    page: 0,
    hasMore: true,
    loading: false,
  },
  browseLabel: '',
  browseSeen: new Set(),
};

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function proxyUrl(url, referer) {
  const params = new URLSearchParams({ url });
  if (referer) params.set('referer', referer);
  return `/api/proxy?${params.toString()}`;
}

/** Mọi gọi API đều đi qua đây: session hết hạn thì về cổng, không hiện lỗi lạ. */
async function api(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    toLogin();
    throw new Error('Cần đăng nhập');
  }
  return res;
}

function toLogin() {
  const back = location.pathname + location.search;
  location.replace(`/login.html?next=${encodeURIComponent(back)}`);
}

let toastTimer = null;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 5000);
}

/** Site titles carry a " | Thúng phim" tail. */
function cleanTitle(title) {
  const head = String(title || '').split('|')[0].trim();
  return head || 'Phim';
}

/** The synopsis is the origin's copy and names the origin in every sentence. */
function cleanDesc(text) {
  return String(text || '')
    .replace(/\s*(?:tại|trên|từ)\s+(?:thúng\s*phim|500phim(?:\.net)?)\b/gi, '')
    .replace(/\bthúng\s*phim\b/gi, '')
    .replace(/\b(?:thungphim(?:\.cv|\.homes)?|500phim(?:\.net)?)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/^[\s,.;-]+/, '')
    .trim();
}

/** "Thám Tử Lừng Danh Conan" và "tham tu lung danh conan" là một phim. */
function foldTitle(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function setBusy(isBusy, label) {
  els.goBtn.disabled = isBusy;
  els.goBtn.textContent = isBusy ? label : 'Tìm';
}

/* ------------------------------------------------------------------ */
/* thẻ phim                                                            */
/* ------------------------------------------------------------------ */

// One registry for every card on the page. The grid, the shelves and the
// browse pages all hand out the same markup, so one delegated handler covers
// them and no index ever points at the wrong array after an append.
let cardSeq = 0;
const cardItems = new Map();

function cardHtml(item) {
  const id = ++cardSeq;
  cardItems.set(id, item);

  const meta = [item.year, firstLang(item.lang)].filter(Boolean).join(' · ');
  const badge = item.episode || item.quality || '';
  const poster = item.poster
    ? `<img src="${escapeHtml(item.poster)}" alt="" loading="lazy" decoding="async">`
    : '<span class="card-noimg" aria-hidden="true">▤</span>';

  return `<button class="card" type="button" data-card="${id}">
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
      <span class="card-meta">${escapeHtml(meta || '')}</span>
    </span>
  </button>`;
}

function skeletonCards(count) {
  return Array.from({ length: count }, () => '<div class="sk sk-poster"></div>').join('');
}

/* ------------------------------------------------------------------ */
/* view switching                                                      */
/* ------------------------------------------------------------------ */

function show(view, opts = {}) {
  const changed = view !== state.view;
  if (changed) {
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (opts.push !== false) {
      try {
        const path = view === 'watch' && state.url ? `/?url=${encodeURIComponent(state.url)}` : '/';
        history.pushState({ view }, '', path);
      } catch {}
    }
  }
  if (!changed && view === 'watch' && opts.push !== false) {
    // Episode switches stay in the same view — refresh the deep-link in place.
    try {
      const path = state.url ? `/?url=${encodeURIComponent(state.url)}` : '/';
      history.replaceState({ view }, '', path);
    } catch {}
  }
  state.view = view;

  const isHome = view === 'home';
  els.home.hidden = !isHome;
  els.browse.hidden = view !== 'browse';
  els.results.hidden = view !== 'results';
  els.watch.hidden = view !== 'watch';
  els.homeBtn.hidden = isHome;

  document.body.classList.toggle('home', isHome);
  document.body.classList.toggle('watching', view === 'watch');
  document.body.classList.toggle('searched', view === 'results');

  if (view !== 'watch') document.title = '500phim — xem phim';
}

/* ------------------------------------------------------------------ */
/* danh mục: thanh tab + bảng lọc                                      */
/* ------------------------------------------------------------------ */

const FALLBACK_TABS = [
  { id: 'new', label: 'Mới cập nhật', query: { type: 'all' } },
  { id: 'series', label: 'Phim bộ', query: { type: 'series' } },
  { id: 'single', label: 'Phim lẻ', query: { type: 'single' } },
  { id: 'action', label: 'Hành động', query: { genre: 'hanh-dong' } },
  { id: 'horror', label: 'Kinh dị', query: { genre: 'kinh-di' } },
  { id: 'romance', label: 'Tình cảm', query: { genre: 'tinh-cam' } },
  { id: 'comedy', label: 'Hài hước', query: { genre: 'hai-huoc' } },
  { id: 'anime', label: 'Hoạt hình', query: { genre: 'hoat-hinh' } },
  { id: 'kdrama', label: 'Hàn Quốc', query: { region: 'han-quoc' } },
  { id: 'cdrama', label: 'Trung Quốc', query: { region: 'trung-quoc' } },
  { id: 'vietnam', label: 'Việt Nam', query: { region: 'viet-nam' } },
];

function renderCatbar() {
  const tabs = state.tabs.length ? state.tabs : FALLBACK_TABS;
  const items = tabs
    .map(
      (tab) =>
        `<button class="cat${tab.id === state.activeTab ? ' active' : ''}" type="button" data-tab="${escapeHtml(tab.id)}">${escapeHtml(tab.label)}</button>`
    )
    .join('');

  els.catbar.innerHTML = items;
}

function markCatbar() {
  els.catbar.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
}

function openFilters() {
  els.filters.hidden = false;
  els.filterBtn.setAttribute('aria-expanded', 'true');
}

function closeFilters() {
  els.filters.hidden = true;
  els.filterBtn.setAttribute('aria-expanded', 'false');
}

/** Some sources publish no genre/region/year menus; hide the empty pane then. */
function applyFacetAvailability() {
  const hasOptions = [els.fGenre, els.fRegion, els.fYear].some(
    (select) => select && select.options.length > 1
  );
  els.filterBtn.hidden = !hasOptions;
  if (!hasOptions) closeFilters();
}

function fillSelect(select, list, allLabel) {
  const options = list
    .map((entry) => `<option value="${escapeHtml(entry.slug)}">${escapeHtml(entry.label)}</option>`)
    .join('');
  select.innerHTML = `<option value="">${escapeHtml(allLabel)}</option>${options}`;
}

/**
 * A tab is just a preset for the filters. Keeping the selects in step means
 * picking a region while "Kinh dị" is open narrows horror instead of silently
 * dropping the genre.
 */
function syncFilters(query) {
  const set = (select, value) => {
    const wanted = String(value || '');
    const known = [...select.options].some((option) => option.value === wanted);
    select.value = known ? wanted : '';
  };
  set(els.fGenre, query.genre);
  set(els.fRegion, query.region);
  set(els.fYear, query.year);
}

async function loadFacets() {
  try {
    const res = await api('/api/facets');
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);

    state.facets = data;
    state.tabs = Array.isArray(data.tabs) && data.tabs.length ? data.tabs : FALLBACK_TABS;
    renderCatbar();
    fillSelect(els.fGenre, data.genres || [], 'Tất cả thể loại');
    fillSelect(els.fRegion, data.regions || [], 'Tất cả quốc gia');
    fillSelect(els.fYear, data.years || [], 'Tất cả năm');
    applyFacetAvailability();
  } catch {
    // The shelves still work without the menus; the chips cover discovery.
    state.tabs = FALLBACK_TABS;
    renderCatbar();
    applyFacetAvailability();
  }
}

/* ------------------------------------------------------------------ */
/* trang chủ: kệ phim                                                  */
/* ------------------------------------------------------------------ */

async function loadHome() {
  els.shelves.innerHTML = `<div class="sk-row">${skeletonCards(6)}</div>`;

  // The first request after a deploy pays the function's cold start; one
  // silent retry keeps a slow boot from looking like an empty library.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await api('/api/home');
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);

      state.shelves = data.shelves || [];
      renderShelves(state.shelves);
      return;
    } catch (err) {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      els.shelves.innerHTML = `<p class="empty-note">Chưa tải được danh mục. <button class="link-btn" type="button" data-retry-home>Thử lại</button></p>`;
      toast(`Không tải được danh mục: ${friendlyError(err.message)}`);
    }
  }
}

function renderShelves(shelves) {
  if (!shelves.length) {
    els.shelves.innerHTML = '<p class="empty-note">Danh mục đang trống.</p>';
    return;
  }

  els.shelves.innerHTML = shelves
    .map(
      (shelf) => `<section class="shelf">
        <div class="shelf-head">
          <h2>${escapeHtml(shelf.label)}</h2>
          <button class="shelf-more" type="button" data-shelf-more="${escapeHtml(shelf.id)}">Xem tất cả</button>
        </div>
        <div class="shelf-row">${shelf.items.map(cardHtml).join('')}</div>
      </section>`
    )
    .join('');
}

/* ------------------------------------------------------------------ */
/* duyệt danh mục                                                      */
/* ------------------------------------------------------------------ */

async function browse(query, label) {
  state.activeTab = query.tabId || '';
  markCatbar();

  state.browse = {
    type: query.type === 'series' || query.type === 'single' ? query.type : 'all',
    genre: query.genre || '',
    region: query.region || '',
    year: query.year || '',
    page: 0,
    hasMore: true,
    loading: false,
  };
  state.browseLabel = label || 'Phim';
  state.browseSeen = new Set();
  syncFilters(state.browse);

  show('browse');
  els.browseTitle.textContent = state.browseLabel;
  els.browseSub.textContent = 'Đang tải…';
  els.browseGrid.innerHTML = skeletonCards(12);
  els.moreWrap.hidden = true;

  await loadMore();
}

async function loadMore() {
  const b = state.browse;
  if (b.loading || !b.hasMore) return;

  b.loading = true;
  els.moreBtn.disabled = true;
  els.moreBtn.textContent = 'Đang tải…';

  try {
    const page = b.page + 1;
    const params = new URLSearchParams({ type: b.type, page: String(page) });
    if (b.genre) params.set('genre', b.genre);
    if (b.region) params.set('region', b.region);
    if (b.year) params.set('year', b.year);

    const res = await api(`/api/list?${params.toString()}`);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);

    const fresh = [];
    for (const item of data.items || []) {
      const key = foldTitle(item.title);
      if (!key || state.browseSeen.has(key)) continue;
      state.browseSeen.add(key);
      fresh.push(item);
    }

    b.page = page;
    b.hasMore = Boolean(data.hasMore);

    if (page === 1) els.browseGrid.innerHTML = '';
    els.browseGrid.insertAdjacentHTML('beforeend', fresh.map(cardHtml).join(''));

    if (!state.browseSeen.size) {
      els.browseGrid.innerHTML = '<p class="empty-note">Không có phim nào ở mục này.</p>';
      els.browseSub.textContent = '';
    } else {
      const count = data.total
        ? `${data.total.toLocaleString('vi-VN')} phim`
        : `${state.browseSeen.size} phim`;
      els.browseSub.textContent = count;
    }

    els.moreWrap.hidden = !b.hasMore;
  } catch (err) {
    if (!state.browseSeen.size) {
      els.browseGrid.innerHTML = `<p class="empty-note">Không tải được danh sách. <button class="link-btn" type="button" data-retry-more>Thử lại</button></p>`;
    }
    toast(`Không tải được danh sách: ${friendlyError(err.message)}`);
  } finally {
    b.loading = false;
    els.moreBtn.disabled = false;
    els.moreBtn.textContent = 'Tải thêm';
  }
}

/* ------------------------------------------------------------------ */
/* search                                                              */
/* ------------------------------------------------------------------ */

async function runSearch(query) {
  state.prevView = 'results';
  show('results');
  closeFilters();

  els.resultsTitle.textContent = query;
  els.resultsSub.textContent = 'Đang tìm…';
  els.grid.innerHTML = '';
  els.skGrid.hidden = false;
  els.skGrid.innerHTML = skeletonCards(12);
  setBusy(true, 'Đang tìm…');

  try {
    const res = await api(`/api/search?q=${encodeURIComponent(query)}`);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);

    els.skGrid.hidden = true;
    els.grid.innerHTML = (data.items || []).map(cardHtml).join('');
    els.resultsSub.textContent = data.items?.length
      ? `${data.items.length} phim`
      : 'Không có kết quả nào — thử tên khác.';
  } catch (err) {
    els.skGrid.hidden = true;
    toast(`Không tìm được: ${friendlyError(err.message)}`);
    els.resultsSub.textContent = 'Thử lại giúp mình nhé.';
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* watch                                                               */
/* ------------------------------------------------------------------ */

async function open(url, item) {
  if (state.view !== 'watch') state.prevView = state.view;

  const token = ++state.viewToken;
  state.url = url;
  state.payload = null;
  state.pending = item || null;
  state.tried.clear();
  destroyPlayer();

  show('watch');
  els.cover.hidden = true;
  els.stageLoad.hidden = false;
  els.wTitle.textContent = 'Đang chuẩn bị…';
  els.wMeta.innerHTML = '';
  els.wDesc.textContent = '';
  els.epRow.hidden = true;
  els.langRow.hidden = true;

  try {
    const res = await api('/api/best', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json().catch(() => null);
    if (token !== state.viewToken) return;
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);

    state.payload = data;
    state.lastItem = {
      title: cleanTitle(data.page?.title),
      poster: data.page?.poster || '',
      year: '',
      lang: '',
    };
    renderWatch(data);
    playCandidate(data.best, data);
    loadSubsFor(url);
  } catch (err) {
    if (token !== state.viewToken) return;
    els.stageLoad.hidden = true;
    els.cover.hidden = false;
    els.coverNote.textContent = 'Bấm để thử lại';

    const fallback = item || state.lastItem || {};
    els.wTitle.textContent = fallback.title || 'Không mở được phim này';
    els.wDesc.textContent = 'Trang phim đang chậm hoặc từ chối kết nối. Bấm nút phát để thử lại.';

    const poster = fallback.poster || '';
    els.coverImg.style.backgroundImage = poster ? `url("${poster}")` : 'none';

    const tags = [];
    if (fallback.year) tags.push(`<span class="tag">${escapeHtml(fallback.year)}</span>`);
    const lang = firstLang(fallback.lang);
    if (lang) tags.push(`<span class="tag">${escapeHtml(lang)}</span>`);
    els.wMeta.innerHTML = tags.join('');

    toast(friendlyError(err.message));
  }
}

/** Origin errors carry server vocabulary; the page shows plain Vietnamese. */
function friendlyError(message) {
  const text = String(message || '');
  if (/thời gian chờ|timeout|abort/i.test(text)) return 'Trang phim phản hồi quá chậm';
  if (/khu vực|geo/i.test(text)) return 'Nguồn phim chỉ mở được từ mạng Việt Nam';
  if (/HTTP 5\d\d/.test(text)) return 'Trang phim đang lỗi';
  if (/HTTP 4\d\d/.test(text)) return 'Trang phim từ chối yêu cầu';
  if (/không có nguồn phát/i.test(text)) return 'Phim này chưa có bản phát';
  return text || 'Không mở được phim';
}

function renderWatch(data) {
  const page = data.page || {};
  const filmTitle = cleanTitle(page.title);
  els.wTitle.textContent = filmTitle;
  document.title = filmTitle ? `${filmTitle} — 500phim` : '500phim — xem phim';
  els.wDesc.textContent = cleanDesc(page.description);

  const tags = [];
  if (data.best?.quality && data.best.quality !== 'Embed') {
    tags.push(`<span class="tag gold">${escapeHtml(data.best.quality)}</span>`);
  }
  if (data.languages.length > 1) {
    const active = data.languages.find((l) => l.url === data.best.url) || data.languages[0];
    tags.push(`<span class="tag">${escapeHtml(titleCase(active.lang))}</span>`);
  }
  if (data.episodes.length) {
    tags.push(`<span class="tag">${data.episodes.length} tập</span>`);
  }
  els.wMeta.innerHTML = tags.join('');

  if (page.poster) {
    els.coverImg.style.backgroundImage = `url("${page.poster}")`;
  } else {
    els.coverImg.style.backgroundImage = 'none';
  }

  renderEpisodes(data);
  renderLanguages(data);
  renderSubControls();
}

function renderEpisodes(data) {
  if (!data.episodes.length) {
    els.epRow.hidden = true;
    els.epItems.innerHTML = '';
    return;
  }
  els.epRow.hidden = false;
  const many = data.episodes.length > 30;
  els.epItems.className = `picker-items${many ? ' scroll' : ''}`;
  els.epItems.innerHTML = data.episodes
    .map((ep) => {
      const active = sameUrl(ep.url, state.url) || ep.active;
      return `<button class="pill num${active ? ' active' : ''}" type="button"
                data-ep="${escapeHtml(ep.url)}">${escapeHtml(shortLabel(ep.label))}</button>`;
    })
    .join('');
}

function renderLanguages(data) {
  if (data.languages.length < 2) {
    els.langRow.hidden = true;
    els.langItems.innerHTML = '';
    return;
  }
  els.langRow.hidden = false;
  els.langItems.innerHTML = data.languages
    .map(
      (lang) =>
        `<button class="pill${lang.url === data.best.url ? ' active' : ''}" type="button"
           data-lang="${escapeHtml(lang.url)}">${escapeHtml(titleCase(lang.lang))}</button>`
    )
    .join('');
}

function titleCase(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Vietsub + Lồng Tiếng + Thuyết Minh" → "Vietsub". */
function firstLang(value) {
  return String(value || '').split('+')[0].trim();
}

/** "Tập 12" → "12"; anything else stays whole. */
function shortLabel(label) {
  const hit = String(label || '').match(/^tập\s*(\d+)$/i);
  return hit ? hit[1] : label;
}

function sameUrl(a, b) {
  if (!a || !b) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

/* ------------------------------------------------------------------ */
/* playback                                                            */
/* ------------------------------------------------------------------ */

/**
 * Phụ đề của ba nguồn này là chữ burn trong khung hình — không playlist nào
 * mang track .vtt rời (đã quét 9 phim, cả ba host: 0 EXT-X-MEDIA). Nên "cỡ chữ"
 * chỉ có một cách thật: phóng to phần hình, neo đáy để dòng phụ đề không trôi
 * khỏi màn hình. Dùng `object-view-box` để cắt-khung-hình chứ không scale phần
 * tử: thanh điều khiển của trình duyệt giữ nguyên cỡ và vẫn bấm được.
 */
/* ------------------------------------------------------------------ */
/* phụ đề                                                              */
/* ------------------------------------------------------------------ */

// Ba nguồn phim này không phát track phụ đề rời: đo 9 phim, 0 EXT-X-MEDIA, và
// trang xem nào cũng để trống trường phụ đề. Chữ Việt nằm sẵn trong khung hình,
// nên không có gì để chỉnh cỡ. Muốn có phụ đề to nhỏ tuỳ ý thì phải dựng track
// chữ thật: máy chủ đọc chữ burn trong hình (hoặc nghe tiếng nếu hình không có
// chữ), hoặc người xem tải .srt lên.
//
// Lớp chữ nằm ngoài thẻ <video> nên phủ đúng khung hình thật, không phủ hộp
// 16:9 — phim 2.4:1 vẫn khớp. Dải phụ đề gốc bị che bằng một tấm mờ, không cắt
// khung nào.

const SUB_PREF_KEY = 'pc_subs';
const SUB_SIZES = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
const SUB_BG = ['dim', 'soft', 'none'];
const SUB_BG_LABEL = { dim: 'đậm', soft: 'nhạt', none: 'không' };
const SUB_BAND = 0.16;

const subPrefs = readSubPrefs();

function readSubPrefs() {
  const base = { on: true, size: 4, bg: 'dim', pos: 'low', cover: true, delay: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(SUB_PREF_KEY) || '{}');
    const size = Number.isInteger(raw.size) ? raw.size : base.size;
    const delay = Number(raw.delay);
    return {
      on: raw.on !== false,
      size: Math.min(SUB_SIZES.length - 1, Math.max(0, size)),
      bg: SUB_BG.includes(raw.bg) ? raw.bg : base.bg,
      pos: raw.pos === 'high' ? 'high' : 'low',
      cover: raw.cover !== false,
      // Người xem đã tự bấm nút che thì đừng bật lại hộ.
      coverTouched: raw.coverTouched === true,
      delay: Number.isFinite(delay) ? Math.max(-10, Math.min(10, delay)) : 0,
    };
  } catch {
    return base;
  }
}

function saveSubPrefs() {
  try {
    localStorage.setItem(SUB_PREF_KEY, JSON.stringify(subPrefs));
  } catch {
    /* chế độ riêng tư chặn localStorage */
  }
}

/** Khung hình thật của video bên trong hộp, đã trừ viền đen. */
function videoRect() {
  const box = els.stage.getBoundingClientRect();
  if (!box.width || !box.height) return null;

  const video = els.video;
  const ar =
    video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;

  let w = box.width;
  let h = box.width / ar;
  if (h > box.height) {
    h = box.height;
    w = box.height * ar;
  }

  return { left: (box.width - w) / 2, top: (box.height - h) / 2, w, h };
}

function subFontPx(rect) {
  const height = rect ? rect.h : els.stage.clientHeight || 360;
  return Math.max(11, Math.round(height * 0.052 * SUB_SIZES[subPrefs.size]));
}

function positionOverlays() {
  const rect = videoRect();
  if (!rect) {
    els.subLayer.hidden = true;
    els.subCover.hidden = true;
    return;
  }

  els.subLayer.style.left = `${rect.left}px`;
  els.subLayer.style.top = `${rect.top}px`;
  els.subLayer.style.width = `${rect.w}px`;
  els.subLayer.style.height = `${rect.h}px`;
  els.subLayer.style.setProperty('--sub-px', `${subFontPx(rect)}px`);
  // Padding phần trăm tính theo chiều rộng khung, không theo chiều cao, nên phải
  // quy ra px từ chiều cao thật của hình — nếu không, phim rộng làm chữ trôi lên.
  const padPx = Math.round(rect.h * (subPrefs.pos === 'high' ? 0.22 : 0.07));
  els.subLayer.style.setProperty('--sub-pad', `${padPx}px`);
  els.subLayer.dataset.bg = subPrefs.bg;

  const bandH = Math.round(rect.h * SUB_BAND);
  els.subCover.style.left = `${rect.left}px`;
  els.subCover.style.width = `${rect.w}px`;
  els.subCover.style.top = `${rect.top + rect.h - bandH}px`;
  els.subCover.style.height = `${bandH}px`;

  if (state.adMaskPlace) state.adMaskPlace();
}

/** Cue đang chứa thời điểm `time`, tìm nhị phân trên mảng đã sắp theo `s`. */
function cueAt(time) {
  const cues = state.subs.cues;
  let lo = 0;
  let hi = cues.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (time < cue.s) hi = mid - 1;
    else if (time >= cue.e) lo = mid + 1;
    else return cue;
  }
  return null;
}

function showCue(cue) {
  state.subs.current = cue;
  els.subLine.textContent = cue.t;
  els.subLayer.hidden = false;
  els.subCover.hidden = !subPrefs.cover;
}

function hideCue() {
  state.subs.current = null;
  els.subLayer.hidden = true;
  els.subCover.hidden = true;
}

function syncSubs() {
  if (!subPrefs.on || !state.subs.cues.length || els.player.hidden) {
    if (state.subs.current) hideCue();
    return;
  }

  const cue = cueAt(els.video.currentTime + subPrefs.delay);
  if (!cue) {
    if (state.subs.current) hideCue();
    return;
  }
  if (cue === state.subs.current) return;
  showCue(cue);
}

function pumpSubs() {
  const token = state.playToken;
  cancelAnimationFrame(state.subs.raf);

  const step = () => {
    if (token !== state.playToken) return;
    syncSubs();
    state.subs.raf = requestAnimationFrame(step);
  };
  state.subs.raf = requestAnimationFrame(step);
}

function formatDelay(value) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1).replace('.', ',')}s`;
}

function renderSubControls() {
  const cues = state.subs.cues;
  const has = cues.length > 0;
  const job = state.subs.job;
  const parts = [];

  parts.push(
    `<button class="pill${has && subPrefs.on ? ' active' : ''}" type="button" data-sub="toggle"${
      has ? '' : ' disabled'
    }>${has && subPrefs.on ? 'Đang bật' : 'Đang tắt'}</button>`
  );

  if (has) {
    parts.push(
      `<span class="sub-group">` +
        `<button class="pill num" type="button" data-sub="smaller" aria-label="Chữ nhỏ hơn">−</button>` +
        `<span class="sub-value">${Math.round(SUB_SIZES[subPrefs.size] * 100)}%</span>` +
        `<button class="pill num" type="button" data-sub="bigger" aria-label="Chữ lớn hơn">+</button>` +
        `</span>`
    );
    parts.push(`<button class="pill" type="button" data-sub="bg">Nền ${SUB_BG_LABEL[subPrefs.bg]}</button>`);
    parts.push(
      `<button class="pill" type="button" data-sub="pos">${subPrefs.pos === 'low' ? 'Sát đáy' : 'Nâng cao'}</button>`
    );
    parts.push(
      `<button class="pill${subPrefs.cover ? ' active' : ''}" type="button" data-sub="cover">Che chữ gốc</button>`
    );
    parts.push(`<button class="pill num" type="button" data-sub="earlier" aria-label="Sớm hơn nửa giây">−0,5s</button>`);
    if (subPrefs.delay !== 0) {
      parts.push(`<button class="pill" type="button" data-sub="delay-reset">Lệch ${formatDelay(subPrefs.delay)}</button>`);
    }
    parts.push(`<button class="pill num" type="button" data-sub="later" aria-label="Muộn hơn nửa giây">+0,5s</button>`);
  }

  parts.push(`<button class="pill" type="button" data-sub="upload">Tải .srt</button>`);

  if (!has && !job) {
    parts.push(`<button class="pill primary" type="button" data-sub="make">Dựng phụ đề</button>`);
  }

  els.subItems.innerHTML = parts.join('');
  els.ctlSub.classList.toggle('on', has && subPrefs.on);
  renderSubNote();
}

function renderSubNote() {
  const job = state.subs.job;
  const has = state.subs.cues.length > 0;

  if (job) {
    const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
    const note = job.note ? ` · ${escapeHtml(job.note)}` : '';
    els.subNote.innerHTML =
      `${escapeHtml(job.stage || 'Đang dựng')}` +
      `<span class="sub-bar"><i style="width:${pct}%"></i></span>` +
      `${pct.toFixed(0)}%${note}`;
    return;
  }

  if (has) {
    const how = state.subs.source === 'ocr' ? 'đọc từ hình' : state.subs.source === 'upload' ? 'tải lên' : 'nghe tiếng';
    els.subNote.textContent = `Phụ đề tiếng Việt · ${state.subs.cues.length} dòng (${how}) · đổi cỡ chữ bằng nút − và +`;
    return;
  }

  els.subNote.textContent = state.subs.ready
    ? 'Tập này chưa có phụ đề. Bấm "Dựng phụ đề" — máy chủ đọc chữ trong hình hoặc nghe tiếng, mất vài phút.'
    : 'Máy chủ chưa cài bộ dựng phụ đề.';
}

async function loadSubsFor(url) {
  clearTimeout(state.subs.poll);
  state.subs.poll = 0;
  state.subs.cues = [];
  state.subs.job = null;
  state.subs.current = null;
  state.subs.source = '';
  hideCue();
  renderSubControls();

  try {
    const res = await api(`/api/subs?url=${encodeURIComponent(url)}`);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (state.url !== url) return;

    state.subs.ready = data.ready !== false;
    state.subs.job = data.job || null;

    if (data.missing) {
      renderSubControls();
      if (state.subs.job) pollSubsJob(state.subs.job.id, url);
      return;
    }

    state.subs.cues = data.cues || [];
    state.subs.source = data.source || '';
    // Phụ đề đọc từ hình thì chữ gốc vẫn nằm dưới khung. Bật sẵn tấm che để
    // không thấy hai lớp chữ chồng nhau khi bản đọc lệch một dấu.
    if (data.source === 'ocr' && !subPrefs.coverTouched) {
      subPrefs.cover = true;
      els.subCover.hidden = false;
    }
    subPrefs.on = true;
    renderSubControls();
    positionOverlays();
    syncSubs();
  } catch {
    if (state.url !== url) return;
    els.subNote.textContent = 'Không tải được phụ đề của tập này.';
  }
}

async function startSubsJob() {
  const url = state.url;
  if (!url || state.subs.job) return;

  els.subNote.textContent = 'Đang bắt đầu dựng phụ đề…';

  try {
    const res = await api('/api/subs/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, title: els.wTitle.textContent }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (state.url !== url) return;

    if (data.cached) {
      await loadSubsFor(url);
      return;
    }

    state.subs.job = data.job;
    renderSubControls();
    pollSubsJob(data.job.id, url);
  } catch (err) {
    state.subs.job = null;
    renderSubControls();
    toast(friendlyError(err.message));
  }
}

function pollSubsJob(id, url) {
  clearTimeout(state.subs.poll);

  const tick = async () => {
    if (state.url !== url) return;

    try {
      const res = await api(`/api/subs/job?id=${encodeURIComponent(id)}`);
      if (res.status === 404) {
        state.subs.job = null;
        renderSubControls();
        return;
      }
      const data = await res.json().catch(() => null);
      if (!data?.ok) throw new Error('bad');

      state.subs.job = data.job;
      renderSubControls();

      if (data.job.status === 'done') {
        state.subs.job = null;
        await loadSubsFor(url);
        return;
      }
      if (data.job.status === 'error') {
        state.subs.job = null;
        renderSubControls();
        toast(`Không dựng được phụ đề: ${data.job.error}`);
        return;
      }
    } catch {
      /* mạng chập — thử lại */
    }

    state.subs.poll = setTimeout(tick, 2500);
  };

  state.subs.poll = setTimeout(tick, 1200);
}

async function uploadSubsFile(file) {
  if (!file) return;
  const url = state.url;
  if (!url) return;

  els.subNote.textContent = 'Đang đọc file phụ đề…';

  try {
    const text = await file.text();
    const res = await api('/api/subs/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, text, title: els.wTitle.textContent }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (state.url !== url) return;

    await loadSubsFor(url);
    toast(`Đã nhận ${data.cues} dòng phụ đề`);
  } catch (err) {
    renderSubControls();
    toast(friendlyError(err.message));
  }
}

els.subFile.addEventListener('change', () => {
  const file = els.subFile.files?.[0];
  if (file) uploadSubsFile(file);
});

function handleSubAction(action) {
  const has = state.subs.cues.length > 0;

  switch (action) {
    case 'toggle':
      if (!has) return;
      subPrefs.on = !subPrefs.on;
      break;

    case 'bigger':
    case 'smaller': {
      if (!has) return;
      const step = action === 'bigger' ? 1 : -1;
      subPrefs.size = Math.min(SUB_SIZES.length - 1, Math.max(0, subPrefs.size + step));
      positionOverlays();
      break;
    }

    case 'bg':
      subPrefs.bg = SUB_BG[(SUB_BG.indexOf(subPrefs.bg) + 1) % SUB_BG.length];
      positionOverlays();
      break;

    case 'pos':
      subPrefs.pos = subPrefs.pos === 'low' ? 'high' : 'low';
      positionOverlays();
      break;

    case 'cover':
      subPrefs.cover = !subPrefs.cover;
      subPrefs.coverTouched = true;
      els.subCover.hidden = !subPrefs.cover || !state.subs.current;
      break;

    case 'earlier':
    case 'later': {
      const delta = action === 'later' ? 0.5 : -0.5;
      subPrefs.delay = Math.max(-10, Math.min(10, Math.round((subPrefs.delay + delta) * 10) / 10));
      state.subs.current = null;
      break;
    }

    case 'delay-reset':
      subPrefs.delay = 0;
      state.subs.current = null;
      break;

    case 'make':
      startSubsJob();
      return;

    case 'upload':
      els.subFile.value = '';
      els.subFile.click();
      return;

    default:
      return;
  }

  saveSubPrefs();
  renderSubControls();

  if (subPrefs.on) syncSubs();
  else hideCue();
}

/* ------------------------------------------------------------------ */
/* playback                                                            */
/* ------------------------------------------------------------------ */

function playCandidate(candidate, payload) {
  if (!candidate) return;
  state.tried.add(candidate.url);

  destroyPlayer();
  const token = state.playToken;
  state.blockedUrl = '';
  state.playAbort = new AbortController();

  els.cover.hidden = true;
  els.stageLoad.hidden = false;

  const referer = payload.referer || '';

  if (candidate.kind === 'embed') {
    els.player.hidden = true;
    els.subRow.hidden = true;
    hideCue();

    if (candidate.blocked) {
      state.blockedUrl = candidate.url;
      els.stageLoad.hidden = true;
      els.cover.hidden = false;
      els.coverNote.textContent = 'Nguồn này chặn nhúng — bấm để mở tab mới';
      return;
    }

    const frame = document.createElement('iframe');
    frame.src = candidate.url;
    frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'no-referrer';
    frame.addEventListener('load', () => {
      if (token === state.playToken) els.stageLoad.hidden = true;
    });
    els.stage.appendChild(frame);

    // An embed paints its own loading state and can take many seconds to fire
    // `load`; holding a spinner over it the whole time looks broken.
    setTimeout(() => {
      if (token === state.playToken) els.stageLoad.hidden = true;
    }, 800);
    return;
  }

  els.player.hidden = false;
  els.subRow.hidden = false;

  const video = els.video;
  bindVideoEvents(token, payload);
  positionOverlays();
  pumpSubs();

  if (candidate.kind === 'hls' && payload.masks?.length) mountAdMask(payload.masks);

  if (candidate.kind === 'hls' && window.Hls?.isSupported()) {
    const hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
    state.hls = hls;

    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token !== state.playToken) return;
      els.stageLoad.hidden = true;
      video.play().catch(showCoverPrompt);
    });

    hls.on(window.Hls.Events.ERROR, (_evt, detail) => {
      if (token !== state.playToken || !detail.fatal) return;
      if (detail.response?.code === 401) return toLogin();
      tryNext(payload);
    });

    hls.loadSource(proxyUrl(candidate.url, referer));
    hls.attachMedia(video);
    return;
  }

  video.src = proxyUrl(candidate.url, referer);
  video.addEventListener(
    'loadedmetadata',
    () => {
      if (token !== state.playToken) return;
      els.stageLoad.hidden = true;
      video.play().catch(showCoverPrompt);
    },
    { signal: state.playAbort.signal }
  );
}

/** Gắn sự kiện cho thẻ video dùng chung; mỗi lượt phát một AbortController. */
function bindVideoEvents(token, payload) {
  const signal = state.playAbort.signal;
  const video = els.video;

  video.addEventListener(
    'playing',
    () => {
      if (token !== state.playToken) return;
      els.cover.hidden = true;
      els.stageLoad.hidden = true;
      pokeControls();
    },
    { signal }
  );

  video.addEventListener(
    'error',
    () => {
      if (token === state.playToken) tryNext(payload);
    },
    { signal }
  );

  video.addEventListener(
    'loadedmetadata',
    () => {
      positionOverlays();
      updateDuration();
      updatePlayIcon();
    },
    { signal }
  );

  video.addEventListener('timeupdate', updateTime, { signal });
  video.addEventListener('durationchange', updateDuration, { signal });
  video.addEventListener('play', () => {
    updatePlayIcon();
    pokeControls();
  }, { signal });
  video.addEventListener('pause', updatePlayIcon, { signal });
  video.addEventListener('ended', updatePlayIcon, { signal });
  video.addEventListener('click', togglePlay, { signal });
  video.addEventListener('dblclick', toggleFullscreen, { signal });
  video.addEventListener('volumechange', updateVolumeIcon, { signal });
}

/**
 * The sponsor banner is burned into the film's own frames for a stretch, so
 * cutting it would cut film. Cover the band instead: the video keeps every
 * frame, the player paints a blurred strip over the top of the picture for as
 * long as the banner lasts.
 */
function mountAdMask(masks) {
  const mask = els.adMask;
  mask.hidden = true;

  const place = () => {
    const rect = videoRect();
    if (!rect) return;
    mask.style.left = `${rect.left}px`;
    mask.style.top = `${rect.top}px`;
    mask.style.width = `${rect.w}px`;
    mask.style.height = `${rect.h * BANNER_BAND}px`;
  };

  const sync = () => {
    const t = els.video.currentTime;
    const inside = masks.some((m) => t >= m.start - 0.2 && t <= m.end + 0.2);
    if (inside === !mask.hidden) return;
    mask.hidden = !inside;
    if (inside) place();
  };

  state.adMaskPlace = () => {
    place();
    sync();
  };

  const signal = state.playAbort.signal;
  els.video.addEventListener('timeupdate', sync, { signal });
  els.video.addEventListener('seeked', sync, { signal });
  place();
  sync();
}

/** Share of the video height the sponsor banner occupies, plus margin. */
const BANNER_BAND = 0.15;

/** Autoplay refused — leave the poster up with a button that works. */
function showCoverPrompt() {
  els.stageLoad.hidden = true;
  els.cover.hidden = false;
  els.coverNote.textContent = 'Bấm để phát';
}

/** Next candidate not yet attempted, or the cover with a retry note. */
function tryNext(payload) {
  const chain = [payload.best, ...payload.alternatives].filter(Boolean);
  const next = chain.find((c) => !state.tried.has(c.url));

  if (next) {
    playCandidate(next, payload);
    return;
  }

  destroyPlayer();
  els.stageLoad.hidden = true;
  els.cover.hidden = false;
  els.coverNote.textContent = 'Bản này đang lỗi — bấm để thử lại';
}

function stageVideo() {
  return els.player.hidden ? null : els.video;
}

function destroyPlayer() {
  state.playToken++;
  cancelAnimationFrame(state.subs.raf);

  if (state.playAbort) {
    try {
      state.playAbort.abort();
    } catch {
      /* đã huỷ */
    }
    state.playAbort = null;
  }

  if (state.hls) {
    try {
      state.hls.destroy();
    } catch {
      /* already torn down */
    }
    state.hls = null;
  }

  const video = els.video;
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    /* phần tử chưa sẵn sàng */
  }

  els.player.hidden = true;
  els.player.classList.remove('idle');
  els.stage.querySelectorAll('iframe').forEach((node) => node.remove());
  els.adMask.hidden = true;
  state.adMaskPlace = null;
  hideCue();
}

/* ------------------------------------------------------------------ */
/* player controls                                                     */
/* ------------------------------------------------------------------ */

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function updateTime() {
  const video = els.video;
  els.ctlTime.textContent = formatTime(video.currentTime);

  if (!state.seeking) {
    const duration = video.duration;
    const ratio = duration > 0 ? video.currentTime / duration : 0;
    els.ctlSeek.value = String(Math.round(Math.min(1, Math.max(0, ratio)) * 1000));
  }
}

function updateDuration() {
  const duration = els.video.duration;
  els.ctlDur.textContent = formatTime(Number.isFinite(duration) ? duration : 0);
}

function updatePlayIcon() {
  const paused = els.video.paused;
  els.ctlPlay.querySelector('.ico-play').toggleAttribute('hidden', !paused);
  els.ctlPlay.querySelector('.ico-pause').toggleAttribute('hidden', paused);
  els.ctlPlay.setAttribute('aria-label', paused ? 'Phát' : 'Tạm dừng');
}

function updateVolumeIcon() {
  const video = els.video;
  els.ctlMute.style.opacity = video.muted || video.volume === 0 ? '0.45' : '1';
  els.ctlVol.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
}

function togglePlay() {
  const video = els.video;
  if (els.player.hidden) return;
  if (video.paused) video.play().catch(showCoverPrompt);
  else video.pause();
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  if (els.stage.requestFullscreen) {
    els.stage.requestFullscreen().catch(() => {});
  }
}

let controlsTimer = 0;

function pokeControls() {
  els.player.classList.remove('idle');
  clearTimeout(controlsTimer);
  controlsTimer = setTimeout(() => {
    if (!els.video.paused) els.player.classList.add('idle');
  }, 2600);
}

els.ctlPlay.addEventListener('click', togglePlay);
els.ctlSub.addEventListener('click', () => {
  if (!state.subs.cues.length) return;
  subPrefs.on = !subPrefs.on;
  saveSubPrefs();
  if (!subPrefs.on) hideCue();
  else syncSubs();
  renderSubControls();
});
els.ctlFull.addEventListener('click', toggleFullscreen);

const SPEED_STEPS = [1, 1.25, 1.5, 1.75, 2];

function applySpeed(rate) {
  els.video.defaultPlaybackRate = rate;
  els.video.playbackRate = rate;
  els.ctlSpeed.textContent = `${rate}×`;
  els.ctlSpeed.classList.toggle('on', rate !== 1);
  try { localStorage.setItem('pc_speed', String(rate)); } catch {}
}

els.ctlSpeed.addEventListener('click', () => {
  const cur = SPEED_STEPS.indexOf(els.video.playbackRate);
  applySpeed(SPEED_STEPS[(cur + 1) % SPEED_STEPS.length]);
});

try {
  const savedSpeed = parseFloat(localStorage.getItem('pc_speed'));
  if (SPEED_STEPS.includes(savedSpeed)) applySpeed(savedSpeed);
} catch {}
els.ctlMute.addEventListener('click', () => {
  els.video.muted = !els.video.muted;
  updateVolumeIcon();
});
els.ctlVol.addEventListener('input', () => {
  els.video.volume = Number(els.ctlVol.value) / 100;
  els.video.muted = Number(els.ctlVol.value) === 0;
  updateVolumeIcon();
});

els.ctlSeek.addEventListener('pointerdown', () => {
  state.seeking = true;
});
els.ctlSeek.addEventListener('pointerup', () => {
  state.seeking = false;
});
els.ctlSeek.addEventListener('input', () => {
  const duration = els.video.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  els.video.currentTime = (Number(els.ctlSeek.value) / 1000) * duration;
  els.ctlTime.textContent = formatTime(els.video.currentTime);
});

els.stage.addEventListener('pointermove', pokeControls);
els.stage.addEventListener('pointerleave', () => {
  if (!els.video.paused) els.player.classList.add('idle');
});

document.addEventListener('fullscreenchange', () => {
  positionOverlays();
  setTimeout(positionOverlays, 150);
});

window.addEventListener('resize', () => {
  if (!els.player.hidden) positionOverlays();
});

function retryPlay() {
  const data = state.payload;

  // The crawl itself failed — there is nothing mounted to resume.
  if (!data) {
    if (state.url) open(state.url, state.pending);
    return;
  }

  if (state.blockedUrl) {
    window.open(state.blockedUrl, '_blank', 'noopener');
    return;
  }

  // The stream is already mounted and merely paused (autoplay refusal) —
  // resuming is instant; only a dead stage needs a fresh candidate.
  const video = stageVideo();
  if (video && (state.hls || video.currentSrc || video.src)) {
    els.cover.hidden = true;
    video.play().catch(() => {});
    return;
  }

  state.tried.clear();
  els.coverNote.textContent = '';
  playCandidate(data.best, data);
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const raw = els.q.value.trim();
  if (!raw) return;

  if (looksLikeUrl(raw)) {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    els.q.value = url;
    open(url);
  } else {
    runSearch(raw);
  }
});

els.chips.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-q]');
  if (!btn) return;
  els.q.value = btn.dataset.q;
  runSearch(btn.dataset.q);
});

// Một handler cho mọi thẻ phim trên trang: kệ, lưới duyệt, kết quả tìm.
document.addEventListener('click', (event) => {
  const card = event.target.closest('[data-card]');
  if (card) {
    const item = cardItems.get(Number(card.dataset.card));
    if (item) open(item.url, item);
    return;
  }

  const tab = event.target.closest('[data-tab]');
  if (tab) {
    const found = (state.tabs.length ? state.tabs : FALLBACK_TABS).find((t) => t.id === tab.dataset.tab);
    if (!found) return;
    closeFilters();
    browse({ ...found.query, tabId: found.id }, found.label);
    return;
  }

  if (event.target.closest('[data-filter-toggle]')) {
    if (els.filters.hidden) openFilters();
    else closeFilters();
    return;
  }

  const subBtn = event.target.closest('[data-sub]');
  if (subBtn) {
    handleSubAction(subBtn.dataset.sub);
    return;
  }

  const shelfMore = event.target.closest('[data-shelf-more]');
  if (shelfMore) {
    const shelf = state.shelves.find((s) => s.id === shelfMore.dataset.shelfMore);
    if (!shelf) return;
    browse({ ...shelf.query }, shelf.label);
    return;
  }

  if (event.target.closest('[data-retry-home]')) {
    loadHome();
    return;
  }

  if (event.target.closest('[data-retry-more]')) {
    state.browse.hasMore = true;
    loadMore();
    return;
  }
});

els.fApply.addEventListener('click', () => {
  const chosen = [els.fGenre, els.fRegion, els.fYear]
    .filter((select) => select.value)
    .map((select) => select.options[select.selectedIndex].textContent);

  const type = state.browse.type || 'all';
  browse(
    {
      type,
      genre: els.fGenre.value,
      region: els.fRegion.value,
      year: els.fYear.value,
    },
    chosen.join(' · ') || 'Tất cả phim'
  );
});

els.fClear.addEventListener('click', () => {
  els.fGenre.value = '';
  els.fRegion.value = '';
  els.fYear.value = '';
  els.fApply.click();
});

els.moreBtn.addEventListener('click', loadMore);

els.playBig.addEventListener('click', retryPlay);

els.homeBtn.addEventListener('click', goBack);

els.lockBtn.addEventListener('click', async () => {
  destroyPlayer();
  try {
    await fetch('/api/logout', { method: 'POST' });
  } catch {
    /* cookie vẫn bị xoá ở lần tải sau */
  }
  location.replace('/login.html');
});

function goBack() {
  history.back();
}

window.addEventListener('popstate', (event) => {
  const view = event.state && event.state.view ? event.state.view : 'home';
  if (state.view === 'watch' && view !== 'watch') destroyPlayer();
  // Forward entries into watch cannot resume playback after destroyPlayer —
  // land on home instead of a dead player.
  if (view === 'watch' && state.view !== 'watch') {
    show('home', { push: false });
    return;
  }
  show(view, { push: false });
});

els.epItems.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-ep]');
  if (!btn) return;
  const url = btn.dataset.ep;
  els.epItems.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === btn));
  open(url);
});

els.langItems.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-lang]');
  if (!btn || !state.payload) return;
  const lang = state.payload.languages.find((l) => l.url === btn.dataset.lang);
  if (!lang) return;
  els.langItems.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === btn));
  state.tried.clear();
  playCandidate(lang, state.payload);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.view === 'watch') {
    goBack();
    return;
  }
  if (state.view !== 'watch') return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || '')) return;

  if (event.key === '+' || event.key === '=') {
    if (!state.subs.cues.length) return;
    handleSubAction('bigger');
    event.preventDefault();
  } else if (event.key === '-' || event.key === '_') {
    if (!state.subs.cues.length) return;
    handleSubAction('smaller');
    event.preventDefault();
  }
});

/** A dot plus a TLD looks like a host; anything else is a movie name. */
function looksLikeUrl(value) {
  if (/^https?:\/\//i.test(value)) return true;
  if (/\s/.test(value)) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]{2,})+(\/|$)/i.test(value);
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

// Deep-link: /?url=<encodeURIComponent(...)>
const preset = new URLSearchParams(location.search).get('url');

try { history.replaceState({ view: 'home' }, ''); } catch {}

show('home');
renderCatbar();
loadFacets();
loadHome();

if (preset) {
  // Không đổ URL vào ô tìm: URL mang tên host, mà người xem không cần thấy host.
  open(preset).then(() => {
    const title = els.wTitle.textContent.trim();
    if (title && title !== 'Đang chuẩn bị…') els.q.value = title;
  });
}
