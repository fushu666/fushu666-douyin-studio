import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, parseCount, parseEmojis, forWordFreq, normalizeWhitespace } from './clean.js';

test('表情占位符被抽成 emojis，cleanText 不含表情', () => {
  const r = cleanText('[玫瑰][玫瑰][赞] 真好');
  assert.deepEqual(r.emojis, ['玫瑰', '玫瑰', '赞']);
  assert.equal(r.text, '[玫瑰][玫瑰][赞] 真好');
  assert.equal(r.cleanText, '真好');
  assert.equal(r.lowInfo, false);
});

test('纯表情评论被标记为纯表情，语义文本为空', () => {
  const r = cleanText('[玫瑰][玫瑰][玫瑰]');
  assert.equal(r.cleanText, '');
  assert.equal(r.lowInfo, true);
  assert.ok(r.flags.includes('纯表情'));
});

test('空名表情 [] 被移除并标记', () => {
  const r = cleanText('[][]');
  assert.deepEqual(r.emojis, []);
  assert.equal(r.text, '');
  assert.equal(r.empty, true);
  assert.ok(r.flags.includes('含空表情'));
});

test('纯符号评论被标记为低信息', () => {
  const r = cleanText('???');
  assert.equal(r.cleanText, '???');
  assert.equal(r.lowInfo, true);
  assert.ok(r.flags.includes('纯符号'));
});

test('HTML 实体、零宽字符、\\r\\n、全角空格被清洗', () => {
  const r = cleanText('  A&amp;B\u200b\r\n第二行\u3000  结尾  ');
  assert.equal(r.text, 'A&B\n第二行 结尾');
  assert.ok(!r.text.includes('\u200b'));
});

test('达到 500 字上限标记为已截断', () => {
  assert.ok(cleanText('字'.repeat(500)).flags.includes('已截断'));
  assert.ok(!cleanText('字'.repeat(499)).flags.includes('已截断'));
});

test('营销引流词被标记但不删除内容', () => {
  const r = cleanText('想学的加微信 abc123');
  assert.ok(r.spam);
  assert.ok(r.text.includes('加微信'));
});

test('问句识别', () => {
  assert.ok(cleanText('这个怎么调色').question);
  assert.ok(!cleanText('已阅').question);
});

test('parseCount 支持 万/w/亿/k 与千分位', () => {
  assert.equal(parseCount('1.2万'), 12000);
  assert.equal(parseCount('3.4w'), 34000);
  assert.equal(parseCount('1.1亿'), 110000000);
  assert.equal(parseCount('1,234'), 1234);
  assert.equal(parseCount(0), 0);
  assert.equal(parseCount(null), 0);
  assert.equal(parseCount('无'), 0);
});

test('parseEmojis 保留原文并统计空名', () => {
  const r = parseEmojis('好的[赞][]');
  assert.equal(r.display, '好的[赞]');
  assert.deepEqual(r.emojis, ['赞']);
  assert.equal(r.invalidEmojis, 1);
});

test('forWordFreq 去掉表情与链接', () => {
  const s = forWordFreq('[笑哭] 看这个 https://v.douyin.com/abc 太好笑了');
  assert.ok(!s.includes('笑哭'));
  assert.ok(!s.includes('http'));
  assert.ok(s.includes('太好笑了'));
});

test('normalizeWhitespace 折叠多余空行与行内空格', () => {
  assert.equal(normalizeWhitespace('a   b\n\n\n\nc'), 'a b\n\nc');
});

test('Unicode 表情评论算纯表情而不是纯符号', () => {
  assert.ok(cleanText('🌹🌹🌹').flags.includes('纯表情'));
  assert.ok(cleanText('👍👍👍👍').flags.includes('纯表情'));
  assert.ok(cleanText('???').flags.includes('纯符号'));
});

test('只剩 @ 的提及残留不算有效文本', () => {
  const r = cleanText('@[玫瑰][玫瑰]');
  assert.equal(r.cleanText, '@');
  assert.equal(r.lowInfo, true);
});
