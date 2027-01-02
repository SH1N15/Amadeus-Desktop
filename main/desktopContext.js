'use strict';
// Desktop context & screen capture helper for Amadeus Community Phase 3.
// Uses only Node + Electron built-in modules. Never sends sensitive window info.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const IGNORED_EXACT_TITLES = new Set([
  'program manager',
  'windows input experience',
  'microsoft text input application',
  'default ime',
  'msctfime ui',
  'task switching',
  'cortana',
  'search',
]);

const IGNORED_PROCESS_RE = /^(lockapp|searchhost|shellexperiencehost|startmenuexperiencehost|textinputhost|dwm|csrss|winlogon|applicationframehost)$/i;

const SENSITIVE_PROCESS_RE = /(1password|bitwarden|keepass|enpass|lastpass|dashlane|roboform|authy|yubico|ledger|trezor|metamask)/i;

const SENSITIVE_TITLE_RE = /(inprivate|incognito|private browsing|无痕|隐身|隐私浏览|银行|网银|支付|收银台|登录|登陆|注册|验证码|密码|密钥|钱包|私钥|助记词|password|passkey|sign[\s-]?in|log[\s-]?in|authenticate|2fa|otp|totp|api[\s-]?key|token|secret|wallet|metamask|binance|coinbase|alipay|wechat\s*pay|paypal|stripe|checkout)/i;

function isSensitiveWindow(appName, rawTitle) {
  const procLower = String(appName || '').trim().toLowerCase().replace(/\.exe$/i, '');
  const title = String(rawTitle || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (procLower && SENSITIVE_PROCESS_RE.test(procLower)) return true;
  if (title && SENSITIVE_TITLE_RE.test(title)) return true;
  return false;
}

function sanitizeWindowContext(appName, rawTitle) {
  const proc = String(appName || '').trim();
  const title = String(rawTitle || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!title) return null;

  const procLower = proc.toLowerCase().replace(/\.exe$/i, '');
  const titleLower = title.toLowerCase();

  // Ignore Amadeus itself and OS shell surfaces
  if (titleLower.includes('amadeus desktop') || titleLower.includes('amadeus community') || titleLower === 'amadeus') return null;
  if (procLower === 'amadeus' || (procLower === 'electron' && titleLower.includes('amadeus'))) return null;
  if (IGNORED_EXACT_TITLES.has(titleLower)) return null;
  if (IGNORED_PROCESS_RE.test(procLower)) return null;
  if (procLower === 'explorer' && (titleLower === 'program manager' || titleLower === '')) return null;

  // Hard privacy blocklist
  if (SENSITIVE_PROCESS_RE.test(procLower)) return null;
  if (SENSITIVE_TITLE_RE.test(title)) return null;

  // Redact URLs, emails, keys and long digit sequences
  let clean = title
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '')
    .replace(/(?:sk|pk|ghp|gho|xoxb|xoxp|AKIA)[-_A-Za-z0-9]{10,}/gi, '[redacted]')
    .replace(/\bBearer\s+\S+/gi, '')
    .replace(/\d{7,}/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return null;
  if (clean.length > 72) clean = clean.slice(0, 72).trim() + '…';

  const displayApp = proc.replace(/\.exe$/i, '').slice(0, 28);
  const label = displayApp && !clean.toLowerCase().includes(displayApp.toLowerCase())
    ? `${displayApp}：${clean}`
    : clean;

  return {
    appName: displayApp,
    title: clean,
    label: label.slice(0, 96),
  };
}

const PS_ACTIVE_WINDOW_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'public class AmadeusWinApi {',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
  '}',
  '"@',
  '$h = [AmadeusWinApi]::GetForegroundWindow()',
  'if ($h -eq [IntPtr]::Zero) { exit 0 }',
  '$sb = New-Object System.Text.StringBuilder 512',
  '[void][AmadeusWinApi]::GetWindowText($h, $sb, $sb.Capacity)',
  '$pidOut = 0',
  '[void][AmadeusWinApi]::GetWindowThreadProcessId($h, [ref]$pidOut)',
  '$proc = ""',
  'try { $proc = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName } catch {}',
  '@{ app = $proc; title = $sb.ToString() } | ConvertTo-Json -Compress',
].join('\n');

async function inspectActiveWindow() {
  if (process.platform !== 'win32') return { info: null, sensitive: false };
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PS_ACTIVE_WINDOW_SCRIPT],
      { timeout: 3000, windowsHide: true, encoding: 'utf8' }
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return { info: null, sensitive: false };
    const data = JSON.parse(trimmed);
    const sensitive = isSensitiveWindow(data?.app, data?.title);
    return { info: sensitive ? null : sanitizeWindowContext(data?.app, data?.title), sensitive };
  } catch (_) {
    return { info: null, sensitive: false };
  }
}

async function getActiveWindowInfo() {
  const res = await inspectActiveWindow();
  return res.info;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function captureScreenJpeg({ petWindow = null, extraWindows = [], maxWidth = 1280, maxHeight = 720, quality = 78, skipIfSensitive = false } = {}) {
  const { desktopCapturer, screen } = require('electron');
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay();

  // For automatic proactive capture, inspect foreground window BEFORE touching the screen
  // so password managers / banking / incognito windows are never captured.
  let inspected = null;
  let winInfoPromise = null;
  if (skipIfSensitive) {
    inspected = await inspectActiveWindow();
    if (inspected.sensitive) {
      return { image: null, windowInfo: null, skipped: 'sensitive' };
    }
  } else {
    winInfoPromise = getActiveWindowInfo();
  }
  const protectedWins = [petWindow, ...(Array.isArray(extraWindows) ? extraWindows : [])]
    .filter((w) => w && !w.isDestroyed() && w.isVisible() && typeof w.setContentProtection === 'function');

  if (protectedWins.length) {
    for (const w of protectedWins) {
      try { w.setContentProtection(true); } catch (_) {}
    }
    await sleep(25);
  }

  let sources = [];
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: maxWidth, height: maxHeight },
      fetchWindowIcons: false,
    }) || [];
  } finally {
    for (const w of protectedWins) {
      if (!w.isDestroyed()) {
        try { w.setContentProtection(false); } catch (_) {}
      }
    }
  }
  const windowInfo = inspected ? inspected.info : await winInfoPromise;

  if (!sources.length) {
    throw new Error('无法截取屏幕画面，请检查系统录屏权限');
  }

  const targetDisplayId = String(display?.id ?? '');
  const matched = sources.find((s) => String(s.display_id || '') === targetDisplayId) || sources[0];
  const thumb = matched.thumbnail;
  if (!thumb || thumb.isEmpty()) {
    throw new Error('截屏结果为空，请重试');
  }

  const size = thumb.getSize();
  let buf = thumb.toJPEG(quality);
  let dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
  if (dataUrl.length > 4500000) {
    buf = thumb.toJPEG(58);
    dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
  }
  if (dataUrl.length > 5500000) {
    throw new Error('截屏文件过大，请调整分辨率后重试');
  }

  return {
    image: dataUrl,
    windowInfo,
    width: size.width,
    height: size.height,
  };
}

module.exports = {
  isSensitiveWindow,
  sanitizeWindowContext,
  inspectActiveWindow,
  getActiveWindowInfo,
  captureScreenJpeg,
};
