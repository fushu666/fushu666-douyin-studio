import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Download, Eye, FileText, RefreshCw, Search } from 'lucide-react';
import { post } from '../lib/api';
import { compact, dateText, downloadJson, truncate } from '../lib/format';
import { Button, Card, DataTable, Drawer, EmptyState, ErrorBox, Field, Loading, useToast } from '../components/UI';

const num = (r: any, ...keys: string[]) => {
  for (const k of keys) if (r?.[k] !== undefined) return Number(r[k]) || 0;
  return 0;
};

const transcriptText = (t: any) => (
  t?.data?.data?.text || t?.data?.text || t?.data?.data?.high_quality_text || t?.data?.high_quality_text || ''
);

export default function Works() {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [count, setCount] = useState(20);
  const [selected, setSelected] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [transcript, setTranscript] = useState<any>(null);

  const load = async (p = count) => {
    setLoading(true);
    const r = await post('/api/fetch', { preset: 'works', pages: 1, params: { count: p } });
    setLoading(false);
    if (!r.ok) return toast('error', r.error || '拉取作品失败');
    setRows(r.items || []);
    return r.items || [];
  };
  useEffect(() => { load(); }, []);

  const openDetail = async (row: any) => {
    const videoId = row.video_id || row.aweme_id || row.id;
    setSelected(row); setDetail(null); setTranscript(null);
    // 两个 CLI 进程并发启动容易互相抢占（启动挂起概率上升），串行执行更稳
    const d = await post('/api/cli/run', { command: 'video.get', params: { 'video-id': videoId } });
    setDetail(d.ok ? d : { error: d.error });
    const t = await post('/api/cli/run', { command: 'video.text', params: { 'video-id': videoId } });
    setTranscript(t.ok ? t : { error: t.error });
  };

  const filtered = keyword.trim()
    ? rows.filter((r) => `${r.title || r.desc || ''} ${r.video_id || r.aweme_id || r.id || ''}`
      .toLowerCase().includes(keyword.trim().toLowerCase()))
    : rows;

  const total = (key: string) => rows.reduce((acc, r) => acc + num(r, key, `${key}_count`), 0);

  return (
    <div>
      <div className="stat-grid">
        <div className="stat-card"><span className="stat-label">作品总数</span><strong className="stat-value">{rows.length}</strong></div>
        <div className="stat-card"><span className="stat-label">点赞合计</span><strong className="stat-value">{compact(total('like') || total('digg'))}</strong></div>
        <div className="stat-card"><span className="stat-label">评论合计</span><strong className="stat-value">{compact(total('comment'))}</strong></div>
        <div className="stat-card"><span className="stat-label">收藏合计</span><strong className="stat-value">{compact(total('collect') || total('favorite'))}</strong></div>
      </div>

      <Card
        title="我的作品"
        subtitle="数据来自官方 CLI，仅包含当前授权账号"
        actions={<>
          <Button size="sm" onClick={() => downloadJson(rows, `douyin-works-${Date.now()}.json`)}><Download size={14} />导出</Button>
          <Link to="/analysis" className="btn btn-secondary btn-sm"><BarChart3 size={14} />去复盘</Link>
          <Button size="sm" variant="primary" loading={loading} onClick={() => load()}><RefreshCw size={14} />刷新</Button>
        </>}
      >
        <div className="form-row" style={{ marginBottom: 14 }}>
          <Field label="标题筛选"><div style={{ position: 'relative' }}><Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-3)' }} /><input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="输入关键词" style={{ paddingLeft: 30 }} /></div></Field>
          <Field label="拉取条数" hint="1-30"><input type="number" min={1} max={30} value={count} onChange={(e) => setCount(Math.min(30, Math.max(1, Number(e.target.value) || 1)))} /></Field>
          <Button variant="secondary" loading={loading} onClick={() => load(count)}>拉取数据</Button>
        </div>
        {loading ? <Loading /> : filtered.length ? (
          <DataTable
            columns={[
              { key: 'title', title: '作品', render: (r: any) => (
                <div className="cell-title"><strong>{truncate(r.title || r.desc || '未命名作品', 56)}</strong><div className="muted small">{dateText(r.create_time || r.createTime)}</div></div>
              ) },
              { key: 'like', title: '点赞', render: (r: any) => compact(num(r, 'like_count', 'digg_count', 'likes')), width: '80px' },
              { key: 'comment', title: '评论', render: (r: any) => compact(num(r, 'comment_count', 'comments')), width: '80px' },
              { key: 'share', title: '分享', render: (r: any) => compact(num(r, 'share_count', 'shares')), width: '80px' },
              { key: 'collect', title: '收藏', render: (r: any) => compact(num(r, 'collect_count', 'favorite_count')), width: '80px' },
              { key: 'action', title: '操作', render: (r: any) => <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); openDetail(r); }}><Eye size={14} />详情</Button>, width: '90px' },
            ]}
            rows={filtered}
            onRowClick={openDetail}
          />
        ) : <EmptyState text={rows.length ? '没有匹配该关键词的作品' : '接口返回 0 条作品。该接口（doubao/publish_list）只列出通过开放平台/CLI 发布的视频，在抖音 App 内直接发布的作品不会出现在这里；账号总作品数可在「个人数据」页核对。'} />}
      </Card>

      <Drawer open={!!selected} title="作品详情" onClose={() => setSelected(null)}>
        {selected && (
          <div>
            <h3 style={{ marginTop: 0 }}>{selected.title || selected.desc || '未命名作品'}</h3>
            <div className="kv" style={{ marginBottom: 18 }}>
              <div><span>点赞</span><strong>{compact(num(selected, 'like_count', 'digg_count', 'likes'))}</strong></div>
              <div><span>评论</span><strong>{compact(num(selected, 'comment_count', 'comments'))}</strong></div>
              <div><span>分享</span><strong>{compact(num(selected, 'share_count', 'shares'))}</strong></div>
              <div><span>收藏</span><strong>{compact(num(selected, 'collect_count', 'favorite_count'))}</strong></div>
              <div><span>发布时间</span><strong className="small">{dateText(selected.create_time || selected.createTime)}</strong></div>
              <div><span>作品 ID</span><strong className="mono small">{selected.video_id || selected.aweme_id || selected.id || '—'}</strong></div>
            </div>
            {detail?.error && <ErrorBox error={`作品详情读取失败：${detail.error}`} />}
            <Card title="完整文稿" subtitle="由官方视频解析接口返回">
              {!transcript ? <Loading /> : transcript.error ? <ErrorBox error={transcript.error} /> : (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.9, maxHeight: 420, overflow: 'auto' }}>
                  {transcriptText(transcript) || <span className="muted">该作品暂无文稿（视频可能没有口播，或平台未返回转写文本）</span>}
                </div>
              )}
            </Card>
            <Card title="原始详情"><pre className="json-view" style={{ maxHeight: 260 }}>{JSON.stringify(detail?.data || detail?.error || {}, null, 2)}</pre></Card>
          </div>
        )}
      </Drawer>
    </div>
  );
}
