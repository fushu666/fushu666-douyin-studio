/**
 * 针对性视频评论采集引擎
 * 基于官方 CLI：comment list（主评论）+ comment reply-list（楼中楼）
 *
 * 设计要点：
 * - 只走只读命令，不写抖音；分页游标兼容「服务端返回 token」与「纯数字递增」两种形态
 * - 评论字段归一化为统一结构，兼容抖音 OpenAPI 多种字段命名
 * - 增量去重：按 comment id 合并，保留 firstSeenAt / lastSeenAt
 * - 执行器可注入，便于在无法派生 CLI 的环境中做单元测试
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execute } from './cli.js';
import { CLEAN_VERSION, cleanText, parseCount } from './clean.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DOUYIN_STUDIO_DATA_DIR || path.resolve(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'harvest.json');
const MAX_IDS = 30;
const MAX_COMMENTS_PER_VIDEO = 5000;

const state = {
  data: { version: 1, jobs: [], videos: {} },
  writeQueue: Promise.resolve(),
  running: new Map(),
};

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  for (const box of ['user', 'author', 'comment_user', 'statistics', 'stats', 'interact_info']) {
    const sub = obj[box];
    if (sub && typeof sub === 'object') {
      for (const key of keys) if (sub[key] !== undefined && sub[key] !== null && sub[key] !== '') return sub[key];
    }
  }
  return undefined;
}

function toNumber(value) {
  return parseCount(value);
}

function normalizeParentId(value) {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  if (!s || s === '0' || s === 'undefined' || s === 'null') return '';
  return s;
}

function toTime(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value)) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  const n = toNumber(value);
  if (!n) return null;
  return n < 1e11 ? n * 1000 : n;
}

/** 从粘贴文本中提取视频 ID：支持分享链接、video_id= 参数、纯 ID */
export function extractVideoIds(input) {
  const ids = [];
  const invalid = [];
  const text = String(input ?? '');
  const tokens = text.split(/[\s,，;；、\r\n]+/).filter(Boolean);
  const patterns = [
    /[?&](?:video_id|modal_id|aweme_id|item_id|vid)=(\d{6,25})/gi,
    /(?:--video-id[= ])(\d{6,25})/gi,
    /\/video\/(\d{6,25})/gi,
    /(\d{15,25})/g,
  ];
  for (const token of tokens) {
    const found = [];
    for (const re of patterns) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(token))) found.push(match[1]);
    }
    if (!found.length && /^\d{6,25}$/.test(token)) found.push(token);
    if (!found.length) invalid.push(token);
    for (const id of found) if (!ids.includes(id)) ids.push(id);
  }
  return { ids: ids.slice(0, MAX_IDS), invalid, truncated: ids.length > MAX_IDS };
}

/** 摊平 CLI 返回体中的评论数组（兼容 result.data.comments 等深层结构） */
export function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const seen = new Set();
  const queue = [payload];
  const candidates = [];
  while (queue.length) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    for (const key of ['comments', 'comment_list', 'list', 'items', 'results', 'records']) {
      if (Array.isArray(node[key])) candidates.push(node[key]);
    }
    for (const [key, value] of Object.entries(node)) {
      // http_responses 是调试用原始报文，不是业务数据
      if (key === 'http_responses' || key === 'body' || key === 'headers') continue;
      if (value && typeof value === 'object') queue.push(value);
    }
  }
  return candidates.sort((a, b) => b.length - a.length)[0] || [];
}

