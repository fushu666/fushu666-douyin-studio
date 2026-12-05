/**
 * 对照实验：关闭 stdin 是否能消除 CLI 的随机挂起。
 * 用法：node tools/cli-stdin-check.js [每组次数，默认 10]
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ROUNDS = Number(process.argv[2] || 10);

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(npm|npm_config|npm_lifecycle|INIT_CWD|NODE)/i.test(key)) delete env[key];
  }
  env.METRICS_LOG_LEVEL = env.METRICS_LOG_LEVEL || 'none';
  return env;
}

async function resolveCli() {
  const catalog = JSON.parse(await readFile(path.join(ROOT, 'server', 'catalog.json'), 'utf8'));
  return catalog.cliPath;
}

function runOnce(exe, stdio) {
  return new Promise((resolve) => {
    const child = spawn('cmd.exe', ['/c', `${exe} --version`], {
      windowsHide: true, env: cleanEnv(), stdio,
    });
    let out = '';
    let done = false;
    const t = Date.now();
    const finish = (ok, detail) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok, ms: Date.now() - t, detail });
    };
    const timer = setTimeout(() => { child.kill(); finish(false, '挂起超时'); }, 5000);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => finish(false, e.message));
    child.on('close', (code) => finish(/1\.0\.\d/.test(out), `exit=${code}`));
  });
}

const exe = await resolveCli();
for (const [label, stdio] of [
  ['默认 stdin(pipe)', ['pipe', 'pipe', 'pipe']],
  ['关闭 stdin(ignore)', ['ignore', 'pipe', 'pipe']],
]) {
  let ok = 0;
  const times = [];
  const fails = [];
  for (let i = 0; i < ROUNDS; i += 1) {
    const r = await runOnce(exe, stdio);
    if (r.ok) { ok += 1; times.push(r.ms); } else fails.push(`轮${i + 1}: ${r.detail}(${r.ms}ms)`);
  }
  console.log(`${label}: 成功 ${ok}/${ROUNDS}，成功耗时 ${times.join('/')}ms`);
  for (const f of fails) console.log('  ', f);
}
