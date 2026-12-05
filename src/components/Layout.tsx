import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3, Bot, Clapperboard, CloudUpload, History, LayoutDashboard, Menu, MessageSquare,
  MessagesSquare, Moon, RefreshCw, Search, Settings, Sparkles, Sun, Terminal, UserRound, X,
} from 'lucide-react';
import { api } from '../lib/api';
import { Badge, Button, ErrorBoundary } from './UI';

const NAV = [
  { group: '工作台', items: [
    { to: '/overview', label: '概览', icon: LayoutDashboard },
    { to: '/works', label: '作品管理', icon: Clapperboard },
    { to: '/comments', label: '评论互动', icon: MessageSquare },
    { to: '/harvest', label: '评论采集', icon: MessagesSquare },
    { to: '/publish', label: '投稿工作台', icon: CloudUpload },
  ] },
  { group: '内容洞察', items: [
    { to: '/search', label: '搜索调研', icon: Search },
    { to: '/analysis', label: '分析中心', icon: BarChart3 },
    { to: '/history', label: '浏览记录', icon: History },
    { to: '/profile', label: '个人数据', icon: UserRound },
  ] },
  { group: '系统与配置', items: [
    { to: '/avatar', label: 'AI 分身', icon: Bot },
    { to: '/console', label: '命令控制台', icon: Terminal },
    { to: '/settings', label: '设置', icon: Settings },
  ] },
];

const TITLES: Record<string, string> = {
  '/overview': '概览', '/works': '作品管理', '/comments': '评论互动', '/harvest': '评论采集', '/publish': '投稿工作台',
  '/search': '搜索调研', '/analysis': '分析中心', '/history': '浏览记录', '/profile': '个人数据',
  '/avatar': 'AI 分身', '/console': '命令控制台', '/settings': '设置',
};

export default function Layout() {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [auth, setAuth] = useState<any>(null);
  const [system, setSystem] = useState<any>(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('dy-theme') || 'light');

  const refresh = async () => {
    const [a, s] = await Promise.all([api('/api/auth/status'), api('/api/system/info')]);
    setAuth(a);
    setSystem(s);
  };

  useEffect(() => { refresh(); }, [location.pathname]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('dy-theme', theme);
  }, [theme]);

  const loggedIn = auth?.data?.data?.logged_in ?? auth?.logged_in ?? false;
  const nickname = auth?.data?.data?.nickname || auth?.data?.data?.user?.nickname || '';
  const version = system?.cli?.version?.replace(/^douyin-open-cli version\s*/, '') || '';

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Sparkles size={19} /></div>
          <div><strong>抖音运营工作台</strong><span>Douyin Studio</span></div>
          <button className="icon-btn mobile-close" onClick={() => setMobileOpen(false)}><X size={18} /></button>
        </div>
        <nav>
          {NAV.map((section) => (
            <div className="nav-group" key={section.group}>
              <p className="nav-title">{section.group}</p>
              {section.items.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={() => setMobileOpen(false)}>
                  <Icon size={17} /><span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="cli-status">
            <span className={`dot ${system?.cli?.installed ? 'green' : 'red'}`} />
            <span>{system?.cli?.installed ? `CLI ${version || '已安装'}` : 'CLI 未就绪'}</span>
          </div>
          <small>数据仅保存在本机 · 写操作需确认</small>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <h1>{TITLES[location.pathname] || '抖音运营工作台'}</h1>
          <div className="topbar-right">
            {!auth ? <Badge tone="neutral">检测中…</Badge> : (
              <Badge tone={loggedIn ? 'success' : 'warning'}>
                {loggedIn ? (nickname ? `已授权 · ${nickname}` : '已授权') : '未登录'}
              </Badge>
            )}
            <Button variant="ghost" size="sm" onClick={refresh} title="刷新状态"><RefreshCw size={15} /></Button>
            <Button variant="ghost" size="sm" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} title="切换主题">
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </Button>
          </div>
        </header>
        <main className="content"><ErrorBoundary><Outlet /></ErrorBoundary></main>
      </div>
    </div>
  );
}
