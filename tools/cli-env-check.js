/**
 * CLI 启动环境审计：对比不同 env / 调用方式下 douyin-open-cli --version 的成功率。
 * 用法：node tools/cli-env-check.js [次数，默认 8]
 * 说明：脚本会让 CLI 路径从项目配置中读取，可通过 DOUYIN_OPEN_CLI_PATH 覆盖。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ROUNDS = Number(process.argv[2] || 8);

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(npm|npm_config|npm_lifecycle|INIT_CWD|NODE)/i.test(key)) delete env[key];
  }
  env.METRICS_LOG_LEVEL = env.METRICS_LOG_LEVEL || 'none';
  return env;
}

function invocation(exe, args) {
  if (process.platform !== 'win32') return { command: exe, args };
  return { command: 'cmd.exe', args: ['/c', `${exe} ${args.map((a) => String(a)).join(' ')}`] };
}

async function resolveCli() {
  if (process.env.DOUYIN_OPEN_CLI_PATH) return process.env.DOUYIN_OPEN_CLI_PATH;
  try {
    const store = JSON.parse(await readFile(path.join(ROOT, 'data', 'store.json'), 'utf8'));
    if (store.config?.cliPath) return store.config.cliPath;
  } catch { /* ignore */ }
  const catalogPath = path.join(ROOT, 'server', 'catalog.json');
  try {
    const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
    if (catalog.cliPath) return catalog.cliPath;
  } catch { /* ignore */ }
  return path.resolve(ROOT, '..', '.research', 'cli', 'douyin-open-cli.exe');
}

async function run(label, env, exe) {
  const inv = invocation(exe, ['--version']);
  const stats = { label, ok: 0, fail: 0, times: [], errors: [] };
  for (let i = 0; i < ROUNDS; i += 1) {
    const t = Date.now();
    try {
      const { stdout } = await execFileAsync(inv.command, inv.args, {
        timeout: 4000, windowsHide: true, env,
      });
      if (/1\.0\.\d/.test(stdout)) stats.ok += 1;
      else { stats.fail += 1; stats.errors.push(`轮${i + 1}: 输出异常 ${JSON.stringify(stdout.slice(0, 40))}`); }
    } catch (err) {
      stats.fail += 1;
      stats.errors.push(`轮${i + 1}: ${err.code || 'ERR'} ${err.message.split('\n')[0].slice(0, 80)}`);
    }
    stats.times.push(Date.now() - t);
  }
  return stats;
}

const exe = await resolveCli();
console.log('CLI:', exe);
console.log('环境: npm 变量', Object.keys(process.env).filter((k) => /^(npm|INIT_CWD|NODE)/i.test(k)).length, '个\n');

const results = [
  await run('原始环境（含 npm_*）', process.env, exe),
  await run('清理环境（cliEnv）', cleanEnv(), exe),
];
for (const r of results) {
  console.log(`${r.label}: 成功 ${r.ok}/${ROUNDS}，失败 ${r.fail}，耗时 ${r.times.join('/')}ms`);
  for (const e of r.errors) console.log('  ', e);
}
