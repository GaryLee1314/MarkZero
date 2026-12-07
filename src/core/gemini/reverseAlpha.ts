/**
 * Gemini 可见水印无损消除引擎（反向 Alpha 混合算法）
 *
 * 数学原理：
 *   Gemini 合成水印公式：watermarked = α × 255 + (1 - α) × original
 *   反向逆向求解公式：  original    = (watermarked - α × 255) / (1 - α)
 */

import { getEmbeddedAlphaMap } from './alphaMaps';

const ALPHA_NOISE_FLOOR = 3 / 255;
const ALPHA_THRESHOLD = 0.002;
const MAX_ALPHA = 0.99;
const LOGO_VALUE = 255;

export interface WatermarkPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GeminiWatermarkConfig {
  logoSize: number;
  marginRight: number;
  marginBottom: number;
}

export interface GeminiProcessResult {
  imageData: ImageData;
  detected: boolean;
  confidence: number;
  passCount: number;
  position: WatermarkPosition;
  config: GeminiWatermarkConfig;
  durationMs: number;
}

/** 根据图像尺寸推断默认 Gemini 水印规格 */
export function resolveDefaultGeminiConfig(width: number, height: number): GeminiWatermarkConfig {
  if (width > 1024 && height > 1024) {
    return { logoSize: 96, marginRight: 64, marginBottom: 64 };
  }
  return { logoSize: 48, marginRight: 32, marginBottom: 32 };
}

/** 计算水印在图像右下角的坐标框 */
export function calculateWatermarkPosition(
  imageWidth: number,
  imageHeight: number,
  config: GeminiWatermarkConfig,
): WatermarkPosition {
  return {
    x: imageWidth - config.marginRight - config.logoSize,
    y: imageHeight - config.marginBottom - config.logoSize,
    width: config.logoSize,
    height: config.logoSize,
  };
}

/** 计算指定区域亮度与 Alpha 模板之间的归一化互相关系数 (NCC) */
export function computeRegionCorrelation(
  imageData: ImageData,
  alphaMap: Float32Array,
  position: WatermarkPosition,
): number {
  const { x, y, width, height } = position;
  if (
    x < 0 ||
    y < 0 ||
    x + width > imageData.width ||
    y + height > imageData.height ||
    alphaMap.length !== width * height
  ) {
    return 0;
  }

  const n = width * height;
  const lum = new Float32Array(n);
  let sumA = 0;
  let sumB = 0;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = ((y + row) * imageData.width + (x + col)) * 4;
      const l =
        (0.2126 * imageData.data[idx] +
          0.7152 * imageData.data[idx + 1] +
          0.0722 * imageData.data[idx + 2]) /
        255;
      const pIdx = row * width + col;
      lum[pIdx] = l;
      sumA += l;
      sumB += alphaMap[pIdx];
    }
  }

  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let varA = 0;
  let varB = 0;

  for (let i = 0; i < n; i++) {
    const da = lum[i] - meanA;
    const db = alphaMap[i] - meanB;
    num += da * db;
    varA += da * da;
    varB += db * db;
  }

  const den = Math.sqrt(varA * varB);
  return den < 1e-8 ? 0 : num / den;
}

/** 统计区域内近纯黑像素占比（用于防止多遍去水印导致暗部过度塌陷） */
function computeNearBlackRatio(imageData: ImageData, pos: WatermarkPosition): number {
  let nearBlack = 0;
  let total = 0;
  for (let row = 0; row < pos.height; row++) {
    for (let col = 0; col < pos.width; col++) {
      const idx = ((pos.y + row) * imageData.width + (pos.x + col)) * 4;
      if (
        imageData.data[idx] <= 5 &&
        imageData.data[idx + 1] <= 5 &&
        imageData.data[idx + 2] <= 5
      ) {
        nearBlack++;
      }
      total++;
    }
  }
  return total > 0 ? nearBlack / total : 0;
}

