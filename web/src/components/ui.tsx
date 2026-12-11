import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { signedUrl } from "../lib/photos";
import { useAuth } from "../lib/auth";

export function Top({ title, right }: { title: string; right?: ReactNode }) {
  return <header className="top"><h1>{title}</h1>{right}</header>;
}

export function Tabs({ items }: { items: { to: string; label: string; end?: boolean }[] }) {
  return (
    <nav className="tabs">
      {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end}>{i.label}</NavLink>)}
    </nav>
  );
}

export function Photo({ path, className = "avatar", alt = "" }: { path: string | null | undefined; className?: string; alt?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let on = true; signedUrl(path).then((u) => on && setUrl(u)); return () => { on = false; }; }, [path]);
  return url ? <img src={url} className={className} alt={alt} /> : <div className={className} aria-label="no photo" />;
}

export function Err({ msg }: { msg: string | null }) {
  return msg ? <div className="alert bad" role="alert">{msg}</div> : null;
}

export function Loading() { return <p className="muted center" style={{ padding: 40 }}>Loading…</p>; }

export function SignOut() {
  const { signOut } = useAuth();
  return <button onClick={signOut}>Sign out</button>;
}

export function PhotoInput({ onFile, label, required }: { onFile: (f: File | null) => void; label: string; required?: boolean }) {
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <div>
      <label>{label}{required ? " *" : ""}</label>
      <div className="row">
        {preview ? <img src={preview} className="avatar lg" alt="" /> : <div className="avatar lg" />}
        <input type="file" accept="image/*" capture="user" required={required}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            onFile(f);
            setPreview((old) => { if (old) URL.revokeObjectURL(old); return f ? URL.createObjectURL(f) : null; });
          }} />
      </div>
    </div>
  );
}
