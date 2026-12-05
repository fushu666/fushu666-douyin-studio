import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Play, RefreshCw, ShieldAlert, Terminal } from 'lucide-react';
import { api, post, CommandDef } from '../lib/api';
import { Badge, Button, Card, ErrorBox, Field, JsonView, Loading, Modal, useToast } from '../components/UI';

const HIDDEN = new Set(['help', 'debug', 'debug-unsafe', 'output']);

export default function Console() {
  const toast = useToast();
  const [catalog, setCatalog] = useState<CommandDef[]>([]);
  const [group, setGroup] = useState('');
  const [selected, setSelected] = useState<CommandDef | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<any>(null);

  const load = async () => {
    const r = await api('/api/catalog');
    const list = r.catalog?.commands || [];
    setCatalog(list);
    if (list.length && !selected) setSelected(list[0]);
  };
  useEffect(() => { load(); }, []);

  const groups = useMemo(() => [...new Set(catalog.map((c) => c.groupLabel))], [catalog]);
  const shown = catalog.filter((c) => !group || c.groupLabel === group);
  const flags = selected?.flags.filter((f) => !HIDDEN.has(f.flag)) || [];

  const select = (c: CommandDef) => {
    setSelected(c); setResult(null);
    const initial: Record<string, string> = {};
    for (const f of c.flags) if (!HIDDEN.has(f.flag) && f.type === 'bool') initial[f.flag] = 'false';
    setValues(initial);
  };

  const params = () => {
    const p: Record<string, any> = {};
    for (const [k, v] of Object.entries(values)) {
      if (!v || v === 'false') continue;
      const flag = flags.find((f) => f.flag === k);
      p[k] = flag?.type === 'int' ? Number(v) : flag?.type === 'bool' ? true : v;
    }
    return p;
  };

  const execute = async (dryRun: boolean, confirmed = false) => {
    if (!selected) return;
    setBusy(true);
    const r = await post('/api/cli/run', { command: selected.id, params: params(), dryRun, confirmed, note: '命令控制台' });
    setBusy(false);
    setResult(r);
    if (r.ok) toast('success', dryRun ? '预览完成' : '执行成功');
    else if (r.code === 'CONFIRM_REQUIRED') setConfirm({ preview: r });
    else toast('error', r.error || '执行失败');
  };

  return (
    <div>
      <div className="notice"><Terminal size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        命令目录由 CLI 自身的 help 生成，参数与当前安装版本一致。写操作必须先预览并二次确认；出于安全考虑，工作台禁用了会打印凭据的调试参数。</div>

      <div className="grid-2" style={{ gridTemplateColumns: '300px minmax(0, 1fr)' }}>
        <Card title="命令列表" subtitle={`${catalog.length} 条可用命令`} actions={<Button size="sm" variant="ghost" onClick={load}><RefreshCw size={14} /></Button>}>
          <select value={group} onChange={(e) => setGroup(e.target.value)} style={{ marginBottom: 10 }}>
            <option value="">全部分组</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <div style={{ maxHeight: 560, overflow: 'auto' }}>
            {shown.map((c) => (
              <button key={c.id} className={`cmd-item ${selected?.id === c.id ? 'active' : ''}`} onClick={() => select(c)}>
                <span>{c.label}</span>
                <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  {c.access === 'write' && <Badge tone={c.risk === 'critical' ? 'danger' : 'warning'}>写</Badge>}
                  <ChevronRight size={13} />
                </span>
              </button>
            ))}
          </div>
        </Card>

        <Card
          title={selected ? `${selected.groupLabel} / ${selected.label}` : '选择一条命令'}
          subtitle={selected ? `${selected.id} · ${selected.summary}` : undefined}
          actions={selected && <Badge tone={selected.access === 'write' ? 'warning' : 'info'}>{selected.access === 'write' ? `写操作 · ${selected.risk}` : '只读'}</Badge>}
        >
          {!selected ? <Loading /> : <div>
            <div className="form-row">
              {flags.map((f) => (
                <Field key={f.flag} label={`--${f.flag}`} hint={f.type}>
                  {f.type === 'bool' ? (
                    <select value={values[f.flag] || 'false'} onChange={(e) => setValues({ ...values, [f.flag]: e.target.value })}>
                      <option value="false">否</option><option value="true">是</option>
                    </select>
                  ) : f.type === 'int' ? (
                    <input type="number" value={values[f.flag] || ''} onChange={(e) => setValues({ ...values, [f.flag]: e.target.value })} placeholder={f.description.slice(0, 30)} />
                  ) : (
                    <input value={values[f.flag] || ''} onChange={(e) => setValues({ ...values, [f.flag]: e.target.value })} placeholder={f.description.slice(0, 36)} />
                  )}
                  <small className="muted" style={{ fontSize: 11 }}>{f.description}</small>
                </Field>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <Button variant="primary" loading={busy} onClick={() => execute(false)}><Play size={15} />执行</Button>
              <Button loading={busy} onClick={() => execute(true)}>预览（dry-run）</Button>
            </div>
            {result && <div style={{ marginTop: 16 }}>
              {!result.ok && <ErrorBox error={result.error} />}
              {result.command && <p className="muted small">命令：{result.command} · 耗时 {result.elapsedMs} ms</p>}
              <JsonView data={result.ok ? result.data ?? result.raw : { error: result.error, preview: result.preview }} />
            </div>}
          </div>}
        </Card>
      </div>

      <Modal open={!!confirm} title="确认执行写操作" onClose={() => setConfirm(null)}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant="danger" loading={busy} onClick={() => { setConfirm(null); execute(false, true); }}>确认执行</Button></>}>
        <div className="notice"><ShieldAlert size={15} /> 这是写操作，会修改你的抖音账号数据。请确认参数无误后再执行。</div>
        <JsonView data={{ command: selected?.id, params: params() }} />
      </Modal>
    </div>
  );
}
