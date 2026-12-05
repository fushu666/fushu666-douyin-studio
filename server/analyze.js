/**
 * 规则分析引擎：不依赖大模型即可产出统计、结构与结论。
 * 所有函数在「脏数据」下都应返回可用结果，不能因为个别字段缺失中断。
 */
import { getState } from './store.js';
import { requestModel } from './ai.js';
import { cleanText as cleanCommentText, forWordFreq } from './clean.js';

const NUM_KEYS = {
  like: ['like_count', 'likes', 'digg_count', 'diggCount', 'likeCount', '点赞数', 'like_num'],
  comment: ['comment_count', 'comments', 'commentCount', '评论数', 'comment_num'],
  share: ['share_count', 'shares', 'shareCount', '分享数', 'share_num'],
  collect: ['collect_count', 'collects', 'favorite_count', 'favoriteCount', '收藏数', 'collect_num'],
};

const STOP_WORDS = new Set(['这个', '那个', '什么', '怎么', '一个', '我们', '你们', '他们', '自己', '可以', '就是', '没有', '不是', '还是', '已经', '真的', '视频', '抖音', '内容', '大家', '今天', '这里', '时候', '其实', '这样', '那样', '以及', '对于', '通过', '因为', '所以', '但是', '而且', '如果', '可能', ' http', 'https']);

function pick(obj, keys, fallback = undefined) {
  if (!obj || typeof obj !== 'object') return fallback;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  // 兼容 statistics: { like_count: ... } 结构
  for (const container of ['statistics', 'stats', 'interact_info', 'interaction', 'metrics']) {
    const sub = obj[container];
    if (sub && typeof sub === 'object') {
      for (const key of keys) if (sub[key] !== undefined && sub[key] !== null) return sub[key];
    }
  }
  return fallback;
}

