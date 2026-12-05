/**
 * 探针：批量查看各列表命令的真实返回结构，供字段归一化使用。
 * 用法：node tools/inspect-shapes.js
 */
import { initStore } from '../server/store.js';
import { execute } from '../server/cli.js';

await initStore();

const probe = async (id, params) => {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const r = await execute(id, params, { quiet: true });
    if (!r.ok) { console.log(id, '失败:', r.code, r.error); continue; }
    const payload = r.data?.data ?? r.data;
    const inner = payload?.data ?? payload;
    console.log('\n===', id, JSON.stringify(params), '===');
    console.log('outer:', Object.keys(r.data || {}).join(','));
    console.log('payload:', Object.keys(payload || {}).join(','));
    console.log('inner:', Object.keys(inner || {}).join(','));
    for (const [k, v] of Object.entries(inner || {})) {
      if (Array.isArray(v)) {
        console.log(`数组 ${k}: ${v.length} 条`);
        if (v[0]) console.log('  首条字段:', Object.keys(v[0]).join(','), '\n  首条样本:', JSON.stringify(v[0]).slice(0, 600));
      }
    }
    return r;
  }
  return null;
};

const works = await probe('video.list', { count: 5 });
const firstId = String(works?.data?.data?.data?.AwemeList?.[0]?.ItemInfo?.BaseInfo?.Id || '');
await probe('comment.list', { 'video-id': firstId, 'page-size': 5, 'page-token': '0' });
await probe('search.video', { keyword: '美食', count: 3 });
await probe('history.video', { count: 3 });
await probe('user.likes', { count: 3 });
