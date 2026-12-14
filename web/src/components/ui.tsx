import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { signedUrl } from "../lib/photos";
import Icon from "./Icon";

export function Nav({ title, left, right }: { title?: string; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="nav">
      <div className="side">{left}</div>
      <div className="title">{title}</div>
      <div className="side r">{right}</div>
    </header>
  );
}
/** Back-compat alias. */
export const Top = ({ title, right }: { title: string; right?: ReactNode }) => <Nav title={title} right={right} />;

export function Tabs({ items }: { items: { to: string; label: string; icon: string; end?: boolean; badge?: number }[] }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <div className="inner">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end}>
            <Icon name={i.icon} />
            {i.label}
            {!!i.badge && <span className="dot">{i.badge > 99 ? "99+" : i.badge}</span>}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export function Photo({ path, className = "avatar", alt = "" }: { path: string | null | undefined; className?: string; alt?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let on = true; signedUrl(path).then((u) => on && setUrl(u)); return () => { on = false; }; }, [path]);
  return url ? <img src={url} className={className} alt={alt} loading="lazy" /> : <div className={className} aria-label="no photo" />;
}

export function Err({ msg }: { msg: string | null }) {
  return msg ? <div className="alert bad" role="alert">{msg}</div> : null;
}

/** Skeleton shaped like a typical screen: title + cards. Never a blank screen or a lone spinner. */
export function Loading() {
  return <div className="skel" role="status" aria-label="Loading"><i className="t" /><i className="c" /><i className="c s" /><i className="c s" /></div>;
}

export function Empty({ icon, title, text, children }: { icon: string; title: string; text?: string; children?: ReactNode }) {
  // One sentence on what appears here + the action that creates it (children).
  return <div className="empty"><Icon name={icon} /><h3>{title}</h3>{text && <p className="muted">{text}</p>}{children}</div>;
}

/** iOS system tints are too light for white glyphs (≈2:1). Map them to deeper Adullam fills (≥3:1). */
const TILE: Record<string, string> = {
  "#007aff": "#0071e3", "#34c759": "#248a3d", "#ff9500": "#c25700", "#ff3b30": "#d70015",
  "#5856d6": "#4b49c9", "#8e8e93": "#6e6e73", "#af52de": "#8e3fb5", "#c7c7cc": "#8e8e93",
};
export const tileColor = (c: string) => TILE[c.toLowerCase()] ?? c;

export function KindTile({ color, icon, lg }: { color: string; icon: string; lg?: boolean }) {
  return <span className={`icon-tile${lg ? " lg" : ""}`} style={{ background: tileColor(color) }} aria-hidden="true"><Icon name={icon} strokeWidth={2.2} /></span>;
}

export function Sheet({ title, onClose, action, children }: { title: string; onClose: () => void; action?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="grab" />
        <div className="sheet-head"><button onClick={onClose}>Cancel</button><div className="title">{title}</div><div style={{ minWidth: 64, display: "flex", justifyContent: "flex-end" }}>{action}</div></div>
        {children}
      </div>
    </div>
  );
}

let toastFn: ((m: string) => void) | null = null;
export function toast(m: string) { toastFn?.(m); }
export function ToastHost() {
  const [m, setM] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    toastFn = (x) => { setM(x); clearTimeout(t); t = setTimeout(() => setM(null), 2200); };
    return () => { toastFn = null; clearTimeout(t); };
  }, []);
  return m ? <div className="toast" role="status"><Icon name="check" strokeWidth={3} />{m}</div> : null;
}

export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; l: string }[] }) {
  return <div className="seg" role="tablist">{options.map((o) => <button key={o.v} role="tab" aria-selected={value === o.v} className={value === o.v ? "on" : ""} onClick={() => onChange(o.v)}>{o.l}</button>)}</div>;
}

export function Chips({ value, onChange, options }: { value: string | undefined; onChange: (v: string) => void; options: string[] }) {
  return <div className="chips">{options.map((o) => <button key={o} type="button" className={`chip${value === o ? " on" : ""}`} onClick={() => onChange(o)}>{o}</button>)}</div>;
}

export function PhotoInput({ onFile, label, required }: { onFile: (f: File | null) => void; label: string; required?: boolean }) {
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <div className="field">
      <label>{label}{required ? " *" : ""}</label>
      <label className="row" style={{ cursor: "pointer", margin: 0 }}>
        {preview ? <img src={preview} className="avatar xl" alt="" /> : <div className="avatar xl" style={{ display: "grid", placeItems: "center", color: "var(--label2)" }}><Icon name="person" size={34} /></div>}
        <span className="btn sm tinted">{preview ? "Retake photo" : "Take photo"}</span>
        <input type="file" accept="image/*" required={required} style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            onFile(f);
            setPreview((old) => { if (old) URL.revokeObjectURL(old); return f ? URL.createObjectURL(f) : null; });
          }} />
      </label>
    </div>
  );
}

export function LinkCell({ to, icon, color, title, sub, value }: { to: string; icon: string; color: string; title: string; sub?: string; value?: ReactNode }) {
  return (
    <NavLink to={to} className="cell link inset">
      <KindTile color={color} icon={icon} />
      <div className="main"><div>{title}</div>{sub && <div className="sub">{sub}</div>}</div>
      {value && <span className="value">{value}</span>}
      <Icon name="chevron" className="chev" />
    </NavLink>
  );
}

export function SignOut() {
  // Imported lazily to avoid a cycle with auth.tsx.
  return <button onClick={() => import("../lib/auth").then((m) => m.signOutNow())}>Sign out</button>;
}