/** 解析下一页游标；CLI 的 page-token 是数字偏移，服务端未回传时按步长递增 */
export function pageState(payload, currentToken, count, pageSize) {
  // 真实结构：payload.result.data.{cursor, has_more}，同时兼容其他层级
  const nodes = [payload, payload?.data, payload?.result, payload?.result?.data, payload?.data?.result, payload?.data?.result?.data]
    .filter((n) => n && typeof n === 'object');
  const find = (keys) => {
    for (const node of nodes) {
      for (const key of keys) {
        if (node[key] !== undefined && node[key] !== null && node[key] !== '') return node[key];
      }
    }
    return undefined;
  };
  const hasRaw = find(['has_more', 'hasMore']);
  const hasMore = typeof hasRaw === 'boolean' ? hasRaw
    : typeof hasRaw === 'number' ? hasRaw !== 0
      : count >= pageSize;
  const rawToken = find(['page_token', 'next_page_token', 'cursor', 'next_cursor']);
  let nextToken = rawToken === undefined ? null : String(rawToken);
  if (!hasMore) return { hasMore: false, nextToken: null };
  if (nextToken === null) nextToken = String((toNumber(currentToken) || 0) + 1);
  if (nextToken === String(currentToken)) return { hasMore: false, nextToken: null };
  return { hasMore: true, nextToken };
}

/** 归一化单条评论 */
export function normalizeComment(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(pick(raw, ['comment_id', 'cid', 'id', 'target_comment_id']) ?? '');
  const rawText = String(pick(raw, ['text', 'content', 'comment', 'desc', 'label', 'reply_text']) ?? '');
  const cleaned = cleanText(rawText);
  if (!id && !cleaned.text) return null;
  return {
    id,
    videoId: ctx.videoId || String(pick(raw, ['video_id', 'aweme_id', 'item_id']) ?? ''),
    level: ctx.level || 1,
    // 主评论的 reply_id 常是 0，不能当成父评论 ID 导出
    parentId: ctx.parentId || normalizeParentId(pick(raw, ['reply_id', 'parent_id', 'target_comment_id'])),
    author: String(pick(raw, ['nickname', 'nick_name', 'user_name', 'name']) ?? '匿名'),
    // avatar_thumb 在真实返回里是 {url_list:[...]} 对象，需取其中的 URL
    avatar: (() => {
      const a = pick(raw, ['avatar_thumb', 'avatar_url', 'avatar']);
      if (!a) return '';
      if (typeof a === 'string') return a;
      if (Array.isArray(a?.url_list)) return String(a.url_list[0] || '');
      if (Array.isArray(a?.urlList)) return String(a.urlList[0] || '');
      return String(a?.url || a?.uri || '');
    })(),
    text: cleaned.text,
    rawText,
    cleanText: cleaned.cleanText,
    emojis: cleaned.emojis,
    flags: cleaned.flags,
    like: toNumber(pick(raw, ['like_count', 'digg_count', 'likes', 'like_num'])),
    replyCount: toNumber(pick(raw, ['reply_count', 'reply_num', 'replies', 'sub_comment_count', 'sub_reply_count'])),
    createTime: toTime(pick(raw, ['create_time', 'createTime', 'created_at', 'publish_time', 'timestamp'])),
    collectedAt: Date.now(),
  };
}

/** 统一的去重键：有 ID 用 ID，没有 ID 时用「层级+文本+作者」 */
export function commentKey(record) {
  if (!record) return '';
  if (record.id) return String(record.id);
  return `${record.level || 1}:${record.author || ''}:${record.text || ''}`;
}

function log(job, level, text) {
  job.logs.push({ at: new Date().toISOString(), level, text });
  if (job.logs.length > 200) job.logs.splice(0, job.logs.length - 200);
}

function validateConfig(config) {
  const pages = Math.min(20, Math.max(1, Math.round(toNumber(config.pages) || 5)));
  const pageSize = Math.min(50, Math.max(1, Math.round(toNumber(config.pageSize) || 50)));
  const replyCommentLimit = Math.min(200, Math.max(0, Math.round(toNumber(config.replyCommentLimit) || 0)));
  const maxRepliesPerComment = Math.min(100, Math.max(1, Math.round(toNumber(config.maxRepliesPerComment) || 20)));
  return {
    pages,
    pageSize,
    replies: !!config.replies,
    replyCommentLimit,
    maxRepliesPerComment,
    incremental: config.incremental !== false,
  };
}

