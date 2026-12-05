import React, { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Eye, History as HistoryIcon, RefreshCw, Sparkles } from 'lucide-react';
import { post } from '../lib/api';
import { compact, dateText, truncate } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, Field, Loading, StatCard, useToast } from '../components/UI';

const PRESETS: Record<string, string> = { video: 'historyVideo', live: 'historyLive', comment: 'historyComment', search: 'historySearch' };
// history.* 单次 --count 最大 30，超过 CLI 会直接报错
const MAX_COUNT = 30;

export default function History() {
  const toast = useToast();
  const [tab, setTab] = useState('video');
  const [count, setCount] = useState(20);
  const [rows, setRows] = useState<any[]>([]);
  const [analysis, setAnalysis] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true); setAnalysis(null);
    const preset = PRESETS[tab];
    // 只有直播历史支持游标翻页；其余命令重复请求会拿到同一页
    const safeCount = Math.min(MAX_COUNT, Math.max(1, Math.round(Number(count) || 20)));
    if (safeCount !== count) setCount(safeCount);
    const r = await post('/api/fetch', { preset, pages: tab === 'live' ? 2 : 1, params: { count: safeCount } });
    setLoading(false);
    if (!r.ok) return toast('error', r.error || '拉取失败');
    const items = r.items || [];
    setRows(items);
    if (tab === 'video') {
      const a = await post('/api/analyze/history', { data: items });
      setAnalysis(a.analysis);
    }
  };

  return (
    <div>
      <div className="tabs">
        {[['video', '观看历史'], ['live', '直播历史'], ['comment', '评论历史'], ['search', '搜索历史']].map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => { setTab(k); setRows([]); setAnalysis(null); }}>{label}</button>
        ))}
      </div>
      <Card title="历史记录" subtitle="仅读取当前授权账号的记录" actions={<Button size="sm" variant="primary" loading={loading} onClick={load}><RefreshCw size={14} />拉取</Button>}>
        <div className="form-row">
          <Field label={`数量（1-${MAX_COUNT}）`}><input type="number" min={1} max={MAX_COUNT} value={count} onChange={(e) => setCount(Math.min(MAX_COUNT, Math.max(1, Number(e.target.value) || 1)))} /></Field>
          <span className="muted small" style={{ alignSelf: 'end' }}>搜索历史词可能由平台加密，无法直接解读</span>
        </div>
      </Card>

      {analysis && <>
        <div className="stat-grid">
          <StatCard label="观看记录" value={analysis.count} />
          <StatCard label="点赞比例" value={`${analysis.likeRate}%`} />
          <StatCard label="收藏比例" value={`${analysis.collectRate}%`} />
          <StatCard label="高频主题" value={analysis.themes?.[0]?.word || '—'} />
        </div>
        <div className="grid-2">
          <Card title="刷视频时段分布"><ResponsiveContainer width="100%" height={220}>
            <BarChart data={analysis.hours}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="hour" tickFormatter={(v) => `${v}时`} stroke="var(--text-3)" /><YAxis stroke="var(--text-3)" /><Tooltip />
              <Bar dataKey="count" name="条数" fill="#6366f1" />
            </BarChart>
          </ResponsiveContainer></Card>
          <Card title="照妖镜结论"><ul className="finding-list">{analysis.findings.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>{analysis.themes?.slice(0, 10).map((x: any) => <Badge key={x.word}>{x.word} {x.count}</Badge>)}</div>
          </Card>
        </div>
      </>}

      <Card title="记录明细">
        {loading ? <Loading /> : rows.length ? <DataTable
          columns={[
            { key: 'title', title: '内容', render: (r: any) => <div className="cell-title">{truncate(r.title || r.desc || r.text || r.content || r.query || '—', 70)}</div> },
            { key: 'time', title: '时间', render: (r: any) => dateText(r.watch_time || r.create_time || r.timestamp), width: '130px' },
            { key: 'like', title: '点赞', render: (r: any) => r.is_like || r.liked ? <Badge tone="success">已赞</Badge> : <span className="muted">—</span>, width: '80px' },
            { key: 'collect', title: '收藏', render: (r: any) => r.is_collect || r.collected || r.is_favorite ? <Badge tone="info">已藏</Badge> : <span className="muted">—</span>, width: '80px' },
          ]}
          rows={rows}
        /> : <EmptyState text="点击「拉取」查看记录" />}
      </Card>
    </div>
  );
}
