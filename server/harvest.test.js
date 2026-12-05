import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmp = await mkdtemp(path.join(os.tmpdir(), 'dy-harvest-'));
process.env.DOUYIN_STUDIO_DATA_DIR = tmp;
const h = await import('./harvest.js');

after(async () => { await rm(tmp, { recursive: true, force: true }); });

test('从分享链接、参数与纯 ID 中提取视频 ID 并去重', () => {
  const r = h.extractVideoIds('https://www.douyin.com/video/7123456789012345678?video_id=7123456789012345678\n7123456789012345678, 7234567890123456789\n乱码文本');
  assert.deepEqual(r.ids, ['7123456789012345678', '7234567890123456789']);
  assert.equal(r.invalid.length, 1);
});

test('限制单次输入的视频数量', () => {
  const ids = Array.from({ length: 35 }, (_, i) => `7${String(i).padStart(18, '0')}`);
  const r = h.extractVideoIds(ids.join('\n'));
  assert.equal(r.ids.length, 30);
  assert.equal(r.truncated, true);
});

test('分页游标优先使用服务端 token，缺失时数字递增', () => {
  assert.deepEqual(h.pageState({ has_more: true, page_token: '2' }, '1', 20, 20), { hasMore: true, nextToken: '2' });
  assert.deepEqual(h.pageState({ has_more: true }, '0', 20, 20), { hasMore: true, nextToken: '1' });
  assert.deepEqual(h.pageState({ has_more: false, page_token: '9' }, '1', 20, 20), { hasMore: false, nextToken: null });
  assert.deepEqual(h.pageState({ data: { has_more: 1, next_page_token: 'abc' } }, '2', 20, 20), { hasMore: true, nextToken: 'abc' });
  assert.deepEqual(h.pageState({ has_more: true, page_token: '1' }, '1', 20, 20), { hasMore: false, nextToken: null });
});

test('摊平多种返回结构并归一化评论字段', () => {
  assert.equal(h.extractList({ data: { comments: [{ comment_id: 'x' }] } }).length, 1);
  assert.equal(h.extractList({ list: [{ id: 'y' }] }).length, 1);
  const rec = h.normalizeComment({
    comment_id: 'c1', text: '怎么做的？', digg_count: '1,234',
    create_time: 1700000000, user: { nickname: '小明' }, reply_count: 5,
  }, { videoId: 'v1', level: 1 });
  assert.equal(rec.id, 'c1');
  assert.equal(rec.author, '小明');
  assert.equal(rec.like, 1234);
  assert.equal(rec.createTime, 1700000000 * 1000);
  assert.equal(rec.replyCount, 5);
  assert.equal(rec.level, 1);
});

test('按视频采集主评论与楼中楼，去重且携带父评论 ID', async () => {
  const calls = [];
  const executor = async (id, params) => {
    calls.push([id, { ...params }]);
    if (id === 'comment.list') {
      if (params['page-token'] === '0') {
        return { ok: true, data: { comments: [
          { comment_id: 'a', text: '第一条', digg_count: 12, user: { nickname: '张三' } },
          { comment_id: 'dup', text: '重复', like_count: 1 },
        ], has_more: true, page_token: '1' } };
      }
      return { ok: true, data: { comments: [
        { comment_id: 'dup', text: '重复', like_count: 2 },
        { comment_id: 'b', text: '第二条', like_count: 3 },
      ], has_more: false } };
    }
    if (params['comment-id'] === 'a') {
      return { ok: true, data: { comments: [{ comment_id: 'r1', text: '回复内容', reply_id: 'a' }], has_more: false } };
    }
    return { ok: true, data: { comments: [] } };
  };
  const result = await h.collectVideo({
    videoId: 'v1',
    config: { pages: 5, pageSize: 50, replies: true, replyCommentLimit: 20, maxRepliesPerComment: 20 },
    executor,
  });
  assert.equal(result.comments.length, 4);
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.repliesFetched, 1);
  assert.deepEqual(result.comments.find((c) => c.id === 'r1')?.parentId, 'a');
  assert.equal(result.comments.find((c) => c.id === 'dup')?.like, 1, '重复评论保留首次出现的数据');
  assert.ok(calls.some(([id, p]) => id === 'comment.list' && p['page-token'] === '1'));
  assert.ok(calls.some(([id, p]) => id === 'comment.reply-list' && p['comment-id'] === 'a'));
});