/** 单遍反向 Alpha 混合像素还原 */
export function applyReverseAlphaPass(
  data: Uint8ClampedArray,
  imageWidth: number,
  alphaMap: Float32Array,
  position: WatermarkPosition,
  alphaGain = 1,
): void {
  const { x, y, width, height } = position;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const imgIdx = ((y + row) * imageWidth + (x + col)) * 4;
      const rawAlpha = alphaMap[row * width + col];
      const signalAlpha = Math.max(0, rawAlpha - ALPHA_NOISE_FLOOR) * alphaGain;
      if (signalAlpha < ALPHA_THRESHOLD) continue;

      const alpha = Math.min(rawAlpha * alphaGain, MAX_ALPHA);
      const oneMinusAlpha = 1.0 - alpha;

      for (let c = 0; c < 3; c++) {
        const watermarked = data[imgIdx + c];
        const original = (watermarked - alpha * LOGO_VALUE) / oneMinusAlpha;
        data[imgIdx + c] = Math.max(0, Math.min(255, Math.round(original)));
      }
    }
  }
}

/**
 * 执行 Gemini 水印智能检测与无损去除
 * 支持在 48x48 与 96x96 规格之间通过空间互相关自动优选最佳模板，
 * 并在确认存在水印后自动执行安全的残余抑制。
 */
export function removeGeminiWatermark(
  source: ImageData,
  options: { force?: boolean; maxPasses?: number } = {},
): GeminiProcessResult {
  const start = performance.now();
  const force = options.force ?? false;
  const maxPasses = Math.max(1, options.maxPasses ?? 3);

  const output = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);

  const candidates: GeminiWatermarkConfig[] = [
    resolveDefaultGeminiConfig(source.width, source.height),
    source.width > 1024 && source.height > 1024
      ? { logoSize: 48, marginRight: 32, marginBottom: 32 }
      : { logoSize: 96, marginRight: 64, marginBottom: 64 },
  ];

  let bestConfig = candidates[0];
  let bestPos = calculateWatermarkPosition(source.width, source.height, bestConfig);
  let bestScore = -Infinity;
  let bestAlpha = getEmbeddedAlphaMap(bestConfig.logoSize);

  for (const cfg of candidates) {
    const pos = calculateWatermarkPosition(source.width, source.height, cfg);
    if (pos.x < 0 || pos.y < 0 || pos.x + pos.width > source.width || pos.y + pos.height > source.height) {
      continue;
    }
    const alpha = getEmbeddedAlphaMap(cfg.logoSize);
    const score = computeRegionCorrelation(output, alpha, pos);
    if (score > bestScore) {
      bestScore = score;
      bestConfig = cfg;
      bestPos = pos;
      bestAlpha = alpha;
    }
  }

  // 相关性阈值判定：通常真水印的 NCC 分数在 0.25 以上
  const detected = bestScore >= 0.22;
  if (!detected && !force) {
    return {
      imageData: output,
      detected: false,
      confidence: Math.max(0, bestScore),
      passCount: 0,
      position: bestPos,
      config: bestConfig,
      durationMs: Math.round(performance.now() - start),
    };
  }

  const baseBlackRatio = computeNearBlackRatio(output, bestPos);
  let passCount = 0;

  for (let p = 0; p < maxPasses; p++) {
    const beforeScore = computeRegionCorrelation(output, bestAlpha, bestPos);
    const candidateData = new Uint8ClampedArray(output.data);
    applyReverseAlphaPass(candidateData, output.width, bestAlpha, bestPos, 1);

    const candidateImg = new ImageData(candidateData, output.width, output.height);
    const afterBlackRatio = computeNearBlackRatio(candidateImg, bestPos);
    const afterScore = computeRegionCorrelation(candidateImg, bestAlpha, bestPos);

    // 防过黑保护与相关性收敛判定
    if (p > 0 && afterBlackRatio > baseBlackRatio + 0.05) {
      break;
    }
    if (p > 0 && Math.abs(afterScore) >= Math.abs(beforeScore)) {
      break;
    }

    output.data.set(candidateData);
    passCount++;

    if (Math.abs(afterScore) <= 0.16) {
      break;
    }
  }

  return {
    imageData: output,
    detected: detected || force,
    confidence: Math.max(0, bestScore),
    passCount,
    position: bestPos,
    config: bestConfig,
    durationMs: Math.round(performance.now() - start),
  };
}
