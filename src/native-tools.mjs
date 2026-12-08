import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const win = process.platform === 'win32';
const programs = process.env.ProgramFiles;
const programs86 = process.env['ProgramFiles(x86)'];
const local = process.env.LOCALAPPDATA;
const candidates = [local && join(local, 'Programs'), programs, programs86].filter(Boolean);
const first = (paths) => paths.find((file) => file && existsSync(file));

export const egoExecutable = process.env.EGO_BROWSER_CLI || (win ? first([
  join(homedir(), '.local', 'bin', 'ego-browser.exe'),
]) || 'ego-browser.exe' : 'ego-browser');
export const chromeExecutable = process.env.CHROME_EXECUTABLE || (win
  ? first([local, programs, programs86].filter(Boolean).map((dir) => join(dir, 'Google/Chrome/Application/chrome.exe')))
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
export const canvasExecutable = process.env.CANVASAI_CLI || (win ? first(
  candidates.map((dir) => join(dir, 'AI 创作工作台/resources/agent-cli/canvasai.exe')),
) || 'canvasai.exe' : 'canvasai');