/** 采集单个视频：主评论分页 + 可选楼中楼 */
export async function collectVideo({ videoId, config, executor = execute, onProgress = () => {} }) {
  const comments = new Map();
  const errors = [];
  let pagesFetched = 0;
  let repliesFetched = 0;

  let truncatedByLimit = false;
  const push = (raw, level, parentId) => {
    const record = normalizeComment(raw, { videoId, level, parentId });
    if (!record) return;
    const key = commentKey(record);
    if (comments.has(key)) return;
    if (comments.size >= MAX_COMMENTS_PER_VIDEO) {
      // 达到单视频上限不再静默丢弃，交由任务日志提示用户
      truncatedByLimit = true;
      return;
    }
    comments.set(key, record);
  };

  let token = '0';
  let lastPageIds = '';
  for (let page = 0; page < config.pages; page += 1) {
    const res = await executor('comment.list', {
      'video-id': videoId,
      'page-size': config.pageSize,
      'page-token': String(token),
    }, { quiet: true });
    if (!res || !res.ok) {
      errors.push(`主评论第 ${page + 1} 页失败：${res?.error || '未知错误'}`);
      break;
    }
    const payload = res.data?.data ?? res.data;
    const list = extractList(payload);
    // 服务端偶尔忽略 page-token 重复下发同一页，此时继续翻页只会做无用请求
    const pageIds = list.map((raw) => String(raw?.comment_id ?? raw?.cid ?? raw?.id ?? '')).join(',');
    if (list.length && pageIds && pageIds === lastPageIds) {
      errors.push(`主评论第 ${page + 1} 页与上一页完全相同，疑似服务端未翻页，已停止`);
      break;
    }
    lastPageIds = pageIds;
    for (const raw of list) push(raw, 1, '');
    pagesFetched += 1;
    onProgress({ comments: comments.size, pagesFetched, repliesFetched });
    if (!list.length) break;
    const next = pageState(payload, token, list.length, config.pageSize);
    if (!next.hasMore) break;
    token = next.nextToken;
  }

  if (config.replies && config.replyCommentLimit > 0) {
    const parents = [...comments.values()]
      .filter((c) => c.level === 1 && c.id)
      .sort((a, b) => b.like - a.like)
      .slice(0, config.replyCommentLimit);
    // 只需凑够 maxRepliesPerComment 条回复，没必要按主评论的页数上限去翻
    const replyPages = Math.max(1, Math.min(config.pages, Math.ceil((config.maxRepliesPerComment || 20) / config.pageSize)));
    for (const parent of parents) {
      let replyToken = '0';
      for (let page = 0; page < replyPages; page += 1) {
        const res = await executor('comment.reply-list', {
          'video-id': videoId,
          'comment-id': parent.id,
          'page-size': config.pageSize,
          'page-token': String(replyToken),
        }, { quiet: true });
        if (!res || !res.ok) {
          errors.push(`评论 ${parent.id} 的回复第 ${page + 1} 页失败：${res?.error || '未知错误'}`);
          break;
        }
        const payload = res.data?.data ?? res.data;
        const list = extractList(payload);
        // 每条主评论最多取配置的回复数（默认 20），避免无效翻页
        const limited = list.slice(0, config.maxRepliesPerComment || 20);
        for (const raw of limited) push(raw, 2, parent.id);
        repliesFetched += limited.length;
        onProgress({ comments: comments.size, pagesFetched, repliesFetched });
        if (!list.length || limited.length < list.length) break;
        const next = pageState(payload, replyToken, list.length, config.pageSize);
        if (!next.hasMore) break;
        replyToken = next.nextToken;
      }
      if (comments.size >= MAX_COMMENTS_PER_VIDEO) break;
    }
  }

  if (truncatedByLimit) {
    errors.push(`评论数超过单视频上限 ${MAX_COMMENTS_PER_VIDEO}，其余已跳过`);
  }
  return { comments: [...comments.values()], pagesFetched, repliesFetched, errors, truncated: truncatedByLimit };
}

