// Chạy tiến trình con và đọc stdout theo từng dòng.
//
// Cả asr.py lẫn ocr.py nói cùng một thứ tiếng trên stdout:
//
//     STAGE <việc đang làm>
//     PROGRESS <phần trăm>
//     META <json>
//     DONE
//
// nên phần bọc tiến trình nằm riêng ở đây, hai bộ đọc chỉ việc dựng tham số.

import { spawn } from 'node:child_process';
import path from 'node:path';

export class SubsError extends Error {
  constructor(message, { status = 500 } = {}) {
    super(message);
    this.name = 'SubsError';
    this.status = status;
  }
}

/**
 * @param {string} file
 * @param {string[]} args
 * @param {{onLine?:(line:string)=>void, timeoutMs?:number, cwd?:string,
 *          allowCodes?:number[], root?:string}} options
 *
 * `allowCodes` cho phép một số mã thoát không phải 0 mà vẫn coi là xong — ocr.py
 * trả 4 khi phim không burn phụ đề, đó là câu trả lời chứ không phải lỗi.
 */
export function runProcess(file, args, { onLine, timeoutMs, cwd, allowCodes = [], root } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, args, { cwd: cwd || root, windowsHide: true });
    } catch (err) {
      reject(new SubsError(`Không chạy được ${path.basename(file)}: ${err.message}`));
      return;
    }

    let stdoutBuffer = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };

    if (timeoutMs) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* đã chết */
        }
        finish(reject, new SubsError('Quá thời gian xử lý'));
      }, timeoutMs);
    }

    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() || '';
      for (const line of lines) {
        if (onLine) onLine(line.trim());
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });

    child.on('error', (err) => {
      const message =
        err.code === 'ENOENT'
          ? `Không tìm thấy ${path.basename(file)} — chạy npm run subs:setup`
          : err.message;
      finish(reject, new SubsError(message));
    });

    child.on('close', (code) => {
      if (code === 0 || allowCodes.includes(code)) {
        finish(resolve, { stdout: stdoutBuffer, stderr, code });
        return;
      }
      const tail = stderr
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-3)
        .join(' · ');
      finish(reject, new SubsError(tail || `Tiến trình thoát với mã ${code}`));
    });
  });
}
