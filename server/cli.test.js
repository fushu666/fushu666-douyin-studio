import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, unlink } from 'node:fs/promises';
import { buildArgs, collect, invocation, parseBigIntSafe } from './cli.js';

const command = {
  id: 'video.publish',
  path: ['video', 'publish'],
  access: 'write',
  flags: [
    { flag: 'data', type: 'string', description: '', internal: false },
    { flag: 'title', type: 'string', description: '', internal: false },
    { flag: 'dry-run', type: 'bool', description: '', internal: false },
    { flag: 'yes', type: 'bool', description: '', internal: false },
    { flag: 'debug-unsafe', type: 'bool', description: '', internal: true },
  ],
};

test('JSON 参数改写为 @FILE，避免 cmd.exe 吞掉引号', async () => {
  const value = JSON.stringify({ Count: 1, title: '带空格与"引号"' });
  const { args, errors, tempFiles } = await buildArgs(command, { data: value }, {});
  assert.deepEqual(errors, []);
  assert.equal(args[2], '--data');
  assert.match(args[3], /^@/);
  assert.equal(tempFiles.length, 1);
  assert.equal(await readFile(tempFiles[0], 'utf8'), value);
  await unlink(tempFiles[0]).catch(() => {});
});

test('data 传对象时序列化为合法 JSON，而不是 [object Object]', async () => {
  const { args, errors, tempFiles } = await buildArgs(command, { data: { Count: 3, Title: '标题' } }, {});
  assert.deepEqual(errors, []);
  assert.match(args[3], /^@/);
  const content = await readFile(tempFiles[0], 'utf8');
  assert.deepEqual(JSON.parse(content), { Count: 3, Title: '标题' });
  await unlink(tempFiles[0]).catch(() => {});
});

test('[object Object] 这类伪 JSON 被拒绝，不会写进临时文件', async () => {
  const { args, errors, tempFiles } = await buildArgs(command, { data: '[object Object]' }, {});
  assert.deepEqual(args, ['video', 'publish']);
  assert.equal(tempFiles.length, 0);
  assert.match(errors.join(''), /必须是合法 JSON/);
});

test('用户自己传入的 @FILE 与 - 不做改写', async () => {
  const a = await buildArgs(command, { data: '@C:/custom.json' }, {});
  assert.equal(a.args[3], '@C:/custom.json');
  assert.equal(a.tempFiles.length, 0);
  const b = await buildArgs(command, { data: '-' }, {});
  assert.equal(b.args[3], '-');
  assert.equal(b.tempFiles.length, 0);
});

test('内部与危险参数被拒绝，空值不进入命令行', async () => {
  const { args, errors } = await buildArgs(command, {
    title: '',
    'debug-unsafe': true,
    未知参数: 'x',
  }, {});
  assert.deepEqual(args, ['video', 'publish']);
  assert.equal(errors.length, 2);
  assert.match(errors.join('；'), /debug-unsafe/);
});

test('Windows 调用使用 verbatim 参数，含空格路径保持为单个参数', () => {
  const inv = invocation('C:/cli/douyin-open-cli.exe', ['video', 'upload', '--file', 'C:/tmp/a b.mp4']);
  if (process.platform !== 'win32') {
    assert.equal(inv.windowsVerbatimArguments, false);
    return;
  }
  assert.equal(inv.command, 'cmd.exe');
  assert.equal(inv.windowsVerbatimArguments, true);
  assert.match(inv.args[3], /"C:\/tmp\/a b\.mp4"/);
});

test('无游标命令即使传 pages>1 也只请求一次，避免重复累加', async () => {
  let calls = 0;
  const executor = async () => {
    calls += 1;
    return { ok: true, data: { data: { AwemeList: [{ ItemInfo: { BaseInfo: { Id: '1', Desc: 'x' } } }], HasMore: true, Cursor: 10 } } };
  };
  const r = await collect('video.list', {}, { pages: 3, cursorKey: null, executor });
  assert.equal(calls, 1);
  assert.equal(r.items.length, 1);
});

test('带游标命令按游标翻页并在 hasMore=false 时停止', async () => {
  const tokens = [];
  const executor = async (_id, params) => {
    tokens.push(params['page-token']);
    const page = params['page-token'] || '0';
    return {
      ok: true,
      data: { data: { comments: [{ cid: `c${page}`, text: `t${page}` }], has_more: page === '0', page_token: '1' } },
    };
  };
  const r = await collect('comment.list', { 'video-id': 'v' }, { pages: 5, cursorKey: 'page-token', executor });
  assert.deepEqual(tokens, [undefined, '1']);
  assert.equal(r.items.length, 2);
});

test('19 位整数 ID 保留为字符串，不影响字符串内的数字', () => {
  const text = '{"id":7669459134220311686,"url":"https://x.com/video/7669459134220311686"}';
  const out = JSON.parse(parseBigIntSafe(text));
  assert.equal(out.id, '7669459134220311686');
  assert.equal(out.url, 'https://x.com/video/7669459134220311686');
});

test('本地文件参数先自查：不存在 / 空文件 / 目录都给出明确提示', async () => {
  const { checkLocalFile } = await import('./cli.js');
  assert.match(checkLocalFile('C:/definitely/not/here.mp4'), /找不到文件/);
  assert.equal(checkLocalFile('-'), null);
  assert.equal(checkLocalFile(''), null);
  assert.equal(checkLocalFile(undefined), null);
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dy-file-'));
  try {
    const empty = path.join(dir, 'empty.mp4');
    await writeFile(empty, '');
    assert.match(checkLocalFile(empty), /文件是空的/);
    const ok = path.join(dir, 'ok.mp4');
    await writeFile(ok, 'x');
    assert.equal(checkLocalFile(ok), null);
    assert.match(checkLocalFile(dir), /不是文件/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
