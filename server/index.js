/**
 * 抖音运营工作台 · 本地 API 服务
 * 仅绑定 127.0.0.1，所有数据留在用户本机。
 */
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { initStore, getState, updateConfig, addItem, updateItem, removeItem, saveSnapshot, audit, clearAudit } from './store.js';
import { loadCatalog, refreshCatalog, execute, collect, getCliInfo, resolveCli, resetCliInfoCache } from './cli.js';
import { analyzeWorks, analyzeHistory, breakdownVideo, analyzeHot, triageComments, enhanceWithAI } from './analyze.js';
import { testModel } from './ai.js';
import harvestRouter, { initHarvestRoutes } from './harvest-routes.js';
import { initHarvest } from './harvest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8787);

await initStore();
await initHarvest();
initHarvestRoutes();

const app = express();
app.use(cors({ origin: ['http://127.0.0.1:5173', 'http://localhost:5173'] }));
app.use(express.json({ limit: '12mb' }));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error('[api]', req.method, req.path, err);
  res.status(500).json({ ok: false, error: err.message || '服务端错误' });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'douyin-studio', time: new Date().toISOString() }));

app.use('/api/harvest', harvestRouter);

app.get('/api/system/info', wrap(async (_req, res) => {
  const cli = await getCliInfo();
  const catalog = await loadCatalog();
  res.json({
    ok: true,
    cli,
    catalogGeneratedAt: catalog.generatedAt || null,
    catalogCount: catalog.commands.length,
    dataDir: path.join(ROOT, 'data'),
  });
}));

app.get('/api/catalog', wrap(async (_req, res) => {
  res.json({ ok: true, catalog: await loadCatalog() });
}));

app.post('/api/catalog/refresh', wrap(async (_req, res) => {
  const catalog = await refreshCatalog();
  await audit({ command: 'system.catalog.refresh', title: '刷新命令目录', access: 'write', risk: 'low', status: 'ok' });
  res.json({ ok: true, count: catalog.commands.length, generatedAt: catalog.generatedAt });
}));

app.post('/api/cli/run', wrap(async (req, res) => {
  const { command, params = {}, dryRun = false, confirmed = false, note = '' } = req.body || {};
  if (!command || typeof command !== 'string') return res.status(400).json({ ok: false, error: '缺少 command' });
  const result = await execute(command, params, { dryRun, confirmed, note });
  res.status(result.code === 'CONFIRM_REQUIRED' ? 409 : 200).json(result);
}));

// 列表类数据的统一拉取入口，结果写入本地快照供分析页复用
// cursorKey 必须为 null，除非该命令 help 明确列出同名参数。
// 实测 video.list / history.video / user.likes 返回 Cursor 但不接受 --cursor，
// 它们通过 --data(JSON) 或 min-time/max-time 控制翻页，传 --cursor 会报 INVALID_PARAMS。
const PRESETS = {
  works: { command: 'video.list', cursorKey: null },
  comments: { command: 'comment.list', cursorKey: 'page-token' },
  commentReplies: { command: 'comment.reply-list', cursorKey: null },
  searchVideo: { command: 'search.video', cursorKey: 'cursor' },
  searchAll: { command: 'search.all', cursorKey: 'cursor' },
  searchUsers: { command: 'search.users', cursorKey: 'cursor' },
  searchImageText: { command: 'search.image-text', cursorKey: 'cursor' },
  historyVideo: { command: 'history.video', cursorKey: null },
  historyLive: { command: 'history.live', cursorKey: 'cursor' },
  historyComment: { command: 'history.comment', cursorKey: null },
  historySearch: { command: 'history.search', cursorKey: null },
  likes: { command: 'user.likes', cursorKey: null },
  favorites: { command: 'user.favorites', cursorKey: null },
  following: { command: 'user.following', cursorKey: null, kind: 'user' },
  mutuals: { command: 'user.mutuals', cursorKey: null, kind: 'user' },
};

// history.comment / history.search 必须显式传时间范围，缺省补最近 30 天
function withTimeDefaults(preset, params) {
  if (preset !== 'historyComment' && preset !== 'historySearch') return params;
  const now = Math.floor(Date.now() / 1000);
  return { 'start-time': now - 30 * 86400, 'end-time': now, ...params };
}

