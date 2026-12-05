import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, MessageSquare, RefreshCw, Reply, ShieldAlert } from 'lucide-react';
import { post } from '../lib/api';
import { compact } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Loading, Modal, StatCard, useToast } from '../components/UI';

const extractId = (input: string) => {
  const match = String(input || '').match(/(\d{6,25})/);
  return match ? match[1] : String(input || '').trim();
};

export default function Comments() {
  const toast = useToast();
  const [videoId, setVideoId] = useState('');
  const [analysis, setAnalysis] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [replying, setReplying] = useState<any>(null);
  const [replyText, setReplyText] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [sending, setSending] = useState(false);

  const load = async () => {
    const vid = extractId(videoId);
    if (!vid) return toast('error', '请填写作品 ID 或分享链接中的 video_id');
    setLoading(true);
    setAnalysis(null);
    const [comments, history] = await Promise.all([
      post('/api/fetch', { preset: 'comments', params: { 'video-id': vid, 'page-size': 50 }, pages: 2 }),
      post('/api/fetch', { preset: 'historyComment', pages: 2, params: { count: 30 } }),
    ]);
    setLoading(false);
    if (!comments.ok) return toast('error', comments.error || '拉取评论失败');
    const r = await post('/api/analyze/comments', { comments: comments.items, history: history.items || [] });
    setAnalysis(r.analysis);
    toast('success', `已分析 ${comments.items.length} 条评论`);
  };

  const doReply = async (dryRun: boolean) => {
    if (!replyText.trim()) return toast('error', '请填写回复内容');
    if (!dryRun && !preview?.ok) return toast('error', '请先预览并确认参数无误');
    setSending(true);
    const r = await post('/api/cli/run', {
      command: 'comment.reply',
      params: {
        'video-id': extractId(videoId),
        'comment-id': replying?.id,
        text: replyText.trim(),
      },
      dryRun,
      confirmed: !dryRun,
      note: `回复评论 ${replying?.id}`,
    });
    setSending(false);
    if (dryRun) { setPreview(r); return; }
    if (r.ok) {
      toast('success', '回复已提交（是否展示以平台审核为准）');
      setReplying(null); setReplyText(''); setPreview(null);
      await load();
    } else if (r.code === 'CONFIRM_REQUIRED') {
      setPreview(r);
    } else toast('error', r.error || '回复失败');
  };

  const rows = analysis?.items || [];

  return (
    <div>
      <div className="notice"><ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        代回评论前会先比对评论历史，标记疑似已回复和涉及版权、金钱、合作、隐私的内容。所有回复必须先预览、经你确认后才会发送。</div>

      <Card title="拉取评论" subtitle="支持作品 ID；正文中的视频 ID 也可直接使用">
        <div className="form-row">
          <Field label="作品 ID" hint="video_id"><input value={videoId} onChange={(e) => setVideoId(e.target.value)} placeholder="例如 7xxxxxxxxxxxxx" /></Field>
          <Button variant="primary" loading={loading} onClick={load}><RefreshCw size={15} />拉取并分诊</Button>
        </div>
      </Card>

      {analysis && (
        <>
          <div className="stat-grid">
            <StatCard label="评论总数" value={analysis.stats.total} />
            <StatCard label="可回复" value={analysis.stats.pending} tone="success" />
            <StatCard label="建议本人处理" value={analysis.stats.risky} tone="warning" />
            <StatCard label="疑似已回复" value={analysis.stats.replied} />
          </div>
          <Card title="分诊结果" subtitle={analysis.findings?.join(' ')} actions={<Button size="sm" onClick={load}><RefreshCw size={14} />刷新</Button>}>
            <DataTable
              columns={[
                { key: 'author', title: '用户', render: (r: any) => <strong className="small">{r.author || '匿名'}</strong>, width: '120px' },
                { key: 'text', title: '评论内容', render: (r: any) => <div className="cell-title">{r.text}</div> },
                { key: 'like', title: '点赞', render: (r: any) => compact(r.like), width: '70px' },
                { key: 'status', title: '状态', render: (r: any) => (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {r.alreadyReplied && <Badge tone="info">已回复</Badge>}
                    {r.risk?.length ? <Badge tone="danger">风险词</Badge> : null}
                    {r.isQuestion && <Badge tone="warning">提问</Badge>}
                  </div>
                ), width: '140px' },
                { key: 'action', title: '操作', render: (r: any) => (
                  <Button size="sm" variant="ghost" disabled={!!r.alreadyReplied || !!r.risk?.length} onClick={() => { setReplying(r); setReplyText(''); setPreview(null); }}>
                    <Reply size={14} />回复
                  </Button>
                ), width: '80px' },
              ]}
              rows={rows}
            />
          </Card>
        </>
      )}

      <Modal
        open={!!replying}
        title="回复评论"
        onClose={() => setReplying(null)}
        footer={<>
          <Button onClick={() => setReplying(null)}>取消</Button>
          <Button loading={sending} onClick={() => doReply(true)}>预览</Button>
          <Button variant="primary" loading={sending} disabled={!preview?.ok} onClick={() => doReply(false)}>确认发送</Button>
        </>}
      >
        {replying && (
          <div>
            <div className="notice"><MessageSquare size={14} /> 回复对象：{replying.author || '匿名'} · {replying.text}</div>
            {replying.risk?.length ? <ErrorBox error={`命中风险词：${replying.risk.join('、')}。建议本人处理。`} /> : null}
            <Field label="回复内容"><textarea value={replyText} onChange={(e) => { setReplyText(e.target.value); setPreview(null); }} placeholder="输入真诚、简短的回复" rows={5} /></Field>
            <p className="muted small">发送前会调用 CLI 的预览模式核对参数；确认后才会真正写入抖音。</p>
            {preview && <><h4 style={{ marginBottom: 6 }}>执行结果</h4><pre className="json-view" style={{ maxHeight: 240 }}>{JSON.stringify(preview, null, 2)}</pre></>}
          </div>
        )}
      </Modal>
    </div>
  );
}