test('分页失败时保留已采集数据并记录错误', async () => {
  let n = 0;
  const result = await h.collectVideo({
    videoId: 'v2',
    config: { pages: 5, pageSize: 20, replies: false, replyCommentLimit: 0 },
    executor: async () => {
      n += 1;
      return n === 1
        ? { ok: true, data: { comments: [{ comment_id: 'ok', text: '成功' }], has_more: true, page_token: '1' } }
        : { ok: false, error: 'CLI_UNREACHABLE' };
    },
  });
  assert.equal(result.comments.length, 1);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /CLI_UNREACHABLE/);
});

test('增量合并按 ID 去重并保留首次采集时间', async () => {
  await h.initHarvest();
  const a = await h.mergeVideoResult('v3', [{ id: 'c1', text: '原文', like: 3, level: 1 }], { jobId: 'j1' });
  assert.deepEqual(a, { total: 1, fresh: 1 });
  const b = await h.mergeVideoResult('v3', [
    { id: 'c1', text: '原文', like: 9, level: 1 },
    { id: 'c2', text: '新评论', like: 1, level: 2 },
  ], { jobId: 'j2' });
  assert.deepEqual(b, { total: 2, fresh: 1 });
  const rows = h.queryComments({ videoId: 'v3' });
  assert.equal(rows.items.find((c) => c.id === 'c1').like, 9);
  // isNew 表示「最近一轮采集新增」：c1 是上一轮采到的，本轮不再算新
  assert.equal(rows.items.find((c) => c.id === 'c1').isNew, false);
  assert.equal(rows.items.find((c) => c.id === 'c2').isNew, true);
  assert.equal(h.queryComments({ videoId: 'v3', onlyNew: true }).total, 1);
  assert.equal(h.queryComments({ videoId: 'v3', level: 2 }).total, 1);
  assert.equal(h.queryComments({ videoId: 'v3', keyword: '新评论' }).total, 1);
});

test('CSV 导出转义引号、逗号与换行并带 BOM', () => {
  const csv = h.toCsv([{ videoId: 'v1', level: 1, id: 'c1', author: 'a,b', text: '说"你好"\n换行', like: 1, replyCount: 0, parentId: '', createTime: null, isNew: true, firstSeenAt: 'x', lastSeenAt: 'x' }]);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes('"a,b"'));
  assert.ok(csv.includes('"说""你好""\n换行"'));
  assert.ok(csv.includes('"主评论"'));
  assert.ok(csv.includes('"是"'));
});

test('每条主评论的回复数受 maxRepliesPerComment 限制', async () => {
  const result = await h.collectVideo({
    videoId: 'v4',
    config: { pages: 3, pageSize: 50, replies: true, replyCommentLimit: 5, maxRepliesPerComment: 2 },
    executor: async (id, params) => id === 'comment.list'
      ? { ok: true, data: { comments: [{ comment_id: 'p1', text: '主评论', like_count: 10 }], has_more: false } }
      : { ok: true, data: { comments: [
        { comment_id: 'r1', text: '回1' }, { comment_id: 'r2', text: '回2' },
        { comment_id: 'r3', text: '回3' }, { comment_id: 'r4', text: '回4' },
      ], has_more: true, page_token: '1' } },
  });
  assert.equal(result.repliesFetched, 2);
  assert.equal(result.comments.filter((c) => c.level === 2).length, 2);
});

