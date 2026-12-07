/**
 * 浏览器端侧深度学习图像修补引擎客户端（基于独立后台 lama.worker.ts + LaMa ONNX）
 *
 * 工程亮点：
 * 1. 所有模型加载与卷积推理全部在后台 Web Worker 中执行，主线程 0 阻塞、动画 60fps；
 * 2. 配合 COOP/COEP 响应头开启 SharedArrayBuffer 多线程 SIMD 加速；
 * 3. 采用 Smart ROI Crop（围绕 Mask 智能裁剪并缩放到 512x512），避免 4K 原图整图压缩失真。
 */

import type { LamaWorkerRequest, LamaWorkerResponse } from '../workers/lama.worker';
import { computeMaskBoundingBox } from './fastTelea';

export const LAMA_MODEL_URL =
  'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';

const MODEL_SIZE = 512;
const DB_NAME = 'markzero-model-cache';
const STORE_NAME = 'onnx-models';
const MODEL_CACHE_KEY = 'lama_fp32_v1';

export type LamaBackend = 'webgpu' | 'wasm';

export interface LamaLoadProgress {
  stage: 'checking-cache' | 'downloading' | 'initializing' | 'ready';
  percent: number;
  loadedBytes?: number;
  totalBytes?: number;
}

let lamaWorker: Worker | null = null;
let lamaReadyState = false;
let activeBackend: LamaBackend | null = null;
let taskSeq = 0;

function getLamaWorker(): Worker {
  if (!lamaWorker) {
    lamaWorker = new Worker(new URL('../workers/lama.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return lamaWorker;
}

/** 轻量检测本地 IndexedDB 是否已缓存 LaMa 模型（无需加载 ONNX Runtime） */
export async function hasCachedLamaModel(): Promise<boolean> {
  if (lamaReadyState) return true;
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const val = await new Promise<ArrayBuffer | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(MODEL_CACHE_KEY);
      req.onsuccess = () => resolve((req.result as ArrayBuffer) || null);
      req.onerror = () => resolve(null);
    });
    return Boolean(val && val.byteLength > 1024 * 1024);
  } catch {
    return false;
  }
}

export function getActiveLamaBackend(): LamaBackend | null {
  return lamaReadyState ? activeBackend : null;
}

function callLamaWorker<T extends LamaWorkerResponse>(
  req: LamaWorkerRequest,
  transfers: Transferable[],
  onProgress?: (p: LamaLoadProgress) => void,
): Promise<T> {
  const worker = getLamaWorker();
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<LamaWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== req.id) return;

      if (msg.type === 'progress') {
        onProgress?.({
          stage: msg.stage,
          percent: msg.percent,
          loadedBytes: msg.loadedBytes,
          totalBytes: msg.totalBytes,
        });
        return;
      }

      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);

      if (msg.type === 'error') {
        reject(new Error(msg.error));
      } else {
        resolve(msg as T);
      }
    };

    const onError = (err: ErrorEvent) => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      reject(new Error(err.message || 'LaMa Worker 执行异常'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(req, transfers);
  });
}

/** 在后台 Worker 初始化 LaMa 模型会话 */
export async function ensureLamaSession(
  options: {
    localBuffer?: ArrayBuffer;
    modelUrl?: string;
    onProgress?: (p: LamaLoadProgress) => void;
  } = {},
): Promise<LamaBackend> {
  const id = `lama-init-${++taskSeq}`;
  const transfers: Transferable[] = options.localBuffer ? [options.localBuffer] : [];
  const res = await callLamaWorker<Extract<LamaWorkerResponse, { type: 'init-done' }>>(
    {
      id,
      type: 'init',
      localBuffer: options.localBuffer,
      modelUrl: options.modelUrl,
    },
    transfers,
    options.onProgress,
  );
  lamaReadyState = true;
  activeBackend = res.backend;
  return res.backend;
}

/**
 * 使用后台 Worker 中的 LaMa ONNX 模型执行非阻塞图像修补
 */
