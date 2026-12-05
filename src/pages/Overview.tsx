import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, CloudUpload, LogOut, MessageSquare, QrCode, RefreshCw, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { api, post } from '../lib/api';
import { compact, dateText, deepPick, truncate } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, Loading, Modal, StatCard, useToast } from '../components/UI';

export default function Overview() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [auth, setAuth] = useState<any>(null);
  const [system, setSystem] = useState<any>(null);
  const [works, setWorks] = useState<any[]>([]);
  const [awemeCount, setAwemeCount] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<any>(null);
  const [qr, setQr] = useState<any>(null);
  const [waiting, setWaiting] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const load = async () => {
    setLoading(true);
    const [a, s, f] = await Promise.all([
      api('/api/auth/status'),
      api('/api/system/info'),
      post('/api/fetch', { preset: 'works', pages: 1, params: { count: 20 } }),
    ]);
    setAuth(a); setSystem(s); setWorks(f.items || []);
    if (f.ok && f.items?.length) {
      const r = await post('/api/analyze/works', { data: f.items });
      setAnalysis(r.analysis);
    } else if (f.ok) {
      // video.list 只覆盖「通过开放平台发布」的作品；拿账号资料里的总作品数做对账，
      // 免得看到 0 条就以为数据丢了
      const p = await post('/api/cli/run', { command: 'user.profile', params: {} });
      const count = deepPick(p, ['AwemeCount', 'aweme_count']);
      setAwemeCount(typeof count === 'number' ? count : null);
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const beginLogin = async () => {
    const r = await post('/api/auth/login/begin');
    if (!r.ok) return toast('error', r.error || '发起登录失败');
    setQr(r);
  };

  const completeLogin = async () => {
    setWaiting(true);
    const r = await post('/api/auth/login/complete');
    setWaiting(false);
    if (r.ok) {
      toast('success', '授权已确认');
      setQr(null);
      await load();
    } else {
      toast('error', r.error || '授权尚未完成，请确认后重试');
    }
  };

  const doLogout = async () => {
    setLoggingOut(true);
    const r = await post('/api/auth/logout', { confirmed: true });
    setLoggingOut(false);
    setLogoutOpen(false);
    if (!r.ok) return toast('error', r.error || '退出失败');
    toast('success', '已退出抖音账号，本地作品快照仍保留');
    setAuth(null); setWorks([]); setAnalysis(null);
    await load();
  };

  const loggedIn = auth?.data?.data?.logged_in ?? auth?.logged_in ?? false;
  const profile = auth?.data?.data?.user || auth?.data?.data || {};

  const shortcuts = [
    { to: '/works', label: '作品复盘', desc: '查看互动结构与内容类型', icon: BarChart3 },
    { to: '/comments', label: '评论分诊', desc: '筛出待回复与高风险留言', icon: MessageSquare },
    { to: '/search', label: '选题调研', desc: '搜高赞视频与完整口播稿', icon: Search },
    { to: '/publish', label: '投稿发布', desc: '上传素材、预览后确认发布', icon: CloudUpload },
  ];

  return (
    <div>
      <div className="notice">
        <ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        本工作台只调用抖音官方开放 CLI，写操作一律先预览、再经你确认；本地数据不会上传。
      </div>

      <div className="grid-2">
        <Card title="账号状态" subtitle="扫码授权有效期约 1 天，活跃可续期">
          {loading ? <Loading /> : (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
                <div className="brand-mark" style={{ width: 46, height: 46 }}><Sparkles size={22} /></div>
                <div>
                  <div style={{ fontWeight: 650, fontSize: 15 }}>{loggedIn ? (profile.nickname || '已授权账号') : '尚未连接抖音账号'}</div>
                  <div className="muted small">{loggedIn ? `授权状态：${auth?.data?.data?.credential_status || '有效'}` : '扫码后即可读取作品、评论与搜索数据'}</div>
                </div>
                <div style={{ marginLeft: 'auto' }}><Badge tone={loggedIn ? 'success' : 'warning'}>{loggedIn ? '已连接' : '待连接'}</Badge></div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {loggedIn ? <>
                  <Button onClick={load}><RefreshCw size={15} />刷新数据</Button>
                  <Button variant="danger" onClick={() => setLogoutOpen(true)}><LogOut size={15} />退出账号</Button>
                </> : <Button variant="primary" onClick={beginLogin}><QrCode size={16} />扫码登录</Button>}
                <Link to="/settings" className="btn btn-ghost btn-md">CLI 设置</Link>
              </div>
              <ErrorBox error={auth?.error} />
            </div>
          )}
        </Card>

        <Card title="运行环境" subtitle="CLI 由官方安装器管理，可通过设置页覆盖路径">
          <div className="kv">
            <div><span>CLI 版本</span><strong>{system?.cli?.version || '未检测到'}</strong></div>
            <div><span>CLI 路径</span><strong className="small">{system?.cli?.path || '—'}</strong></div>
            <div><span>命令目录</span><strong>{system?.catalogCount || 0} 条</strong></div>
            <div><span>数据目录</span><strong className="small">{system?.dataDir || '—'}</strong></div>
          </div>
          {!system?.cli?.installed && <ErrorBox error="未检测到 CLI。请在设置页配置路径，或按官方安装指南安装 douyin-open-cli。" />}
        </Card>
      </div>

      <div className="stat-grid">
        <StatCard label="已拉取作品" value={works.length} hint="最近一页" />
        <StatCard label="累计点赞" value={compact(analysis?.totals?.like)} tone="primary" />
        <StatCard label="累计评论" value={compact(analysis?.totals?.comment)} />
        <StatCard label="累计收藏" value={compact(analysis?.totals?.collect)} />
        <StatCard label="收藏率" value={`${analysis?.ratios?.collect ?? 0}%`} hint="收藏 / 点赞" />
      </div>

      <Card title="最近作品" subtitle="点击「查看全部」进入作品管理与复盘" actions={<Link to="/works" className="btn btn-secondary btn-sm">查看全部 <ArrowRight size={14} /></Link>}>
        {loading ? <Loading /> : works.length ? (
          <DataTable
            columns={[
              { key: 'title', title: '作品', render: (r: any) => <div className="cell-title">{truncate(r.title || r.desc || '未命名作品', 60)}</div> },
              { key: 'time', title: '发布', render: (r: any) => <span className="muted">{dateText(r.create_time || r.createTime)}</span>, width: '120px' },
              { key: 'like', title: '点赞', render: (r: any) => compact(r.like_count ?? r.digg_count ?? r.likes), width: '80px' },
              { key: 'comment', title: '评论', render: (r: any) => compact(r.comment_count ?? r.comments), width: '80px' },
              { key: 'collect', title: '收藏', render: (r: any) => compact(r.collect_count ?? r.favorite_count), width: '80px' },
            ]}
            rows={works.slice(0, 8)}
          />
        ) : <EmptyState text={awemeCount
          ? `作品列表接口返回 0 条。该接口只列出「通过开放平台/CLI 发布」的视频，账号资料显示总作品数为 ${awemeCount}，在抖音 App 内直接发布的作品不会出现在这里。`
          : '暂无作品数据：先完成扫码登录；该接口只列出通过开放平台/CLI 发布的视频，App 内发布的作品不会出现在这里'} />}
      </Card>

      <Card title="快捷入口">
        <div className="grid-2">
          {shortcuts.map(({ to, label, desc, icon: Icon }) => (
            <Link key={to} to={to} className="shortcut">
              <Icon size={20} />
              <div><strong>{label}</strong><p>{desc}</p></div>
              <ArrowRight size={16} className="shortcut-arrow" />
            </Link>
          ))}
        </div>
      </Card>

      <Modal
        open={logoutOpen}
        title="退出抖音账号"
        onClose={() => setLogoutOpen(false)}
        footer={<><Button onClick={() => setLogoutOpen(false)}>取消</Button><Button variant="danger" loading={loggingOut} onClick={doLogout}>确认退出</Button></>}
      >
        <div className="notice">退出会清除本机保存的抖音授权凭据，之后需要重新扫码才能读取作品、评论与搜索数据。已采集的评论、草稿和快照会保留。</div>
      </Modal>

      <Modal
        open={!!qr}
        title="使用抖音扫码登录"
        onClose={() => setQr(null)}
        footer={<><Button onClick={() => setQr(null)}>取消</Button><Button variant="primary" loading={waiting} onClick={completeLogin}>我已扫码，完成授权</Button></>}
      >
        <div className="notice">请用手机抖音「扫一扫」下方二维码，并在手机上确认授权。二维码仅对本次登录有效。</div>
        {qr?.qrDataUrl ? <div className="qr-box"><img src={qr.qrDataUrl} alt="登录二维码" /></div> : (
          <div className="error-box">未获取到二维码图片。CLI 返回：{JSON.stringify(qr?.data || qr?.error || {}).slice(0, 300)}</div>
        )}
        {qr?.qrPath && <p className="muted small" style={{ wordBreak: 'break-all' }}>图片路径：{qr.qrPath}</p>}
      </Modal>
    </div>
  );
}
