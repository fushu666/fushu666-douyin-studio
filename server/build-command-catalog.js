/**
 * 从已安装的 douyin-open-cli 解析真实 help，生成命令目录。
 * 用法: node server/build-command-catalog.js [cliPath]
 * 生成的 catalog.json 供后端参数校验与前端控制台使用。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_CLI_CANDIDATES = [
  process.env.DOUYIN_OPEN_CLI_PATH,
  process.env.DOUYIN_CLI_PATH,
  path.join(process.env.LOCALAPPDATA || '', 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'),
  path.join(process.env.HOME || '', '.local', 'bin', 'douyin-open-cli'),
  path.resolve(__dirname, '..', '..', '.research', 'cli', 'douyin-open-cli.exe'),
  'douyin-open-cli',
].filter(Boolean);

export async function detectCliPath() {
  const { access, readFile } = await import('node:fs/promises');
  // 命令目录里记录了生成时使用的 CLI 路径，优先复用，避免重复探测
  try {
    const catalog = JSON.parse(await readFile(path.join(__dirname, 'catalog.json'), 'utf8'));
    if (catalog.cliPath) {
      await access(catalog.cliPath);
      return { path: catalog.cliPath, version: catalog.version || null };
    }
  } catch { /* 目录不存在时继续探测 */ }

  const candidates = [
    process.env.DOUYIN_OPEN_CLI_PATH,
    process.env.DOUYIN_CLI_PATH,
    path.join(process.env.LOCALAPPDATA || '', 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'),
    path.join(process.env.HOME || '', '.local', 'bin', 'douyin-open-cli'),
    path.resolve(__dirname, '..', '..', '.research', 'cli', 'douyin-open-cli.exe'),
    'douyin-open-cli',
  ].filter(Boolean);
  for (const candidate of candidates) {
    let exists = true;
    try {
      if (candidate.includes(path.sep) || candidate.includes('/')) await access(candidate);
    } catch { exists = false; }
    if (!exists) continue;
    try {
      const { stdout } = await execFileAsync(candidate, ['--version'], { timeout: 2500, windowsHide: true });
      if (/\d+\.\d+\.\d+/.test(stdout.trim())) return { path: candidate, version: stdout.trim() };
    } catch {
      // 受限环境下文件存在但无法派生：仍返回路径，由上层用目录中的版本信息降级
      return { path: candidate, version: null };
    }
  }
  return null;
}

// 命令元数据：写操作与危险等级由人工标注，参数由 help 自动解析
export const COMMAND_META = {
  auth: { label: '授权管理', icon: 'KeyRound', operations: [
    ['login', '扫码登录', 'write', 'medium'],
    ['status', '登录状态', 'read', 'none'],
    ['logout', '退出登录', 'write', 'medium'],
  ] },
  video: { label: '作品管理', icon: 'Clapperboard', operations: [
    ['list', '作品列表', 'read', 'none'],
    ['get', '作品详情', 'read', 'none'],
    ['text', '作品文稿', 'read', 'none'],
    ['parse', '文本解析', 'read', 'none'],
    ['upload', '上传视频', 'write', 'high'],
    ['upload-image', '上传封面', 'write', 'high'],
    ['publish', '投稿发布', 'write', 'critical'],
  ] },
  search: { label: '搜索调研', icon: 'Search', operations: [
    ['all', '综合搜索', 'read', 'none'],
    ['video', '视频搜索', 'read', 'none'],
    ['image-text', '图文搜索', 'read', 'none'],
    ['users', '用户搜索', 'read', 'none'],
    ['vision', '以图搜图', 'read', 'none'],
  ] },
  comment: { label: '评论互动', icon: 'MessageSquare', operations: [
    ['list', '评论列表', 'read', 'none'],
    ['reply-list', '评论回复', 'read', 'none'],
    ['create', '发表评论', 'write', 'high'],
    ['reply', '回复评论', 'write', 'high'],
  ] },
  user: { label: '个人数据', icon: 'UserRound', operations: [
    ['profile', '个人资料', 'read', 'none'],
    ['likes', '喜欢列表', 'read', 'none'],
    ['favorites', '收藏列表', 'read', 'none'],
    ['mutuals', '互相关注', 'read', 'none'],
    ['following', '关注列表', 'read', 'none'],
    ['follower-count', '粉丝数量', 'read', 'none'],
  ] },
  history: { label: '浏览记录', icon: 'History', operations: [
    ['video', '观看历史', 'read', 'none'],
    ['live', '直播历史', 'read', 'none'],
    ['comment', '评论历史', 'read', 'none'],
    ['search', '搜索历史', 'read', 'none'],
  ] },
  avatar: { label: 'AI 分身', icon: 'Bot', operations: [
    ['create', '创建分身', 'write', 'critical'],
    ['biz', '场景管理', 'group', 'none'],
    ['profile', '人设管理', 'group', 'none'],
    ['voice', '音色管理', 'group', 'none'],
    ['agreement', '法律协议', 'group', 'none'],
  ] },
  'high-code-avatar': { label: '自建 Agent', icon: 'Code2', operations: [
    ['get', '查询分身与代码包', 'read', 'none'],
    ['code', '代码包管理', 'group', 'none'],
    ['publish', '发布管理', 'group', 'none'],
  ] },
  self: { label: '更新维护', icon: 'RefreshCw', operations: [
    ['update', '检查与更新', 'write', 'low'],
  ] },
};

