import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Brush,
  Check,
  Copy,
  Cpu,
  Download,
  Eraser,
  FolderArchive,
  ImagePlus,
  Loader2,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  ensureLamaSession,
  getActiveLamaBackend,
  hasCachedLamaModel,
  inpaintWithLamaOnnx,
  type LamaLoadProgress,
} from '../core/inpaint/lamaOnnx';
import {
  inspectImageMetadata,
  stripImageMetadata,
  type InspectMetaResult,
} from '../core/privacy/imageMeta';
import { DICTIONARY, type Lang } from '../i18n';
import { generateComplexWatermarkSample, loadGeminiSampleFile } from '../utils/sampleGenerator';
import { runFastInpaintInWorker, runGeminiRestoreInWorker } from '../utils/workerClient';
import { CompareSlider } from './CompareSlider';
import { MaskCanvasEditor, type DrawTool } from './MaskCanvasEditor';
import { MetadataInspector } from './MetadataInspector';

type StudioTab = 'brush' | 'gemini' | 'privacy';
type InpaintEngineMode = 'fast' | 'lama';

interface StudioWorkspaceProps {
  lang: Lang;
}

interface BatchItem {
  id: string;
  file: File;
  status: 'pending' | 'processing' | 'done' | 'error';
  blob?: Blob;
  note?: string;
}

