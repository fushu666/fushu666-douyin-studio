/**
 * douyin-open-cli 安全调用层
 * - 命令与参数白名单（来自 catalog.json，源自 CLI 自身 help）
 * - 写操作必须二次确认，支持 --dry-run 预览
 * - stdout/stderr 分离、超时保护、JSON 解析
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectCliPath } from './build-command-catalog.js';
import { extractList, extractPage, normalizeItem } from './normalize.js';
import { getState, audit } from './store.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_FILE = path.join(__dirname, 'catalog.json');
const IS_WINDOWS = process.platform === 'win32';

/**
 * Windows 下 Node 直接派生 douyin-open-cli.exe 会挂起（stdout 无任何输出），
 * 但经 cmd.exe /c 包装可以正常执行。注意 CLI 路径本身不要加引号——实测加引号反而会挂起。
 * 因此若路径含空格，请在设置中改用无空格目录下的 CLI。
 */
/** npm 注入的环境变量会让 CLI 卡住不返回，调用时必须剔除；其余系统变量保留 */
function cliEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(npm|npm_config|npm_lifecycle|INIT_CWD|NODE)/i.test(key)) delete env[key];
  }
  env.METRICS_LOG_LEVEL = env.METRICS_LOG_LEVEL || 'none';
  return env;
}

