'use strict';
// Creates native Windows Start Menu & Desktop shortcuts (.lnk) for Amadeus Desktop
// so the app launches directly via electron.exe with zero console window and the native icon.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const ELECTRON_EXE = path.join(APP_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const ICON_ICO = path.join(APP_ROOT, 'assets', 'icon.ico');
const SHORTCUT_NAME = 'Amadeus Desktop.lnk';

function getTargets(args) {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const startMenu = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', SHORTCUT_NAME);
  const desktop = path.join(os.homedir(), 'Desktop', SHORTCUT_NAME);
  return args.includes('--no-desktop') ? [startMenu] : [startMenu, desktop];
}

function psQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

function createShortcut(lnkPath, { startInPet = false } = {}) {
  const launchArgs = startInPet ? `"${APP_ROOT}" --start-pet` : `"${APP_ROOT}"`;
  const script = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$sc = $ws.CreateShortcut(${psQuote(lnkPath)})`,
    `$sc.TargetPath = ${psQuote(ELECTRON_EXE)}`,
    `$sc.Arguments = ${psQuote(launchArgs)}`,
    `$sc.WorkingDirectory = ${psQuote(APP_ROOT)}`,
    `$sc.Description = 'Amadeus Desktop'`,
    ...(fs.existsSync(ICON_ICO) ? [`$sc.IconLocation = ${psQuote(ICON_ICO + ',0')}`] : []),
    '$sc.Save()',
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'pipe',
    windowsHide: true,
  });
}

function main() {
  if (process.platform !== 'win32') {
    console.log('Windows shortcut helper is only needed on Windows.');
    return;
  }
  const args = process.argv.slice(2);
  const targets = getTargets(args);

  if (args.includes('--remove')) {
    for (const p of targets) {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        console.log('已移除快捷方式:', p);
      }
    }
    return;
  }

  if (!fs.existsSync(ELECTRON_EXE)) {
    console.error('尚未安装 Electron，请先运行 npm ci 完成依赖安装后再创建快捷方式。');
    process.exit(1);
  }

  const startInPet = args.includes('--pet');
  for (const p of targets) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    createShortcut(p, { startInPet });
    console.log('已创建快捷方式:', p);
  }
  console.log('现在可以直接从开始菜单搜索「Amadeus Desktop」或双击桌面图标无黑框启动，也可右键固定到任务栏。');
}

if (require.main === module) main();