function num(obj, keys) {
  const v = pick(obj, keys, 0);
  const n = typeof v === 'string' ? Number(v.replace(/[,\s]/g, '')) : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function titleOf(item) {
  const raw = pick(item, ['title', 'desc', 'description', 'text', 'content', 'nickname'], '') || '';
  return raw;
}

/** 取「语义文本」：优先用清洗层的 cleanText，其次现算，去掉表情占位符与链接 */
function semanticText(item) {
  const pre = pick(item, ['cleanText'], '');
  if (pre) return pre;
  return cleanCommentText(String(pick(item, ['text', 'content', 'comment', 'desc'], '') || '')).cleanText;
}

function idOf(item) {
  return String(pick(item, ['video_id', 'aweme_id', 'item_id', 'id', 'comment_id', 'cid'], ''));
}

/** 评论自身的 ID：不能先取 video_id/aweme_id，否则会把视频 ID 当成评论 ID */
function commentIdOf(item) {
  return String(pick(item, ['comment_id', 'cid', 'id', 'target_comment_id'], ''));
}

function timeOf(item) {
  const raw = pick(item, ['create_time', 'createTime', 'created_at', 'publish_time', 'timestamp', 'watch_time'], 0);
  const n = Number(raw);
  if (!Number.isFinite(n) || !n) return null;
  return new Date(n < 1e11 ? n * 1000 : n);
}

function pct(a, b) {
  return b > 0 ? Number(((a / b) * 100).toFixed(1)) : 0;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function tokens(text, minLen = 2, maxLen = 4) {
  const clean = forWordFreq(String(text || '')).toLowerCase();
  const runs = clean.match(/[\u4e00-\u9fa5a-z0-9]+/g) || [];
  const out = [];
  for (const run of runs) {
    if (run.length <= maxLen && run.length >= minLen && !STOP_WORDS.has(run)) out.push(run);
    for (let i = 0; i + minLen <= run.length && i < 40; i += 1) {
      for (let len = minLen; len <= Math.min(maxLen, run.length - i); len += 1) {
        const piece = run.slice(i, i + len);
        if (!STOP_WORDS.has(piece)) out.push(piece);
      }
    }
  }
  return out;
}

function frequency(texts, limit = 20) {
  const counter = new Map();
  for (const text of texts) {
    for (const token of tokens(text)) counter.set(token, (counter.get(token) || 0) + 1);
  }
  return [...counter.entries()]
    .filter(([word, count]) => count > 1 && word.length >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function safeArray(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['list', 'items', 'videos', 'aweme_list', 'comments', 'results', 'data', 'records']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

/** 作品复盘 */
export function analyzeWorks(input) {
  const videos = safeArray(input).filter((x) => x && typeof x === 'object');
  const stats = videos.map((v) => ({
    id: idOf(v),
    title: titleOf(v),
    time: timeOf(v),
    like: num(v, NUM_KEYS.like),
    comment: num(v, NUM_KEYS.comment),
    share: num(v, NUM_KEYS.share),
    collect: num(v, NUM_KEYS.collect),
  }));
  const sum = (key) => stats.reduce((acc, v) => acc + v[key], 0);
  const total = { like: sum('like'), comment: sum('comment'), share: sum('share'), collect: sum('collect') };
  const ratios = {
    collect: pct(total.collect, total.like),
    comment: pct(total.comment, total.like),
    share: pct(total.share, total.like),
  };
  const classified = stats.map((v) => {
    const r = { collect: pct(v.collect, v.like), comment: pct(v.comment, v.like), share: pct(v.share, v.like) };
    let type = '情绪型';
    if (r.collect >= 40 && r.collect >= r.comment && r.collect >= r.share) type = '资料型';
    else if (r.comment >= 15 && r.comment >= r.share) type = '讨论型';
    else if (r.share >= 10) type = '转发型';
    return { ...v, ratios: r, type };
  });
  const typeCount = classified.reduce((acc, v) => ({ ...acc, [v.type]: (acc[v.type] || 0) + 1 }), {});
  const byDay = {};
  for (const v of stats) {
    if (!v.time) continue;
    const key = v.time.toISOString().slice(0, 10);
    byDay[key] = (byDay[key] || 0) + v.like;
  }
  const top = [...classified].sort((a, b) => b.like - a.like).slice(0, 10);
  const findings = [];
  if (ratios.collect >= 30) findings.push(`收藏/点赞 ${ratios.collect}%，内容偏「值得存下来」的资料型，适合做系列化与清单化。`);
  if (ratios.comment >= 10) findings.push(`评论/点赞 ${ratios.comment}%，观众有表达欲，评论区是下一期选题的富矿。`);
  if (ratios.share >= 8) findings.push(`分享/点赞 ${ratios.share}%，具备社交传播属性，可以强化「转给某人看」的动机的标题。`);
  if (typeCount['情绪型'] > stats.length / 2) findings.push('过半作品为情绪型（点赞高但收藏/评论弱），建议增加可复用的信息密度。');
  if (stats.length >= 3) findings.push(`单条点赞中位数 ${median(stats.map((v) => v.like))}，高于该值的作品可作为选题模板复用。`);
  if (!findings.length) findings.push('样本量偏少，建议拉取更多作品后再看趋势。');

  return {
    kind: 'works',
    count: stats.length,
    totals: total,
    averages: Object.fromEntries(Object.entries(total).map(([k, v]) => [k, stats.length ? Math.round(v / stats.length) : 0])),
    medians: Object.fromEntries(Object.entries(total).map(([k]) => [k, median(stats.map((v) => v[k]))])),
    ratios,
    typeCount,
    byDay: Object.entries(byDay).map(([date, likes]) => ({ date, likes })),
    top,
    findings,
  };
}

/** 观看照妖镜 */
export function analyzeHistory(input) {
  const records = safeArray(input).filter((x) => x && typeof x === 'object');
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  const weekdays = Array.from({ length: 7 }, (_, d) => ({ day: d, count: 0 }));
  let liked = 0;
  let collected = 0;
  const titleList = [];
  for (const r of records) {
    const t = timeOf(r);
    if (t) {
      hours[t.getHours()].count += 1;
      weekdays[t.getDay()].count += 1;
    }
    if (pick(r, ['is_like', 'liked', 'is_liked'], false)) liked += 1;
    if (pick(r, ['is_collect', 'collected', 'is_favorite', 'is_collected'], false)) collected += 1;
    titleList.push(titleOf(r));
  }
  const peak = [...hours].sort((a, b) => b.count - a.count)[0];
  const themes = frequency(titleList, 15);
  const findings = [];
  if (peak?.count) findings.push(`刷得最多的是 ${String(peak.hour).padStart(2, '0')}:00 时段（${peak.count} 条）。`);
  if (themes.length) findings.push(`高频主题：${themes.slice(0, 5).map((x) => x.word).join('、')}。`);
  const likeRate = pct(liked, records.length);
  const collectRate = pct(collected, records.length);
  findings.push(`观看记录中点赞 ${liked} 条（${likeRate}%）、收藏 ${collected} 条（${collectRate}%），收藏率更能反映真实兴趣。`);
  return {
    kind: 'history',
    count: records.length,
    hours,
    weekdays,
    themes,
    liked,
    collected,
    likeRate,
    collectRate,
    findings,
  };
}

/** 单条作品拆解 */
export function breakdownVideo({ detail, comments = [], text = '' }) {
  const video = detail && typeof detail === 'object' ? detail : {};
  const stats = {
    like: num(video, NUM_KEYS.like),
    comment: num(video, NUM_KEYS.comment),
    share: num(video, NUM_KEYS.share),
    collect: num(video, NUM_KEYS.collect),
  };
  const transcript = typeof text === 'string' ? text : pick(text, ['text', 'high_quality_text', 'content'], '') || '';
  const commentList = safeArray(comments).filter((x) => x && typeof x === 'object');
  const topComments = commentList
    .map((c) => ({ id: commentIdOf(c), text: titleOf(c), like: num(c, NUM_KEYS.like) }))
    .sort((a, b) => b.like - a.like)
    .slice(0, 15);
  const commentThemes = frequency(commentList.map(titleOf), 15);
  const paragraphs = transcript.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const opening = paragraphs[0]?.slice(0, 160) || transcript.slice(0, 160);
  const findings = [];
  if (stats.collect && stats.like) findings.push(`收藏/点赞 ${pct(stats.collect, stats.like)}%，${pct(stats.collect, stats.like) >= 40 ? '属于「存起来以后看」型内容' : '更偏即时消费型内容'}。`);
  if (transcript.length) findings.push(`口播稿共 ${transcript.length} 字，${transcript.length > 1500 ? '信息密度较高，适合拆成系列' : '节奏偏短，适合单点爆点'}。`);
  if (opening) findings.push(`开头钩子：「${opening.slice(0, 60)}${opening.length > 60 ? '…' : ''}」`);
  if (commentThemes.length) findings.push(`评论区高频话题：${commentThemes.slice(0, 5).map((x) => x.word).join('、')}，可直接作为下一期选题。`);
  return {
    kind: 'breakdown',
    title: titleOf(video),
    stats,
    ratios: { collect: pct(stats.collect, stats.like), comment: pct(stats.comment, stats.like), share: pct(stats.share, stats.like) },
    transcriptLength: transcript.length,
    transcript,
    paragraphCount: paragraphs.length,
    opening,
    topComments,
    commentThemes,
    findings,
  };
}

/** 热点简报 */
export function analyzeHot(input) {
  const groups = Array.isArray(input) ? input : [{ keyword: input?.keyword || '', videos: safeArray(input?.videos ?? input) }];
  const summary = groups.map((g) => {
    const videos = safeArray(g.videos ?? g);
    const likes = videos.map((v) => num(v, NUM_KEYS.like));
    return {
      keyword: g.keyword || '',
      count: videos.length,
      totalLikes: likes.reduce((a, b) => a + b, 0),
      avgLikes: likes.length ? Math.round(likes.reduce((a, b) => a + b, 0) / likes.length) : 0,
      top: [...videos].sort((a, b) => num(b, NUM_KEYS.like) - num(a, NUM_KEYS.like)).slice(0, 8).map((v) => ({
        id: idOf(v), title: titleOf(v), like: num(v, NUM_KEYS.like), comment: num(v, NUM_KEYS.comment), time: timeOf(v)?.toISOString() || null,
      })),
    };
  });
  const allVideos = groups.flatMap((g) => safeArray(g.videos ?? g));
  const themes = frequency(allVideos.map(titleOf), 20);
  const findings = [];
  const ranked = [...summary].sort((a, b) => b.avgLikes - a.avgLikes);
  if (ranked.length) findings.push(`平均互动最高的关键词是「${ranked[0].keyword}」（均赞 ${ranked[0].avgLikes}）。`);
  if (themes.length) findings.push(`跨关键词高频主题：${themes.slice(0, 6).map((x) => x.word).join('、')}。`);
  const low = summary.filter((g) => g.count > 0 && g.avgLikes < 100);
  if (low.length) findings.push(`「${low.map((g) => g.keyword).join('」「')}」互动偏低，可能是资讯搬运扎堆的伪热点，谨慎跟进。`);
  return { kind: 'hot', groups: summary, themes, findings };
}

/** 评论分诊：已回复检测 + 风险标记 + 优先级 */
export function triageComments({ comments = [], replied = [], history = [] } = {}) {
  const repliedIds = new Set(
    safeArray(replied)
      .map((x) => String(pick(x, ['comment_id', 'cid', 'target_comment_id', 'id'], '')).toLowerCase())
      .filter(Boolean),
  );
  const repliedAuthors = new Set(
    safeArray(history)
      .map((x) => String(pick(x, ['nickname', 'nick_name', 'user_name', 'author'], '')).toLowerCase())
      .filter(Boolean),
  );
  const RISK_WORDS = ['侵权', '版权', '抄袭', '多少钱', '亏了', '投资', '股票', '合作', '商务', '微信', '联系方式', '隐私', '身份证', '封号', '违法'];
  const QUESTION_WORDS = ['?', '？', '怎么', '为什么', '什么', '吗', '如何', '能不能', '是否'];
  const items = safeArray(comments).map((c) => {
    const text = titleOf(c);
    const semantic = semanticText(c);
    const author = String(pick(c, ['nickname', 'nick_name', 'user_name', 'author'], ''));
    const id = commentIdOf(c);
    const flags = Array.isArray(c.flags) ? c.flags : [];
    const risk = RISK_WORDS.filter((w) => semantic.includes(w));
    if (flags.includes('疑似引流') && !risk.includes('引流')) risk.push('引流');
    const isQuestion = QUESTION_WORDS.some((w) => semantic.includes(w));
    // 纯表情/纯符号评论没有可回复的内容，单独归类，避免占用「可回复」名额
    const lowInfo = flags.includes('纯表情') || flags.includes('纯符号') || !semantic.trim();
    const alreadyReplied = repliedIds.has(id.toLowerCase()) || (author && repliedAuthors.has(author.toLowerCase()));
    const like = num(c, NUM_KEYS.like);
    const priority = alreadyReplied || risk.length || lowInfo ? 0 : Math.min(100, like + (isQuestion ? 20 : 0));
    return {
      id, author, text, cleanText: semantic, like, risk, isQuestion, alreadyReplied, lowInfo, flags, priority,
      suggestion: risk.length ? '建议本人处理（涉及钱/版权/合作/隐私）'
        : lowInfo ? '纯表情/符号，无需回复'
          : isQuestion ? '可生成回复草稿，确认后发送'
            : '可选互动',
    };
  }).sort((a, b) => b.priority - a.priority);
  const stats = {
    total: items.length,
    pending: items.filter((x) => !x.alreadyReplied && !x.risk.length && !x.lowInfo).length,
    risky: items.filter((x) => x.risk.length).length,
    replied: items.filter((x) => x.alreadyReplied).length,
    lowInfo: items.filter((x) => x.lowInfo).length,
  };
  return {
    kind: 'comments',
    stats,
    items,
    findings: [
      `${stats.pending} 条可回复，${stats.risky} 条建议本人处理，${stats.replied} 条疑似已回复${stats.lowInfo ? `，${stats.lowInfo} 条为纯表情/符号` : ''}。`,
      '代回前务必核对是否已回复；写操作会先预览，需你确认后才发送。',
    ],
  };
}

/** 可选模型增强：拿不到 Key 时返回降级标记，由调用方使用规则结果 */
export async function enhanceWithAI(kind, analysis, instruction) {
  const cfg = getState().config.model;
  if (!cfg.enabled || !cfg.apiKey) return { available: false, reason: '未配置模型接口' };
  const prompt = `你是抖音内容运营分析师。基于以下统计结果，用中文输出 3-5 条可执行建议，不要编造数据。\n\n${JSON.stringify(analysis).slice(0, 12000)}\n\n${instruction || ''}`;
  try {
    const text = await requestModel(cfg, prompt);
    return { available: true, text };
  } catch (err) {
    return { available: false, reason: err.message };
  }
}