/* ---------------- 本地持久化 ---------------- */

async function persist() {
  // 单次磁盘错误不应让后续所有写入永久失败
  state.writeQueue = state.writeQueue.catch(() => {}).then(async () => {
    await writeFile(`${STORE_FILE}.tmp`, JSON.stringify(state.data, null, 2), 'utf8');
    await rename(`${STORE_FILE}.tmp`, STORE_FILE);
  });
  return state.writeQueue;
}

export async function initHarvest() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(await readFile(STORE_FILE, 'utf8'));
    state.data = { ...state.data, ...parsed };
    state.data.videos ||= {};
    state.data.jobs ||= [];
    let changed = false;
    // 旧版本采集的记录没有 cleanText / flags：按原文重洗一遍，
    // 同时把 isNew 收敛成「是否由最近一轮任务写入」，避免「只看新评论」命中全部历史。
    for (const entry of Object.values(state.data.videos)) {
      const comments = Array.isArray(entry.comments) ? entry.comments : [];
      const needsReclean = entry.cleanVersion !== CLEAN_VERSION;
      for (const c of comments) {
        if (needsReclean || !Array.isArray(c.flags)) {
          const cleaned = cleanText(c.rawText ?? c.text ?? '');
          Object.assign(c, {
            text: cleaned.text,
            rawText: c.rawText ?? c.text ?? '',
            cleanText: cleaned.cleanText,
            emojis: cleaned.emojis,
            flags: cleaned.flags,
          });
          changed = true;
        }
        const shouldBeNew = !!entry.lastJobId && c.lastJobId === entry.lastJobId;
        if (!!c.isNew !== shouldBeNew) {
          c.isNew = shouldBeNew;
          changed = true;
        }
      }
      entry.cleanVersion = CLEAN_VERSION;
      entry.stats = cleanStats(comments);
    }
    // 上次进程遗留的运行中任务标记为中断
    for (const job of state.data.jobs) {
      if (job.status === 'running' || job.status === 'pending') {
        job.status = 'interrupted';
        job.finishedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) await persist();
  } catch {
    await persist();
  }
  return state.data;
}

export function getHarvestData() {
  return state.data;
}

export function listJobs() {
  return state.data.jobs.slice(0, 50).map(stripJob);
}

function stripJob(job) {
  const { _cancelled, ...rest } = job;
  return rest;
}

export function getJob(id) {
  const job = state.data.jobs.find((j) => j.id === id);
  return job ? stripJob(job) : null;
}

export function cancelJob(id) {
  const runtime = state.running.get(id);
  if (!runtime) {
    const job = getJob(id);
    if (!job) return null;
    if (job.status === 'running' || job.status === 'pending') {
      runtime?.cancel?.();
      return { ...job, status: 'cancelling' };
    }
    return job;
  }
  runtime.cancelled = true;
  const job = runtime.job;
  job.status = 'cancelling';
  log(job, 'warn', '收到取消请求，将在当前视频采集完成后停止');
  return stripJob(job);
}

