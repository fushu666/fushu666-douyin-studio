import React, { useEffect, useState } from 'react';
import { RefreshCw, UserRound } from 'lucide-react';
import { api, post } from '../lib/api';
import { avatarOf, dateText, deepPick } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, Loading, StatCard, useToast } from '../components/UI';

const PRESETS: Record<string, string> = { likes: 'likes', favorites: 'favorites', following: 'following', mutuals: 'mutuals' };

export default function Profile() {
  const toast = useToast();
  const [profile, setProfile] = useState<any>(null);
  const [followers, setFollowers] = useState<any>(null);
  const [tab, setTab] = useState('likes');
  const [rows, setRows] = useState<any[]>([]);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const loadProfile = async () => {
    const [p, f] = await Promise.all([
      post('/api/cli/run', { command: 'user.profile', params: {} }),
      post('/api/cli/run', { command: 'user.follower-count', params: {} }),
    ]);
    setProfile(p.ok ? p : { error: p.error });
    setFollowers(f.ok ? f : { error: f.error });
  };
  useEffect(() => { loadProfile(); }, []);

  const loadList = async () => {
    setLoading(true);
    // user.* 系列单页上限 20
    const r = await post('/api/fetch', { preset: PRESETS[tab], pages: 1, params: { count: 20 } });
    setLoading(false);
    if (!r.ok) return toast('error', r.error || '拉取失败');
    setRows(r.items || []);
    setMeta(r.meta || null);
  };

  const user = {
    nickname: deepPick(profile, ['Nickname', 'nickname', 'nick_name']),
    douyinId: deepPick(profile, ['UniqueId', 'unique_id', 'ShortId', 'short_id', 'douyin_id']),
    signature: deepPick(profile, ['Signature', 'signature', 'bio']),
    region: deepPick(profile, ['City', 'city', 'Province', 'province']),
    avatar: avatarOf(profile),
    awemeCount: deepPick(profile, ['AwemeCount', 'aweme_count']),
    followingCount: deepPick(profile, ['FollowingCount', 'following_count']),
    totalFavorited: deepPick(profile, ['TotalFavorited', 'total_favorited']),
  };
  const followerCount = deepPick(followers, ['FollowerCount', 'follower_count'])
    ?? deepPick(profile, ['FollowerCount', 'follower_count'])
    ?? '—';
  const numText = (v: any) => (typeof v === 'number' ? v.toLocaleString() : (v || '—'));
  // user.mutuals 会返回 N 个空对象（平台未下发用户明细），此时仅展示总数，不铺一屏「未命名用户」
  const placeholderOnly = rows.length > 0 && rows.every(
    (r) => r.kind === 'user' && (!r.title || r.title === '未命名用户') && !r.id,
  );

  return (
    <div>
      <Card title="账号资料" subtitle="来自授权账号本人资料接口" actions={<Button size="sm" onClick={loadProfile}><RefreshCw size={14} />刷新</Button>}>
        {!profile ? <Loading /> : profile.error ? <div className="error-box">{profile.error}</div> : (
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            {user.avatar
              ? <img src={user.avatar} alt="头像" style={{ width: 54, height: 54, borderRadius: 12, objectFit: 'cover' }} />
              : <div className="brand-mark" style={{ width: 54, height: 54 }}><UserRound size={26} /></div>}
            <div className="kv" style={{ flex: 1 }}>
              <div><span>昵称</span><strong>{user.nickname || '—'}</strong></div>
              <div><span>抖音号</span><strong>{user.douyinId || '—'}</strong></div>
              <div><span>简介</span><strong className="small">{user.signature || '—'}</strong></div>
              <div><span>地区</span><strong>{user.region || '—'}</strong></div>
            </div>
          </div>
        )}
      </Card>
      <div className="stat-grid">
        <StatCard label="粉丝数" value={numText(followerCount)} tone="primary" />
        <StatCard label="关注数" value={numText(user.followingCount)} hint="下方「关注」标签可看明细" />
        <StatCard label="作品数" value={numText(user.awemeCount)} hint={`获赞 ${numText(user.totalFavorited)}`} />
      </div>

      <Card title="互动关系" actions={<Button size="sm" variant="primary" loading={loading} onClick={loadList}><RefreshCw size={14} />拉取</Button>}>
        <div className="tabs">
          {[['likes', '喜欢'], ['favorites', '收藏'], ['following', '关注'], ['mutuals', '互相关注']].map(([k, label]) => (
            <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => { setTab(k); setRows([]); setMeta(null); }}>{label}</button>
          ))}
        </div>
        {loading ? <Loading /> : placeholderOnly ? (
          <EmptyState text={`平台返回 ${meta?.total ?? rows.length} 位互关用户，但接口未下发昵称等明细（仅返回占位对象），因此没有可展示的行。`} />
        ) : rows.length ? <DataTable
          columns={[
            { key: 'nickname', title: '用户 / 标题', render: (r: any) => <strong className="small">{r.nickname || r.title || r.desc || '—'}</strong> },
            { key: 'id', title: 'ID', render: (r: any) => <span className="mono small muted">{r.sec_uid || r.video_id || r.aweme_id || r.id || '—'}</span> },
            { key: 'time', title: '时间', render: (r: any) => dateText(r.create_time || r.timestamp), width: '130px' },
          ]}
          rows={rows}
        /> : <EmptyState text="选择标签后点击「拉取」" />}
      </Card>
    </div>
  );
}