// 各命令 --count 的允许区间：超出后 CLI 直接报 "--count is outside the allowed range"。
// 数值来自实测（history.* 传 30 通过、40 报错；user.* / search.* 上限 20）。
const COUNT_LIMITS = {
  works: [1, 30],
  historyVideo: [1, 30],
  historyLive: [1, 30],
  historyComment: [1, 30],
  historySearch: [1, 30],
  comments: [1, 20],
  commentReplies: [1, 20],
  likes: [1, 20],
  favorites: [1, 20],
  following: [1, 20],
  mutuals: [1, 20],
  searchVideo: [1, 20],
  searchAll: [1, 20],
  searchUsers: [1, 20],
  searchImageText: [1, 20],
};

/** 把 count 钳到该预设允许的区间，避免前端传 50 直接整条链路报错 */
function clampCount(preset, params) {
  if (params?.count === undefined || params?.count === null || params?.count === '') return params;
  const [min, max] = COUNT_LIMITS[preset] || [1, 20];
  const n = Math.round(Number(params.count));
  if (!Number.isFinite(n)) return { ...params, count: max };
  return { ...params, count: Math.min(max, Math.max(min, n)) };
}

app.post('/api/fetch', wrap(async (req, res) => {
  const { preset, pages = 1, snapshot = true } = req.body || {};
  const conf = PRESETS[preset];
  if (!conf) return res.status(400).json({ ok: false, error: `未知数据预设: ${preset}` });
  const params = clampCount(preset, withTimeDefaults(preset, req.body?.params || {}));
  const pageCount = Math.min(20, Math.max(1, Math.round(Number(pages) || 1)));
  const result = await collect(conf.command, params, { pages: pageCount, cursorKey: conf.cursorKey, kind: conf.kind || null });
  if (snapshot && result.ok) await saveSnapshot(preset, { params, pages: pageCount, items: result.items });
  res.json({
    ok: result.ok,
    preset,
    count: result.items.length,
    items: result.items,
    error: result.error,
    meta: { ...result.meta, countApplied: params.count, countRange: COUNT_LIMITS[preset] || null },
  });
}));

app.get('/api/snapshot/:key', wrap(async (req, res) => {
  const entry = getState().snapshots[req.params.key];
  res.json({ ok: true, snapshot: entry || null });
}));

app.get('/api/auth/status', wrap(async (_req, res) => {
  res.json(await execute('auth.status', {}));
}));

function deepFind(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  if (obj[key]) return obj[key];
  for (const value of Object.values(obj)) {
    const found = deepFind(value, key, depth + 1);
    if (found) return found;
  }
  return null;
}

async function attachQrImage(result) {
  const imagePath = deepFind(result?.data, 'qr_image_path');
  if (imagePath && typeof imagePath === 'string' && existsSync(imagePath)) {
    try {
      const buffer = await readFile(imagePath);
      result.qrDataUrl = `data:image/png;base64,${buffer.toString('base64')}`;
      result.qrPath = imagePath;
    } catch { /* 图片读取失败时前端仍可提示路径 */ }
  }
  return result;
}

app.post('/api/auth/login/begin', wrap(async (_req, res) => {
  res.json(await attachQrImage(await execute('auth.login', { begin: true })));
}));

app.post('/api/auth/login/complete', wrap(async (_req, res) => {
  res.json(await execute('auth.login', { complete: true }));
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  res.json(await execute('auth.logout', {}, { confirmed: !!req.body?.confirmed }));
}));

function resolveAnalysisData(body, key) {
  if (body?.data !== undefined) return body.data;
  return getState().snapshots[key]?.value?.items || [];
}

async function withAI(kind, analysis, req, instruction) {
  if (!req.body?.ai) return analysis;
  const ai = await enhanceWithAI(kind, analysis, instruction);
  return { ...analysis, ai };
}

app.post('/api/analyze/works', wrap(async (req, res) => {
  const analysis = analyzeWorks(resolveAnalysisData(req.body, 'works'));
  res.json({ ok: true, analysis: await withAI('works', analysis, req, '给出 3-5 条下期选题方向') });
}));