export async function mergeVideoResult(videoId, comments, meta) {
  const now = new Date().toISOString();
  let entry = state.data.videos[videoId];
  if (!entry) {
    entry = { videoId, firstAt: now, lastAt: now, seen: [], comments: [], runs: 0 };
    state.data.videos[videoId] = entry;
  }
  // 非增量模式：用本轮结果整体替换该视频的历史评论
  if (meta.replace) {
    entry.comments = [];
    entry.seen = [];
  }
  const seen = new Set(entry.seen);
  const byId = new Map(entry.comments.map((c) => [commentKey(c), c]));
  // isNew 表示「本次采集新增」：先清掉上一轮的标记，否则「只看新评论」会永远命中全部数据
  if (!meta.replace) {
    for (const [key, record] of byId) {
      if (record.isNew) byId.set(key, { ...record, isNew: false });
    }
  }
  let fresh = 0;
  for (const raw of comments) {
    const record = { ...raw };
    const key = commentKey(record);
    const old = byId.get(key);
    if (old) {
      // 保留首次发现时间，更新互动数据与文本（评论可能被编辑）
      byId.set(key, {
        ...old,
        like: record.like,
        replyCount: record.replyCount,
        text: record.text,
        rawText: record.rawText,
        cleanText: record.cleanText,
        emojis: record.emojis,
        flags: record.flags,
        lastSeenAt: now,
        lastJobId: meta.jobId,
        isNew: false,
      });
    } else {
      byId.set(key, { ...record, firstSeenAt: now, lastSeenAt: now, isNew: true, lastJobId: meta.jobId });
      seen.add(key);
      fresh += 1;
    }
  }
  entry.seen = [...seen];
  entry.comments = [...byId.values()];
  entry.lastAt = now;
  entry.runs += 1;
  entry.lastJobId = meta.jobId;
  entry.cleanVersion = CLEAN_VERSION;
  entry.stats = cleanStats(entry.comments);
  await persist();
  return { total: entry.comments.length, fresh };
}

/** 清洗统计：给前端展示「这批数据有多脏」以及清洗掉了多少 */
export function cleanStats(comments = []) {
  const stats = {
    total: comments.length,
    withText: 0,
    empty: 0,
    emojiOnly: 0,
    symbolOnly: 0,
    truncated: 0,
    spam: 0,
    question: 0,
    emojiTotal: 0,
    topEmojis: [],
  };
  const emojiCounter = new Map();
  for (const c of comments) {
    const flags = Array.isArray(c.flags) ? c.flags : [];
    if (flags.includes('空文本')) stats.empty += 1;
    if (flags.includes('纯表情')) stats.emojiOnly += 1;
    if (flags.includes('纯符号')) stats.symbolOnly += 1;
    if (flags.includes('已截断')) stats.truncated += 1;
    if (flags.includes('疑似引流')) stats.spam += 1;
    if (flags.includes('问句')) stats.question += 1;
    for (const e of c.emojis || []) {
      stats.emojiTotal += 1;
      emojiCounter.set(e, (emojiCounter.get(e) || 0) + 1);
    }
  }
  stats.topEmojis = [...emojiCounter.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }));
  // 三类互斥（空文本要求无文字、纯表情要求 cleanText 为空、纯符号要求 cleanText 非空），
  // 因此「有文字」直接由总数减去它们得到，避免与纯符号重复计数。
  stats.unknowable = stats.empty + stats.emojiOnly + stats.symbolOnly;
  stats.withText = Math.max(0, stats.total - stats.unknowable);
  return stats;
}

export function listVideos() {
  return Object.values(state.data.videos).map((v) => {
    const stats = v.stats || cleanStats(v.comments);
    return {
      videoId: v.videoId,
      total: v.comments.length,
      main: v.comments.filter((c) => c.level === 1).length,
      replies: v.comments.filter((c) => c.level === 2).length,
      fresh: v.comments.filter((c) => c.isNew).length,
      lowInfo: stats.unknowable,
      spam: stats.spam,
      firstAt: v.firstAt,
      lastAt: v.lastAt,
      runs: v.runs,
    };
  }).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
}