export function invocation(exe, args) {
  if (!IS_WINDOWS) return { command: exe, args, windowsVerbatimArguments: false };
  const escape = (value) => {
    const s = String(value);
    if (/^[\w./:@=+-]+$/.test(s)) return s;
    return `"${s.replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
  };
  // Node 默认会再次给 /c 的参数加引号，导致含空格的路径被拆成多个参数。
  // 使用 windowsVerbatimArguments 自行构造 cmd.exe 命令行，外层再加一对引号。
  const line = `${escape(exe)} ${args.map(escape).join(' ')}`;
  return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}

/**
 * 实测：命令行包装下有约 20% 概率出现「启动挂起」（无任何输出直到超时），
 * 与路径、npm 环境变量都无关。单次失败不能判定为 CLI 不可用，
 * 因此探测采用短超时 + 多次重试；业务命令也不再被探测结果阻断。
 */
async function runWithRetry(inv, { attempts = 3, timeout = 3500 } = {}) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await execFileAsync(inv.command, inv.args, {
        timeout, windowsHide: true, env: cliEnv(),
        windowsVerbatimArguments: !!inv.windowsVerbatimArguments,
      });
    } catch (err) {
      last = err;
      const timedOut = err.code === 'ETIMEDOUT' || / timed out/.test(err.message || '');
      if (timedOut && i < attempts - 1) continue;
      throw err;
    }
  }
  throw last;
}

/**
 * 业务命令：启动阶段 6 秒内无任何输出视为「挂起」，直接重启一次；
 * 一旦有输出则按正常总超时执行，不影响慢命令（例如视频投稿）。
 */
function spawnCommand(inv, { totalTimeout = 180000, startTimeout = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    // 关闭 stdin：CLI 在某些环境下会等待管道输入而永远不返回
    const child = spawn(inv.command, inv.args, {
      windowsHide: true, env: cliEnv(), stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments: !!inv.windowsVerbatimArguments,
    });
    let stdout = '';
    let stderr = '';
    let gotData = false;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(startTimer);
      clearTimeout(totalTimer);
      fn(value);
    };
    const startTimer = setTimeout(() => {
      if (!gotData) {
        child.kill();
        finish(reject, Object.assign(new Error(`CLI 启动后 ${Math.round(startTimeout / 1000)} 秒无响应`), { code: 'ETIMEDOUT', stdout, stderr }));
      }
    }, startTimeout);
    const totalTimer = setTimeout(() => {
      child.kill();
      finish(reject, Object.assign(new Error('CLI 执行超时'), { code: 'ETIMEDOUT', stdout, stderr }));
    }, totalTimeout);
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); gotData = true; });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); gotData = true; });
    child.on('error', (err) => finish(reject, err));
    child.on('close', (code) => {
      if (code === 0) return finish(resolve, { stdout, stderr });
      finish(reject, Object.assign(
        new Error(`Command failed: ${inv.command} ${inv.args.join(' ')}`),
        { code: code ?? 'ERR', stdout, stderr },
      ));
    });
  });
}

async function runCommand(inv, options = {}) {
  const totalTimeout = options.timeout || 180000;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await spawnCommand(inv, { totalTimeout });
    } catch (err) {
      const hung = err.code === 'ETIMEDOUT' && !err.stdout && !err.stderr;
      if (hung && attempt < 3) {
        // 让上一个被 kill 的进程释放句柄，避免重试进程与残留进程互相抢 CLI
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      throw err;
    }
  }
}

let catalogCache = null;

export async function loadCatalog() {
  if (catalogCache) return catalogCache;
  try {
    catalogCache = JSON.parse(await readFile(CATALOG_FILE, 'utf8'));
  } catch {
    catalogCache = { commands: [], generatedAt: null };
  }
  return catalogCache;
}

export async function refreshCatalog() {
  const { buildCatalog } = await import('./build-command-catalog.js');
  const cliPath = getState().config.cliPath || (await detectCliPath())?.path;
  catalogCache = await buildCatalog(cliPath);
  await writeCatalog(catalogCache);
  return catalogCache;
}

async function writeCatalog(catalog) {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(CATALOG_FILE, JSON.stringify(catalog, null, 2), 'utf8');
}

export async function resolveCli() {
  const configured = getState().config.cliPath;
  if (configured) return configured;
  const detected = await detectCliPath();
  return detected?.path || null;
}

// 版本探测需要派生 CLI，页面每次导航都调用会很慢，按路径缓存 30 秒
let cliInfoCache = null;
let cliInfoAt = 0;

export function resetCliInfoCache() {
  cliInfoCache = null;
  cliInfoAt = 0;
}

export async function getCliInfo() {
  const exe = await resolveCli();
  if (!exe) return { installed: false, path: null, version: null };
  if (cliInfoCache?.path === exe && Date.now() - cliInfoAt < 30000) return cliInfoCache;
  try {
    const inv = invocation(exe, ['--version']);
    const { stdout } = await runWithRetry(inv, { attempts: 4, timeout: 3500 });
    cliInfoCache = { installed: true, path: exe, version: stdout.trim() };
    cliInfoAt = Date.now();
    return cliInfoCache;
  } catch (err) {
    console.error('[cli] 版本探测失败', { code: err.code, message: err.message, stdout: String(err.stdout || '').slice(0, 120), stderr: String(err.stderr || '').slice(0, 200) });
    // 某些受限环境（容器内嵌套进程）无法派生 CLI，回退到生成目录时记录的版本
    const catalog = await loadCatalog();
    const known = catalog.cliPath === exe ? catalog.version : null;
    return {
      installed: !!known,
      path: exe,
      version: known || null,
      degraded: !!known,
      error: known ? '版本探测受限，使用命令目录中的版本信息' : err.message,
    };
  }
}

function findCommand(catalog, commandId) {
  return catalog.commands.find((c) => c.id === commandId) || null;
}

/**
 * Windows 经 cmd.exe 包装时，内嵌 JSON 的引号会被吞掉，CLI 收到 `{"count":1}`
 * 会报 INVALID_ARGUMENT。官方 --data 支持 @FILE，因此把 JSON 写入临时文件再传路径。
 * 路径统一用正斜杠，避免额外转义。
 */
const DATA_DIR = path.join(tmpdir(), 'douyin-studio-data');

async function dataFile(value) {
  await mkdir(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, `data-${Date.now()}-${Math.random().toString(36).slice(2)}.json`).replace(/\\/g, '/');
  await writeFile(file, String(value), 'utf8');
  return file;
}

/** 校验 --file 指向的文件是否真实存在且非空 */
export function checkLocalFile(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  // 允许 - 表示从 stdin 读取
  if (value.trim() === '-') return null;
  const file = value.trim().replace(/^@/, '');
  try {
    const stat = statSync(file);
    if (!stat.isFile()) return `不是文件：${file}`;
    if (stat.size === 0) return `文件是空的：${file}`;
    return null;
  } catch {
    return `找不到文件：${file}（请填完整绝对路径）`;
  }
}

async function releaseDataFiles(files) {
  for (const file of files) await unlink(file).catch(() => {});
}

/** 只接受能被 JSON.parse 解析的对象/数组，避免把随便一段文本当 JSON 传给 CLI */
function isJsonObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}

export async function buildArgs(command, params, options) {
  const args = [...command.path];
  const allowed = new Map(command.flags.map((f) => [f.flag, f]));
  const errors = [];
  const tempFiles = [];
  try {
    for (const [key, value] of Object.entries(params || {})) {
      if (value === undefined || value === null || value === '' || value === false) continue;
      const flag = allowed.get(key);
      if (!flag || flag.internal) {
        errors.push(`不支持的参数 --${key}`);
        continue;
      }
      if (key === 'debug-unsafe') {
        errors.push('出于安全考虑，禁止使用 --debug-unsafe');
        continue;
      }
      if (flag.type === 'bool') {
        if (value === true) args.push(`--${key}`);
        else errors.push(`参数 --${key} 需要布尔值`);
      } else {
        // 对象/数组直接 JSON 序列化。若先 String(value) 会得到 "[object Object]"，
        // 恰好以 "[" 开头而被误判成 JSON 数组，写进临时文件后 CLI 报
        // "--data must be a single JSON object"。
        let str = typeof value === 'object' ? JSON.stringify(value) : String(value);
        if (str.startsWith('--') && key !== 'data') errors.push(`参数 --${key} 的值不能以 -- 开头`);
        // JSON 参数走 @FILE，绕开 cmd.exe 的引号转义问题
        if (key === 'data' && /^[{\[]/.test(str)) {
          if (!isJsonObject(str)) {
            errors.push('参数 --data 必须是合法 JSON（对象或数组）');
            continue;
          }
          const file = await dataFile(str);
          tempFiles.push(file);
          str = `@${file}`;
        }
        args.push(`--${key}`, str);
      }
    }
    if (options.dryRun && allowed.has('dry-run')) args.push('--dry-run');
    if (options.confirmed && allowed.has('yes')) args.push('--yes');
    return { args, errors, tempFiles };
  } catch (err) {
    await releaseDataFiles(tempFiles);
    throw err;
  }
}

/**
 * 解析 CLI 输出。抖音作品/评论 ID 是 19 位整数，超过 JS 安全整数（2^53），
 * 直接用 JSON.parse 会丢失末几位精度，导致用错误 ID 查评论返回空列表。
 * 因此先把超过安全范围的裸整数转成带引号的字符串再解析。
 */
export function parseBigIntSafe(text) {
  // 只匹配作为 JSON 值出现的裸整数（位于 : , [ 之后，且后接 , } ] 或空白），
  // 避免误伤字符串内部（如分享链接里的 19 位 ID）。
  return text.replace(/([:,\[]\s*)(-?\d{16,})(?=\s*[,}\]])/g, (match, prefix, digits) => {
    const n = Number(digits);
    return Number.isSafeInteger(n) ? match : `${prefix}"${digits}"`;
  });
}

function parseJsonOutput(raw) {
  const text = (raw || '').trim();
  if (!text) return null;
  const safe = parseBigIntSafe(text);
  try { return JSON.parse(safe); } catch { /* 尝试截取 */ }
  const start = Math.min(
    ...[text.indexOf('{'), text.indexOf('[')].filter((i) => i >= 0),
  );
  if (!Number.isFinite(start)) return null;
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  const end = text.lastIndexOf(close);
  if (end <= start) return null;
  try { return JSON.parse(parseBigIntSafe(text.slice(start, end + 1))); } catch { return null; }
}

export async function execute(commandId, params = {}, options = {}) {
  const catalog = await loadCatalog();
  const command = findCommand(catalog, commandId);
  if (!command) return { ok: false, error: `未知命令: ${commandId}`, code: 'UNKNOWN_COMMAND' };

  const exe = await resolveCli();
  if (!exe) return { ok: false, error: '未找到 douyin-open-cli，请在设置中配置路径或先安装', code: 'CLI_NOT_FOUND' };

  const { args, errors, tempFiles } = await buildArgs(command, params, options);
  const finish = async (result) => { await releaseDataFiles(tempFiles); return result; };
  if (errors.length) return finish({ ok: false, error: errors.join('；'), code: 'INVALID_PARAMS' });

  // 本地文件先自查：CLI 启动要十几秒，路径写错没必要等一轮
  const fileIssue = checkLocalFile(params.file);
  if (fileIssue) return finish({ ok: false, error: fileIssue, code: 'FILE_NOT_FOUND' });

  const needsConfirm = command.access === 'write' && commandId !== 'auth.login' && !options.confirmed && !options.dryRun;
  if (needsConfirm) {
    return finish({
      ok: false,
      code: 'CONFIRM_REQUIRED',
      error: '写操作需要用户确认后执行',
      preview: { id: command.id, title: command.title, params, risk: command.risk },
    });
  }

  const started = Date.now();
  try {
    const inv = invocation(exe, args);
    // 不预先探测：CLI 启动存在约 20% 随机挂起，探测失败不代表命令无法执行。
    // 用真实命令的结果判断，并且在启动阶段挂起时自动重试一次。
    const { stdout, stderr } = await runCommand(inv, options);
    const data = parseJsonOutput(stdout);
    const result = {
      ok: data ? data.ok !== false : true,
      data: data ?? stdout,
      raw: data ? undefined : stdout,
      stderr: stderr || '',
      command: `${path.basename(exe)} ${args.join(' ')}`,
      elapsedMs: Date.now() - started,
    };
    if (!options.quiet) await audit({
      command: command.id,
      title: command.title,
      access: command.access,
      risk: command.risk,
      dryRun: !!options.dryRun,
      status: result.ok ? 'ok' : 'failed',
      params: sanitizeParams(params, command),
      elapsedMs: result.elapsedMs,
      note: options.note || '',
    });
    return finish(result);
  } catch (err) {
    // CLI 用非 0 退出码表示业务错误（如 AUTH_REQUIRED），但完整 JSON 写在 stdout。
    // 不能只看 err.message，否则真实原因全部丢失。
    const out = String(err.stdout || '');
    const data = parseJsonOutput(out);
    if (data) {
      const detail = typeof data.error === 'string' ? data.error
        : (data.error?.message || data.error?.code || 'CLI 返回错误');
      const result = {
        ok: data.ok !== false,
        code: data.error?.code,
        error: detail,
        data,
        raw: out,
        stderr: err.stderr || '',
        command: `${path.basename(exe)} ${args.join(' ')}`,
        elapsedMs: Date.now() - started,
      };
      if (!options.quiet) await audit({
        command: command.id, title: command.title, access: command.access, risk: command.risk,
        dryRun: !!options.dryRun, status: result.ok ? 'ok' : 'failed',
        error: result.ok ? undefined : detail, note: options.note || '',
      });
      return finish(result);
    }
    const result = {
      ok: false,
      code: err.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'EXEC_FAILED',
      error: err.message,
      stderr: err.stderr || '',
      command: `${path.basename(exe)} ${args.join(' ')}`,
      elapsedMs: Date.now() - started,
    };
    if (!options.quiet) await audit({
      command: command.id, title: command.title, access: command.access, risk: command.risk,
      dryRun: !!options.dryRun, status: 'error', error: err.message, note: options.note || '',
    });
    return finish(result);
  }
}

function sanitizeParams(params, command) {
  const safe = {};
  for (const [k, v] of Object.entries(params || {})) {
    const flag = command.flags.find((f) => f.flag === k);
    if (k === 'data' || k === 'file' || k === 'audio-data' || k === 'zip') safe[k] = '[已省略文件内容]';
    else if (flag) safe[k] = v;
  }
  return safe;
}

/** 拉取列表类数据：自动翻页、深度摊平、字段归一化 */
export async function collect(commandId, params, { pages = 1, cursorKey = null, max = 200, kind = null, executor = execute } = {}) {
  // 只有声明了游标参数的命令才能安全翻页；
  // video.list / history.video / user.* 不接受 --cursor，重复请求只会拿到同一页，
  // 继续循环会把同一批数据重复累加，导致统计翻倍。
  const pageCount = cursorKey ? Math.min(20, Math.max(1, Number(pages) || 1)) : 1;
  const itemMax = Math.max(1, Number(max) || 200);
  const items = [];
  let cursor;
  let searchId;
  let last = null;
  let meta = { hasMore: false, cursor: undefined };
  for (let i = 0; i < pageCount; i += 1) {
    const p = { ...params };
    if (cursor !== undefined && cursorKey) p[cursorKey] = cursor;
    if (searchId && commandId.startsWith('search.')) p['search-id'] = searchId;
    last = await executor(commandId, p, {});
    if (!last.ok) break;
    const payload = last.data?.data ?? last.data;
    const list = extractList(payload);
    items.push(...list.map((item) => normalizeItem(item, kind)));
    const page = extractPage(payload);
    meta = { hasMore: page.hasMore, cursor: page.cursor };
    if (page.total !== undefined) meta.total = page.total;
    if (page.searchId) meta.searchId = page.searchId;
    if (page.hasMore === false) break;
    if (page.cursor === undefined || String(page.cursor) === String(cursor)) break;
    if (items.length >= itemMax) break;
    cursor = page.cursor;
    searchId = page.searchId || searchId;
  }
  return { ok: last?.ok ?? false, items: items.slice(0, itemMax), error: last?.error, meta };
}
