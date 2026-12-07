/**
 * 图像处理专用 Web Worker
 * 在独立后台线程执行 Gemini 反向 Alpha 还原与 Telea 快速修补，避免阻塞主线程 60fps UI 渲染
 */

import { removeGeminiWatermark } from '../gemini/reverseAlpha';
import { inpaintFastTelea } from '../inpaint/fastTelea';

export type WorkerRequest =
  | {
      id: string;
      type: 'gemini-restore';
      width: number;
      height: number;
      data: ArrayBuffer;
      force?: boolean;
    }
  | {
      id: string;
      type: 'fast-inpaint';
      width: number;
      height: number;
      data: ArrayBuffer;
      mask: ArrayBuffer;
      radius?: number;
    };

export type WorkerResponse =
  | {
      id: string;
      ok: true;
      type: 'gemini-restore';
      data: ArrayBuffer;
      width: number;
      height: number;
      detected: boolean;
      confidence: number;
      passCount: number;
      durationMs: number;
    }
  | {
      id: string;
      ok: true;
      type: 'fast-inpaint';
      data: ArrayBuffer;
      width: number;
      height: number;
      processedPixels: number;
      durationMs: number;
    }
  | {
      id: string;
      ok: false;
      error: string;
    };

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const payload = event.data;
  if (!payload) return;

  try {
    if (payload.type === 'gemini-restore') {
      const imageData = new ImageData(
        new Uint8ClampedArray(payload.data),
        payload.width,
        payload.height,
      );
      const res = removeGeminiWatermark(imageData, { force: payload.force });
      const outBuf = res.imageData.data.buffer.slice(0);
      const msg: WorkerResponse = {
        id: payload.id,
        ok: true,
        type: 'gemini-restore',
        data: outBuf,
        width: res.imageData.width,
        height: res.imageData.height,
        detected: res.detected,
        confidence: res.confidence,
        passCount: res.passCount,
        durationMs: res.durationMs,
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, [outBuf]);
      return;
    }

    if (payload.type === 'fast-inpaint') {
      const imageData = new ImageData(
        new Uint8ClampedArray(payload.data),
        payload.width,
        payload.height,
      );
      const mask = new Uint8ClampedArray(payload.mask);
      const res = inpaintFastTelea(imageData, mask, payload.radius ?? 4);
      const outBuf = res.imageData.data.buffer.slice(0);
      const msg: WorkerResponse = {
        id: payload.id,
        ok: true,
        type: 'fast-inpaint',
        data: outBuf,
        width: res.imageData.width,
        height: res.imageData.height,
        processedPixels: res.processedPixels,
        durationMs: res.durationMs,
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, [outBuf]);
    }
  } catch (err) {
    const msg: WorkerResponse = {
      id: payload.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
  }
});