export function queryComments({
  videoId = '', keyword = '', level = 0, onlyNew = false, minLike = 0,
  limit = 200, offset = 0, content = 'all', sort = 'like',
} = {}) {
  const all = videoId ? (state.data.videos[videoId]?.comments || []) : Object.values(state.data.videos).flatMap((v) => v.comments);
  let rows = all;
  const needle = String(keyword).toLowerCase().trim();
  if (needle) {
    rows = rows.filter((c) => String(c.text ?? '').toLowerCase().includes(needle)
      || String(c.cleanText ?? '').toLowerCase().includes(needle)
      || String(c.author ?? '').toLowerCase().includes(needle));
  }
  if (level) rows = rows.filter((c) => c.level === Number(level));
  if (onlyNew) rows = rows.filter((c) => c.isNew);
  if (minLike) rows = rows.filter((c) => c.like >= Number(minLike));
  // 内容质量筛选：纯表情/纯符号评论对文案分析没有价值，默认仍展示但可一键排除
  // 「仅有文字」= 有可读内容，排除空文本 / 纯表情 / 纯符号，口径与 cleanStats.withText 保持一致
  if (content === 'text') {
    rows = rows.filter((c) => {
      const flags = c.flags || [];
      return !flags.includes('空文本') && !flags.includes('纯表情') && !flags.includes('纯符号');
    });
  }
  else if (content === 'lowinfo') rows = rows.filter((c) => (c.flags || []).some((f) => f === '纯表情' || f === '纯符号' || f === '空文本'));
  else if (content === 'spam') rows = rows.filter((c) => (c.flags || []).includes('疑似引流'));
  else if (content === 'question') rows = rows.filter((c) => (c.flags || []).includes('问句'));
  const sorters = {
    like: (a, b) => (b.like || 0) - (a.like || 0),
    time: (a, b) => (b.createTime || 0) - (a.createTime || 0),
    reply: (a, b) => (b.replyCount || 0) - (a.replyCount || 0),
  };
  rows = [...rows].sort(sorters[sort] || sorters.like);
  const stats = cleanStats(all);
  return {
    total: rows.length,
    allTotal: all.length,
    stats,
    items: rows.slice(Number(offset), Number(offset) + Number(limit)),
  };
}

export async function removeVideo(videoId) {
  if (!state.data.videos[videoId]) return false;
  delete state.data.videos[videoId];
  await persist();
  return true;
}

/* ---------------- 任务调度 ---------------- */

export function createHarvester({ executor = execute } = {}) {
  async function start(inputConfig) {
    // CLI 并发启动容易互相抢占（启动挂起概率上升），同一时间只允许一个采集任务
    if (state.running.size > 0) {
      return { ok: false, error: '已有采集任务在运行，请等待完成或先取消', code: 'BUSY' };
    }
    const parsed = extractVideoIds(inputConfig.input || (Array.isArray(inputConfig.videoIds) ? inputConfig.videoIds.join('\n') : ''));
    if (!parsed.ids.length) return { ok: false, error: '未能从输入中解析出有效的视频 ID', code: 'NO_VIDEO_ID' };
    const config = { ...validateConfig(inputConfig), videoIds: parsed.ids };
    const job = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      status: 'pending',
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      config: { ...config, input: undefined },
      parsed: { invalid: parsed.invalid, truncated: parsed.truncated },
      progress: { videosTotal: parsed.ids.length, videosDone: 0, comments: 0, newComments: 0, replies: 0, errors: 0 },
      clean: null,
      logs: [],
      error: null,
    };
    state.data.jobs.unshift(job);
    if (state.data.jobs.length > 50) state.data.jobs.length = 50;
    await persist();
    const runtime = { cancelled: false, job };
    state.running.set(job.id, runtime);
    setImmediate(() => runJob(job, config, runtime, executor).catch((err) => {
      job.status = 'error';
      job.error = err.message;
      log(job, 'error', err.message);
      persist();
    }));
    return { ok: true, job: stripJob(job) };
  }

  return { start, cancel: cancelJob };
}

async function runJob(job, config, runtime, executor) {
  try {
    await runJobBody(job, config, runtime, executor);
  } finally {
    // 无论成功、异常还是取消，都必须释放运行位；
    // 否则一次异常就会让后续所有采集都返回 BUSY，直到重启进程。
    state.running.delete(job.id);
  }
}

