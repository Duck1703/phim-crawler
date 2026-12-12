// Trang cổng vào. Một ô key, và nếu server bật 2FA thì thêm một ô sáu số.
// Không có gì khác để làm ở đây.

const $ = (id) => document.getElementById(id);

const els = {
  card: $('card'),
  form: $('form'),
  key: $('key'),
  keyField: $('keyField'),
  code: $('code'),
  codeField: $('codeField'),
  submit: $('submit'),
  submitLabel: $('submitLabel'),
  title: $('title'),
  lede: $('lede'),
  error: $('error'),
  hint: $('hint'),
};

const state = {
  pending: '',
  step: 'key',
  busy: false,
  lockUntil: 0,
  lockTimer: null,
};

/* ------------------------------------------------------------------ */
/* tiện ích                                                            */
/* ------------------------------------------------------------------ */

function nextTarget() {
  const raw = new URLSearchParams(location.search).get('next') || '/';
  // Chỉ nhận đường dẫn nội bộ: "//host" và "https://host" đều là open redirect.
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

function go() {
  location.replace(nextTarget());
}

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = false;
  els.card.classList.remove('shake');
  void els.card.offsetWidth;
  els.card.classList.add('shake');
}

function clearError() {
  els.error.hidden = true;
  els.error.textContent = '';
}

function setBusy(busy) {
  state.busy = busy;
  els.submit.disabled = busy || Date.now() < state.lockUntil;
  els.submitLabel.textContent = busy ? 'Đang kiểm tra…' : 'Mở cửa';
}

/* ------------------------------------------------------------------ */
/* khoá tạm sau nhiều lần sai                                          */
/* ------------------------------------------------------------------ */

function startLockout(seconds) {
  state.lockUntil = Date.now() + seconds * 1000;
  els.submit.disabled = true;
  clearInterval(state.lockTimer);

  const tick = () => {
    const left = Math.ceil((state.lockUntil - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(state.lockTimer);
      els.submit.disabled = false;
      els.submitLabel.textContent = 'Mở cửa';
      els.hint.hidden = true;
      return;
    }
    els.submitLabel.textContent = `Thử lại sau ${left}s`;
    els.hint.textContent = 'Sai quá nhiều lần. Cửa tạm khoá để chặn dò key.';
    els.hint.hidden = false;
  };

  tick();
  state.lockTimer = setInterval(tick, 500);
}

/* ------------------------------------------------------------------ */
/* định dạng key khi gõ                                                */
/* ------------------------------------------------------------------ */

els.key.addEventListener('input', () => {
  const start = els.key.selectionStart;
  const hadDashes = els.key.value.slice(0, start).split('-').length - 1;

  const clean = els.key.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 30);
  const grouped = clean.match(/.{1,6}/g)?.join('-') || '';
  els.key.value = grouped;

  // Giữ con trỏ ở chỗ hợp lý sau khi chèn gạch.
  const pos = Math.min(grouped.length, start + Math.max(0, grouped.split('-').length - 1 - hadDashes));
  els.key.setSelectionRange(pos, pos);
});

els.code.addEventListener('input', () => {
  els.code.value = els.code.value.replace(/\D/g, '').slice(0, 6);
  if (els.code.value.length === 6) els.form.requestSubmit();
});

/* ------------------------------------------------------------------ */
/* gửi                                                                 */
/* ------------------------------------------------------------------ */

els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.busy || Date.now() < state.lockUntil) return;

  clearError();

  const body =
    state.step === 'code'
      ? { pending: state.pending, code: els.code.value.trim() }
      : { key: els.key.value.trim() };

  if (state.step === 'key' && body.key.replace(/-/g, '').length < 20) {
    showError('Key trông chưa đủ dài. Kiểm tra lại xem có dán thiếu không.');
    els.key.focus();
    return;
  }
  if (state.step === 'code' && body.code.length !== 6) {
    showError('Mã gồm 6 chữ số.');
    els.code.focus();
    return;
  }

  setBusy(true);

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);

    if (res.status === 429) {
      startLockout(Number(data?.retryAfter) || 60);
      showError(data?.error || 'Cửa đang tạm khoá.');
      return;
    }

    if (!res.ok || !data) {
      showError(data?.error || `Không vào được (HTTP ${res.status}).`);
      els.key.select();
      return;
    }

    if (data.needCode) {
      state.step = 'code';
      state.pending = data.pending;
      els.keyField.hidden = true;
      els.codeField.hidden = false;
      els.title.textContent = 'Nhập mã xác thực';
      els.lede.textContent = 'Mở app xác thực và lấy mã sáu số.';
      els.code.focus();
      return;
    }

    go();
  } catch (err) {
    showError(`Không kết nối được máy chủ: ${err.message}`);
  } finally {
    if (state.step === 'key') setBusy(false);
    else setBusy(false);
  }
});

/* ------------------------------------------------------------------ */
/* đã đăng nhập rồi thì khỏi hỏi lại                                   */
/* ------------------------------------------------------------------ */

(async () => {
  try {
    const res = await fetch('/api/session', { headers: { accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.ok) go();
    }
  } catch {
    /* server chưa lên — cứ để form đó */
  }
})();

els.key.focus();
