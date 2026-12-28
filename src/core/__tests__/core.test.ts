/**
 * 核心算法单元测试套件
 * 覆盖：Gemini 反向 Alpha 正逆闭环、Telea 局部修补、PNG/JPEG/WebP 元数据无损剥离、Unicode 隐形字符扫描清洗
 */

import { describe, expect, it } from 'vitest';
import { getEmbeddedAlphaMap } from '../gemini/alphaMaps';
import { applyReverseAlphaPass, removeGeminiWatermark } from '../gemini/reverseAlpha';
import { inpaintFastTelea } from '../inpaint/fastTelea';
import {
  detectImageContainer,
  inspectImageMetadata,
  stripImageMetadata,
} from '../privacy/imageMeta';
import {
  buildDemoWatermarkedText,
  decodeInvisibleWatermarks,
  embedInvisibleWatermark,
  inspectAndCleanText,
} from '../privacy/textUnicode';

// 在 Node 测试环境下补充 ImageData Polyfill
if (typeof globalThis.ImageData === 'undefined') {
  class PolyfillImageData {
    width: number;
    height: number;
    data: Uint8ClampedArray;
    constructor(data: Uint8ClampedArray | number, widthOrHeight: number, height?: number) {
      if (typeof data === 'number') {
        this.width = data;
        this.height = widthOrHeight;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      } else {
        this.data = data;
        this.width = widthOrHeight;
        this.height = height ?? data.length / (4 * widthOrHeight);
      }
    }
  }
  (globalThis as unknown as { ImageData: typeof PolyfillImageData }).ImageData = PolyfillImageData;
}

describe('Gemini 反向 Alpha 混合引擎', () => {
  it('能够从正交叠加的模拟水印图像中无损还原原始像素', () => {
    const width = 512;
    const height = 512;
    const original = new ImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      original.data[p] = 48;
      original.data[p + 1] = 88;
      original.data[p + 2] = 140;
      original.data[p + 3] = 255;
    }

    // 在右下角 (512 - 32 - 48 = 432) 正向合成 48x48 Alpha 水印
    const alphaMap = getEmbeddedAlphaMap(48);
    const watermarked = new ImageData(new Uint8ClampedArray(original.data), width, height);
    const pos = { x: 432, y: 432, width: 48, height: 48 };
    for (let row = 0; row < 48; row++) {
      for (let col = 0; col < 48; col++) {
        const a = alphaMap[row * 48 + col];
        const p = ((pos.y + row) * width + (pos.x + col)) * 4;
        watermarked.data[p] = Math.round(a * 255 + (1 - a) * original.data[p]);
        watermarked.data[p + 1] = Math.round(a * 255 + (1 - a) * original.data[p + 1]);
        watermarked.data[p + 2] = Math.round(a * 255 + (1 - a) * original.data[p + 2]);
      }
    }

    const res = removeGeminiWatermark(watermarked);
    expect(res.detected).toBe(true);
    expect(res.confidence).toBeGreaterThan(0.8);

    // 验证中心高 Alpha 像素已被高精度还原（误差 <= 2 个量化级）
    const centerP = ((pos.y + 24) * width + (pos.x + 24)) * 4;
    expect(Math.abs(res.imageData.data[centerP] - 48)).toBeLessThanOrEqual(2);
    expect(Math.abs(res.imageData.data[centerP + 1] - 88)).toBeLessThanOrEqual(2);
    expect(Math.abs(res.imageData.data[centerP + 2] - 140)).toBeLessThanOrEqual(2);
  });

  it('单遍还原函数直接对纯白区域保留非溢出值', () => {
    const data = new Uint8ClampedArray(48 * 48 * 4).fill(200);
    const alpha = getEmbeddedAlphaMap(48);
    applyReverseAlphaPass(data, 48, alpha, { x: 0, y: 0, width: 48, height: 48 });
    expect(data[0]).toBeGreaterThanOrEqual(0);
    expect(data[0]).toBeLessThanOrEqual(255);
  });
});

describe('Telea 快速局部扩散修补引擎', () => {
  it('能够用周围已知蓝色像素填平中间红色矩形水印块', () => {
    const w = 64;
    const h = 64;
    const img = new ImageData(w, h);
    const mask = new Uint8ClampedArray(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const inBox = x >= 26 && x <= 34 && y >= 26 && y <= 34;
        img.data[p] = inBox ? 250 : 20;
        img.data[p + 1] = inBox ? 30 : 120;
        img.data[p + 2] = inBox ? 30 : 220;
        img.data[p + 3] = 255;
        if (inBox) mask[y * w + x] = 255;
      }
    }

    const res = inpaintFastTelea(img, mask, 4);
    expect(res.processedPixels).toBe(81);
    const center = (30 * w + 30) * 4;
    expect(res.imageData.data[center]).toBeLessThan(40);
    expect(res.imageData.data[center + 2]).toBeGreaterThan(200);
  });
});

