import React, { useState } from 'react';
import { Bookmark, ExternalLink, FileText, Flame, Search as SearchIcon, Sparkles } from 'lucide-react';
import { post } from '../lib/api';
import { compact, dateText, truncate } from '../lib/format';
import { Badge, Button, Card, Drawer, EmptyState, ErrorBox, Field, Loading, useToast } from '../components/UI';

const PRESET: Record<string, string> = { video: 'searchVideo', all: 'searchAll', 'image-text': 'searchImageText', users: 'searchUsers' };

export default function SearchPage() {
  const toast = useToast();
  const [type, setType] = useState('video');
  const [keyword, setKeyword] = useState('');
  const [publishTime, setPublishTime] = useState(7);
  const [sortType, setSortType] = useState(1);
  const [count, setCount] = useState(20);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const [hot, setHot] = useState<any>(null);
  const [progress, setProgress] = useState('');

  const search = async () => {
    if (!keyword.trim()) return toast('error', '请填写搜索关键词');
    setLoading(true); setHot(null);
    const r = await post('/api/fetch', {
      preset: PRESET[type],
      params: type === 'video' ? { keyword: keyword.trim(), 'publish-time': publishTime, 'sort-type': sortType, count }
        : { keyword: keyword.trim(), count },
      pages: 1,
    });
    setLoading(false);
    if (!r.ok) return toast('error', r.error || '搜索失败');
    setRows(r.items || []);
    toast('success', `找到 ${r.items?.length || 0} 条结果`);
  };

  const multiSearch = async () => {
    const words = keyword.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 5);
    if (!words.length) return toast('error', '用逗号分隔多个关键词');
    setLoading(true);
    const groups: any[] = [];
    // 逐个关键词串行搜索：CLI 并发启动容易互相抢占，这里给出进度让等待可见
    for (let i = 0; i < words.length; i += 1) {
      setProgress(`${i + 1}/${words.length}：${words[i]}`);
      const r = await post('/api/fetch', { preset: 'searchVideo', params: { keyword: words[i], 'publish-time': publishTime, 'sort-type': sortType, count }, pages: 1, snapshot: false });
      groups.push({ keyword: words[i], videos: r.items || [], error: r.ok ? undefined : r.error });
    }
    setProgress('');
    setLoading(false);
    const failed = groups.filter((g) => g.error);
    if (failed.length) toast('error', `${failed.length} 个关键词搜索失败：${failed[0].error}`);
    const r = await post('/api/analyze/hot', { groups });
    setHot(r.analysis);
  };

  const saveTopic = async (row: any) => {
    const r = await post('/api/topics', {
      title: row.title || row.desc || '未命名选题',
      keyword,
      videoId: row.video_id || row.aweme_id || row.id,
      like: Number(row.like_count ?? row.digg_count ?? 0) || 0,
      snippet: truncate(row.high_quality_text || row.desc || '', 400),
    });
    if (r.ok) toast('success', '已加入选题库');
  };

  const transcriptOf = (r: any) => r.high_quality_text || r.text || r.desc || '';

  return (
    <div>
      <Card title="内容搜索" subtitle="V3 搜索：按点赞排序并附带官方解析的口播稿">
        <div className="tabs">
          {[['video', '视频'], ['all', '综合'], ['image-text', '图文'], ['users', '用户']].map(([k, label]) => (
            <button key={k} className={`tab ${type === k ? 'active' : ''}`} onClick={() => setType(k)}>{label}</button>
          ))}
        </div>
        <div className="form-row">
          <Field label="关键词" hint="多个词用逗号分隔可生成热点简报"><input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="例如：AI 编程, 智能体" /></Field>
          {type === 'video' && <>
            <Field label="时间范围"><select value={publishTime} onChange={(e) => setPublishTime(Number(e.target.value))}>
              <option value={0}>不限</option><option value={1}>近 1 天</option><option value={7}>近 7 天</option><option value={180}>近半年</option>
            </select></Field>
            <Field label="排序"><select value={sortType} onChange={(e) => setSortType(Number(e.target.value))}>
              <option value={0}>相关度</option><option value={1}>点赞最多</option><option value={2}>最新发布</option>
            </select></Field>
          </>}
          <Field label="数量（1-20）"><input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} /></Field>
          <Button variant="primary" loading={loading} onClick={search}><SearchIcon size={15} />搜索</Button>
          <Button loading={loading} onClick={multiSearch}><Flame size={15} />热点简报</Button>
          {progress && <span className="small muted" style={{ alignSelf: 'end' }}>正在搜索 {progress}</span>}
        </div>
      </Card>

      {hot && (
        <Card title="热点简报" subtitle={hot.findings?.join(' ')}>
          <div className="stat-grid">
            {hot.groups?.map((g: any) => (
              <div className="stat-card" key={g.keyword}><span className="stat-label">{g.keyword}</span><strong className="stat-value">{compact(g.avgLikes)}</strong><span className="stat-hint">均赞 · {g.count} 条</span></div>
            ))}
          </div>
        </Card>
      )}

      <Card title="搜索结果" subtitle={rows.length ? `${rows.length} 条 · 点击卡片查看完整文稿` : undefined}>
        {loading ? <Loading /> : rows.length ? (
          <div className="grid-2">
            {rows.map((row, i) => (
              <div key={row.video_id || row.aweme_id || row.id || i} className="result-card" onClick={() => setSelected(row)}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <Badge tone="info">#{i + 1}</Badge>
                  <strong style={{ lineHeight: 1.5 }}>{truncate(type === 'users' ? (row.nickname || row.author || row.title) : (row.title || row.desc), 70) || '未命名'}</strong>
                </div>
                <p className="muted small" style={{ margin: '8px 0' }}>{truncate(transcriptOf(row), 110) || '暂无文稿'}</p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="small">👍 {compact(row.like_count ?? row.digg_count ?? row.like_count_v2)}</span>
                  <span className="small">💬 {compact(row.comment_count)}</span>
                  <span className="small muted">{dateText(row.create_time)}</span>
                  {transcriptOf(row) && <Badge tone="success"><FileText size={11} /> 有文稿</Badge>}
                </div>
                <div style={{ marginTop: 10, display: 'flex', gap: 6 }}>
                  <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setSelected(row); }}>查看</Button>
                  <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); saveTopic(row); }}><Bookmark size={13} />选题库</Button>
                </div>
              </div>
            ))}
          </div>
        ) : <EmptyState text="输入关键词开始搜索" />}
      </Card>

      <Drawer open={!!selected} title="内容详情" onClose={() => setSelected(null)}>
        {selected && <div>
          <h3 style={{ marginTop: 0 }}>{selected.title || selected.desc || '未命名'}</h3>
          <div className="kv" style={{ marginBottom: 16 }}>
            <div><span>点赞</span><strong>{compact(selected.like_count ?? selected.digg_count)}</strong></div>
            <div><span>评论</span><strong>{compact(selected.comment_count)}</strong></div>
            <div><span>发布</span><strong className="small">{dateText(selected.create_time)}</strong></div>
            <div><span>ID</span><strong className="mono small">{selected.video_id || selected.aweme_id || selected.id || '—'}</strong></div>
          </div>
          <Card title="口播文稿" subtitle="由官方文本解析接口提供">
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.9, maxHeight: 460, overflow: 'auto' }}>
              {transcriptOf(selected) || '该结果暂无文稿'}
            </div>
          </Card>
          <Button onClick={() => saveTopic(selected)}><Bookmark size={15} />加入选题库</Button>
          <Card title="原始数据"><pre className="json-view" style={{ maxHeight: 300 }}>{JSON.stringify(selected, null, 2)}</pre></Card>
        </div>}
      </Drawer>
    </div>
  );
}
