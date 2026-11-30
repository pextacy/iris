/**
 * Offline QR rendering: the bundled encoder in @iris/core (no network, no dependency) drawn as inline SVG.
 * Always dark modules on white with a 4-module quiet zone, whatever the theme, so phone cameras can read it.
 */
import { useMemo } from "react";
import { encodeQr, qrSvgPath } from "@iris/core";

export function QrSvg({ text, label, size = 240 }: { text: string; label: string; size?: number }) {
  const qr = useMemo(() => encodeQr(text), [text]);
  if (!qr) return null;
  const quiet = 4;
  const n = qr.size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="qr-svg"
      data-version={qr.version}
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      style={{ background: "#fff", borderRadius: 8, maxWidth: "100%", height: "auto" }}
    >
      <rect width={n} height={n} fill="#fff" />
      <path d={qrSvgPath(qr, quiet)} fill="#000" />
    </svg>
  );
}