async function runJobBody(job, config, runtime, executor) {
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  log(job, 'info', `开始采集 ${config.videoIds.length} 个视频，每视频最多 ${config.pages} 页`);
  await persist();

  let doneComments = 0;
  let doneReplies = 0;
  for (const videoId of config.videoIds) {
    if (runtime.cancelled) break;
    log(job, 'info', `开始采集视频 ${videoId}`);
    const result = await collectVideo({
      videoId,
      config,
      executor,
      onProgress: ({ comments, repliesFetched }) => {
        // 实时进度 = 已完成视频的累计值 + 当前视频采集到的值
        job.progress.comments = doneComments + comments;
        job.progress.replies = doneReplies + repliesFetched;
      },
    });
    const merged = await mergeVideoResult(videoId, result.comments, { jobId: job.id, replace: !config.incremental });
    doneComments += result.comments.length;
    doneReplies += result.repliesFetched;
    job.progress.comments = doneComments;
    job.progress.replies = doneReplies;
    job.progress.videosDone += 1;
    job.progress.newComments += merged.fresh;
    job.progress.errors += result.errors.length;
    for (const err of result.errors) log(job, 'error', err);
    log(job, result.errors.length ? 'warn' : 'success', `视频 ${videoId} ${result.errors.length ? '部分失败' : '完成'}：新增 ${merged.fresh} / 累计 ${merged.total} 条评论`);
    await persist();
  }

  if (runtime.cancelled) {
    job.status = 'cancelled';
    log(job, 'warn', '任务已取消');
  } else {
    job.status = job.progress.errors && !job.progress.comments ? 'error' : 'done';
    job.error = job.status === 'error' ? '所有视频均采集失败，请检查 CLI 授权与网络' : null;
    log(job, job.status === 'done' ? 'success' : 'error', job.status === 'done' ? '采集任务完成' : job.error);
  }
  job.finishedAt = new Date().toISOString();
  // 汇总本次涉及视频的清洗结果，前端直接展示「脏数据占多少」
  const involved = config.videoIds.map((id) => state.data.videos[id]).filter(Boolean);
  job.clean = cleanStats(involved.flatMap((v) => v.comments || []));
  await persist();
}

/* ---------------- 导出 ---------------- */

const CSV_COLUMNS = [
  ['videoId', '视频ID'], ['level', '层级'], ['id', '评论ID'], ['author', '用户'],
  ['text', '评论内容'], ['cleanText', '去表情文本'], ['emojis', '表情'],
  ['like', '点赞'], ['replyCount', '回复数'], ['parentId', '父评论ID'],
  ['createTime', '评论时间'], ['isNew', '本次新增'], ['flags', '数据标记'],
  ['firstSeenAt', '首次采集'], ['lastSeenAt', '最近采集'],
];

export function toCsv(rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  // 导出给国内用户看，用本地时区而不是 UTC ISO，避免时间被「减 8 小时」
  const pad = (n) => String(n).padStart(2, '0');
  const csvTime = (v) => {
    if (!v) return '';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const head = CSV_COLUMNS.map(([, title]) => esc(title)).join(',');
  const body = rows.map((row) => CSV_COLUMNS.map(([key]) => {
    const value = key === 'level' ? (row.level === 2 ? '楼中楼' : '主评论')
      : key === 'createTime' ? csvTime(row.createTime)
        : key === 'isNew' ? (row.isNew ? '是' : '否')
          : key === 'emojis' ? (row.emojis || []).map((e) => `[${e}]`).join('')
            : key === 'flags' ? (row.flags || []).join(' / ')
              : key === 'cleanText' ? (row.cleanText ?? '')
                : row[key];
    return esc(value);
  }).join(','));
  return `\ufeff${[head, ...body].join('\r\n')}`;
}