// 二级/三级命令：人工标注，参数仍从 help 解析
export const SUB_META = {
  'avatar agreement confirm': ['同意协议', 'write', 'critical'],
  'avatar biz runtime update': ['切换场景运行时', 'write', 'high'],
  'avatar biz list': ['查询已开通场景', 'read', 'none'],
  'avatar biz activate': ['开通场景', 'write', 'critical'],
  'avatar biz close': ['关闭场景', 'write', 'critical'],
  'avatar profile get': ['查询人设', 'read', 'none'],
  'avatar profile update': ['更新人设', 'write', 'high'],
  'avatar voice config': ['录音配置', 'read', 'none'],
  'avatar voice create': ['创建音色', 'write', 'high'],
  'avatar voice query': ['查询音色', 'read', 'none'],
  'avatar voice preview': ['试听音色', 'write', 'low'],
  'high-code-avatar code upload': ['上传代码包', 'write', 'high'],
  'high-code-avatar publish start': ['开始发布', 'write', 'high'],
  'high-code-avatar publish status': ['发布进度', 'read', 'none'],
};

const INTERNAL_FLAGS = new Set(['help', 'debug', 'debug-unsafe', 'output']);

export function parseHelp(text) {
  const lines = text.split(/\r?\n/);
  const flags = [];
  let inFlags = false;
  let summary = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFlags) {
      if (trimmed && !summary && !trimmed.startsWith('Usage:') && !trimmed.startsWith('douyin-open-cli')) summary = trimmed;
      if (/^Flags:/.test(trimmed)) inFlags = true;
      continue;
    }
    const m = trimmed.match(/^(?:-\w,\s+)?--([\w-]+)(?:\s+(\S+))?\s{2,}(.*)$/);
    if (m) {
      flags.push({
        flag: m[1],
        type: m[2] && /^(int|string|bool|duration)$/.test(m[2]) ? m[2] : 'bool',
        description: m[3] || '',
        internal: INTERNAL_FLAGS.has(m[1]),
      });
    }
  }
  return { summary, flags };
}

export function composeCommandMeta() {
  const commands = [];
  for (const [group, meta] of Object.entries(COMMAND_META)) {
    for (const [op, label, access, risk] of meta.operations) {
      if (access === 'group') continue;
      commands.push({ path: [group, op], label, group, groupLabel: meta.label, icon: meta.icon, access, risk });
    }
  }
  for (const [commandPath, [label, access, risk]] of Object.entries(SUB_META)) {
    const parts = commandPath.split(' ');
    commands.push({ path: parts, label, group: parts[0], groupLabel: COMMAND_META[parts[0]]?.label || parts[0], icon: COMMAND_META[parts[0]]?.icon || 'Terminal', access, risk });
  }
  return commands.map((cmd) => ({ ...cmd, id: cmd.path.join('.'), title: `${cmd.groupLabel} / ${cmd.label}` }));
}

export async function buildCatalog(cliPath) {
  const found = cliPath ? { path: cliPath } : await detectCliPath();
  if (!found) throw new Error('未找到 douyin-open-cli，请先安装或设置 DOUYIN_OPEN_CLI_PATH');
  const commands = composeCommandMeta();
  const result = [];
  for (const cmd of commands) {
    const args = [...cmd.path, '--help'];
    try {
      const { stdout, stderr } = await execFileAsync(found.path, args, { timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
      const parsed = parseHelp(stdout || stderr);
      result.push({ ...cmd, ...parsed });
    } catch (err) {
      result.push({ ...cmd, summary: '', flags: [], error: err.message });
    }
  }
  return { generatedAt: new Date().toISOString(), cliPath: found.path, version: found.version || null, commands: result };
}

/** 离线构建：从预先采集的 help 文本生成目录，避免在某些沙箱下 CLI 无法被进程派生的问题 */
export async function buildCatalogFromHelpFiles(helpDir, cliPath, version) {
  const { readFile } = await import('node:fs/promises');
  const commands = composeCommandMeta();
  const result = [];
  for (const cmd of commands) {
    const file = path.join(helpDir, `${cmd.path.join('_')}.txt`);
    try {
      const text = await readFile(file, 'utf8');
      result.push({ ...cmd, ...parseHelp(text) });
    } catch {
      result.push({ ...cmd, summary: '', flags: [], error: '未找到预采集的帮助文本' });
    }
  }
  return { generatedAt: new Date().toISOString(), cliPath, version: version || null, commands: result, source: 'captured-help' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const catalog = await buildCatalog(process.argv[2]);
  const out = path.join(__dirname, 'catalog.json');
  await writeFile(out, JSON.stringify(catalog, null, 2), 'utf8');
  console.log(`已生成 ${catalog.commands.length} 条命令 -> ${out}`);
  console.log('CLI:', catalog.cliPath, catalog.version || '');
}
