import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2, Download, FileSearch, Play, RefreshCw, Search, Square, Trash2, WandSparkles,
} from 'lucide-react';
import { api, del, post } from '../lib/api';
import { compact, dateText } from '../lib/format';
import {
  Badge, Button, Card, DataTable, EmptyState, ErrorBox, Field, Loading, StatCard, useToast,
} from '../components/UI';

type Job = {
  id: string; status: string; createdAt: string; finishedAt?: string;
  progress: { videosTotal: number; videosDone: number; comments: number; newComments: number; replies: number; errors: number };
  logs: { at: string; level: string; text: string }[];
  error?: string | null;
  config: { pages: number; pageSize: number; replies: boolean; replyCommentLimit: number; incremental: boolean; videoIds?: string[] };
  clean?: { total: number; withText: number; empty: number; emojiOnly: number; symbolOnly: number; truncated: number; spam: number; emojiTotal: number; topEmojis: { name: string; count: number }[] } | null;
};

const PAGE_SIZE = 100;
const RUNNING = ['pending', 'running', 'cancelling'];

const CONTENT_LABEL: Record<string, string> = {
  all: '全部内容', text: '仅有文字', lowinfo: '纯表情/符号', spam: '疑似引流', question: '问句',
};
const STATUS_LABEL: Record<string, string> = {
  pending: '排队中', running: '采集中', cancelling: '取消中', done: '已完成',
  cancelled: '已取消', error: '失败', interrupted: '已中断',
};