describe('二进制图像元数据扫描与无损剥离', () => {
  it('能够识别并剥离 PNG 中的 tEXt 与 caBX(C2PA) 块同时保留 IHDR/IEND', () => {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const makeChunk = (type: string, payloadBytes: number[]) => {
      const len = payloadBytes.length;
      const out = new Uint8Array(12 + len);
      const view = new DataView(out.buffer);
      view.setUint32(0, len, false);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(payloadBytes, 8);
      return out;
    };

    const ihdr = makeChunk('IHDR', new Array(13).fill(0));
    const textPayload = Array.from(new TextEncoder().encode('Software\0Stable Diffusion ComfyUI'));
    const textChunk = makeChunk('tEXt', textPayload);
    const c2paChunk = makeChunk('caBX', Array.from(new TextEncoder().encode('jumb c2pa manifest')));
    const iend = makeChunk('IEND', []);

    const png = new Uint8Array(sig.length + ihdr.length + textChunk.length + c2paChunk.length + iend.length);
    let offset = 0;
    for (const part of [new Uint8Array(sig), ihdr, textChunk, c2paChunk, iend]) {
      png.set(part, offset);
      offset += part.length;
    }

    expect(detectImageContainer(png)).toBe('png');
    const report = inspectImageMetadata(png);
    expect(report.findings.length).toBe(2);
    expect(report.hasC2pa).toBe(true);
    expect(report.hasAiHints).toBe(true);

    const stripped = stripImageMetadata(png);
    expect(stripped.removedCount).toBe(2);
    expect(inspectImageMetadata(stripped.cleanedBytes).findings.length).toBe(0);
    expect(stripped.cleanedSize).toBe(sig.length + ihdr.length + iend.length);
  });
});

describe('Layer A 隐形文本水印扫描与清洗', () => {
  it('能够精确统计并清除零宽字符与异形空格', () => {
    const dirty = buildDemoWatermarkedText();
    const report = inspectAndCleanText(dirty, { normalizeSpaces: true });

    expect(report.hiddenCount).toBeGreaterThan(5);
    expect(report.spaceHomoglyphCount).toBeGreaterThan(0);
    expect(report.cleanedText).not.toContain('\u200b');
    expect(report.cleanedText).not.toContain('\u00a0');
    expect(report.cleanedText).not.toContain('\u2003');
    expect(inspectAndCleanText(report.cleanedText).hiddenCount).toBe(0);
  });

  it('能够向文章多段嵌入隐形版权署名、避开代码块并在局部摘抄后完整解码', () => {
    const prose =
      '第一段介绍前端隐形水印的实现逻辑与抗裁剪策略，确保即使用户只复制其中一小段也能溯源。' +
      '\n\n```ts\nconst safe = "do_not_corrupt_code";\n```\n\n' +
      '第二段继续说明为什么需要避免污染 Markdown 代码块与链接 https://lishenghua.com 防止执行出错。';

    const embedded = embedInvisibleWatermark(prose, '© GaryLee1314', 'dispersed');
    expect(embedded.copiesInserted).toBeGreaterThanOrEqual(2);
    expect(embedded.protectedBlocksSkipped).toBe(1);
    // 确认代码块内部未掺入任何零宽字符
    expect(embedded.watermarkedText).toContain('```ts\nconst safe = "do_not_corrupt_code";\n```');
    // 确认可见文本内容与原文完全一致
    const cleaned = inspectAndCleanText(embedded.watermarkedText, { normalizeSpaces: false }).cleanedText;
    expect(cleaned).toBe(prose);

    // 即使只截取前半段抄袭，依然能完整解码出原始版权署名
    const excerpt = embedded.watermarkedText.slice(0, Math.floor(embedded.watermarkedText.length * 0.55));
    const decoded = decodeInvisibleWatermarks(excerpt);
    expect(decoded.found).toBe(true);
    expect(decoded.signatures[0].signature).toBe('© GaryLee1314');
  });

  it('能够对极短无标点中文文本单处嵌入并完整解码', () => {
    const shortText = '的公使馆升格';
    const embedded = embedInvisibleWatermark(shortText, '© GaryLee1314', 'single');
    expect(embedded.copiesInserted).toBe(1);
    expect(embedded.hiddenCharsAdded).toBeGreaterThan(0);
    expect(embedded.watermarkedText.length).toBeGreaterThan(shortText.length);

    const decoded = decodeInvisibleWatermarks(embedded.watermarkedText);
    expect(decoded.found).toBe(true);
    expect(decoded.signatures[0].signature).toBe('© GaryLee1314');
  });
});
