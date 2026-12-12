// Orchestration: pick the adapter, fetch once, let the adapter read the page,
// then normalise the result. The HTTP layer never touches HTML.

import { fetchPage, CrawlError } from './crawler.js';
import { pickAdapter } from './adapters/index.js';
import { resolveIframes } from './resolve.js';

export { CrawlError };

export async function analyze(url, { deep = true, onStage } = {}) {
  const started = Date.now();
  const stages = [];
  const stage = (s) => {
    const entry = { ...s, at: Date.now() - started };
    stages.push(entry);
    onStage?.(entry);
  };

  const adapter = pickAdapter(url);
  stage({ stage: 'adapter', note: `Chiến lược: ${adapter.id}` });

  const fetched = await fetchPage(url);
  stage({
    stage: 'fetch',
    status: fetched.status,
    bytes: fetched.html.length,
    finalUrl: fetched.finalUrl,
    note: `Nhận ${fetched.html.length} byte`,
  });

  const result = await adapter.parse(fetched.html, fetched.finalUrl, {
    deep,
    fetchPage,
    onStage: stage,
  });

  stage({
    stage: 'parse',
    mode: result.mode,
    items: result.items?.length || 0,
    episodes: result.episodes?.length || 0,
    note:
      result.mode === 'list'
        ? `${result.items?.length || 0} phim trong danh sách`
        : `${result.episodes?.length || 0} nguồn phát`,
  });

  // Generic hosts still need the iframe walk — dedicated adapters already know
  // where the player lives, so skipping it saves three requests.
  if (adapter.id === 'generic' && deep && !result.videos.some((v) => v.kind === 'hls')) {
    const resolved = await resolveIframes(result.videos, { onStage: stage });
    for (const stream of resolved.streams) {
      if (!result.videos.some((v) => v.url === stream.url)) {
        result.videos.push(stream);
        result.episodes.push({
          server: 'player lồng',
          name: stream.label || '',
          m3u8: stream.kind === 'hls' ? stream.url : null,
          embed: stream.kind === 'embed' ? stream.url : null,
        });
      }
    }
    stage({
      stage: 'resolve',
      streams: resolved.streams.length,
      note: resolved.streams.length
        ? `Bóc được ${resolved.streams.length} luồng từ player lồng`
        : 'Player lồng không lộ luồng trực tiếp',
    });
  }

  return {
    ok: true,
    adapter: adapter.id,
    mode: result.mode,
    elapsedMs: Date.now() - started,
    source: { requested: url, finalUrl: fetched.finalUrl, status: fetched.status },
    page: result.page,
    items: result.items || [],
    episodes: result.episodes || [],
    videos: dedupeVideos(result.videos || []),
    extras: result.extras || {},
    stages,
  };
}

function dedupeVideos(videos) {
  const seen = new Set();
  const out = [];
  for (const v of videos) {
    if (!v?.url || seen.has(v.url)) continue;
    seen.add(v.url);
    out.push(v);
  }
  // hls first, then file, then embed — the player prefers a manifest.
  const rank = { hls: 0, dash: 1, file: 2, embed: 3, page: 4 };
  return out.sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
}