/** 将 File 解码为标准 ImageData 与原始字节数组 */
async function decodeImageFile(file: File): Promise<{
  imageData: ImageData;
  rawBytes: Uint8Array;
}> {
  const buf = await file.arrayBuffer();
  const rawBytes = new Uint8Array(buf);
  const blob = new Blob([buf], { type: file.type || 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return {
    imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
    rawBytes,
  };
}

/** 将 ImageData 编码为 PNG Blob */
function encodeImageDataToPng(imageData: ImageData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  canvas.getContext('2d')!.putImageData(imageData, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 核心图像去水印与隐私清洗工作台
 */
export function StudioWorkspace({ lang }: StudioWorkspaceProps) {
  const t = DICTIONARY[lang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onnxInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('brush');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [originalImage, setOriginalImage] = useState<ImageData | null>(null);
  const [workingImage, setWorkingImage] = useState<ImageData | null>(null);
  const [resultImage, setResultImage] = useState<ImageData | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'compare'>('edit');

  // 画笔编辑器状态
  const [drawTool, setDrawTool] = useState<DrawTool>('brush');
  const [brushSize, setBrushSize] = useState(28);
  const [hasMask, setHasMask] = useState(false);
  const getMaskAlphaRef = useRef<() => Uint8ClampedArray>(() => new Uint8ClampedArray(0));
  const [clearMaskSignal, setClearMaskSignal] = useState(0);
  const [undoSignal, setUndoSignal] = useState(0);

  // 引擎与状态
  const [inpaintEngine, setInpaintEngine] = useState<InpaintEngineMode>('fast');
  const [lamaCached, setLamaCached] = useState(false);
  const [lamaReady, setLamaReady] = useState(false);
  const [lamaBackend, setLamaBackend] = useState<'webgpu' | 'wasm' | null>(null);
  const [lamaProgress, setLamaProgress] = useState<LamaLoadProgress | null>(null);

  const [forceGemini, setForceGemini] = useState(false);
  const [stripOnExport, setStripOnExport] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string>('');
  const [lastEngineBadge, setLastEngineBadge] = useState<string>('');
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [canvasDragOver, setCanvasDragOver] = useState(false);

  // 元数据检测报告
  const [metaReport, setMetaReport] = useState<InspectMetaResult | null>(null);
  const [cleanedMetaSize, setCleanedMetaSize] = useState<number | null>(null);

  // 批量队列状态
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);

  // 启动时检查浏览器是否已缓存 LaMa 模型
  useEffect(() => {
    hasCachedLamaModel().then(setLamaCached);
    const active = getActiveLamaBackend();
    if (active) {
      setLamaReady(true);
      setLamaBackend(active);
    }
  }, []);

  /** 加载单张图片到工作区 */
  const loadSingleFile = useCallback(
    async (file: File) => {
      setBusy(true);
      try {
        const { imageData, rawBytes: bytes } = await decodeImageFile(file);
        const meta = inspectImageMetadata(bytes);

        setSourceFile(file);
        setRawBytes(bytes);
        setOriginalImage(imageData);
        setWorkingImage(imageData);
        setResultImage(null);
        setViewMode('edit');
        setMetaReport(meta);
        setCleanedMetaSize(null);
        setClearMaskSignal((s) => s + 1);
        setBatchItems([]);
        setLastEngineBadge('');
        setLastDurationMs(null);
        setStatusText(t.statusIdle);
      } catch (err) {
        setStatusText(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [t.statusIdle],
  );

  /** 处理多图批量队列（Gemini 无损还原 + 元数据剥离） */
  const handleBatchFiles = useCallback(async (files: File[]) => {
    const items: BatchItem[] = files.map((f, idx) => ({
      id: `${Date.now()}-${idx}`,
      file: f,
      status: 'pending',
    }));
    setBatchItems(items);
    setSourceFile(null);
    setOriginalImage(null);
    setWorkingImage(null);
    setResultImage(null);
    setBatchRunning(true);

    for (let i = 0; i < items.length; i++) {
      setBatchItems((prev) =>
        prev.map((it, idx) => (idx === i ? { ...it, status: 'processing' } : it)),
      );
      try {
        const { imageData, rawBytes: bytes } = await decodeImageFile(items[i].file);
        const res = await runGeminiRestoreInWorker(imageData, false);
        let blob: Blob;
        let note: string;

        if (res.detected) {
          blob = await encodeImageDataToPng(res.imageData);
          note = `Gemini restored (${res.durationMs}ms)`;
        } else {
          const stripped = stripImageMetadata(bytes);
          blob = new Blob([stripped.cleanedBytes as BlobPart], {
            type: items[i].file.type || 'image/png',
          });
          note =
            stripped.removedCount > 0
              ? `Metadata stripped (-${stripped.removedBytes}B)`
              : 'Clean (kept original)';
        }

        setBatchItems((prev) =>
          prev.map((it, idx) => (idx === i ? { ...it, status: 'done', blob, note } : it)),
        );
      } catch (err) {
        setBatchItems((prev) =>
          prev.map((it, idx) =>
            idx === i
              ? { ...it, status: 'error', note: err instanceof Error ? err.message : String(err) }
              : it,
          ),
        );
      }
    }
    setBatchRunning(false);
  }, []);

  const handleFilesSelected = useCallback(
    (fileList: FileList | File[]) => {
      const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (imgs.length === 0) return;
      if (imgs.length === 1) {
        void loadSingleFile(imgs[0]);
      } else {
        void handleBatchFiles(imgs);
      }
    },
    [handleBatchFiles, loadSingleFile],
  );

  // 支持全局 Ctrl+V 粘贴图片
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        handleFilesSelected(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFilesSelected]);

  /** 加载/初始化端侧 LaMa ONNX 模型 */
  const handleInitLama = async (localFile?: File) => {
    setBusy(true);
    try {
      const localBuffer = localFile ? await localFile.arrayBuffer() : undefined;
      const backend = await ensureLamaSession({
        localBuffer,
        onProgress: setLamaProgress,
      });
      setLamaReady(true);
      setLamaCached(true);
      setLamaBackend(backend);
      setInpaintEngine('lama');
      setStatusText(`LaMa ONNX (${backend.toUpperCase()}) ${t.lamaReady}`);
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 执行局部去水印（Telea 或 LaMa ONNX） */
  const handleRunInpaint = async () => {
    if (!workingImage) return;
    if (!hasMask) {
      setStatusText(t.noMaskWarn);
      return;
    }

    setBusy(true);
    try {
      const maskAlpha = getMaskAlphaRef.current();
      if (inpaintEngine === 'lama') {
        if (!lamaReady) {
          await handleInitLama();
        }
        const res = await inpaintWithLamaOnnx(workingImage, maskAlpha);
        setLamaBackend(res.backend);
        setResultImage(res.imageData);
        setWorkingImage(res.imageData);
        setClearMaskSignal((s) => s + 1);
        setViewMode('compare');
        setLastEngineBadge(`LaMa ONNX (${res.backend.toUpperCase()})`);
        setLastDurationMs(res.durationMs);
        setStatusText(`${t.statusDone} · ${res.durationMs}ms`);
      } else {
        const res = await runFastInpaintInWorker(workingImage, maskAlpha, 6);
        setResultImage(res.imageData);
        setWorkingImage(res.imageData);
        setClearMaskSignal((s) => s + 1);
        setViewMode('compare');
        setLastEngineBadge(t.engineBadgeFast);
        setLastDurationMs(res.durationMs);
        setStatusText(`${t.statusDone} · ${res.durationMs}ms`);
      }
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 执行 Gemini 反向 Alpha 无损还原 */
  const handleRunGemini = async () => {
    if (!workingImage) return;
    setBusy(true);
    try {
      const res = await runGeminiRestoreInWorker(workingImage, forceGemini);
      if (!res.detected && !forceGemini) {
        setStatusText(t.geminiNotDetected);
        return;
      }
      setResultImage(res.imageData);
      setWorkingImage(res.imageData);
      setViewMode('compare');
      setLastEngineBadge(`${t.engineBadgeGemini} (${res.passCount} pass)`);
      setLastDurationMs(res.durationMs);
      setStatusText(`${t.statusDone} · NCC ${(res.confidence * 100).toFixed(0)}%`);
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 无损剥离原始容器元数据并触发下载 */
  const handleStripAndDownloadRaw = () => {
    if (!rawBytes || !sourceFile) return;
    const res = stripImageMetadata(rawBytes);
    setCleanedMetaSize(res.cleanedSize);
    setLastEngineBadge(t.engineBadgeMeta);
    setLastDurationMs(1);
    const mime = sourceFile.type || `image/${res.format === 'unknown' ? 'png' : res.format}`;
    const ext = sourceFile.name.includes('.') ? sourceFile.name.split('.').pop() : 'png';
    const baseName = sourceFile.name.replace(/\.[^.]+$/, '');
    triggerDownload(new Blob([res.cleanedBytes as BlobPart], { type: mime }), `${baseName}.clean.${ext}`);
  };

  /** 导出处理结果 PNG（默认不含 EXIF/C2PA，Canvas 导出天然剥离原容器元数据） */
  const handleDownloadResultPng = async () => {
    const img = resultImage ?? workingImage;
    if (!img || !sourceFile) return;
    const blob = await encodeImageDataToPng(img);
    const baseName = sourceFile.name.replace(/\.[^.]+$/, '');
    triggerDownload(blob, `${baseName}.markzero.png`);
  };

  const handleCopyResult = async () => {
    const img = resultImage ?? workingImage;
    if (!img) return;
    try {
      const blob = await encodeImageDataToPng(img);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusText('当前浏览器暂不支持图像剪贴板写入，请使用下载按钮');
    }
  };

  const handleDownloadBatchZip = async () => {
    const doneItems = batchItems.filter((i) => i.status === 'done' && i.blob);
    if (doneItems.length === 0) return;
    const zip = new JSZip();
    for (const item of doneItems) {
      const base = item.file.name.replace(/\.[^.]+$/, '');
      zip.file(`${base}.clean.png`, item.blob!);
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    triggerDownload(zipBlob, `markzero-batch-${Date.now()}.zip`);
  };

  const resetAll = () => {
    setSourceFile(null);
    setRawBytes(null);
    setOriginalImage(null);
    setWorkingImage(null);
    setResultImage(null);
    setMetaReport(null);
    setBatchItems([]);
    setStatusText('');
  };

  const handleLoadComplexSample = async () => {
    const file = await generateComplexWatermarkSample();
    await loadSingleFile(file);
    setActiveTab('brush');
  };

  const handleLoadGeminiSample = async () => {
    try {
      const file = await loadGeminiSampleFile();
      await loadSingleFile(file);
      setActiveTab('gemini');
    } catch {
      await handleLoadComplexSample();
    }
  };

  return (
    <section className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* 全局隐藏图片选择器，确保在任意视图（上传页 / 画布右上角）都能直接换图 */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFilesSelected(e.target.files);
          }
          e.currentTarget.value = '';
        }}
      />

      {/* 顶部大标题与模式切换 */}
      {!originalImage && batchItems.length === 0 && (
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-[#F4EFE6] sm:text-5xl">
            {t.heroTitle}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#CFC4D6] sm:text-base">{t.heroDesc}</p>
        </div>
      )}

      {/* 上传区（未载入图片时显示） */}
      {!originalImage && batchItems.length === 0 && (
        <div className="mx-auto max-w-4xl space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFilesSelected(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="monograph-card monograph-card-interactive group flex h-64 cursor-pointer flex-col items-center justify-center rounded-2xl border-dashed p-6 text-center"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[#553F60] bg-[#130E16] text-[#E5A93C] transition-transform group-hover:scale-110">
              <ImagePlus className="h-6 w-6" />
            </div>
            <p className="font-display text-lg font-semibold text-[#F4EFE6]">{t.uploadTitle}</p>
            <p className="mt-1.5 text-xs text-[#9F8EA8]">{t.uploadHint}</p>
          </div>

          {/* 内置演示样本按钮 */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs">
            <span className="text-[#9F8EA8]">{t.sampleTitle}</span>
            <button
              type="button"
              onClick={handleLoadGeminiSample}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#211725] px-3 py-1.5 text-[#F4EFE6] transition-colors hover:border-[#E5A93C]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#E5A93C]" />
              <span>{t.sampleGemini}</span>
            </button>
            <button
              type="button"
              onClick={handleLoadComplexSample}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#211725] px-3 py-1.5 text-[#F4EFE6] transition-colors hover:border-[#894CAA]"
            >
              <Brush className="h-3.5 w-3.5 text-[#D8ACEE]" />
              <span>{t.sampleComplex}</span>
            </button>
          </div>
        </div>
      )}

      {/* 批量队列视图 */}
      {batchItems.length > 0 && (
        <div className="monograph-card mx-auto max-w-4xl space-y-4 rounded-2xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3B2B42] pb-4">
            <div>
              <h3 className="flex items-center gap-2 font-display text-lg font-bold text-[#F4EFE6]">
                <FolderArchive className="h-5 w-5 text-[#E5A93C]" />
                <span>{t.batchTitle}</span>
              </h3>
              <p className="mt-0.5 text-xs text-[#9F8EA8]">{t.batchDesc}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchRunning}
                onClick={handleDownloadBatchZip}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#894CAA] px-4 py-2 text-xs font-semibold text-[#F4EFE6] hover:bg-[#9c5bbf] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t.batchDownloadAll}</span>
              </button>
              <button
                type="button"
                onClick={resetAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#130E16] px-3 py-2 text-xs text-[#CFC4D6] hover:border-[#E5A93C]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t.resetImage}</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {batchItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded-xl border border-[#3B2B42] bg-[#130E16] px-4 py-3 text-xs"
              >
                <span className="truncate font-mono text-[#F4EFE6]">{item.file.name}</span>
                <div className="flex items-center gap-3">
                  {item.note && <span className="font-mono text-[#9F8EA8]">{item.note}</span>}
                  {item.status === 'processing' && (
                    <Loader2 className="h-4 w-4 animate-spin text-[#E5A93C]" />
                  )}
                  {item.status === 'done' && item.blob && (
                    <button
                      type="button"
                      onClick={() => triggerDownload(item.blob!, `${item.file.name}.clean.png`)}
                      className="rounded border border-[#553F60] bg-[#211725] px-2.5 py-1 text-[#D8ACEE] hover:border-[#E5A93C]"
                    >
                      {t.downloadPng}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 单图全功能工作台 */}
      {originalImage && workingImage && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* 左侧主画布区 */}
          <div className="space-y-4 lg:col-span-8">
            <div
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  setCanvasDragOver(true);
                }
              }}
              onDragLeave={() => setCanvasDragOver(false)}
              onDrop={(e) => {
                setCanvasDragOver(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  e.preventDefault();
                  handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className={`monograph-card rounded-2xl p-4 transition-colors ${
                canvasDragOver ? 'border-[#E5A93C] ring-1 ring-[#E5A93C]/50' : ''
              }`}
            >
              {/* 画布顶部工具与视图/换图操作栏 */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab('brush')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === 'brush'
                        ? 'bg-[#894CAA] text-[#F4EFE6]'
                        : 'border border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:text-[#F4EFE6]'
                    }`}
                  >
                    <Brush className="h-3.5 w-3.5" />
                    <span>{t.tabBrush}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('gemini')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === 'gemini'
                        ? 'bg-[#894CAA] text-[#F4EFE6]'
                        : 'border border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:text-[#F4EFE6]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{t.tabGemini}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('privacy')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === 'privacy'
                        ? 'bg-[#894CAA] text-[#F4EFE6]'
                        : 'border border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:text-[#F4EFE6]'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>{t.tabPrivacy}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {resultImage && (
                    <div className="flex rounded-lg border border-[#3B2B42] bg-[#130E16] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setViewMode('edit')}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          viewMode === 'edit'
                            ? 'bg-[#2A1D2F] text-[#F4EFE6]'
                            : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                        }`}
                      >
                        {t.editMode}
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('compare')}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          viewMode === 'compare'
                            ? 'bg-[#2A1D2F] text-[#E5A93C]'
                            : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                        }`}
                      >
                        {t.compareMode}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#130E16] px-2.5 py-1.5 text-xs font-medium text-[#CFC4D6] transition-colors hover:border-[#E5A93C] hover:text-[#F4EFE6]"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-[#E5A93C]" />
                    <span>{t.resetImage}</span>
                  </button>

                  <button
                    type="button"
                    onClick={resetAll}
                    title={t.backToUpload}
                    aria-label={t.backToUpload}
                    className="inline-flex items-center justify-center rounded-lg border border-[#3B2B42] bg-[#130E16] p-1.5 text-[#9F8EA8] transition-colors hover:border-[#553F60] hover:text-[#F4EFE6]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* 画布主体 */}
              <div className="relative">
                {viewMode === 'compare' && resultImage ? (
                  <CompareSlider
                    before={originalImage}
                    after={resultImage}
                    beforeLabel={t.beforeLabel}
                    afterLabel={t.afterLabel}
                  />
                ) : (
                  <MaskCanvasEditor
                    imageData={workingImage}
                    tool={drawTool}
                    brushSize={brushSize}
                    maskSignal={clearMaskSignal}
                    undoSignal={undoSignal}
                    onMaskChange={(has, getter) => {
                      setHasMask(has);
                      getMaskAlphaRef.current = getter;
                    }}
                  />
                )}

                {busy && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-xl bg-[#18111B]/80 backdrop-blur-sm">
                    <Loader2 className="h-8 w-8 animate-spin text-[#E5A93C]" />
                    <span className="mt-2 font-mono text-xs text-[#F4EFE6]">
                      {lamaProgress && lamaProgress.stage !== 'ready'
                        ? `${t.lamaDownloading} ${lamaProgress.percent}%`
                        : 'Processing...'}
                    </span>
                  </div>
                )}
              </div>

              {/* 底部状态与运行指标栏 */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#9F8EA8]">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {workingImage.width} × {workingImage.height} px
                  </span>
                  {lastEngineBadge && (
                    <span className="rounded border border-[#3B2B42] bg-[#130E16] px-2 py-0.5 text-[#D8ACEE]">
                      {lastEngineBadge}
                    </span>
                  )}
                  {lastDurationMs !== null && (
                    <span className="rounded border border-[#3B2B42] bg-[#130E16] px-2 py-0.5 text-[#E5A93C]">
                      {t.durationLabel}: {lastDurationMs} ms
                    </span>
                  )}
                </div>
                <span className="text-[#CFC4D6]">{statusText}</span>
              </div>
            </div>

            {/* 二进制元数据透视面板（置于左侧下方或隐私 Tab 重点显示） */}
            <MetadataInspector
              lang={lang}
              report={metaReport}
              cleanedSize={cleanedMetaSize}
              onStripDownload={handleStripAndDownloadRaw}
            />
          </div>

          {/* 右侧控制面板 */}
          <aside className="space-y-4 lg:col-span-4">
            <div className="monograph-card sticky top-28 space-y-5 rounded-2xl p-5">
              {activeTab === 'brush' && (
                <>
                  <div>
                    <div className="mb-2 flex items-center gap-2 font-display text-sm font-bold text-[#F4EFE6]">
                      <SlidersHorizontal className="h-4 w-4 text-[#E5A93C]" />
                      <span>{t.tabBrush}</span>
                    </div>

                    {/* 涂抹工具切换 */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDrawTool('brush');
                          setViewMode('edit');
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                          drawTool === 'brush'
                            ? 'border-[#E5A93C] bg-[#2A1D2F] text-[#F4EFE6]'
                            : 'border-[#3B2B42] bg-[#130E16] text-[#9F8EA8]'
                        }`}
                      >
                        <Brush className="h-3.5 w-3.5" />
                        <span>{t.toolBrush}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDrawTool('rect');
                          setViewMode('edit');
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                          drawTool === 'rect'
                            ? 'border-[#E5A93C] bg-[#2A1D2F] text-[#F4EFE6]'
                            : 'border-[#3B2B42] bg-[#130E16] text-[#9F8EA8]'
                        }`}
                      >
                        <Square className="h-3.5 w-3.5" />
                        <span>{t.toolRect}</span>
                      </button>
                    </div>
                  </div>

                  {/* 画笔大小 */}
                  <div>
                    <div className="mb-1.5 flex justify-between text-xs text-[#CFC4D6]">
                      <span>{t.brushSize}</span>
                      <span className="font-mono text-[#E5A93C]">{brushSize} px</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={90}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      className="zen-range w-full"
                    />
                  </div>

                  {/* 撤销 / 清空 */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setUndoSignal((s) => s + 1)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#130E16] px-3 py-2 text-xs text-[#CFC4D6] hover:border-[#894CAA]"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      <span>{t.undo}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setClearMaskSignal((s) => s + 1)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#130E16] px-3 py-2 text-xs text-[#CFC4D6] hover:border-[#894CAA]"
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      <span>{t.clearMask}</span>
                    </button>
                  </div>

                  {/* 推理引擎选择 */}
                  <div className="space-y-2 border-t border-[#3B2B42] pt-4">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F4EFE6]">
                      <Cpu className="h-3.5 w-3.5 text-[#D8ACEE]" />
                      <span>{t.engineLabel}</span>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#3B2B42] bg-[#130E16] p-2.5 text-xs">
                      <input
                        type="radio"
                        name="inpaint-engine"
                        checked={inpaintEngine === 'fast'}
                        onChange={() => setInpaintEngine('fast')}
                        className="accent-[#E5A93C]"
                      />
                      <span className="text-[#CFC4D6]">{t.engineFast}</span>
                    </label>

                    <div className="rounded-lg border border-[#3B2B42] bg-[#130E16] p-2.5 text-xs space-y-2">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          name="inpaint-engine"
                          checked={inpaintEngine === 'lama'}
                          onChange={() => setInpaintEngine('lama')}
                          className="accent-[#E5A93C]"
                        />
                        <span className="text-[#CFC4D6]">{t.engineLama}</span>
                      </label>

                      <div className="flex flex-wrap items-center justify-between gap-2 pl-5">
                        <span className="font-mono text-[11px] text-[#9F8EA8]">
                          {lamaReady
                            ? `${t.lamaReady} (${lamaBackend?.toUpperCase()})`
                            : lamaCached
                              ? t.lamaCached
                              : t.lamaNeedLoad}
                        </span>

                        {!lamaReady && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleInitLama()}
                              className="rounded border border-[#894CAA] bg-[#894CAA]/20 px-2 py-1 text-[11px] text-[#D8ACEE] hover:bg-[#894CAA]/35"
                            >
                              {t.lamaLoadBtn}
                            </button>
                            <button
                              type="button"
                              onClick={() => onnxInputRef.current?.click()}
                              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] px-2 py-1 text-[11px] text-[#9F8EA8] hover:text-[#F4EFE6]"
                            >
                              <Upload className="h-3 w-3" />
                              <span>{t.lamaImportBtn}</span>
                            </button>
                            <input
                              ref={onnxInputRef}
                              type="file"
                              accept=".onnx"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleInitLama(f);
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRunInpaint}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#894CAA] py-3 text-xs font-bold text-[#F4EFE6] transition-colors hover:bg-[#9c5bbf] disabled:opacity-50"
                  >
                    <Wand2 className="h-4 w-4" />
                    <span>{t.runInpaint}</span>
                  </button>
                </>
              )}

              {activeTab === 'gemini' && (
                <>
                  <div>
                    <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#F4EFE6]">
                      <Sparkles className="h-4 w-4 text-[#E5A93C]" />
                      <span>{t.tabGemini}</span>
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#9F8EA8]">
                      {lang === 'zh'
                        ? '针对 Gemini 生成图像右下角星标，采用反向 Alpha 混合数学求解逆向还原原始像素，避免 AI 模糊重绘。'
                        : 'Mathematically solves reverse alpha blending for Gemini corner marks without blurry AI resampling.'}
                    </p>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#3B2B42] bg-[#130E16] p-3 text-xs text-[#CFC4D6]">
                    <input
                      type="checkbox"
                      checked={forceGemini}
                      onChange={(e) => setForceGemini(e.target.checked)}
                      className="accent-[#E5A93C]"
                    />
                    <span>{t.forceGemini}</span>
                  </label>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRunGemini}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E5A93C] py-3 text-xs font-bold text-[#18111B] transition-colors hover:bg-[#f0ba59] disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{t.runGemini}</span>
                  </button>
                </>
              )}

              {activeTab === 'privacy' && (
                <>
                  <div>
                    <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#F4EFE6]">
                      <Shield className="h-4 w-4 text-emerald-400" />
                      <span>{t.tabPrivacy}</span>
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#9F8EA8]">
                      {lang === 'zh'
                        ? '直接在二进制层剔除 JPEG APP1/APP11(C2PA)/APP13、PNG tEXt/iTXt/caBX 与 WebP EXIF/XMP/C2PA 块，不经重压缩，像素 100% 原封不动。'
                        : 'Strips C2PA, EXIF, and XMP binary chunks directly from JPEG/PNG/WebP containers with zero pixel recompression.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleStripAndDownloadRaw}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-xs font-bold text-white transition-colors hover:bg-emerald-500"
                  >
                    <Download className="h-4 w-4" />
                    <span>{t.downloadOriginalClean}</span>
                  </button>
                </>
              )}

              {/* 通用导出与重置区 */}
              <div className="space-y-2.5 border-t border-[#3B2B42] pt-4">
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#9F8EA8]">
                  <input
                    type="checkbox"
                    checked={stripOnExport}
                    onChange={(e) => setStripOnExport(e.target.checked)}
                    className="accent-[#894CAA]"
                  />
                  <span>{t.stripOnExport}</span>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyResult}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#3B2B42] bg-[#130E16] py-2.5 text-xs font-medium text-[#F4EFE6] hover:border-[#894CAA]"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copied ? t.copied : t.copyResult}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadResultPng}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5A93C]/50 bg-[#2A1D2F] py-2.5 text-xs font-semibold text-[#E5A93C] hover:bg-[#36253d]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.downloadPng}</span>
                  </button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
