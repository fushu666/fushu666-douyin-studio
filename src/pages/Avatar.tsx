import React, { useState } from 'react';
import { Bot, Code2, Mic, RefreshCw, Settings2, ShieldAlert, Volume2 } from 'lucide-react';
import { post } from '../lib/api';
import { Badge, Button, Card, ErrorBox, Field, JsonView, Loading, useToast } from '../components/UI';

const TABS = [
  { key: 'scene', label: '场景管理', icon: Bot },
  { key: 'profile', label: '人设配置', icon: Settings2 },
  { key: 'voice', label: '音色管理', icon: Mic },
  { key: 'code', label: '自建 Agent', icon: Code2 },
];

export default function Avatar() {
  const toast = useToast();
  const [tab, setTab] = useState('scene');
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState<any>(null);
  const [json, setJson] = useState('{}');
  const [bizId, setBizId] = useState('');
  const [external, setExternal] = useState('false');
  const [zip, setZip] = useState('');
  const [artifactUrl, setArtifactUrl] = useState('');

  const run = async (command: string, params: any = {}, dryRun = false, confirmed = false) => {
    setBusy(true);
    const r = await post('/api/cli/run', { command, params, dryRun, confirmed, note: 'AI 分身管理' });
    setBusy(false);
    setResult(r);
    return r;
  };

  const query = async (command: string) => {
    const r = await run(command, {});
    if (!r.ok) toast('error', r.error || '查询失败');
  };

  const writeWithConfirm = async (command: string, params: any, title: string) => {
    const preview = await run(command, params, true);
    if (!preview.ok && preview.code !== 'CONFIRM_REQUIRED') return toast('error', preview.error || '预览失败');
    setPending({ command, params, title, preview });
    setConfirmOpen(true);
  };

  const confirmWrite = async () => {
    if (!pending) return;
    const r = await run(pending.command, pending.params, false, true);
    if (r.ok) {
      // 上传代码包成功后自动回填 code-artifact-url，方便直接发布
      if (pending.command === 'high-code-avatar.code.upload') {
        const url = deepFind(r.data, 'code_artifact_url') || deepFind(r.data, 'artifact_url') || deepFind(r.data, 'code_url');
        if (url) setArtifactUrl(String(url));
      }
      toast('success', '操作已提交');
      setConfirmOpen(false);
    } else toast('error', r.error || '操作失败');
  };

  const dataParam = () => {
    try { return { data: JSON.stringify(JSON.parse(json)) }; }
    catch { toast('error', 'JSON 参数不合法'); return null; }
  };

  const queryWithData = async (command: string) => {
    const p = dataParam();
    if (!p) return;
    const r = await run(command, p);
    if (!r.ok) toast('error', r.error || '查询失败');
  };

  return (
    <div>
      <div className="notice"><ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        分身场景的开通、关闭和发布属于高风险写入操作，工作台会先预览参数并要求你二次确认。分身只在自己账号的评论、私聊等场景被动回复，不会主动去别人账号留言。</div>

      <div className="tabs">
        {TABS.map(({ key, label, icon: Icon }) => <button key={key} className={`tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}><Icon size={14} /> {label}</button>)}
      </div>

      {tab === 'scene' && <Card title="分身场景" subtitle="查询已开通场景，或开通/关闭评论、AI 聊天、私聊" actions={<Button size="sm" loading={busy} onClick={() => query('avatar.biz.list')}><RefreshCw size={14} />查询</Button>}>
        <div className="form-row">
          <Field label="场景参数 JSON" hint="BizId / Source / IsDouyinCLIExternalBizId">
            <textarea value={json} onChange={(e) => setJson(e.target.value)} style={{ minHeight: 120 }} placeholder='{"BizId":1,"Source":3,"IsDouyinCLIExternalBizId":false}' />
          </Field>
        </div>
        <div className="form-row" style={{ marginTop: 10 }}>
          <Field label="已有场景 Biz ID" hint="切换运行时使用"><input value={bizId} onChange={(e) => setBizId(e.target.value)} placeholder="已有场景的 BizId" /></Field>
          <Field label="运行时"><select value={external} onChange={(e) => setExternal(e.target.value)}>
            <option value="false">抖音内部服务</option><option value="true">外部自建 Agent</option>
          </select></Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <Button variant="primary" loading={busy} onClick={() => { const p = dataParam(); if (p) writeWithConfirm('avatar.biz.activate', p, '开通分身场景'); }}>开通场景</Button>
          <Button loading={busy} onClick={() => {
            if (!bizId.trim()) return toast('error', '请先填写已有场景 Biz ID');
            writeWithConfirm('avatar.biz.runtime.update', { 'biz-id': bizId.trim(), 'is-douyin-cli-external-biz-id': external === 'true' }, '切换场景运行时');
          }}>切换运行时</Button>
          <Button variant="danger" loading={busy} onClick={() => { const p = dataParam(); if (p) writeWithConfirm('avatar.biz.close', p, '关闭分身场景'); }}>关闭场景</Button>
        </div>
      </Card>}

      {tab === 'profile' && <Card title="人设配置" subtitle="先查询当前人设，再按 JSON 结构更新" actions={<Button size="sm" loading={busy} onClick={() => query('avatar.profile.get')}><RefreshCw size={14} />查询人设</Button>}>
        <Field label="人设 JSON"><textarea value={json} onChange={(e) => setJson(e.target.value)} style={{ minHeight: 180 }} placeholder='{"profile":"你的分身人设描述"}' /></Field>
        <div style={{ marginTop: 12 }}><Button variant="primary" loading={busy} onClick={() => { const p = dataParam(); if (p) writeWithConfirm('avatar.profile.update', p, '更新分身人设'); }}>更新人设</Button></div>
      </Card>}

      {tab === 'voice' && <Card title="音色管理" subtitle="按配置 → 上传录音 → 查询 → 试听的顺序操作">
        <div className="form-row">
          <Field label="录音文件完整路径"><input id="voice-file" placeholder="C:\\Users\\...\\voice.wav" /></Field>
          <Button loading={busy} onClick={() => query('avatar.voice.config')}>获取录音文案</Button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Button variant="primary" loading={busy} onClick={() => {
            const el = document.getElementById('voice-file') as HTMLInputElement;
            if (!el?.value.trim()) return toast('error', '请填写录音路径');
            writeWithConfirm('avatar.voice.create', { 'audio-data': `@${el.value.trim()}` }, '创建分身音色');
          }}><Mic size={15} />创建音色</Button>
          <Button loading={busy} onClick={() => query('avatar.voice.query')}>查询音色</Button>
          <Button loading={busy} onClick={() => { const p = dataParam(); if (p) writeWithConfirm('avatar.voice.preview', p, '试听音色'); }}><Volume2 size={15} />试听</Button>
        </div>
        <p className="muted small">音色 ID 仅用于内部核对，不在工作台展示。创建为异步流程，需等待查询确认完成。</p>
      </Card>}

      {tab === 'code' && <Card title="自建 Agent" subtitle="上传 ZIP 代码包 → 获取代码包 URL → 发布 → 查询进度">
        <div className="form-row">
          <Field label="ZIP 代码包完整路径" hint="最大 20 MiB"><input value={zip} onChange={(e) => setZip(e.target.value)} placeholder="C:\\Users\\...\\agent.zip" /></Field>
          <Button variant="primary" loading={busy} onClick={() => {
            if (!zip.trim()) return toast('error', '请填写 ZIP 代码包路径');
            writeWithConfirm('high-code-avatar.code.upload', { file: zip.trim() }, '上传代码包');
          }}>上传代码包</Button>
        </div>
        <div className="form-row" style={{ marginTop: 10 }}>
          <Field label="代码包 URL" hint="上传成功后自动回填"><input value={artifactUrl} onChange={(e) => setArtifactUrl(e.target.value)} placeholder="code-artifact-url" /></Field>
          <Button variant="primary" loading={busy} onClick={() => {
            if (!artifactUrl.trim()) return toast('error', '请先上传代码包或填写代码包 URL');
            writeWithConfirm('high-code-avatar.publish.start', { 'code-artifact-url': artifactUrl.trim() }, '发布自建 Agent');
          }}>开始发布</Button>
        </div>
        <div style={{ marginTop: 12 }}>
          <Field label="查询参数 JSON"><textarea value={json} onChange={(e) => setJson(e.target.value)} style={{ minHeight: 90 }} placeholder='{"task_id":"..."}' /></Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <Button loading={busy} onClick={() => queryWithData('high-code-avatar.get')}>查询分身与代码包</Button>
          <Button loading={busy} onClick={() => queryWithData('high-code-avatar.publish.status')}>发布进度</Button>
        </div>
      </Card>}

      {result && <Card title="执行结果" actions={result.command ? <Badge tone={result.ok ? 'success' : 'danger'}>{result.elapsedMs} ms</Badge> : undefined}>
        {!result.ok && <ErrorBox error={result.error} />}
        <JsonView data={result.ok ? result.data : { error: result.error, stderr: result.stderr }} />
      </Card>}

      <Card title="待确认操作">
        {confirmOpen && pending ? <div>
          <p>即将执行：<strong>{pending.title}</strong>（{pending.command}）</p>
          <JsonView data={pending.params} maxHeight={200} />
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button onClick={() => setConfirmOpen(false)}>取消</Button>
            <Button variant="danger" loading={busy} onClick={confirmWrite}>确认执行</Button>
          </div>
        </div> : <p className="muted small">暂无待确认操作。所有写入都会先弹出预览。</p>}
      </Card>
    </div>
  );
}

function deepFind(obj: any, key: string, depth = 0): any {
  if (!obj || typeof obj !== 'object' || depth > 6) return null;
  if (obj[key]) return obj[key];
  for (const value of Object.values(obj)) {
    const found = deepFind(value, key, depth + 1);
    if (found) return found;
  }
  return null;
}