export async function inpaintWithLamaOnnx(
  source: ImageData,
  maskAlpha: Uint8ClampedArray,
): Promise<{ imageData: ImageData; durationMs: number; backend: LamaBackend }> {
  if (!lamaReadyState) {
    throw new Error('LaMa 模型尚未加载，请先初始化端侧模型');
  }

  const start = performance.now();
  const output = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);

  const bbox = computeMaskBoundingBox(maskAlpha, source.width, source.height, 48);
  if (!bbox) {
    return { imageData: output, durationMs: 0, backend: activeBackend ?? 'wasm' };
  }

  const maxSide = Math.max(
    bbox.width,
    bbox.height,
    Math.min(MODEL_SIZE, Math.max(source.width, source.height)),
  );
  const cropSide = Math.min(Math.max(source.width, source.height), Math.max(256, maxSide));
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;

  const cropX = Math.max(0, Math.min(source.width - cropSide, Math.round(cx - cropSide / 2)));
  const cropY = Math.max(0, Math.min(source.height - cropSide, Math.round(cy - cropSide / 2)));
  const cropW = Math.min(cropSide, source.width - cropX);
  const cropH = Math.min(cropSide, source.height - cropY);

  // 主线程仅做极轻量的 ROI 裁剪缩放
  const imgCanvas = document.createElement('canvas');
  imgCanvas.width = source.width;
  imgCanvas.height = source.height;
  imgCanvas.getContext('2d')!.putImageData(source, 0, 0);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = source.width;
  maskCanvas.height = source.height;
  const maskCtx = maskCanvas.getContext('2d')!;
  const maskImgData = maskCtx.createImageData(source.width, source.height);
  for (let i = 0; i < maskAlpha.length; i++) {
    const v = maskAlpha[i] > 10 ? 255 : 0;
    const p = i * 4;
    maskImgData.data[p] = v;
    maskImgData.data[p + 1] = v;
    maskImgData.data[p + 2] = v;
    maskImgData.data[p + 3] = 255;
  }
  maskCtx.putImageData(maskImgData, 0, 0);

  const workImgCanvas = document.createElement('canvas');
  workImgCanvas.width = MODEL_SIZE;
  workImgCanvas.height = MODEL_SIZE;
  workImgCanvas.getContext('2d')!.drawImage(imgCanvas, cropX, cropY, cropW, cropH, 0, 0, MODEL_SIZE, MODEL_SIZE);
  const scaledImg = workImgCanvas.getContext('2d')!.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;

  const workMaskCanvas = document.createElement('canvas');
  workMaskCanvas.width = MODEL_SIZE;
  workMaskCanvas.height = MODEL_SIZE;
  const workMaskCtx = workMaskCanvas.getContext('2d')!;
  workMaskCtx.imageSmoothingEnabled = false;
  workMaskCtx.drawImage(maskCanvas, cropX, cropY, cropW, cropH, 0, 0, MODEL_SIZE, MODEL_SIZE);
  const scaledMask = workMaskCtx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;

  const area = MODEL_SIZE * MODEL_SIZE;
  const imgTensorData = new Float32Array(3 * area);
  const maskTensorData = new Float32Array(area);

  for (let i = 0; i < area; i++) {
    const p4 = i * 4;
    imgTensorData[i] = scaledImg[p4] / 255;
    imgTensorData[area + i] = scaledImg[p4 + 1] / 255;
    imgTensorData[2 * area + i] = scaledImg[p4 + 2] / 255;
    maskTensorData[i] = scaledMask[p4] > 127 ? 1.0 : 0.0;
  }

  // 通过 Transferable 零拷贝转交独立后台 Worker 执行推理
  const id = `lama-infer-${++taskSeq}`;
  const imgBuf = imgTensorData.buffer;
  const maskBuf = maskTensorData.buffer;

  const inferRes = await callLamaWorker<Extract<LamaWorkerResponse, { type: 'infer-done' }>>(
    {
      id,
      type: 'infer',
      imageTensorData: imgBuf,
      maskTensorData: maskBuf,
    },
    [imgBuf, maskBuf],
  );

  const outData = new Float32Array(inferRes.outputBuffer);

  let maxVal = 0;
  for (let i = 0; i < Math.min(2000, outData.length); i++) {
    if (outData[i] > maxVal) maxVal = outData[i];
  }
  const scaleBack = maxVal <= 1.5 ? 255 : 1;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = MODEL_SIZE;
  outCanvas.height = MODEL_SIZE;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(MODEL_SIZE, MODEL_SIZE);

  for (let i = 0; i < area; i++) {
    const p4 = i * 4;
    outImg.data[p4] = Math.max(0, Math.min(255, Math.round(outData[i] * scaleBack)));
    outImg.data[p4 + 1] = Math.max(0, Math.min(255, Math.round(outData[area + i] * scaleBack)));
    outImg.data[p4 + 2] = Math.max(0, Math.min(255, Math.round(outData[2 * area + i] * scaleBack)));
    outImg.data[p4 + 3] = 255;
  }
  outCtx.putImageData(outImg, 0, 0);

  const restoreCanvas = document.createElement('canvas');
  restoreCanvas.width = cropW;
  restoreCanvas.height = cropH;
  const restoreCtx = restoreCanvas.getContext('2d')!;
  restoreCtx.drawImage(outCanvas, 0, 0, MODEL_SIZE, MODEL_SIZE, 0, 0, cropW, cropH);
  const restoredCrop = restoreCtx.getImageData(0, 0, cropW, cropH).data;

  for (let ly = 0; ly < cropH; ly++) {
    const gy = cropY + ly;
    for (let lx = 0; lx < cropW; lx++) {
      const gx = cropX + lx;
      const gi = gy * source.width + gx;
      const alpha = maskAlpha[gi];
      if (alpha <= 10) continue;

      const blend = Math.min(1, alpha / 255);
      const cp4 = (ly * cropW + lx) * 4;
      const gp4 = gi * 4;

      output.data[gp4] = Math.round(source.data[gp4] * (1 - blend) + restoredCrop[cp4] * blend);
      output.data[gp4 + 1] = Math.round(
        source.data[gp4 + 1] * (1 - blend) + restoredCrop[cp4 + 1] * blend,
      );
      output.data[gp4 + 2] = Math.round(
        source.data[gp4 + 2] * (1 - blend) + restoredCrop[cp4 + 2] * blend,
      );
    }
  }

  return {
    imageData: output,
    durationMs: Math.round(performance.now() - start),
    backend: inferRes.backend,
  };
}
