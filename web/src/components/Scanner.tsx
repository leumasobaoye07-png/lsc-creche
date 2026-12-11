import { useEffect, useRef, useState } from "react";
import QrScanner from "qr-scanner";

export default function Scanner({ onResult }: { onResult: (text: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const cb = useRef(onResult);
  cb.current = onResult;
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const v = ref.current!;
    const s = new QrScanner(v, (r) => cb.current(r.data), {
      preferredCamera: "environment", highlightScanRegion: true, maxScansPerSecond: 8, returnDetailedScanResult: true,
    });
    s.start().catch((e) => setErr(String(e?.message ?? e)));
    return () => { s.stop(); s.destroy(); };
  }, []);

  return (
    <div>
      <video ref={ref} className="scan" muted playsInline />
      {err && <div className="alert bad">Camera unavailable: {err}. Allow camera access, or type the 6-digit code instead.</div>}
    </div>
  );
}
