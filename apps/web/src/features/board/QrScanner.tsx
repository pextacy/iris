/**
 * "Scan QR" on the board: Chrome's BarcodeDetector over a getUserMedia camera stream, fully on device.
 * Hidden when either API is missing. The scanned text only prefills the add field; the user confirms.
 * Camera frames never leave the browser; the stream stops as soon as a code is read or the user cancels.
 */
import { useEffect, useRef, useState } from "react";
import { readScannedText } from "@iris/core";
import { Button, Row } from "../../ui/index.ts";
import type { BoardT } from "./BoardList.tsx";

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

function detectorCtor(): BarcodeDetectorCtor | null {
  const C = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof C === "function" ? C : null;
}

/** True when BarcodeDetector and getUserMedia both exist (Chrome on Android / ChromeOS / macOS). */
export function isQrScanSupported(): boolean {
  return (
    detectorCtor() !== null &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

const SCAN_INTERVAL_MS = 250;

export function QrScanner({ t, onResult }: { t: BoardT; onResult: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<"denied" | "failed" | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const supported = isQrScanSupported();

  const stop = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
  };

  useEffect(() => stop, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const Ctor = detectorCtor();
    if (!Ctor) return;
    let detector: BarcodeDetectorLike;
    try {
      detector = new Ctor({ formats: ["qr_code"] });
    } catch {
      setError("failed");
      setOpen(false);
      return;
    }
    const tick = async () => {
      const video = videoRef.current;
      if (!alive || !video) return;
      try {
        const codes = await detector.detect(video);
        const raw = codes.find((c) => typeof c.rawValue === "string" && c.rawValue.trim())?.rawValue;
        const text = raw ? readScannedText(raw) : null;
        if (alive && text) {
          stop();
          setOpen(false);
          onResult(text);
          return;
        }
      } catch {
        // Frame not ready yet: try again on the next tick.
      }
      if (alive) timerRef.current = window.setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((stream) => {
        if (!alive) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          try {
            void Promise.resolve(video.play()).catch(() => {});
          } catch {
            /* jsdom / autoplay restrictions: detection still runs on the element */
          }
        }
        void tick();
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const name = (err as { name?: string } | null)?.name;
        setError(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "failed");
        setOpen(false);
      });
    return () => {
      alive = false;
      stop();
    };
  }, [open]);

  if (!supported) return null;

  return (
    <div className="stack" style={{ gap: 8 }}>
      {open ? (
        <>
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label={t("scanVideo")}
            style={{ width: "100%", maxWidth: 360, borderRadius: 8, background: "#000" }}
          />
          <p className="small muted" role="status" style={{ margin: 0 }}>
            {t("scanHint")}
          </p>
          <Row>
            <Button
              onClick={() => {
                stop();
                setOpen(false);
              }}
            >
              {t("scanCancel")}
            </Button>
          </Row>
        </>
      ) : (
        <Row>
          <Button
            onClick={() => {
              setError(null);
              setOpen(true);
            }}
          >
            {t("scanQr")}
          </Button>
        </Row>
      )}
      {error ? (
        <p className="small" role="alert" style={{ margin: 0, color: "var(--danger)" }}>
          {error === "denied" ? t("scanDenied") : t("scanFailed")}
        </p>
      ) : null}
    </div>
  );
}