app.post('/api/analyze/history', wrap(async (req, res) => {
  const analysis = analyzeHistory(resolveAnalysisData(req.body, 'historyVideo'));
  res.json({ ok: true, analysis: await withAI('history', analysis, req, '总结这个用户的观看偏好与内容机会') });
}));

app.post('/api/analyze/breakdown', wrap(async (req, res) => {
  const analysis = breakdownVideo(req.body || {});
  res.json({ ok: true, analysis: await withAI('breakdown', analysis, req, '拆解这条内容的结构与可借鉴点') });
}));

app.post('/api/analyze/hot', wrap(async (req, res) => {
  const analysis = analyzeHot(req.body?.groups || req.body?.data || []);
  res.json({ ok: true, analysis: await withAI('hot', analysis, req, '这是真热点还是伪热点？给出跟进建议') });
}));

app.post('/api/analyze/comments', wrap(async (req, res) => {
  const analysis = triageComments(req.body || {});
  res.json({ ok: true, analysis: await withAI('comments', analysis, req, '为可回复的提问生成简短真诚的回复建议') });
}));

app.get('/api/drafts', wrap(async (_req, res) => {
  res.json({ ok: true, items: getState().drafts });
}));

app.post('/api/drafts', wrap(async (req, res) => {
  const item = await addItem('drafts', req.body || {});
  res.json({ ok: true, item });
}));

app.put('/api/drafts/:id', wrap(async (req, res) => {
  const item = await updateItem('drafts', req.params.id, req.body || {});
  res.json({ ok: !!item, item });
}));

app.delete('/api/drafts/:id', wrap(async (req, res) => {
  res.json({ ok: await removeItem('drafts', req.params.id) });
}));

app.get('/api/topics', wrap(async (_req, res) => {
  res.json({ ok: true, items: getState().topics });
}));

app.post('/api/topics', wrap(async (req, res) => {
  const item = await addItem('topics', req.body || {});
  res.json({ ok: true, item });
}));

app.delete('/api/topics/:id', wrap(async (req, res) => {
  res.json({ ok: await removeItem('topics', req.params.id) });
}));

app.get('/api/config', wrap(async (_req, res) => {
  const cfg = getState().config;
  res.json({ ok: true, config: { ...cfg, model: { ...cfg.model, apiKey: cfg.model.apiKey ? '********' : '' } } });
}));

app.put('/api/config', wrap(async (req, res) => {
  const patch = { ...(req.body || {}) };
  // 前端回传掩码时保留原 Key
  if (patch.model?.apiKey === '********') delete patch.model.apiKey;
  const cfg = await updateConfig(patch);
  if ('cliPath' in patch) resetCliInfoCache();
  res.json({ ok: true, config: { ...cfg, model: { ...cfg.model, apiKey: cfg.model.apiKey ? '********' : '' } } });
}));

app.post('/api/config/test-model', wrap(async (req, res) => {
  // 测试时临时用前端填的 Key，并持久化，避免「测试通过但保存后失效」
  const patch = {};
  if (req.body?.baseUrl) patch.baseUrl = req.body.baseUrl;
  if (req.body?.model) patch.model = req.body.model;
  if (req.body?.apiKey && req.body.apiKey !== '********') patch.apiKey = req.body.apiKey;
  const cfg = Object.keys(patch).length ? (await updateConfig({ model: patch })).model : getState().config.model;
  const result = await testModel(cfg);
  res.json({ ok: true, result });
}));

app.get('/api/audit', wrap(async (_req, res) => {
  res.json({ ok: true, items: getState().audit.slice(0, 200) });
}));

app.delete('/api/audit', wrap(async (_req, res) => {
  // 之前用 saveSnapshot 触发写盘，会在快照里留下无意义的 audit-cleared 键
  await clearAudit();
  res.json({ ok: true });
}));

// 未命中的 API 返回 JSON，而不是落到前端 index.html
app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: '接口不存在' }));

// 请求体解析等错误统一返回 JSON，避免前端拿到 HTML
app.use((err, _req, res, _next) => {
  console.error('[api] 请求处理异常', err);
  res.status(err.status || 400).json({ ok: false, error: err.message || '请求格式错误' });
});

const dist = path.join(ROOT, 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[douyin-studio] API 已启动: http://127.0.0.1:${PORT}`);
});