export default function Harvest() {
  const toast = useToast();
  const [input, setInput] = useState('');
  const [parsed, setParsed] = useState<any>(null);
  const [cfg, setCfg] = useState({
    pages: 5, pageSize: 50, replies: false, replyCommentLimit: 20,
    maxRepliesPerComment: 20, incremental: true,
  });
  const [job, setJob] = useState<Job | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [videos, setVideos] = useState<any[]>([]);
  const [selected, setSelected] = useState('');
  const [keyword, setKeyword] = useState('');
  const [level, setLevel] = useState('0');
  const [onlyNew, setOnlyNew] = useState(false);
  const [comments, setComments] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [allTotal, setAllTotal] = useState(0);
  const [stats, setStats] = useState<any>(null);
  const [content, setContent] = useState('all');
  const [sort, setSort] = useState('like');
  const [offset, setOffset] = useState(0);
  const [analysis, setAnalysis] = useState<any>(null);
  const [starting, setStarting] = useState(false);
  const [loadingResult, setLoadingResult] = useState(false);
  const loadSeq = useRef(0);
  const polling = useRef(false);

  const refreshMeta = async () => {
    const [v, j] = await Promise.all([api('/api/harvest/videos'), api('/api/harvest/jobs')]);
    setVideos(v.items || []);
    setJobs(j.items || []);
    if (v.items?.length && !selected) setSelected(v.items[0].videoId);
  };

  useEffect(() => { refreshMeta(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  useEffect(() => {
    if (!job || !RUNNING.includes(job.status)) return;
    const timer = setInterval(async () => {
      if (polling.current) return; // 上一次轮询未返回时跳过，避免请求堆积
      polling.current = true;
      const r = await api(`/api/harvest/job/${job.id}`);
      polling.current = false;
      if (!r.job) return;
      setJob(r.job);
      if (!RUNNING.includes(r.job.status)) {
        refreshMeta();
        toast(r.job.status === 'done' ? 'success' : 'error',
          `采集${STATUS_LABEL[r.job.status]}：新增 ${r.job.progress.newComments} 条评论`);
        if (r.job.status === 'done') {
          const first = r.job.config?.videoIds?.[0];
          if (first) setSelected(first);
          await loadComments(first);
        }
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [job?.id, job?.status, selected]);

  const loadComments = async (videoId = selected, nextOffset = offset) => {
    if (!videoId) { setComments([]); setTotal(0); setAllTotal(0); setStats(null); return; }
    const seq = ++loadSeq.current;
    setLoadingResult(true);
    const q = new URLSearchParams({
      videoId, keyword, level, onlyNew: onlyNew ? '1' : '0',
      content, sort, limit: String(PAGE_SIZE), offset: String(nextOffset),
    });
    const r = await api(`/api/harvest/comments?${q}`);
    if (seq !== loadSeq.current) return; // 丢弃过期请求结果
    setLoadingResult(false);
    setComments(r.items || []);
    setTotal(r.total || 0);
    setAllTotal(r.allTotal ?? r.total ?? 0);
    setStats(r.stats || null);
    setAnalysis(null);
  };

  // 筛选条件变化时回到第一页；翻页时只改 offset
  useEffect(() => {
    if (!selected) return;
    setOffset(0);
    loadComments(selected, 0);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [selected, keyword, level, onlyNew, content, sort]);

  const doParse = async () => {
    const r = await post('/api/harvest/parse', { input });
    setParsed(r);
    toast(r.ids?.length ? 'info' : 'error',
      r.ids?.length ? `识别到 ${r.ids.length} 个视频 ID${r.truncated ? '（已截断到 30 个）' : ''}` : '未识别到视频 ID');
  };

  const doStart = async () => {
    let ids = parsed?.ids || [];
    if (!ids.length) {
      const r = await post('/api/harvest/parse', { input });
      setParsed(r);
      ids = r.ids || [];
    }
    if (!ids.length) return toast('error', '请先填写视频 ID 或分享链接');
    setStarting(true);
    const r = await post('/api/harvest/start', { input, ...cfg });
    setStarting(false);
    if (!r.ok) return toast('error', r.error || '启动失败');
    setJob(r.job);
    toast('success', `采集任务已启动，共 ${ids.length} 个视频`);
  };

  const doCancel = async () => {
    if (!job) return;
    const r = await post(`/api/harvest/cancel/${job.id}`);
    if (r.ok) { setJob(r.job); toast('info', '已请求取消'); }
  };

  const doAnalyze = async () => {
    const r = await post('/api/harvest/analyze', { videoId: selected });
    if (!r.ok) return toast('error', r.error || '分析失败');
    setAnalysis(r.analysis);
  };

  const doDelete = async (videoId: string) => {
    if (!window.confirm(`删除视频 ${videoId} 的全部采集数据？此操作不可恢复。`)) return;
    const r = await del(`/api/harvest/video/${encodeURIComponent(videoId)}`);
    if (!r.ok) return toast('error', r.error || '删除失败');
    if (selected === videoId) { setSelected(''); setComments([]); }
    refreshMeta();
    toast('success', '已删除');
  };

  const { csvUrl, jsonUrl } = useMemo(() => {
    const q = new URLSearchParams({ videoId: selected, keyword, level, onlyNew: onlyNew ? '1' : '0', content, sort });
    return {
      csvUrl: `/api/harvest/export?${q}&format=csv`,
      jsonUrl: `/api/harvest/export?${q}&format=json`,
    };
  }, [selected, keyword, level, onlyNew, content, sort]);

  const progress = job ? Math.round((job.progress.videosDone / Math.max(1, job.progress.videosTotal)) * 100) : 0;

  return (
    <div>
      <div className="notice">
        <FileSearch size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        针对你指定的视频批量采集评论，走官方 CLI 的只读命令（主评论 + 可选楼中楼）。
        数据增量保存在本机，可筛选、分诊并导出 CSV。采集不会修改抖音账号上的任何内容。
      </div>

      <Card title="采集目标" subtitle="每行一个视频 ID，也可直接粘贴分享链接；支持混排">
        <Field label="视频 ID / 分享链接">
          <textarea
            value={input}
            onChange={(e) => { setInput(e.target.value); setParsed(null); }}
            rows={4}
            placeholder={'7xxxxxxxxxxxxx\nhttps://www.douyin.com/video/7xxxxxxxxxxxxx'}
          />
        </Field>
        <div className="cell-actions" style={{ marginTop: 10 }}>
          <Button onClick={doParse}><Search size={15} />解析 ID</Button>
          {parsed && (
            <span className="small muted">
              识别 {parsed.ids?.length || 0} 个{parsed.invalid?.length ? ` · ${parsed.invalid.length} 段无法识别` : ''}
              {parsed.truncated ? ' · 已限制为 30 个' : ''}
              {parsed.ids?.length ? `：${parsed.ids.slice(0, 5).join('、')}${parsed.ids.length > 5 ? '…' : ''}` : ''}
              {parsed.invalid?.length ? `（无法识别：${parsed.invalid.slice(0, 3).map((x: string) => x.slice(0, 16)).join('、')}${parsed.invalid.length > 3 ? '…' : ''}；短链需先在浏览器打开拿到 video_id）` : ''}
            </span>
          )}
        </div>

        <div className="form-row" style={{ marginTop: 16 }}>
          <Field label="每视频页数" hint="1-20"><input type="number" min={1} max={20} value={cfg.pages} onChange={(e) => setCfg({ ...cfg, pages: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
          <Field label="每页条数" hint="1-50"><input type="number" min={1} max={50} value={cfg.pageSize} onChange={(e) => setCfg({ ...cfg, pageSize: Math.min(50, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
          <Field label="采楼中楼的前 N 条主评论" hint="0=关闭"><input type="number" min={0} max={200} value={cfg.replyCommentLimit} onChange={(e) => { const n = Math.min(200, Math.max(0, Number(e.target.value) || 0)); setCfg({ ...cfg, replies: n > 0, replyCommentLimit: n }); }} /></Field>
          <Field label="每条评论最多回复数"><input type="number" min={1} max={100} value={cfg.maxRepliesPerComment} onChange={(e) => setCfg({ ...cfg, maxRepliesPerComment: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
        </div>
        <div className="cell-actions" style={{ marginTop: 12, flexWrap: 'wrap' }}>
          <label className="checkbox"><input type="checkbox" checked={cfg.incremental} onChange={(e) => setCfg({ ...cfg, incremental: e.target.checked })} />增量合并（按评论 ID 去重，保留首次采集时间）</label>
          <label className="checkbox"><input type="checkbox" checked={cfg.replies} onChange={(e) => setCfg({ ...cfg, replies: e.target.checked, replyCommentLimit: e.target.checked ? (cfg.replyCommentLimit || 20) : 0 })} />采集楼中楼回复</label>
        </div>
        <div className="cell-actions" style={{ marginTop: 14 }}>
          <Button variant="primary" loading={starting} onClick={doStart}><Play size={15} />开始采集</Button>
          {job && RUNNING.includes(job.status) && <Button variant="danger" onClick={doCancel}><Square size={14} />取消任务</Button>}
        </div>
      </Card>

      {job && (
        <Card title={`任务 ${job.id}`} subtitle={`${STATUS_LABEL[job.status] || job.status} · ${new Date(job.createdAt).toLocaleString()}`}>
          <div className="progress-inline"><i style={{ width: `${progress}%` }} /></div>
          <div className="stat-grid" style={{ marginTop: 12, marginBottom: 12 }}>
            <StatCard label="视频进度" value={`${job.progress.videosDone}/${job.progress.videosTotal}`} />
            <StatCard label="本轮评论" value={job.progress.comments} tone="info" />
            <StatCard label="新增评论" value={job.progress.newComments} tone="success" />
            <StatCard label="楼中楼" value={job.progress.replies} />
            <StatCard label="错误页" value={job.progress.errors} tone={job.progress.errors ? 'warning' : 'default'} />
          </div>
          {job.clean && (
            <div className="clean-strip">
              <span>库内合计 <b>{job.clean.total}</b> 条</span>
              <span>有文字 <b>{job.clean.withText}</b></span>
              <span>纯表情 <b>{job.clean.emojiOnly}</b></span>
              <span>纯符号 <b>{job.clean.symbolOnly}</b></span>
              <span>空文本 <b>{job.clean.empty}</b></span>
              <span>截断 <b>{job.clean.truncated}</b></span>
              <span>疑似引流 <b>{job.clean.spam}</b></span>
              {job.clean.topEmojis?.length ? <span>高频表情 {job.clean.topEmojis.slice(0, 4).map((e: any) => `[${e.name}]×${e.count}`).join(' ')}</span> : null}
            </div>
          )}
          <ErrorBox error={job.error || undefined} />
          <div className="harvest-logs">
            {job.logs.slice().reverse().slice(0, 12).map((line, i) => (
              <div key={i} className={`harvest-log log-${line.level}`}>
                <span className="mono small">{new Date(line.at).toLocaleTimeString()}</span>
                <span>{line.text}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="已采集视频" subtitle={`${videos.length} 个视频 · 点击切换结果`} actions={<Button size="sm" onClick={refreshMeta}><RefreshCw size={14} />刷新</Button>}>
        {!videos.length ? <EmptyState text="还没有采集数据，先在上方启动一个任务" /> : (
          <div className="video-grid">
            {videos.map((v) => (
              <div key={v.videoId} className={`video-chip ${selected === v.videoId ? 'active' : ''}`} onClick={() => setSelected(v.videoId)}>
                <div className="video-chip-head">
                  <strong className="mono small">{v.videoId}</strong>
                  <button className="icon-btn" title="删除该视频数据" onClick={(e) => { e.stopPropagation(); doDelete(v.videoId); }}><Trash2 size={14} /></button>
                </div>
                <div className="small muted video-chip-meta">
                  <span>主评论 {v.main}</span><span>楼中楼 {v.replies}</span>
                  <span>本轮新增 {v.fresh}</span>
                  {v.lowInfo ? <span>无文字 {v.lowInfo}</span> : null}
                  {v.spam ? <span>疑似引流 {v.spam}</span> : null}
                </div>
                <div className="small muted">最近采集 {new Date(v.lastAt).toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {selected && (
        <>
          <Card
            title="评论结果"
            subtitle={`筛选后 ${total} 条 / 共 ${allTotal} 条 · ${sort === 'like' ? '按点赞' : sort === 'time' ? '按时间' : '按回复数'}排序`}
            actions={<Button size="sm" onClick={() => loadComments(selected, offset)}><RefreshCw size={14} />刷新</Button>}
          >
            <div className="form-row" style={{ marginBottom: 12 }}>
              <Field label="关键词"><input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="评论内容、去表情文本或用户昵称" /></Field>
              <Field label="层级"><select value={level} onChange={(e) => setLevel(e.target.value)}><option value="0">全部</option><option value="1">主评论</option><option value="2">楼中楼</option></select></Field>
              <Field label="内容类型"><select value={content} onChange={(e) => setContent(e.target.value)}>{Object.entries(CONTENT_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></Field>
              <Field label="排序"><select value={sort} onChange={(e) => setSort(e.target.value)}><option value="like">点赞最多</option><option value="time">最新发布</option><option value="reply">回复最多</option></select></Field>
              <Field label="快捷筛选"><label className="checkbox"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />只看最近一轮新增</label></Field>
            </div>
            {stats && (
              <div className="clean-strip">
                <span>清洗结果：有效文字 <b>{stats.withText}</b> 条</span>
                <span>纯表情 <b>{stats.emojiOnly}</b></span>
                <span>纯符号 <b>{stats.symbolOnly}</b></span>
                <span>空文本 <b>{stats.empty}</b></span>
                <span>被截断 <b>{stats.truncated}</b></span>
                <span>疑似引流 <b>{stats.spam}</b></span>
                <span>表情共 <b>{stats.emojiTotal}</b> 个{stats.topEmojis?.length ? `（${stats.topEmojis.map((e: any) => `[${e.name}]×${e.count}`).join(' ')}）` : ''}</span>
              </div>
            )}
            {loadingResult ? <Loading /> : (
              <DataTable
                columns={[
                  { key: 'author', title: '用户', width: '104px', render: (r: any) => <strong className="small">{r.author}</strong> },
                  { key: 'level', title: '层级', width: '86px', render: (r: any) => <Badge tone={r.level === 2 ? 'info' : 'neutral'}>{r.level === 2 ? '楼中楼' : '主评论'}</Badge> },
                  {
                    key: 'text',
                    title: '评论内容',
                    minWidth: '240px',
                    render: (r: any) => (
                      <div className="cell-clamp" title={r.text || ''}>
                        {r.text || <span className="muted">（无文字内容）</span>}
                      </div>
                    ),
                  },
                  { key: 'like', title: '点赞', width: '64px', render: (r: any) => compact(r.like) },
                  { key: 'replyCount', title: '回复', width: '56px', render: (r: any) => compact(r.replyCount) },
                  { key: 'time', title: '时间', width: '150px', render: (r: any) => r.createTime ? dateText(r.createTime) : '—' },
                  {
                    key: 'flags',
                    title: '标记',
                    width: '132px',
                    render: (r: any) => (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {r.isNew && <Badge tone="success">新</Badge>}
                        {(r.flags || []).filter((f: string) => f !== '问句').map((f: string) => (
                          <Badge key={f} tone={f === '疑似引流' ? 'danger' : f === '已截断' ? 'warning' : 'neutral'}>{f}</Badge>
                        ))}
                        {!(r.flags || []).length && !r.isNew ? '—' : null}
                      </div>
                    ),
                  },
                ]}
                rows={comments}
                empty="该筛选条件下暂无评论"
              />
            )}
            {total > PAGE_SIZE && (
              <div className="pager">
                <Button size="sm" disabled={offset === 0} onClick={() => { const next = Math.max(0, offset - PAGE_SIZE); setOffset(next); loadComments(selected, next); }}>上一页</Button>
                <span className="small muted">第 {Math.floor(offset / PAGE_SIZE) + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))} 页</span>
                <Button size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => { const next = offset + PAGE_SIZE; setOffset(next); loadComments(selected, next); }}>下一页</Button>
              </div>
            )}
            <div className="cell-actions" style={{ marginTop: 14 }}>
              <Button onClick={doAnalyze}><WandSparkles size={15} />分诊这批评论</Button>
              <a className="btn btn-secondary btn-md" href={csvUrl} download><Download size={15} />导出 CSV</a>
              <a className="btn btn-secondary btn-md" href={jsonUrl} download><Download size={15} />导出 JSON</a>
            </div>
          </Card>

          {analysis && (
            <>
              <div className="stat-grid">
                <StatCard label="评论总数" value={analysis.stats.total} />
                <StatCard label="可回复" value={analysis.stats.pending} tone="success" />
                <StatCard label="建议本人处理" value={analysis.stats.risky} tone="warning" />
                <StatCard label="疑似已回复" value={analysis.stats.replied} />
                <StatCard label="纯表情/符号" value={analysis.stats.lowInfo ?? 0} hint="无需回复" />
              </div>
              <Card title="分诊摘要">
                <ul className="finding-list">{(analysis.findings || []).map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>
                <div style={{ marginTop: 12 }}>
                  <DataTable
                    columns={[
                      { key: 'author', title: '用户', width: '110px', render: (r: any) => r.author },
                      { key: 'text', title: '评论', render: (r: any) => <div className="cell-title">{r.text}</div> },
                      { key: 'status', title: '判断', width: '180px', render: (r: any) => (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {r.isQuestion && <Badge tone="warning">提问</Badge>}
                          {r.risk?.length ? <Badge tone="danger">风险词</Badge> : null}
                          {r.alreadyReplied && <Badge tone="info">疑似已回</Badge>}
                        </div>
                      ) },
                    ]}
                    rows={(analysis.items || []).slice(0, 30)}
                  />
                </div>
              </Card>
            </>
          )}
        </>
      )}

      {jobs.length > 0 && (
        <Card title="历史任务">
          <DataTable
            columns={[
              { key: 'id', title: '任务 ID', render: (r: any) => <span className="mono small">{r.id}</span> },
              { key: 'status', title: '状态', width: '90px', render: (r: any) => <Badge tone={r.status === 'done' ? 'success' : RUNNING.includes(r.status) ? 'info' : 'neutral'}>{STATUS_LABEL[r.status] || r.status}</Badge> },
              { key: 'videos', title: '视频', width: '80px', render: (r: any) => `${r.progress.videosDone}/${r.progress.videosTotal}` },
              { key: 'new', title: '新增', width: '70px', render: (r: any) => r.progress.newComments },
              { key: 'at', title: '时间', width: '150px', render: (r: any) => new Date(r.createdAt).toLocaleString() },
              { key: 'view', title: '操作', width: '80px', render: (r: any) => <Button size="sm" variant="ghost" onClick={() => setJob(r)}>详情</Button> },
            ]}
            rows={jobs.slice(0, 10)}
          />
        </Card>
      )}

      {job && !RUNNING.includes(job.status) && job.status === 'done' && (
        <div className="done-hint"><CheckCircle2 size={15} /> 采集完成，结果已保存到本机，可随时在上方筛选导出。</div>
      )}
    </div>
  );
}
