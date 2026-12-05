/**
 * 官方 CLI 返回结构归一化。
 * 实测各命令返回结构不一致：
 *   video.list / history.video / user.likes → data.data.data.AwemeList[]（STS 风格嵌套）
 *   search.video → data.data.data.video_list[]（snake_case 扁平）
 *   comment.list → data.data.result.data.comments[]（双层 result）
 * 统一摊平为前端可消费的扁平对象，并提取正确的分页游标。
 */

const LIST_KEYS = [
  'AwemeList', 'video_list', 'comment_list', 'comments', 'reply_list',
  'list', 'items', 'videos', 'results', 'data_list', 'ItemList', 'aweme_list',
];
const SKIP_KEYS = new Set(['http_responses', 'body', 'headers', 'UrlList', 'ItemIds', 'ItemTimeMap', 'ItemDateMap']);

function pick(obj, ...keys) {
  let fallback;
  for (const key of keys) {
    const value = obj?.[key];
    if (value === undefined || value === null) continue;
    if (fallback === undefined) fallback = value;
    // 空字符串 / 空数组不算有效值，继续尝试下一个候选字段
    if (value === '' || (Array.isArray(value) && value.length === 0)) continue;
    return value;
  }
  return fallback;
}

/** 深度搜索数组字段：先按已知字段名优先级，再按数组长度 */
export function extractList(payload) {
  const found = [];
  const walk = (node, depth, path) => {
    if (!node || typeof node !== 'object' || depth > 8 || found.length > 200) return;
    for (const [key, value] of Object.entries(node)) {
      if (SKIP_KEYS.has(key)) continue;
      if (Array.isArray(value)) {
        if (value.length && value.some((v) => v && typeof v === 'object')) {
          found.push({ key, value, depth, index: LIST_KEYS.indexOf(key), path: `${path}.${key}` });
        }
      } else if (value && typeof value === 'object') {
        walk(value, depth + 1, `${path}.${key}`);
      }
    }
  };
  walk(payload, 0, '');
  if (!found.length) return [];
  found.sort((a, b) => {
    if (a.index !== b.index) return (a.index < 0 ? 99 : a.index) - (b.index < 0 ? 99 : b.index);
    return b.value.length - a.value.length || a.depth - b.depth;
  });
  return found[0].value;
}

/** 从原始返回中提取下一页游标与 hasMore */
export function extractPage(payload) {
  if (!payload || typeof payload !== 'object') return { cursor: undefined, hasMore: undefined, searchId: undefined, total: undefined };
  const candidates = [payload, payload.data, payload.result, payload.result?.data, payload.data?.result, payload.data?.data];
  let cursor;
  let hasMore;
  let searchId;
  let total;
  for (const node of candidates) {
    if (!node || typeof node !== 'object') continue;
    if (cursor === undefined) cursor = pick(node, 'Cursor', 'cursor', 'page_token', 'next_cursor', 'nextPageToken');
    if (hasMore === undefined) {
      const raw = pick(node, 'HasMore', 'has_more', 'hasMore');
      if (raw !== undefined) hasMore = raw === true || raw === 1 || raw === '1' || raw === 'true';
    }
    if (searchId === undefined) searchId = pick(node, 'search_id', 'searchId');
    if (total === undefined) {
      const t = pick(node, 'total', 'Total', 'total_count');
      if (typeof t === 'number' && Number.isFinite(t)) total = t;
    }
  }
  return { cursor, hasMore, searchId, total };
}

