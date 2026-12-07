import { useCallback, useEffect, useRef, useState } from 'react';

export type DrawTool = 'brush' | 'rect';

interface MaskCanvasEditorProps {
  imageData: ImageData;
  tool: DrawTool;
  brushSize: number;
  maskSignal: number;
  undoSignal: number;
  onMaskChange: (hasMask: boolean, getMaskAlpha: () => Uint8ClampedArray) => void;
}

/**
 * 双图层 Canvas 交互掩膜编辑器
 * 底层展示实时图像，顶层支持高精度画笔涂抹与矩形框选，并维护撤销栈与鼠标跟随笔刷环
 */
export function MaskCanvasEditor({
  imageData,
  tool,
  brushSize,
  maskSignal,
  undoSignal,
  onMaskChange,
}: MaskCanvasEditorProps) {
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const rectStartRef = useRef<{ x: number; y: number } | null>(null);
  const rectSnapshotRef = useRef<ImageData | null>(null);
  const onMaskChangeRef = useRef(onMaskChange);
  onMaskChangeRef.current = onMaskChange;

  const [cursorPos, setCursorPos] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  /** 从顶层 Mask Canvas 提取单通道掩膜数组 */
  const extractMaskAlpha = useCallback((): Uint8ClampedArray => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return new Uint8ClampedArray(imageData.width * imageData.height);
    const ctx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
    const raw = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
    const out = new Uint8ClampedArray(maskCanvas.width * maskCanvas.height);
    for (let i = 0; i < out.length; i++) {
      out[i] = raw[i * 4 + 3];
    }
    return out;
  }, [imageData.width, imageData.height]);

  /** 检测当前是否存在非空掩膜（通过 ref 稳定回调，避免触发父级重渲染循环） */
  const notifyMaskChange = useCallback(() => {
    const alpha = extractMaskAlpha();
    let hasMask = false;
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] > 10) {
        hasMask = true;
        break;
      }
    }
    onMaskChangeRef.current(hasMask, extractMaskAlpha);
  }, [extractMaskAlpha]);

  // 绘制底层图像并重置掩膜尺寸
  useEffect(() => {
    const base = baseCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!base || !mask) return;

    base.width = imageData.width;
    base.height = imageData.height;
    const bCtx = base.getContext('2d')!;
    bCtx.putImageData(imageData, 0, 0);

    if (mask.width !== imageData.width || mask.height !== imageData.height) {
      mask.width = imageData.width;
      mask.height = imageData.height;
      historyRef.current = [];
      notifyMaskChange();
    }
  }, [imageData, notifyMaskChange]);

  // 响应外部清空指令（仅在 maskSignal 真实递增时触发）
  useEffect(() => {
    if (maskSignal === 0) return;
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d')!;
    ctx.clearRect(0, 0, mask.width, mask.height);
    historyRef.current = [];
    notifyMaskChange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskSignal]);

  // 响应外部撤销指令（仅在 undoSignal 真实递增时触发）
  useEffect(() => {
    if (undoSignal === 0) return;
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const prev = historyRef.current.pop();
    const ctx = mask.getContext('2d')!;
    if (prev) {
      ctx.putImageData(prev, 0, 0);
    } else {
      ctx.clearRect(0, 0, mask.width, mask.height);
    }
    notifyMaskChange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoSignal]);

  /** 将屏幕指针坐标精准映射为原图像素坐标 */
  const toCanvasCoords = (clientX: number, clientY: number) => {
    const mask = maskCanvasRef.current!;
    const rect = mask.getBoundingClientRect();
    const scaleX = mask.width / rect.width;
    const scaleY = mask.height / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
      displayX: clientX - rect.left,
      displayY: clientY - rect.top,
      displayBrush: brushSize / scaleX,
    };
  };

  const pushHistory = () => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d', { willReadFrequently: true })!;
    historyRef.current.push(ctx.getImageData(0, 0, mask.width, mask.height));
    if (historyRef.current.length > 20) {
      historyRef.current.shift();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const mask = maskCanvasRef.current;
    if (!mask) return;
    mask.setPointerCapture(e.pointerId);
    pushHistory();

    const pt = toCanvasCoords(e.clientX, e.clientY);
    drawingRef.current = true;
    const ctx = mask.getContext('2d', { willReadFrequently: true })!;

    if (tool === 'brush') {
      lastPointRef.current = { x: pt.x, y: pt.y };
      ctx.fillStyle = '#E55381';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      rectStartRef.current = { x: pt.x, y: pt.y };
      rectSnapshotRef.current = ctx.getImageData(0, 0, mask.width, mask.height);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    setCursorPos({ x: pt.displayX, y: pt.displayY, visible: true });

    if (!drawingRef.current) return;
    const ctx = mask.getContext('2d')!;

    if (tool === 'brush' && lastPointRef.current) {
      ctx.strokeStyle = '#E55381';
      ctx.lineWidth = brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      lastPointRef.current = { x: pt.x, y: pt.y };
    } else if (tool === 'rect' && rectStartRef.current && rectSnapshotRef.current) {
      ctx.putImageData(rectSnapshotRef.current, 0, 0);
      const sx = Math.min(rectStartRef.current.x, pt.x);
      const sy = Math.min(rectStartRef.current.y, pt.y);
      const sw = Math.abs(pt.x - rectStartRef.current.x);
      const sh = Math.abs(pt.y - rectStartRef.current.y);
      ctx.fillStyle = '#E55381';
      ctx.fillRect(sx, sy, sw, sh);
    }
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    rectStartRef.current = null;
    rectSnapshotRef.current = null;
    notifyMaskChange();
  };

  const displayScale = (() => {
    const mask = maskCanvasRef.current;
    if (!mask) return 1;
    const rect = mask.getBoundingClientRect();
    return rect.width > 0 ? rect.width / mask.width : 1;
  })();

  const cursorDiameter = Math.max(6, brushSize * displayScale);

  return (
    <div className="checkerboard-bg relative flex min-h-[380px] w-full items-center justify-center overflow-hidden rounded-xl border border-[#3B2B42] p-3">
      <div className="relative inline-block max-h-[64vh] max-w-full select-none">
        <canvas
          ref={baseCanvasRef}
          className="block max-h-[62vh] max-w-full rounded-lg object-contain shadow-lg"
        />
        <canvas
          ref={maskCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => setCursorPos((prev) => ({ ...prev, visible: false }))}
          className="absolute inset-0 h-full w-full touch-none rounded-lg opacity-60"
          style={{ cursor: tool === 'brush' ? 'none' : 'crosshair' }}
        />

        {tool === 'brush' && cursorPos.visible && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#E5A93C] bg-[#E55381]/25 shadow-[0_0_0_1px_rgba(24,17,27,0.8)]"
            style={{
              left: `${cursorPos.x}px`,
              top: `${cursorPos.y}px`,
              width: `${cursorDiameter}px`,
              height: `${cursorDiameter}px`,
            }}
          />
        )}
      </div>
    </div>
  );
}
