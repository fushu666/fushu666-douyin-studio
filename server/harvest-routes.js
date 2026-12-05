/**
 * 评论采集 REST 路由：只读采集，不改抖音账号任何内容。
 */
import { Router } from 'express';
import {
  extractVideoIds, createHarvester, listJobs, getJob, cancelJob, listVideos,
  queryComments, toCsv, removeVideo, cleanStats,
} from './harvest.js';
import { triageComments, enhanceWithAI } from './analyze.js';
import { audit } from './store.js';

const router = Router();
let harvester = null;

export function initHarvestRoutes() {
  harvester = createHarvester();
}

function wrap(fn) {
  return (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
    console.error('[harvest]', req.method, req.path, err);
    res.status(500).json({ ok: false, error: err.message || '服务端错误' });
  });
}

const int = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

router.post('/parse', wrap(async (req, res) => {
  res.json({ ok: true, ...extractVideoIds(req.body?.input || '') });
}));

router.post('/start', wrap(async (req, res) => {
  if (!harvester) return res.status(503).json({ ok: false, error: '采集模块未初始化' });
  const result = await harvester.start(req.body || {});
  if (result.ok) {
    await audit({
      command: 'harvest.comments', title: '启动评论采集', access: 'read', risk: 'low',
      status: 'ok', params: { videos: result.job.config.videoIds.length, pages: result.job.config.pages, replies: result.job.config.replies },
      note: `任务 ${result.job.id}`,
    });
  }
  res.status(result.ok ? 200 : 400).json(result);
}));

router.get('/jobs', wrap(async (_req, res) => {
  res.json({ ok: true, items: listJobs() });
}));

router.get('/job/:id', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  res.json({ ok: !!job, job });
}));

router.post('/cancel/:id', wrap(async (req, res) => {
  const job = cancelJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: '任务不存在' });
  res.json({ ok: true, job });
}));

router.get('/videos', wrap(async (_req, res) => {
  res.json({ ok: true, items: listVideos() });
}));

const CONTENT_FILTERS = new Set(['all', 'text', 'lowinfo', 'spam', 'question']);
const SORTS = new Set(['like', 'time', 'reply']);

router.get('/comments', wrap(async (req, res) => {
  const q = req.query || {};
  const content = CONTENT_FILTERS.has(String(q.content)) ? String(q.content) : 'all';
  const sort = SORTS.has(String(q.sort)) ? String(q.sort) : 'like';
  res.json({ ok: true, ...queryComments({
    videoId: q.videoId || '', keyword: q.keyword || '', level: int(q.level, 0, 0, 2),
    onlyNew: q.onlyNew === '1' || q.onlyNew === 'true', minLike: int(q.minLike, 0, 0, 1e12),
    limit: int(q.limit, 200, 1, 1000), offset: int(q.offset, 0, 0, 1e9),
    content, sort,
  }) });
}));

router.get('/export', wrap(async (req, res) => {
  const q = req.query || {};
  const format = String(q.format || 'csv').toLowerCase();
  const { items } = queryComments({
    videoId: q.videoId || '', keyword: q.keyword || '', level: int(q.level, 0, 0, 2),
    onlyNew: q.onlyNew === '1' || q.onlyNew === 'true', minLike: int(q.minLike, 0, 0, 1e12), limit: 100000,
    content: CONTENT_FILTERS.has(String(q.content)) ? String(q.content) : 'all',
    sort: SORTS.has(String(q.sort)) ? String(q.sort) : 'like',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `${q.videoId || 'all-comments'}-${stamp}`;
  if (format === 'json') {
    res.attachment(`${name}.json`);
    return res.type('application/json; charset=utf-8').send(JSON.stringify(items, null, 2));
  }
  res.attachment(`${name}.csv`);
  return res.type('text/csv; charset=utf-8').send(toCsv(items));
}));

router.post('/analyze', wrap(async (req, res) => {
  const { videoId, comments: provided, ai = false } = req.body || {};
  const comments = (Array.isArray(provided) ? provided : queryComments({ videoId: videoId || '', limit: 100000 }).items)
    .map((c) => ({ ...c, like_count: c.like_count ?? c.like ?? 0 }));
  if (!comments.length) return res.status(400).json({ ok: false, error: '暂无可分析的评论，请先采集' });
  const analysis = triageComments({ comments });
  analysis.clean = cleanStats(comments);
  analysis.byVideo = {};
  for (const c of comments) {
    if (!c.videoId) continue;
    analysis.byVideo[c.videoId] = (analysis.byVideo[c.videoId] || 0) + 1;
  }
  if (ai) analysis.ai = await enhanceWithAI('comments', analysis, '这是针对指定视频采集的评论，给出可执行的互动与选题建议');
  res.json({ ok: true, analysis });
}));

router.delete('/video/:videoId', wrap(async (req, res) => {
  const removed = await removeVideo(req.params.videoId);
  if (!removed) return res.status(404).json({ ok: false, error: '该视频暂无采集数据' });
  await audit({ command: 'harvest.delete', title: '删除视频采集数据', access: 'write', risk: 'low', status: 'ok', note: req.params.videoId });
  res.json({ ok: true });
}));

export default router;
