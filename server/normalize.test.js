import test from 'node:test';
import assert from 'node:assert/strict';
import { extractList, extractPage, normalizeItem } from './normalize.js';

test('评论对象的 id 是评论 ID，video_id 是所属视频 ID', () => {
  const item = normalizeItem({
    aweme_id: '7697223016949763354',
    cid: '7697310766378992424',
    text: '新顾客送卤蛋',
    digg_count: 13415,
    user: { nickname: '小明', avatar_thumb: { url_list: ['https://img.example/a.jpeg'] } },
    create_time: 1792169825,
  });
  assert.equal(item.id, '7697310766378992424');
  assert.equal(item.comment_id, '7697310766378992424');
  assert.equal(item.video_id, '7697223016949763354');
  assert.equal(item.aweme_id, '7697223016949763354');
  assert.equal(item.like_count, 13415);
  assert.equal(item.author, '小明');
  assert.equal(item.avatar, 'https://img.example/a.jpeg');
});

test('作品对象保持 video_id/id 为作品 ID，并优先用分享链接纠正精度', () => {
  const item = normalizeItem({
    ItemInfo: {
      BaseInfo: { Id: '7669459134220311688', Desc: '生日视频', ItemTitle: '' },
      StatisticsInfo: { DiggCountI64: '12345', CommentCountI64: '678' },
      ShareInfo: { Url: 'https://www.douyin.com/video/7669459134220311686' },
    },
  });
  assert.equal(item.id, '7669459134220311686');
  assert.equal(item.video_id, '7669459134220311686');
  assert.equal(item.title, '生日视频');
  assert.equal(item.like_count, 12345);
  assert.equal(item.comment_count, 678);
});

test('extractList 跳过调试报文并优先业务列表', () => {
  const payload = {
    http_responses: [{ url: 'x' }],
    data: { AwemeList: [{ ItemInfo: { BaseInfo: { Id: '1' } } }] },
  };
  const list = extractList(payload);
  assert.equal(list.length, 1);
  assert.equal(list[0].ItemInfo.BaseInfo.Id, '1');
});

test('extractPage 兼容 Cursor/HasMore 与 snake_case', () => {
  assert.deepEqual(extractPage({ Cursor: 20, HasMore: true }), { cursor: 20, hasMore: true, searchId: undefined, total: undefined });
  assert.deepEqual(extractPage({ data: { cursor: 'abc', has_more: false, search_id: 's1' } }), { cursor: 'abc', hasMore: false, searchId: 's1', total: undefined });
  assert.equal(extractPage({ data: { data: { list: [], total: 25 } } }).total, 25);
});

test('用户对象标记为 user，标题取昵称而不是「未命名作品」', () => {
  const item = normalizeItem({ UserInfo: { BaseInfo: { OpenId: '_000IS', ShortId: 3118, Nickname: 'ши' } } });
  assert.equal(item.kind, 'user');
  assert.equal(item.title, 'ши');
  assert.equal(item.author, 'ши');
  assert.equal(item.create_time, undefined);
});

test('空用户对象在 user 提示下显示为「未命名用户」', () => {
  const item = normalizeItem({}, 'user');
  assert.equal(item.kind, 'user');
  assert.equal(item.title, '未命名用户');
});

test('评论标记为 comment，不被误判成用户或作品', () => {
  const item = normalizeItem({ cid: '7715', aweme_id: '7706', text: '好的', user: { nickname: '灰雾' } });
  assert.equal(item.kind, 'comment');
  assert.equal(item.id, '7715');
  assert.equal(item.video_id, '7706');
  assert.equal(item.author, '灰雾');
});
