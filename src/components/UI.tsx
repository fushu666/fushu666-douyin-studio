import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Inbox, Loader2, X } from 'lucide-react';

export type Column<T = any> = {
  key: string; title: string; render?: (row: T) => React.ReactNode;
  width?: string;
  /** 最小宽度：列多时让表格横向滚动，而不是把文本挤成一条竖线 */
  minWidth?: string;
};

export function Card({ title, subtitle, actions, children, className = '' }: {
  title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Button({ variant = 'secondary', size = 'md', loading, children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'; size?: 'sm' | 'md'; loading?: boolean;
}) {
  return (
    <button {...rest} className={`btn btn-${variant} btn-${size} ${className}`} disabled={loading || rest.disabled}>
      {loading && <Loader2 size={15} className="spin" />}
      {children}
    </button>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StatCard({ label, value, hint, tone = 'default' }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: string }) {
  return (
    <div className={`stat-card stat-${tone}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="field"><span className="field-label">{label}{hint && <em>{hint}</em>}</span>{children}</label>;
}

export function EmptyState({ text = '暂无数据', action }: { text?: string; action?: React.ReactNode }) {
  return <div className="empty"><Inbox size={28} /><p>{text}</p>{action}</div>;
}

export function Loading({ text = '正在加载…' }: { text?: string }) {
  return <div className="loading"><Loader2 size={22} className="spin" /><p>{text}</p></div>;
}

export function DataTable<T = any>({ columns, rows, onRowClick, empty = '暂无数据', dense = false }: {
  columns: Column<T>[]; rows: T[]; onRowClick?: (row: T) => void; empty?: string; dense?: boolean;
}) {
  if (!rows.length) return <EmptyState text={empty} />;
  return (
    <div className="table-wrap">
      <table className={`data-table ${dense ? 'dense' : ''}`}>
        <thead><tr>{columns.map((c) => <th key={c.key} style={c.width ? { width: c.width } : undefined}>{c.title}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={(row as any)?.id ?? i} onClick={() => onRowClick?.(row)} className={onRowClick ? 'clickable' : ''}>
              {columns.map((c) => (
                <td key={c.key} style={c.minWidth ? { minWidth: c.minWidth } : undefined}>
                  {c.render ? c.render(row) : (row as any)?.[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ open, title, children, onClose, footer, width = 560 }: {
  open: boolean; title: React.ReactNode; children: React.ReactNode; onClose: () => void; footer?: React.ReactNode; width?: number;
}) {
  useOverlay(open, onClose);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" style={{ maxWidth: width }} onMouseDown={(e) => e.stopPropagation()}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Drawer({ open, title, children, onClose }: { open: boolean; title: React.ReactNode; children: React.ReactNode; onClose: () => void }) {
  useOverlay(open, onClose);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="drawer" onMouseDown={(e) => e.stopPropagation()}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button></header>
        <div className="drawer-body">{children}</div>
      </div>
    </div>
  );
}

/** Escape 关闭弹层，并锁定背景滚动 */
function useOverlay(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
}

type Toast = { id: number; type: 'success' | 'error' | 'info'; text: string };
const ToastCtx = createContext<(type: Toast['type'], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((type: Toast['type'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, type, text }]);
    setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function ErrorBox({ error }: { error?: string }) {
  if (!error) return null;
  return <div className="error-box"><AlertCircle size={16} /><span>{error}</span></div>;
}

export function JsonView({ data, maxHeight = 420 }: { data: any; maxHeight?: number }) {
  return <pre className="json-view" style={{ maxHeight }}>{JSON.stringify(data, null, 2)}</pre>;
}

/** 单个页面渲染异常时保留整体框架，避免整站白屏 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[ui] 页面渲染异常', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card">
          <div className="card-body">
            <div className="error-box"><AlertCircle size={16} /><span>页面渲染出错：{this.state.error.message}</span></div>
            <p className="muted small">可以刷新页面重试；若持续出现，请把此错误信息反馈给开发者。</p>
            <Button onClick={() => this.setState({ error: null })}>重试渲染</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
