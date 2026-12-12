// Đọc và ghi phụ đề dạng chữ. Cả hai định dạng đều là "khối thời gian + chữ",
// khác nhau đúng dấu phẩy/ chấm ở mili giây, nên một bộ parse lo cả hai.

const STAMP = /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})|(\d{1,3}):(\d{2})[,.](\d{1,3})/g;

function toSeconds(match) {
  if (match[1] !== undefined) {
    const [, h, m, s, ms] = match;
    return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
  }
  const [, m, s, ms] = match;
  return Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
}

/** Bỏ thẻ định dạng của player gốc, giữ lại chữ. */
function cleanLine(line) {
  return line
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @returns {{cues: Array<{s:number,e:number,t:string}>, skipped:number}}
 */
export function parseSubtitles(text) {
  const body = String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  const blocks = body.split(/\n{2,}/);
  const cues = [];
  let skipped = 0;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;

    let stampIndex = -1;
    let start = 0;
    let end = 0;

    for (let i = 0; i < Math.min(lines.length, 3); i += 1) {
      const found = [...lines[i].matchAll(STAMP)];
      if (found.length >= 2) {
        stampIndex = i;
        start = toSeconds(found[0]);
        end = toSeconds(found[1]);
        break;
      }
    }

    if (stampIndex < 0) {
      skipped += 1;
      continue;
    }

    const textLines = lines
      .slice(stampIndex + 1)
      .map(cleanLine)
      .filter(Boolean);

    const content = textLines.join('\n').trim();
    if (!content || !(end > start)) {
      skipped += 1;
      continue;
    }

    cues.push({ s: round(start), e: round(end), t: content });
  }

  cues.sort((a, b) => a.s - b.s);

  // Cue chồng nhau làm hai dòng chữ đè lên nhau; cắt đuôi cue trước.
  for (let i = 0; i < cues.length - 1; i += 1) {
    if (cues[i].e > cues[i + 1].s) {
      cues[i].e = round(Math.max(cues[i].s + 0.2, cues[i + 1].s - 0.02));
    }
  }

  return { cues: cues.filter((c) => c.e > c.s), skipped };
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

function stamp(seconds, comma) {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  const pad = (n, size = 2) => String(n).padStart(size, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${comma ? ',' : '.'}${pad(ms, 3)}`;
}

export function toVtt(cues) {
  const lines = ['WEBVTT', ''];
  for (const cue of cues || []) {
    lines.push(`${stamp(cue.s, false)} --> ${stamp(cue.e, false)}`);
    lines.push(String(cue.t || '').replace(/\n/g, '\n'));
    lines.push('');
  }
  return lines.join('\n');
}

export function toSrt(cues) {
  const lines = [];
  (cues || []).forEach((cue, index) => {
    lines.push(String(index + 1));
    lines.push(`${stamp(cue.s, true)} --> ${stamp(cue.e, true)}`);
    lines.push(String(cue.t || ''));
    lines.push('');
  });
  return lines.join('\n');
}