test('非增量合并会整体替换该视频的历史评论', async () => {
  await h.initHarvest();
  await h.mergeVideoResult('v5', [{ id: 'old1', text: '旧评论', like: 5, level: 1 }], { jobId: 'j1' });
  const r = await h.mergeVideoResult('v5', [{ id: 'new1', text: '新评论', like: 1, level: 1 }], { jobId: 'j2', replace: true });
  assert.deepEqual(r, { total: 1, fresh: 1 });
  const rows = h.queryComments({ videoId: 'v5' });
  assert.equal(rows.total, 1);
  assert.equal(rows.items[0].id, 'new1');
});

test('非法评论时间不会导致 CSV 导出崩溃', () => {
  const csv = h.toCsv([{ videoId: 'v1', level: 1, id: 'c1', createTime: '不是时间' }]);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(!csv.includes('Invalid Date'));
});

test('采集入库时完成清洗：表情、纯符号、引流都能被标出来', () => {
  const a = h.normalizeComment({ comment_id: 'x1', text: '[玫瑰][玫瑰] 好看', digg_count: '1.2万' }, { videoId: 'v9', level: 1 });
  assert.deepEqual(a.emojis, ['玫瑰', '玫瑰']);
  assert.equal(a.cleanText, '好看');
  assert.equal(a.like, 12000);
  assert.equal(a.rawText, '[玫瑰][玫瑰] 好看');

  const b = h.normalizeComment({ comment_id: 'x2', text: '[赞][赞]' }, { videoId: 'v9', level: 1 });
  assert.equal(b.cleanText, '');
  assert.ok(b.flags.includes('纯表情'));

  const c = h.normalizeComment({ comment_id: 'x3', text: '想要的加微信 abc' }, { videoId: 'v9', level: 1 });
  assert.ok(c.flags.includes('疑似引流'));
});

test('cleanStats 汇总有效文本与低信息评论', () => {
  const rows = [
    { flags: [], cleanText: '好看', emojis: ['玫瑰'] },
    { flags: ['纯表情'], cleanText: '', emojis: ['赞'] },
    { flags: ['纯符号'], cleanText: '???', emojis: [] },
    { flags: ['空文本'], cleanText: '', emojis: [] },
    { flags: ['已截断', '疑似引流'], cleanText: 'x'.repeat(500), emojis: [] },
  ];
  const s = h.cleanStats(rows);
  assert.equal(s.total, 5);
  // 5 条里 3 条是空文本/纯表情/纯符号，其余 2 条才算有文字
  assert.equal(s.withText, 2);
  assert.equal(s.emojiOnly, 1);
  assert.equal(s.symbolOnly, 1);
  assert.equal(s.empty, 1);
  assert.equal(s.truncated, 1);
  assert.equal(s.spam, 1);
  assert.equal(s.emojiTotal, 2);
  assert.equal(s.unknowable, 3);
  assert.deepEqual(s.topEmojis[0], { name: '玫瑰', count: 1 });
});

test('查询支持按内容类型筛选与按时间排序', async () => {
  await h.initHarvest();
  await h.mergeVideoResult('v10', [
    { id: 'q1', text: '第一条', cleanText: '第一条', flags: [], like: 1, createTime: 1000, level: 1 },
    { id: 'q2', text: '[赞]', cleanText: '', flags: ['纯表情'], like: 50, createTime: 3000, level: 1 },
    { id: 'q3', text: '这个怎么弄', cleanText: '这个怎么弄', flags: ['问句'], like: 5, createTime: 2000, level: 1 },
  ], { jobId: 'jq' });

  assert.equal(h.queryComments({ videoId: 'v10', content: 'text' }).total, 2);
  assert.equal(h.queryComments({ videoId: 'v10', content: 'lowinfo' }).total, 1);
  assert.equal(h.queryComments({ videoId: 'v10', content: 'question' }).total, 1);
  assert.equal(h.queryComments({ videoId: 'v10', sort: 'time' }).items[0].id, 'q2');
  assert.equal(h.queryComments({ videoId: 'v10', sort: 'like' }).items[0].id, 'q2');
  // 关键词要能命中清洗后文本（表情被剥离后仍可搜到）
  assert.equal(h.queryComments({ videoId: 'v10', keyword: '怎么' }).total, 1);
  const res = h.queryComments({ videoId: 'v10', limit: 2, offset: 2 });
  assert.equal(res.items.length, 1);
  assert.equal(res.allTotal, 3);
});

