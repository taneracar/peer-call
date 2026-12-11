import { useEffect, useRef } from "react";

interface Props {
  stream: MediaStream | null;
  label: string;
  muted?: boolean;
  mirrored?: boolean;
  camOff?: boolean;
  micOff?: boolean;
  testId: string;
  className?: string;
}

export function VideoTile({ stream, label, muted, mirrored, camOff, micOff, testId, className = "" }: Props) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) el.play().catch(() => {});
  }, [stream]);

  return (
    <figure className={`relative overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10 ${className}`}>
      <video
        ref={ref}
        data-testid={testId}
        autoPlay
        playsInline
        muted={muted}
        className={`h-full w-full object-cover ${mirrored ? "-scale-x-100" : ""} ${camOff || !stream ? "invisible" : ""}`}
      />
      {(camOff || !stream) && (
        <div className="absolute inset-0 grid place-items-center text-sm text-zinc-400" data-testid={`${testId}-off`}>
          {stream ? "Camera off" : "No video"}
        </div>
      )}
      <figcaption className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-xs text-white">
        {label}
        {micOff && (
          <span className="rounded bg-red-600 px-1 text-[10px] font-semibold uppercase" data-testid={`${testId}-muted`}>
            muted
          </span>
        )}
      </figcaption>
    </figure>
  );
}
