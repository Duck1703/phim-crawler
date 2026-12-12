// Shared helpers for adapters. Nothing site-specific lives here.

/**
 * Slice a balanced {...} out of JS source. Handles strings and escapes, so a
 * brace inside a title or a URL does not end the object early.
 */
export function sliceBalancedObject(text, startIndex) {
  if (text[startIndex] !== '{') return null;
  let depth = 0;
  let inString = false;
  let quote = '';
  let escaped = false;

  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(startIndex, i + 1);
    }
  }
  return null;
}

/** Find `marker` in the page, then parse the object literal that follows it. */
export function parseAssignedObject(html, marker) {
  const at = html.indexOf(marker);
  if (at === -1) return null;
  const brace = html.indexOf('{', at + marker.length);
  if (brace === -1) return null;
  const raw = sliceBalancedObject(html, brace);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Parse a <script type="application/json"> body by element id. */
export function parseJsonScript($, selector) {
  const el = $(selector).first();
  if (!el.length) return null;
  const raw = el.text().trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function absolute(raw, base) {
  if (!raw) return null;
  const value = String(raw).trim();
  if (!value || /^(data|blob|javascript|about|mailto|tel):/i.test(value)) return null;
  try {
    return new URL(value, base).href;
  } catch {
    return null;
  }
}

export function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** Decode HTML entities in API payloads — WordPress search returns `&#8211;`. */
export function decodeEntities(value) {
  const raw = String(value ?? '');
  if (!raw.includes('&')) return raw;
  return raw
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/gi, "'");
}

/** Cheap poster guess from an element or its nearest image. */
export function posterFrom($, el, base) {
  const node = $(el);
  const candidates = [
    node.attr('data-poster'),
    node.find('img').first().attr('src'),
    node.find('img').first().attr('data-src'),
    node.closest('[data-poster]').attr('data-poster'),
    node.parent().find('img').first().attr('src'),
  ];
  for (const c of candidates) {
    const abs = absolute(c, base);
    if (abs) return abs;
  }
  // background-image:url('...') anywhere inside the node
  const style = node.html() || '';
  const m = style.match(/url\(['"]?([^'")]+)['"]?\)/i);
  return m ? absolute(m[1], base) : null;
}

/** Normalise a video candidate into the shape the player expects. */
export function video(url, kind, source, label) {
  const abs = absolute(url, 'https://invalid.local/');
  if (!abs) return null;
  return { url: abs, kind, source, label: label || '' };
}