test('mergeVideoResult 兼容没有 flags 的旧记录', async () => {
  await h.initHarvest();
  await h.mergeVideoResult('v11', [{ id: 'old1', text: '[玫瑰]早', like: 0, level: 1 }], { jobId: 'ja' });
  // 模拟旧版本数据：字段缺失
  const entry = h.getHarvestData().videos.v11;
  delete entry.comments[0].flags;
  delete entry.comments[0].cleanText;
  const r = await h.mergeVideoResult('v11', [{ id: 'new1', text: '新', like: 1, level: 1 }], { jobId: 'jb' });
  assert.equal(r.fresh, 1);
  assert.equal(h.queryComments({ videoId: 'v11' }).total, 2);
});

test('主评论的 reply_id=0 不会被当成父评论 ID', () => {
  const main = h.normalizeComment({ comment_id: 'm1', text: '主评论', reply_id: 0 }, { videoId: 'v12', level: 1 });
  assert.equal(main.parentId, '');
  const child = h.normalizeComment({ comment_id: 'r1', text: '回复', reply_id: 'm1' }, { videoId: 'v12', level: 2, parentId: 'm1' });
  assert.equal(child.parentId, 'm1');
});

test('CSV 时间用本地时区可读格式', () => {
  const ts = new Date(2026, 11, 4, 9, 5, 7).getTime();
  const csv = h.toCsv([{ videoId: 'v1', level: 1, id: 'c1', text: 'x', createTime: ts }]);
  assert.ok(csv.includes('2026-12-04 09:05:07'), csv);
});

test('「仅有文字」筛选口径与 cleanStats.withText 一致', async () => {
  await h.initHarvest();
  await h.mergeVideoResult('v13', [
    { id: 't1', text: '好看', cleanText: '好看', flags: [], like: 1, level: 1 },
    { id: 't2', text: '???', cleanText: '???', flags: ['纯符号'], like: 1, level: 1 },
    { id: 't3', text: '[赞]', cleanText: '', flags: ['纯表情'], like: 1, level: 1 },
    { id: 't4', text: '', cleanText: '', flags: ['空文本'], like: 1, level: 1 },
  ], { jobId: 'jt' });
  const res = h.queryComments({ videoId: 'v13', content: 'text' });
  assert.equal(res.total, 1);
  assert.equal(res.total, res.stats.withText);
});

test('楼中楼只按需翻页，请求次数随 maxRepliesPerComment 收敛', async () => {
  await h.initHarvest();
  const calls = [];
  const executor = async (cmd, params) => {
    calls.push({ cmd, params });
    if (cmd === 'comment.list') {
      return { ok: true, data: { data: { comments: [{ comment_id: 'p1', text: '主评论', like_count: 5 }], has_more: false } } };
    }
    return { ok: true, data: { data: { comments: Array.from({ length: 10 }, (_, i) => ({ comment_id: `r${i}`, text: `回复${i}` })), has_more: true } } };
  };
  const res = await h.collectVideo({
    videoId: 'v14',
    config: { pages: 10, pageSize: 50, replies: true, replyCommentLimit: 1, maxRepliesPerComment: 5, incremental: true },
    executor,
  });
  const replyCalls = calls.filter((c) => c.cmd === 'comment.reply-list');
  assert.equal(replyCalls.length, 1, '只请求一页就能拿到 5 条回复');
  assert.equal(res.repliesFetched, 5);
});
