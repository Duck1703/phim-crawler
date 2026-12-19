// Cầu nối TV ↔ điện thoại bằng mã QR.
//
// TV đã đăng nhập bằng key nhúng sẵn trong app, nên nó xin server một mã ghép
// cặp (pair token) và vẽ QR trỏ tới /tv/<token>. Điện thoại quét mã là mở
// trang điều khiển, không cần key. Trang đó chỉ được phép: xem danh mục, tìm
// phim và gửi lệnh phát cho đúng TV đã tạo mã — không đụng được API khác.
//
// Mọi thứ nằm trong RAM: mất token khi server khởi động lại thì TV tự xin mã
// mới trong vài giây, không cần lưu đĩa.

import { randomBytes } from 'node:crypto';

const TTL_MS = Math.max(1, Number(process.env.TV_PAIR_TTL_HOURS || 12)) * 3_600_000;
const OFFLINE_AFTER_MS = 35_000;
const MAX_QUEUED = 20;

export function createTvHub() {
  const byToken = new Map();
  const byTv = new Map();

  function prune() {
    const now = Date.now();
    for (const [token, pair] of byToken) {
      if (pair.expiresAt > now) continue;
      byToken.delete(token);
      if (byTv.get(pair.tvId) === token) byTv.delete(pair.tvId);
    }
  }

  function isOnline(pair) {
    return Boolean(pair.lastSeenAt) && Date.now() - pair.lastSeenAt < OFFLINE_AFTER_MS;
  }

  function snapshot(pair, origin) {
    return {
      token: pair.token,
      tvId: pair.tvId,
      url: `${origin}/tv/${pair.token}`,
      expiresAt: pair.expiresAt,
      online: isOnline(pair),
      phoneConnected: Boolean(pair.phoneSeenAt),
    };
  }

  function get(token) {
    prune();
    return byToken.get(String(token || '')) || null;
  }

  function pairForTv(tvId, origin) {
    prune();
    const now = Date.now();
    let pair = get(byTv.get(tvId));
    if (!pair) {
      const token = randomBytes(24).toString('base64url');
      pair = {
        token,
        tvId,
        createdAt: now,
        expiresAt: now + TTL_MS,
        lastSeenAt: now,
        phoneSeenAt: 0,
        helloAt: 0,
        playing: null,
        commands: [],
        waiters: new Set(),
      };
      byToken.set(token, pair);
      byTv.set(tvId, token);
    }
    pair.lastSeenAt = now;
    return { pair, view: snapshot(pair, origin) };
  }

  function markSeen(pair) {
    pair.lastSeenAt = Date.now();
  }

  function queue(pair, command) {
    const waiter = pair.waiters.values().next().value;
    if (waiter) {
      waiter(command);
      return;
    }
    pair.commands.push(command);
    if (pair.commands.length > MAX_QUEUED) {
      pair.commands.splice(0, pair.commands.length - MAX_QUEUED);
    }
  }

  /** Chỉ giữ lệnh phát mới nhất khi TV đang offline; hello vẫn xếp hàng riêng. */
  function queuePlay(pair, command) {
    if (pair.waiters.size) {
      queue(pair, command);
      return;
    }
    const previousPlay = pair.commands.findIndex((item) => item.type === 'play');
    if (previousPlay >= 0) pair.commands.splice(previousPlay, 1);
    queue(pair, command);
  }

  function markPhoneSeen(pair) {
    const now = Date.now();
    pair.phoneSeenAt = now;
    if (now - pair.helloAt > 60_000) {
      pair.helloAt = now;
      queue(pair, { type: 'hello' });
    }
  }

  function waitForCommand(pair, res, timeoutMs = 20_000) {
    if (pair.commands.length) return Promise.resolve(pair.commands.shift());
    return new Promise((resolve) => {
      let settled = false;
      const onCommand = (command) => finish(command);
      const onClose = () => finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        pair.waiters.delete(onCommand);
        res.off('close', onClose);
      }

      function finish(command) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(command);
      }

      pair.waiters.add(onCommand);
      res.on('close', onClose);
    });
  }

  function sessionView(pair) {
    return {
      ok: true,
      online: isOnline(pair),
      phoneConnected: Boolean(pair.phoneSeenAt),
      expiresAt: pair.expiresAt,
      playing: pair.playing,
    };
  }

  function setPlaying(pair, title, episode) {
    pair.playing = { title, episode: episode || '', at: Date.now() };
  }

  return {
    TTL_MS,
    get,
    pairForTv,
    snapshot,
    markSeen,
    markPhoneSeen,
    queue,
    queuePlay,
    waitForCommand,
    sessionView,
    setPlaying,
  };
}
