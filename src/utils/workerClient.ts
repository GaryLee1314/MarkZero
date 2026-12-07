/**
 * Web Worker 客户端封装，通过 Transferable ArrayBuffer 零拷贝调用后台图像运算
 */

import type { WorkerRequest, WorkerResponse } from '../core/workers/imageProcessor.worker';

let workerInstance: Worker | null = null;
let taskSeq = 0;

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(
      new URL('../core/workers/imageProcessor.worker.ts', import.meta.url),
      { type: 'module' },
    );
  }
  return workerInstance;
}

function runWorkerTask<T extends WorkerResponse>(
  request: WorkerRequest,
  transfers: Transferable[],
): Promise<Extract<T, { ok: true }>> {
  const worker = getWorker();
  return new Promise((resolve, reject) => {
    const handleMessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      if (!data || data.id !== request.id) return;
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      if (data.ok) {
        resolve(data as Extract<T, { ok: true }>);
      } else {
        reject(new Error(data.error));
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Worker 执行异常'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage(request, transfers);
  });
}

/** 在后台 Worker 执行 Gemini 反向 Alpha 还原 */
export async function runGeminiRestoreInWorker(
  imageData: ImageData,
  force = false,
): Promise<{
  imageData: ImageData;
  detected: boolean;
  confidence: number;
  passCount: number;
  durationMs: number;
}> {
  const id = `gemini-${++taskSeq}`;
  const buffer = imageData.data.buffer.slice(0) as ArrayBuffer;
  const res = await runWorkerTask<Extract<WorkerResponse, { type: 'gemini-restore' }>>(
    {
      id,
      type: 'gemini-restore',
      width: imageData.width,
      height: imageData.height,
      data: buffer,
      force,
    },
    [buffer],
  );

  return {
    imageData: new ImageData(new Uint8ClampedArray(res.data), res.width, res.height),
    detected: res.detected,
    confidence: res.confidence,
    passCount: res.passCount,
    durationMs: res.durationMs,
  };
}

/** 在后台 Worker 执行 Telea 快速局部图像修补 */
export async function runFastInpaintInWorker(
  imageData: ImageData,
  maskAlpha: Uint8ClampedArray,
  radius = 5,
): Promise<{
  imageData: ImageData;
  processedPixels: number;
  durationMs: number;
}> {
  const id = `inpaint-${++taskSeq}`;
  const imgBuf = imageData.data.buffer.slice(0) as ArrayBuffer;
  const maskBuf = maskAlpha.buffer.slice(0) as ArrayBuffer;
  const res = await runWorkerTask<Extract<WorkerResponse, { type: 'fast-inpaint' }>>(
    {
      id,
      type: 'fast-inpaint',
      width: imageData.width,
      height: imageData.height,
      data: imgBuf,
      mask: maskBuf,
      radius,
    },
    [imgBuf, maskBuf],
  );

  return {
    imageData: new ImageData(new Uint8ClampedArray(res.data), res.width, res.height),
    processedPixels: res.processedPixels,
    durationMs: res.durationMs,
  };
}
