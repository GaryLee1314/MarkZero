/**
 * LaMa ONNX 端侧深度学习专用后台 Web Worker
 * 将模型加载、IndexedDB 缓存读写与繁重的张量卷积推理完全剥离出 UI 主线程，
 * 避免浏览器在推理期间出现任何卡顿或假死。
 */

import * as ort from 'onnxruntime-web';

const LAMA_MODEL_URL = 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';
const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODEL_SIZE = 512;
const DB_NAME = 'markzero-model-cache';
const STORE_NAME = 'onnx-models';
const MODEL_CACHE_KEY = 'lama_fp32_v1';

export type LamaWorkerRequest =
  | {
      id: string;
      type: 'init';
      localBuffer?: ArrayBuffer;
      modelUrl?: string;
    }
  | {
      id: string;
      type: 'infer';
      imageTensorData: ArrayBuffer;
      maskTensorData: ArrayBuffer;
    };

export type LamaWorkerResponse =
  | {
      id: string;
      type: 'progress';
      stage: 'checking-cache' | 'downloading' | 'initializing' | 'ready';
      percent: number;
      loadedBytes?: number;
      totalBytes?: number;
    }
  | {
      id: string;
      type: 'init-done';
      ok: true;
      backend: 'wasm';
      threads: number;
    }
  | {
      id: string;
      type: 'infer-done';
      ok: true;
      outputBuffer: ArrayBuffer;
      backend: 'wasm';
    }
  | {
      id: string;
      type: 'error';
      ok: false;
      error: string;
    };

let cachedSession: ort.InferenceSession | null = null;
let configuredThreads = 1;

function configureOrtEnv() {
  const canMultiThread = typeof SharedArrayBuffer !== 'undefined';
  configuredThreads = canMultiThread
    ? Math.min(4, Math.max(2, self.navigator?.hardwareConcurrency || 4))
    : 1;
  ort.env.wasm.numThreads = configuredThreads;
  ort.env.wasm.simd = true;
  ort.env.wasm.wasmPaths = ORT_WASM_CDN;
}

function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readCachedModel(): Promise<ArrayBuffer | null> {
  try {
    const db = await openModelDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(MODEL_CACHE_KEY);
      req.onsuccess = () => resolve((req.result as ArrayBuffer) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeCachedModel(buffer: ArrayBuffer): Promise<void> {
  try {
    const db = await openModelDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(buffer, MODEL_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // 忽略浏览器存储配额异常
  }
}

function postProgress(
  id: string,
  stage: 'checking-cache' | 'downloading' | 'initializing' | 'ready',
  percent: number,
  loadedBytes?: number,
  totalBytes?: number,
) {
  const msg: LamaWorkerResponse = {
    id,
    type: 'progress',
    stage,
    percent,
    loadedBytes,
    totalBytes,
  };
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
}

self.addEventListener('message', async (event: MessageEvent<LamaWorkerRequest>) => {
  const payload = event.data;
  if (!payload) return;

  try {
    if (payload.type === 'init') {
      if (cachedSession && !payload.localBuffer) {
        postProgress(payload.id, 'ready', 100);
        const msg: LamaWorkerResponse = {
          id: payload.id,
          type: 'init-done',
          ok: true,
          backend: 'wasm',
          threads: configuredThreads,
        };
        (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
        return;
      }

      configureOrtEnv();
      postProgress(payload.id, 'checking-cache', 2);

      let modelBytes = payload.localBuffer ?? (await readCachedModel());

      if (!modelBytes) {
        const url = payload.modelUrl ?? LAMA_MODEL_URL;
        const response = await fetch(url);
        if (!response.ok || !response.body) {
          throw new Error(`模型下载失败 (HTTP ${response.status})`);
        }

        const total = Number(response.headers.get('content-length') || '0');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.byteLength;
          const percent = total > 0 ? Math.min(92, Math.round((loaded / total) * 90)) : 50;
          postProgress(payload.id, 'downloading', percent, loaded, total || undefined);
        }

        const merged = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        modelBytes = merged.buffer;
        await writeCachedModel(modelBytes);
      } else if (payload.localBuffer) {
        await writeCachedModel(payload.localBuffer);
      }

      postProgress(payload.id, 'initializing', 95);

      cachedSession = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
      });

      postProgress(payload.id, 'ready', 100);
      const doneMsg: LamaWorkerResponse = {
        id: payload.id,
        type: 'init-done',
        ok: true,
        backend: 'wasm',
        threads: configuredThreads,
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(doneMsg);
      return;
    }

    if (payload.type === 'infer') {
      if (!cachedSession) {
        throw new Error('LaMa 模型尚未初始化');
      }

      const imgArr = new Float32Array(payload.imageTensorData);
      const maskArr = new Float32Array(payload.maskTensorData);

      const imageTensor = new ort.Tensor('float32', imgArr, [1, 3, MODEL_SIZE, MODEL_SIZE]);
      const maskTensor = new ort.Tensor('float32', maskArr, [1, 1, MODEL_SIZE, MODEL_SIZE]);

      const inputNames = cachedSession.inputNames;
      const imgKey = inputNames.find((n) => n.toLowerCase().includes('image')) || inputNames[0];
      const maskKey = inputNames.find((n) => n.toLowerCase().includes('mask')) || inputNames[1];

      const results = await cachedSession.run({
        [imgKey]: imageTensor,
        [maskKey]: maskTensor,
      });

      const outTensor = results[cachedSession.outputNames[0]];
      const outFloat = outTensor.data as Float32Array;
      const copyBuf = new Float32Array(outFloat).buffer;

      const msg: LamaWorkerResponse = {
        id: payload.id,
        type: 'infer-done',
        ok: true,
        outputBuffer: copyBuf,
        backend: 'wasm',
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, [copyBuf]);
    }
  } catch (err) {
    const errMsg: LamaWorkerResponse = {
      id: payload.id,
      type: 'error',
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(errMsg);
  }
});
