import { useEffect, useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';

interface CompareSliderProps {
  before: ImageData;
  after: ImageData;
  beforeLabel: string;
  afterLabel: string;
}

/** 将 ImageData 转为临时 DataURL 以供对比渲染 */
function imageDataToUrl(img: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * 处理前后左右拖动对比滑块
 */
export function CompareSlider({ before, after, beforeLabel, afterLabel }: CompareSliderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [splitPercent, setSplitPercent] = useState(50);
  const draggingRef = useRef(false);

  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');

  useEffect(() => {
    setBeforeUrl(imageDataToUrl(before));
  }, [before]);

  useEffect(() => {
    setAfterUrl(imageDataToUrl(after));
  }, [after]);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(0, Math.min(100, pct)));
  };

  return (
    <div className="checkerboard-bg flex min-h-[380px] w-full items-center justify-center overflow-hidden rounded-xl border border-[#3B2B42] p-3">
      <div
        ref={containerRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) updateFromClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        className="relative inline-block max-h-[62vh] max-w-full cursor-col-resize select-none overflow-hidden rounded-lg shadow-lg"
      >
        {beforeUrl && (
          <img
            src={beforeUrl}
            alt={beforeLabel}
            draggable={false}
            className="block max-h-[62vh] max-w-full object-contain"
          />
        )}

        {afterUrl && (
          <div
            className="absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
          >
            <img
              src={afterUrl}
              alt={afterLabel}
              draggable={false}
              className="block h-full w-full object-contain"
            />
          </div>
        )}

        {/* 分割线与手柄 */}
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#E5A93C] shadow-[0_0_8px_rgba(229,169,60,0.8)]"
          style={{ left: `${splitPercent}%` }}
        >
          <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#E5A93C] bg-[#18111B] text-[#E5A93C] shadow-lg">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>

        <span className="pointer-events-none absolute top-3 left-3 rounded border border-[#3B2B42] bg-[#18111B]/85 px-2 py-0.5 font-mono text-[11px] text-[#F4EFE6]">
          {afterLabel}
        </span>
        <span className="pointer-events-none absolute top-3 right-3 rounded border border-[#3B2B42] bg-[#18111B]/85 px-2 py-0.5 font-mono text-[11px] text-[#CFC4D6]">
          {beforeLabel}
        </span>
      </div>
    </div>
  );
}
