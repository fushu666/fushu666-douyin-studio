import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database, KeyRound, LogOut, RefreshCw, ShieldCheck, Terminal } from 'lucide-react';
import { api, del, post, put } from '../lib/api';
import { dateText } from '../lib/format';
import { Badge, Button, Card, ErrorBox, Field, JsonView, Loading, Modal, useToast } from '../components/UI';

export default function Settings() {
  const toast = useToast();
  const [config, setConfig] = useState<any>(null);
  const [system, setSystem] = useState<any>(null);
  const [audit, setAudit] = useState<any[]>([]);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    const [c, s, a] = await Promise.all([api('/api/config'), api('/api/system/info'), api('/api/audit')]);
    setConfig(c.config || null);
    setSystem(s);
    setAudit(a.items || []);
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true); setError('');
    const r = await put('/api/config', config);
    setSaving(false);
    if (!r.ok) return setError(r.error || '保存失败');
    setConfig(r.config);
    toast('success', '配置已保存');
    load();
  };

  const testModel = async () => {
    setTesting(true);
    const r = await post('/api/config/test-model', config.model);
    setTesting(false);
    if (r.result?.ok) toast('success', `模型可用：${r.result.reply}`);
    else toast('error', r.error || r.result?.error || '模型测试失败');
  };

  const refreshCatalog = async () => {
    const r = await post('/api/catalog/refresh');
    if (r.ok) { toast('success', `命令目录已刷新，共 ${r.count} 条`); load(); }
    else toast('error', r.error || '刷新失败');
  };

  const logout = async () => {
    setLoggingOut(true);
    const r = await post('/api/auth/logout', { confirmed: true });
    setLoggingOut(false);
    if (!r.ok) return toast('error', r.error || '退出失败');
    toast('success', '已退出抖音账号');
    load();
  };

  return (
    <div>
      <Card title="抖音账号" subtitle="退出后本机授权凭据将被清除，需重新扫码登录">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Button variant="danger" loading={loggingOut} onClick={() => setLogoutOpen(true)}><LogOut size={15} />退出当前账号</Button>
          <span className="muted small">已采集的数据与草稿不会删除</span>
        </div>
      </Card>

      <div className="grid-2">
        <Card title="CLI 配置" subtitle="自动探测官方安装路径，也可手动指定可执行文件">
          {!config ? <Loading /> : <>
            <Field label="CLI 可执行文件路径" hint="留空则自动探测">
              <input value={config.cliPath || ''} onChange={(e) => setConfig({ ...config, cliPath: e.target.value })} placeholder="留空自动探测" />
            </Field>
            <div className="kv" style={{ marginTop: 14 }}>
              <div><span>当前版本</span><strong>{system?.cli?.version || '未检测到'}</strong></div>
              <div><span>探测路径</span><strong className="small">{system?.cli?.path || '—'}</strong></div>
              <div><span>命令目录</span><strong>{system?.catalogCount || 0} 条</strong></div>
            </div>
            <div className="notice" style={{ marginTop: 14 }}>
              Windows 官方默认路径：<span className="mono">%LOCALAPPDATA%\douyin-open-cli\bin\douyin-open-cli.exe</span>
            </div>
            <div style={{ marginTop: 12 }}><Button variant="primary" loading={saving} onClick={save}><CheckCircle2 size={15} />保存 CLI 路径</Button></div>
          </>}
        </Card>

        <Card title="AI 模型接口（可选）" subtitle="仅用于分析建议，未配置时规则引擎照常工作">
          {config && <>
            <Field label="启用 AI 建议"><select value={config.model.enabled ? 'true' : 'false'} onChange={(e) => setConfig({ ...config, model: { ...config.model, enabled: e.target.value === 'true' } })}>
              <option value="false">关闭</option><option value="true">启用</option>
            </select></Field>
            <Field label="Base URL"><input value={config.model.baseUrl || ''} onChange={(e) => setConfig({ ...config, model: { ...config.model, baseUrl: e.target.value } })} placeholder="https://api.openai.com/v1" /></Field>
            <Field label="API Key"><input type="password" value={config.model.apiKey || ''} onChange={(e) => setConfig({ ...config, model: { ...config.model, apiKey: e.target.value } })} placeholder={config.model.apiKey ? '已配置（留掩码保持不变）' : ' sk-...'} /></Field>
            <Field label="模型名称"><input value={config.model.model || ''} onChange={(e) => setConfig({ ...config, model: { ...config.model, model: e.target.value } })} placeholder="gpt-4o-mini" /></Field>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <Button variant="primary" loading={saving} onClick={save}><CheckCircle2 size={15} />保存配置</Button>
              <Button loading={testing} onClick={testModel}>测试连接</Button>
            </div>
            <ErrorBox error={error} />
          </>}
        </Card>
      </div>

      <Card title="维护" subtitle="刷新命令目录以对齐 CLI 版本；清理本地审计记录">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button onClick={refreshCatalog}><RefreshCw size={15} />刷新命令目录</Button>
          <Button onClick={async () => {
            if (!window.confirm('清空本地审计记录？该操作不可恢复。')) return;
            const r = await del('/api/audit');
            toast(r.ok ? 'success' : 'error', r.ok ? '审计记录已清空' : (r.error || '清空失败'));
            load();
          }}>清空审计记录</Button>
        </div>
      </Card>

      <Card title="审计日志" subtitle={`最近 ${audit.length} 条写操作与查询记录`}>
        {audit.length ? <div className="table-wrap"><table className="data-table dense"><thead><tr>
          <th>时间</th><th>命令</th><th>类型</th><th>状态</th><th>预览</th><th>耗时</th>
        </tr></thead><tbody>{audit.map((a) => <tr key={a.id}>
          <td className="muted small">{dateText(a.at)}</td>
          <td className="small">{a.title || a.command}</td>
          <td><Badge tone={a.access === 'write' ? 'warning' : 'neutral'}>{a.access === 'write' ? '写' : '读'}</Badge></td>
          <td><Badge tone={a.status === 'ok' ? 'success' : 'danger'}>{a.status}</Badge></td>
          <td>{a.dryRun ? '是' : '—'}</td>
          <td className="muted small">{a.elapsedMs ?? '—'}</td>
        </tr>)}</tbody></table></div> : <p className="muted small">暂无记录</p>}
      </Card>

      <Modal
        open={logoutOpen}
        title="退出抖音账号"
        onClose={() => setLogoutOpen(false)}
        footer={<><Button onClick={() => setLogoutOpen(false)}>取消</Button><Button variant="danger" loading={loggingOut} onClick={async () => { setLogoutOpen(false); await logout(); }}>确认退出</Button></>}
      >
        <div className="notice">退出会清除本机保存的抖音授权凭据，之后需要重新扫码才能读取作品、评论与搜索数据。已采集的评论、草稿和快照会保留。</div>
      </Modal>

      <Card title="隐私与边界">
        <div className="notice"><ShieldCheck size={15} /> 所有授权凭据、草稿、快照和审计记录都保存在本机 data 目录；工作台不提供上传功能。</div>
        <ul className="finding-list">
          <li>CLI 不支持：播放量/完播率、定时发布、删除/修改作品、主动收发私信、推荐流、点赞关注收藏。</li>
          <li>扫码授权一般有效期 1 天，活跃可续期；过期后需重新扫码。</li>
          <li>AI 分身只在自己账号的评论/私聊等场景被动回复，不会主动去别人账号留言。</li>
          <li>批量营销、刷评、导流会触发平台停权，请勿用于此类场景。</li>
        </ul>
      </Card>
    </div>
  );
}