const pickNum = (...vals) => {
  for (const v of vals) {
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
};

/** 归一化单条记录，输出前端与分析引擎通用字段 */
export function normalizeItem(raw, hint) {
  if (!raw || typeof raw !== 'object') return { id: String(raw ?? ''), raw };
  const info = raw.ItemInfo || raw.UserInfo || raw;
  const base = info.BaseInfo || info;
  const stats = info.StatisticsInfo || info.statistics || {};
  const video = info.VideoInfo || {};
  const share = info.ShareInfo || {};
  const author = raw.RelatedUserInfo || {};
  const coverUrl = pick(video.Cover, 'UrlList') || pick(video, 'cover');
  const shareRaw = pick(share, 'Url', 'url', 'link', 'share_url');
  // 分享链接里的 ID 是字符串，不会丢精度；优先用它纠正大整数解析误差
  const shareId = typeof shareRaw === 'string' ? (shareRaw.match(/\/(?:video|slides|note)\/(\d{15,25})/) || [])[1] : undefined;
  const rawId = pick(base, 'Id', 'GroupId', 'AwemeId', 'item_id', 'video_id', 'aweme_id', 'id', 'comment_id', 'cid');
  const id = shareId || rawId;
  const text = pick(base, 'ItemTitle', 'Desc', 'Caption', 'desc', 'text', 'title');
  // 评论对象同时带 aweme_id（所属视频）与 cid/comment_id（评论本身）。
  // 之前统一用 aweme_id 当 id，导致回复时把视频 ID 当成评论 ID 提交。
  const commentId = pick(base, 'comment_id', 'cid', 'reply_id');
  const isComment = raw.ItemInfo === undefined && commentId !== undefined;
  const videoId = isComment
    ? pick(base, 'aweme_id', 'video_id', 'item_id', 'awemeId', 'itemId')
    : id;
  const primaryId = isComment ? commentId : id;
  // user.following / user.mutuals 返回的是用户对象（UserInfo.BaseInfo 里只有昵称/OpenId），
  // 之前会被当成作品、标题填成「未命名作品」，列表里分不清是人是作品。
  const nickname = pick(
    base, 'Nickname', 'nickname', 'NickName',
  ) || pick(raw.RelatedUserInfo || {}, 'Nickname', 'nickname')
    || pick(raw, 'nickname', 'nick_name');
  const userKeys = pick(base, 'OpenId', 'open_id', 'UniqueId', 'ShortId', 'unique_id', 'SecUid');
  const looksUser = !!(nickname || userKeys) && !text && raw.ItemInfo === undefined;
  const kind = isComment ? 'comment' : (looksUser || hint === 'user') ? 'user' : 'video';

  return {
    ...raw,
    kind,
    video_id: videoId !== undefined ? String(videoId) : undefined,
    aweme_id: videoId !== undefined ? String(videoId) : undefined,
    id: primaryId !== undefined ? String(primaryId) : undefined,
    comment_id: commentId !== undefined ? String(commentId) : undefined,
    title: text || (kind === 'user' ? (nickname || '未命名用户') : (kind === 'comment' ? (pick(base, 'text', 'content') || '空评论') : '未命名作品')),
    desc: pick(base, 'Desc', 'desc', 'text') || '',
    create_time: kind === 'user' ? undefined : pickNum(base.CreateTime, base.create_time, raw.create_time, info.create_time),
    like_count: pickNum(stats.DiggCountI64, stats.digg_count, stats.like_count, stats.likes, raw.like_count, raw.digg_count, raw.likeCount),
    comment_count: pickNum(stats.CommentCountI64, stats.comment_count, stats.comments, raw.comment_count, raw.commentCount),
    share_count: pickNum(stats.ShareCountI64, stats.share_count, stats.shares, raw.share_count, raw.shareCount),
    collect_count: pickNum(stats.CollectCount, stats.collect_count, stats.favorite_count, raw.collect_count, raw.collectCount),
    digg_count: pickNum(stats.DiggCountI64, stats.digg_count, raw.digg_count, raw.diggCount),
    cover: Array.isArray(coverUrl) ? coverUrl[0] : coverUrl,
    share_url: pick(share, 'Url', 'url', 'link', 'share_url'),
    author: pick(author, 'Nickname', 'nickname', 'NickName')
      || pick(raw, 'nickname', 'nick_name', 'author', 'user_name')
      // 评论对象的作者信息在 user / author 子对象里
      || pick(raw.user || raw.author || raw.comment_user || {}, 'nickname', 'nick_name', 'name', 'user_name')
      || nickname,
    avatar: (() => {
      const u = raw.user || raw.author || raw.RelatedUserInfo || raw.comment_user || {};
      const a = u.avatar_thumb || u.avatar || u.avatar_url
        || u.AvatarThumb || u.Avatar || u.BaseInfo?.AvatarThumb;
      if (!a) return '';
      if (typeof a === 'string') return a;
      if (Array.isArray(a.url_list)) return String(a.url_list[0] || '');
      if (Array.isArray(a.urlList)) return String(a.urlList[0] || '');
      if (Array.isArray(a.UrlList)) return String(a.UrlList[0] || '');
      return String(a.url || a.uri || '');
    })(),
    text: pick(raw, 'text', 'high_quality_text', 'content') || pick(base, 'Desc', 'desc'),
  };
}

/** 摊平并归一化一批数据 */
export function normalizeList(payload, hint) {
  return extractList(payload).map((item) => normalizeItem(item, hint));
}
