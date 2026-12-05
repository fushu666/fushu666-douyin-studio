import React, { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, FileText, Flame, RefreshCw, Sparkles } from 'lucide-react';
import { api, post } from '../lib/api';
import { compact } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Loading, StatCard, useToast } from '../components/UI';

const PIE_COLORS = ['#6366f1', '#f59e0b', '#10b981', '#ec4899', '#3b82f6'];

export default function Analysis() {
  const toast = useToast();
  const [tab, setTab] = useState('works');
  const [ai, setAi] = useState(false);
  const [works, setWorks] = useState<any>(null);
  const [breakdown, setBreakdown] = useState<any>(null);
  const [hot, setHot] = useState<any>(null);
  const [videoId, setVideoId] = useState('');
  const [busy, setBusy] = useState(false);
  const [topics, setTopics] = useState<any[]>([]);
  const [progress, setProgress] = useState('');

  const runWorks = async () => {
    setBusy(true);
    const fetched = await post('/api/fetch', { preset: 'works', pages: 1, params: { count: 30 } });
    if (!fetched.ok) { setBusy(false); return toast('error', fetched.error || '拉取作品失败'); }
    const r = await post('/api/analyze/works', { data: fetched.items || [], ai });
    setBusy(false);
    if (!r.ok) return toast('error', r.error || '分析失败');
    setWorks(r.analysis);
  };

  const runBreakdown = async () => {
    if (!videoId.trim()) return toast('error', '请填写作品 ID');
    setBusy(true);
    const id = videoId.trim();
    // 三个 CLI 调用串行执行：并发派生多个进程会显著提高「启动挂起」概率
    setProgress('读取作品详情…');
    const d = await post('/api/cli/run', { command: 'video.get', params: { 'video-id': id } });
    setProgress('读取口播文稿…');
    const t = await post('/api/cli/run', { command: 'video.text', params: { 'video-id': id } });
    setProgress('拉取评论区…');
    const c = await post('/api/fetch', { preset: 'comments', pages: 2, params: { 'video-id': id, 'page-size': 50 } });
    setProgress('');
    if (!d.ok && !t.ok && !c.ok) {
      setBusy(false);
      return toast('error', d.error || t.error || c.error || '数据读取全部失败');
    }
    if (!d.ok || !c.ok) {
      toast('info', `部分数据缺失：${[!d.ok ? '作品详情' : '', !c.ok ? '评论' : ''].filter(Boolean).join('、')}读取失败，结论会相应变弱`);
    }
    const r = await post('/api/analyze/breakdown', {
      detail: d.data?.data || d.data || {},
      text: t.data?.data?.text || t.data?.text || t.data?.data?.high_quality_text || t.data?.high_quality_text || '',
      comments: c.items || [],
      ai,
    });
    setBusy(false);
    if (!r.ok) return toast('error', r.error || '拆解失败');
    setBreakdown(r.analysis);
  };

  const runHot = async () => {
    const resp = await api('/api/topics');
    const list = resp.items || [];
    setTopics(list);
    const words = [...new Set(list.map((x: any) => x.keyword).filter(Boolean))] as string[];
    if (!words.length) return toast('error', '选题库为空，请先在「搜索调研」中加入选题');
    setBusy(true);
    const groups: any[] = [];
    const picked = words.slice(0, 5);
    for (let i = 0; i < picked.length; i += 1) {
      const w = picked[i];
      setProgress(`搜索 ${i + 1}/${picked.length}：${w}`);
      const r = await post('/api/fetch', { preset: 'searchVideo', params: { keyword: w, 'sort-type': 1, 'publish-time': 7, count: 10 }, pages: 1, snapshot: false });
      groups.push({ keyword: w, videos: r.items || [] });
    }
    setProgress('');
    const result = await post('/api/analyze/hot', { groups, ai });
    setBusy(false);
    if (!result.ok) return toast('error', result.error || '生成简报失败');
    setHot(result.analysis);
  };

  const aiBlock = (a: any) => a?.ai?.available ? (
    <Card title="AI 建议" subtitle="由你配置的大模型生成，规则统计不受影响">
      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.9, fontSize: 13 }}>{a.ai.text}</div>
    </Card>
  ) : null;

  return (
    <div>
      <div className="tabs">
        <button className={`tab ${tab === 'works' ? 'active' : ''}`} onClick={() => setTab('works')}><BarChart3 size={14} /> 作品复盘</button>
        <button className={`tab ${tab === 'breakdown' ? 'active' : ''}`} onClick={() => setTab('breakdown')}><FileText size={14} /> 爆款拆解</button>
        <button className={`tab ${tab === 'hot' ? 'active' : ''}`} onClick={() => setTab('hot')}><Flame size={14} /> 热点简报</button>
        <label className="checkbox" style={{ marginLeft: 'auto' }}><input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />启用 AI 建议（需配置模型）</label>
      </div>

      {tab === 'works' && <div>
        <Card title="作品复盘" subtitle="互动结构、内容类型与选题机会" actions={<Button size="sm" variant="primary" loading={busy} onClick={runWorks}><RefreshCw size={14} />开始分析</Button>}>
          {!works ? <EmptyState text="点击「开始分析」拉取最近作品并生成复盘" /> : <>
            <div className="stat-grid">
              <StatCard label="作品数" value={works.count} />
              <StatCard label="点赞合计" value={compact(works.totals.like)} />
              <StatCard label="收藏率" value={`${works.ratios.collect}%`} />
              <StatCard label="评论率" value={`${works.ratios.comment}%`} />
            </div>
            <div className="grid-2">
              <div>
                <h4 className="small muted" style={{ margin: '0 0 6px' }}>互动结构</h4>
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart data={[{ name: '总量', ...works.totals }]}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="name" stroke="var(--text-3)" /><YAxis stroke="var(--text-3)" />
                    <Tooltip /><Legend />
                    <Bar dataKey="like" name="点赞" fill="#6366f1" /><Bar dataKey="collect" name="收藏" fill="#10b981" />
                    <Bar dataKey="comment" name="评论" fill="#f59e0b" /><Bar dataKey="share" name="分享" fill="#ec4899" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div>
                <h4 className="small muted" style={{ margin: '0 0 6px' }}>内容类型分布</h4>
                <ResponsiveContainer width="100%" height={230}>
                  <PieChart>
                    <Pie data={Object.entries(works.typeCount).map(([name, value]) => ({ name, value }))} dataKey="value" nameKey="name" outerRadius={80} label>
                      {Object.keys(works.typeCount).map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                    </Pie>
                    <Tooltip /><Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
            {works.byDay?.length > 1 && <div style={{ marginTop: 18 }}>
              <h4 className="small muted">按日点赞趋势</h4>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={works.byDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--text-3)" /><YAxis stroke="var(--text-3)" /><Tooltip />
                  <Line type="monotone" dataKey="likes" name="点赞" stroke="#6366f1" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>}
            <Card title="分析结论"><ul className="finding-list">{works.findings.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul></Card>
          </>}
        </Card>
        {aiBlock(works)}
      </div>}

      {tab === 'breakdown' && <div>
        <Card title="爆款拆解" subtitle="输入任意公开作品的 ID，拉取数据、文稿与评论后结构化拆解">
          <div className="form-row">
            <Field label="作品 ID"><input value={videoId} onChange={(e) => setVideoId(e.target.value)} placeholder="从分享链接或搜索结果中获取" /></Field>
            <Button variant="primary" loading={busy} onClick={runBreakdown}><Sparkles size={15} />开始拆解</Button>
          </div>
          {busy && <Loading text={progress || '正在拉取作品数据与文稿…'} />}
        </Card>
        {breakdown && <>
          <div className="stat-grid">
            <StatCard label="点赞" value={compact(breakdown.stats.like)} />
            <StatCard label="收藏率" value={`${breakdown.ratios.collect}%`} />
            <StatCard label="文稿字数" value={breakdown.transcriptLength} />
            <StatCard label="高赞评论" value={breakdown.topComments.length} />
          </div>
          <Card title="分析结论"><ul className="finding-list">{breakdown.findings.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul></Card>
          <div className="grid-2">
            <Card title="高频评论话题"><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{breakdown.commentThemes.map((x: any) => <Badge key={x.word}>{x.word} · {x.count}</Badge>)}</div></Card>
            <Card title="高赞评论"><div className="small">{breakdown.topComments.slice(0, 8).map((c: any) => <div key={c.id} style={{ padding: '5px 0', borderBottom: '1px solid var(--border)' }}>👍{compact(c.like)} {c.text}</div>)}</div></Card>
          </div>
          <Card title="完整口播稿"><div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.9, maxHeight: 480, overflow: 'auto' }}>{breakdown.transcript || '暂无文稿'}</div></Card>
        </>}
        {aiBlock(breakdown)}
      </div>}

      {tab === 'hot' && <div>
        <Card title="热点简报" subtitle={`选题库共 ${topics.length} 条，取最近关键词生成简报`} actions={<Button size="sm" variant="primary" loading={busy} onClick={runHot}><RefreshCw size={14} />生成简报</Button>}>
          {!hot ? <EmptyState text="先在「搜索调研」里收藏选题，再回来生成简报" /> : <>
            <div className="stat-grid">{hot.groups.map((g: any) => (
              <StatCard key={g.keyword} label={g.keyword} value={compact(g.avgLikes)} hint={`均赞 · ${g.count} 条`} />
            ))}</div>
            <Card title="结论"><ul className="finding-list">{hot.findings.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul></Card>
            {hot.groups.map((g: any) => <Card key={g.keyword} title={`「${g.keyword}」高赞样本`}>
              <div className="small">{g.top.map((v: any) => <div key={v.id} style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>👍{compact(v.like)} · {v.title}</div>)}</div>
            </Card>)}
          </>}
        </Card>
        {aiBlock(hot)}
      </div>}
    </div>
  );
}
