import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudUpload, FileVideo, Image, Save, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { api, del, post } from '../lib/api';
import { dateText } from '../lib/format';
import { Badge, Button, Card, ErrorBox, Field, Modal, useToast } from '../components/UI';

export default function Publish() {
  const toast = useToast();
  const [file, setFile] = useState('');
  const [cover, setCover] = useState('');
  const [title, setTitle] = useState('');
  const [extra, setExtra] = useState('');
  const [uploadedId, setUploadedId] = useState('');
  const [retries, setRetries] = useState(2);
  const [coverId, setCoverId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [uploadConfirm, setUploadConfirm] = useState<any>(null);
  const [drafts, setDrafts] = useState<any[]>([]);

  const loadDrafts = async () => {
    const r = await api('/api/drafts');
    setDrafts(r.items || []);
  };
  useEffect(() => { loadDrafts(); }, []);

  const run = async (command: string, params: any, dryRun = false, confirmed = false) => {
    setBusy(true);
    const r = await post('/api/cli/run', { command, params, dryRun, confirmed, note: '投稿工作台' });
    setBusy(false);
    setResult(r);
    return r;
  };

  // 上传属于写操作：先走 dry-run 预览，再经确认弹窗二次确认
  const prepareUpload = async (kind: 'video' | 'cover') => {
    const path = (kind === 'video' ? file : cover).trim();
    if (!path) return toast('error', kind === 'video' ? '请填写视频文件的完整路径' : '请填写封面图片完整路径');
    const command = kind === 'video' ? 'video.upload' : 'video.upload-image';
    const params = command === 'video.upload' ? { file: path, retries } : { file: path };
    const r = await run(command, params, true);
    if (!r.ok && r.code !== 'CONFIRM_REQUIRED') return toast('error', r.error || '预览失败');
    setUploadConfirm({ kind, path, command, params });
  };

  const confirmUpload = async () => {
    if (!uploadConfirm) return;
    const { kind, command, params } = uploadConfirm;
    const r = await run(command, params, false, true);
    if (!r.ok) return toast('error', r.error || '上传失败');
    const id = kind === 'video'
      ? (r.data?.data?.video_id || r.data?.video_id || deepFind(r.data, 'video_id') || deepFind(r.data, 'encrypted_video_id'))
      : (r.data?.data?.image_id || r.data?.image_id || deepFind(r.data, 'image_id'));
    if (id) {
      if (kind === 'video') setUploadedId(String(id)); else setCoverId(String(id));
      toast('success', kind === 'video' ? '视频上传成功' : '封面上传成功');
    } else toast('info', '已执行上传，请在结果中查看返回的 ID');
    setUploadConfirm(null);
  };

  const buildParams = () => {
    const params: any = { title: title.trim(), retries };
    // 已上传就用 video-id；没上传但有本地文件时，CLI 的 --file 允许直接投稿
    if (uploadedId) params['video-id'] = uploadedId;
    else if (file.trim()) params.file = file.trim();
    if (extra.trim()) {
      try { params.data = JSON.stringify(JSON.parse(extra)); }
      catch { throw new Error('高级参数不是合法 JSON'); }
    }
    return params;
  };

  const prepare = async () => {
    if (!uploadedId && !file.trim()) return toast('error', '请先上传视频并填写 video_id，或直接填本地视频路径');
    try {
      const params = buildParams();
      const r = await run('video.publish', params, true);
      if (r.ok) setConfirmOpen(true);
      else toast('error', r.error || '预览失败');
    } catch (err: any) { toast('error', err.message); }
  };

  const publish = async () => {
    try {
      const params = buildParams();
      const r = await run('video.publish', params, false, true);
      if (r.ok) { toast('success', '投稿已提交，是否展示以平台审核为准'); setConfirmOpen(false); }
      else toast('error', r.error || '投稿失败');
    } catch (err: any) { toast('error', err.message); }
  };

  const useCoverInData = () => {
    if (!coverId) return toast('error', '请先上传封面拿到 image_id');
    let parsed: any = {};
    if (extra.trim()) {
      try { parsed = JSON.parse(extra); } catch { return toast('error', '高级参数不是合法 JSON，请先修正'); }
    }
    parsed.cover_image_id = coverId;
    setExtra(JSON.stringify(parsed));
    toast('info', '已把封面 image_id 写入高级参数 cover_image_id');
  };

  const saveDraft = async () => {
    const item = await post('/api/drafts', { title: title.trim() || '未命名草稿', file, cover, extra, uploadedId, coverId });
    if (item.ok) { toast('success', '草稿已保存到本机'); loadDrafts(); }
  };

  const applyDraft = (d: any) => {
    setTitle(d.title || ''); setFile(d.file || ''); setCover(d.cover || ''); setExtra(d.extra || '');
    setUploadedId(d.uploadedId || ''); setCoverId(d.coverId || '');
    toast('info', '已载入草稿');
  };

  return (
    <div>
      <div className="notice"><ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        投稿需要两步：上传素材 → 预览参数 → 你确认后发布。CLI 的写入命令必须显式确认，工作台不会自动替你发送。</div>

      <Card title="1. 选择素材" subtitle="浏览器安全限制无法读取本机绝对路径，请粘贴文件的完整路径">
        <div className="form-row">
          <Field label="视频文件完整路径"><input value={file} onChange={(e) => setFile(e.target.value)} placeholder="C:\\Users\\...\\video.mp4" /></Field>
          <Button onClick={() => prepareUpload('video')} loading={busy}><FileVideo size={15} />上传视频</Button>
        </div>
        <div className="form-row">
          <Field label="封面图片路径（可选）"><input value={cover} onChange={(e) => setCover(e.target.value)} placeholder="C:\\Users\\...\\cover.jpg" /></Field>
          <Button onClick={() => prepareUpload('cover')} loading={busy}><Image size={15} />上传封面</Button>
        </div>
        <div className="form-row" style={{ marginTop: 6 }}>
          <Field label="上传失败重试次数" hint="0-3，仅上传/投稿命令支持">
            <input type="number" min={0} max={3} value={retries} onChange={(e) => setRetries(Math.min(3, Math.max(0, Number(e.target.value) || 0)))} />
          </Field>
        </div>
        <div className="kv" style={{ marginTop: 10 }}>
          <div><span>已上传 video_id</span><strong className="mono small">{uploadedId || '—'}</strong></div>
          <div><span>封面 image_id</span><strong className="mono small">{coverId || '—'}</strong></div>
        </div>
        <div className="notice" style={{ marginTop: 10 }}>
          官方 video.publish 没有独立的封面参数，封面需要放进高级参数；上传封面后可点下方按钮自动写入
          <span className="mono"> cover_image_id</span>。
        </div>
      </Card>

      <Card title="2. 填写投稿信息">
        <div className="form-row">
          <Field label="作品标题"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="一句话说清视频内容" /></Field>
          <Field label="高级参数" hint="JSON，可设话题/可见范围/POI"><textarea value={extra} onChange={(e) => setExtra(e.target.value)} placeholder='{"topics":["AI编程"]}' style={{ minHeight: 44 }} /></Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Button variant="primary" onClick={prepare} loading={busy}><CloudUpload size={16} />预览投稿方案</Button>
          <Button onClick={useCoverInData} disabled={!coverId}><Image size={15} />把封面写入高级参数</Button>
          <Button onClick={saveDraft}><Save size={15} />保存草稿</Button>
        </div>
        {result && <ErrorBox error={result.ok ? undefined : result.error} />}
        {result?.ok && <pre className="json-view" style={{ marginTop: 14, maxHeight: 260 }}>{JSON.stringify(result.data, null, 2)}</pre>}
      </Card>

      <Card title="本地草稿" subtitle="仅存储在本机 data/store.json">
        {drafts.length ? drafts.map((d) => (
          <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
            <div style={{ flex: 1 }}><strong className="small">{d.title}</strong><div className="muted small">{dateText(d.createdAt)} · {d.file || '无文件'}</div></div>
            <Button size="sm" onClick={() => applyDraft(d)}>载入</Button>
            <Button size="sm" variant="ghost" onClick={async () => { await del(`/api/drafts/${d.id}`); loadDrafts(); }}><Trash2 size={14} /></Button>
          </div>
        )) : <p className="muted small">暂无草稿</p>}
      </Card>

      <Modal
        open={!!uploadConfirm}
        title={uploadConfirm?.kind === 'video' ? '确认上传视频' : '确认上传封面'}
        onClose={() => setUploadConfirm(null)}
        footer={<><Button onClick={() => setUploadConfirm(null)}>取消</Button><Button variant="primary" loading={busy} onClick={confirmUpload}>确认上传</Button></>}
      >
        <div className="notice"><ShieldCheck size={15} /> 上传会将本地文件发送给抖音官方 CLI，不会直接发布作品。请确认路径无误。</div>
        <div className="kv"><div><span>文件路径</span><strong className="small" style={{ wordBreak: 'break-all' }}>{uploadConfirm?.path || '—'}</strong></div></div>
        {result && !result.ok && <ErrorBox error={result.error} />}
      </Modal>

      <Modal
        open={confirmOpen}
        title="确认投稿"
        onClose={() => setConfirmOpen(false)}
        footer={<><Button onClick={() => setConfirmOpen(false)}>暂不发布</Button><Button variant="danger" onClick={publish} loading={busy}><Send size={15} />确认发布</Button></>}
      >
        <div className="notice"><CheckCircle2 size={15} /> 预览已通过本地参数校验。请核对以下信息，确认后将真正发布到你的抖音账号。</div>
        <div className="kv">
          <div><span>标题</span><strong>{title || '—'}</strong></div>
          <div><span>视频来源</span><strong className="mono small">{uploadedId ? `video_id ${uploadedId}` : (file.trim() || '—')}</strong></div>
          <div><span>封面 ID</span><strong className="mono">{coverId || '—'}</strong></div>
          <div><span>高级参数</span><strong className="small">{extra || '—'}</strong></div>
        </div>
        {result && <pre className="json-view" style={{ marginTop: 14, maxHeight: 220 }}>{JSON.stringify(result.data, null, 2)}</pre>}
      </Modal>
    </div>
  );
}

function deepFind(obj: any, key: string, depth = 0): any {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  if (obj[key]) return obj[key];
  for (const v of Object.values(obj)) {
    const found = deepFind(v, key, depth + 1);
    if (found) return found;
  }
  return null;
}
