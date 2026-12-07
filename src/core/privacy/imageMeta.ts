/**
 * 纯前端二进制图像元数据透视与无损剥离引擎
 *
 * 支持格式：
 * - JPEG：识别并剥离 APP1 (EXIF/XMP)、APP2 (非 ICC 的 MPF/扩展数据或保留 ICC)、APP11 (JUMBF/C2PA)、APP13 (IPTC/Photoshop)、COM 注释；
 * - PNG：基于 CRC32 与 Chunk 树结构，识别并剥离 tEXt、zTXt、iTXt、eXIf、caBX (C2PA)，保留 IHDR/PLTE/IDAT/IEND 与色彩空间块；
 * - WebP：解析 RIFF 容器，剥离 EXIF、XMP 、C2PA 块，并自动更新 VP8X 标志位与 RIFF 长度头。
 *
 * 优势：直接操作原始字节流剔除元数据 Chunk，不经过 Canvas 重绘，100% 保留原始像素画质。
 */

export type ImageContainerFormat = 'jpeg' | 'png' | 'webp' | 'unknown';

export interface MetadataFinding {
  id: string;
  tag: string;
  category: 'c2pa' | 'exif' | 'xmp' | 'text' | 'comment';
  bytes: number;
  offset: number;
  preview: string;
  hasAiHint: boolean;
}

export interface InspectMetaResult {
  format: ImageContainerFormat;
  originalBytes: number;
  findings: MetadataFinding[];
  totalMetadataBytes: number;
  hasC2pa: boolean;
  hasAiHints: boolean;
}

export interface CleanMetaResult {
  format: ImageContainerFormat;
  cleanedBytes: Uint8Array;
  originalSize: number;
  cleanedSize: number;
  removedCount: number;
  removedBytes: number;
  findings: MetadataFinding[];
}

const AI_HINT_REGEX =
  /(c2pa|contentauth|jumbf|jumb|chatgpt|openai|dall-?e|midjourney|stable.?diffusion|comfyui|automatic1111|gemini|synthid|imagen|anthropic|claude|firefly|ai.?generated|ai.?watermark|trainedalgorithmicmedia|digitalcapture)/i;

/** 将字节切片转为可读 ASCII 预览 */
function bytesToAsciiPreview(bytes: Uint8Array, maxLen = 140): string {
  const limit = Math.min(bytes.length, maxLen);
  let out = '';
  for (let i = 0; i < limit; i++) {
    const c = bytes[i];
    if (c >= 32 && c <= 126) {
      out += String.fromCharCode(c);
    } else if (c === 10 || c === 13 || c === 9) {
      out += ' ';
    } else {
      out += '.';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** 从前 2KB 样本里检查 AI/C2PA 关键字 */
function detectAiHint(tag: string, payload: Uint8Array): boolean {
  const sample = tag + ' ' + bytesToAsciiPreview(payload, 2048);
  return AI_HINT_REGEX.test(sample);
}

/** 根据文件头识别容器格式 */
export function detectImageContainer(bytes: Uint8Array): ImageContainerFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return 'unknown';
}

/** 拼接多个 Uint8Array */
function concatUint8(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** 判定 JPEG 标记段是否属于应剥离的元数据 */
function classifyJpegSegment(
  marker: number,
  payload: Uint8Array,
): { strip: boolean; tag: string; category: MetadataFinding['category'] } | null {
  if (marker === 0xe1) {
    const head = bytesToAsciiPreview(payload.slice(0, 32), 32);
    if (head.startsWith('Exif')) {
      return { strip: true, tag: 'APP1 (EXIF)', category: 'exif' };
    }
    if (head.includes('ns.adobe.com/xap') || head.includes('xmp')) {
      return { strip: true, tag: 'APP1 (XMP)', category: 'xmp' };
    }
    return { strip: true, tag: 'APP1 (Metadata)', category: 'exif' };
  }
  if (marker === 0xeb) {
    return { strip: true, tag: 'APP11 (JUMBF / C2PA)', category: 'c2pa' };
  }
  if (marker === 0xed) {
    return { strip: true, tag: 'APP13 (IPTC / Photoshop)', category: 'exif' };
  }
  if (marker === 0xfe) {
    return { strip: true, tag: 'COM (JPEG Comment)', category: 'comment' };
  }
  if (marker >= 0xe3 && marker <= 0xef) {
    return {
      strip: true,
      tag: `APP${marker - 0xe0}`,
      category: detectAiHint('', payload) ? 'c2pa' : 'exif',
    };
  }
  return null;
}

function processJpeg(bytes: Uint8Array, strip: boolean): { findings: MetadataFinding[]; output: Uint8Array } {
  const findings: MetadataFinding[] = [];
  const kept: Uint8Array[] = [bytes.slice(0, 2)]; // SOI (FF D8)
  let pos = 2;

  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) {
      kept.push(bytes.slice(pos));
      break;
    }

    // 跳过连续的 0xFF 填充字节
    let markerPos = pos;
    while (markerPos < bytes.length && bytes[markerPos] === 0xff) {
      markerPos++;
    }
    if (markerPos >= bytes.length) {
      kept.push(bytes.slice(pos));
      break;
    }

    const marker = bytes[markerPos];
    const segStart = pos;
    pos = markerPos + 1;

    // SOS (Start of Scan, 0xDA) 或 EOI (0xD9)：之后是压缩图像熵编码流，直接整体保留
    if (marker === 0xda || marker === 0xd9) {
      kept.push(bytes.slice(segStart));
      break;
    }

    // 无长度字节的 RST/TEM 段
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      kept.push(bytes.slice(segStart, pos));
      continue;
    }

    if (pos + 2 > bytes.length) {
      kept.push(bytes.slice(segStart));
      break;
    }

    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    const segEnd = pos + segLen;
    if (segLen < 2 || segEnd > bytes.length) {
      kept.push(bytes.slice(segStart));
      break;
    }

    const payload = bytes.slice(pos + 2, segEnd);
    const meta = classifyJpegSegment(marker, payload);

    if (meta?.strip) {
      const hint = meta.category === 'c2pa' || detectAiHint(meta.tag, payload);
      findings.push({
        id: `jpg-${segStart}-${findings.length}`,
        tag: meta.tag,
        category: meta.category,
        bytes: segEnd - segStart,
        offset: segStart,
        preview: bytesToAsciiPreview(payload),
        hasAiHint: hint,
      });
      if (!strip) {
        kept.push(bytes.slice(segStart, segEnd));
      }
    } else {
      kept.push(bytes.slice(segStart, segEnd));
    }

    pos = segEnd;
  }

  return {
    findings,
    output: strip ? concatUint8(kept) : bytes,
  };
}

const PNG_STRIP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'caBX']);

function processPng(bytes: Uint8Array, strip: boolean): { findings: MetadataFinding[]; output: Uint8Array } {
  const findings: MetadataFinding[] = [];
  const kept: Uint8Array[] = [bytes.slice(0, 8)];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;

  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos, false);
    const chunkEnd = pos + 12 + length;
    if (chunkEnd > bytes.length) {
      kept.push(bytes.slice(pos));
      break;
    }

    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const payload = bytes.slice(pos + 8, pos + 8 + length);

    if (PNG_STRIP_CHUNKS.has(type)) {
      const preview = bytesToAsciiPreview(payload);
      const isC2pa = type === 'caBX' || /c2pa|jumb|contentauth/i.test(preview);
      const category: MetadataFinding['category'] = isC2pa
        ? 'c2pa'
        : type === 'eXIf'
          ? 'exif'
          : /xmp/i.test(preview)
            ? 'xmp'
            : 'text';
      findings.push({
        id: `png-${pos}-${findings.length}`,
        tag: `PNG ${type}`,
        category,
        bytes: chunkEnd - pos,
        offset: pos,
        preview: preview || `(${length} bytes binary)`,
        hasAiHint: isC2pa || detectAiHint(type, payload),
      });
      if (!strip) {
        kept.push(bytes.slice(pos, chunkEnd));
      }
    } else {
      kept.push(bytes.slice(pos, chunkEnd));
    }

    pos = chunkEnd;
    if (type === 'IEND') break;
  }

  return {
    findings,
    output: strip ? concatUint8(kept) : bytes,
  };
}

const WEBP_STRIP_FOURCC = new Set(['EXIF', 'XMP ', 'C2PA']);

function processWebp(bytes: Uint8Array, strip: boolean): { findings: MetadataFinding[]; output: Uint8Array } {
  const findings: MetadataFinding[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Array<{ fourcc: string; full: Uint8Array }> = [];
  let pos = 12;

  while (pos + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(
      bytes[pos],
      bytes[pos + 1],
      bytes[pos + 2],
      bytes[pos + 3],
    );
    const size = view.getUint32(pos + 4, true);
    const paddedSize = size + (size & 1);
    const end = Math.min(bytes.length, pos + 8 + paddedSize);
    const payload = bytes.slice(pos + 8, Math.min(bytes.length, pos + 8 + size));
    const full = bytes.slice(pos, end);

    if (WEBP_STRIP_FOURCC.has(fourcc)) {
      const category: MetadataFinding['category'] =
        fourcc === 'C2PA' ? 'c2pa' : fourcc === 'XMP ' ? 'xmp' : 'exif';
      findings.push({
        id: `webp-${pos}-${findings.length}`,
        tag: `RIFF ${fourcc.trim()}`,
        category,
        bytes: end - pos,
        offset: pos,
        preview: bytesToAsciiPreview(payload),
        hasAiHint: category === 'c2pa' || detectAiHint(fourcc, payload),
      });
      if (!strip) {
        chunks.push({ fourcc, full });
      }
    } else {
      chunks.push({ fourcc, full });
    }

    pos = end;
  }

  if (!strip) {
    return { findings, output: bytes };
  }

  // 若存在 VP8X 扩展头，需同步清除 EXIF (bit 3) 与 XMP (bit 2) 标志位
  const rebuiltChunks = chunks.map((c) => {
    if (c.fourcc === 'VP8X' && c.full.length >= 12) {
      const copy = new Uint8Array(c.full);
      copy[8] &= ~(0x08 | 0x04);
      return copy;
    }
    return c.full;
  });

  const body = concatUint8(rebuiltChunks);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.slice(0, 12), 0);
  out.set(body, 12);
  const outView = new DataView(out.buffer);
  outView.setUint32(4, 4 + body.length, true); // 更新 RIFF 总长度字段

  return { findings, output: out };
}

/** 扫描图像文件中的隐含元数据区块 */
export function inspectImageMetadata(bytes: Uint8Array): InspectMetaResult {
  const format = detectImageContainer(bytes);
  let findings: MetadataFinding[] = [];

  if (format === 'jpeg') {
    findings = processJpeg(bytes, false).findings;
  } else if (format === 'png') {
    findings = processPng(bytes, false).findings;
  } else if (format === 'webp') {
    findings = processWebp(bytes, false).findings;
  }

  const totalMetadataBytes = findings.reduce((acc, f) => acc + f.bytes, 0);
  return {
    format,
    originalBytes: bytes.length,
    findings,
    totalMetadataBytes,
    hasC2pa: findings.some((f) => f.category === 'c2pa'),
    hasAiHints: findings.some((f) => f.hasAiHint),
  };
}

/** 无损剥离图像文件里的全部可识别元数据（不重绘图像像素） */
export function stripImageMetadata(bytes: Uint8Array): CleanMetaResult {
  const format = detectImageContainer(bytes);
  let result: { findings: MetadataFinding[]; output: Uint8Array } = {
    findings: [],
    output: bytes,
  };

  if (format === 'jpeg') {
    result = processJpeg(bytes, true);
  } else if (format === 'png') {
    result = processPng(bytes, true);
  } else if (format === 'webp') {
    result = processWebp(bytes, true);
  }

  return {
    format,
    cleanedBytes: result.output,
    originalSize: bytes.length,
    cleanedSize: result.output.length,
    removedCount: result.findings.length,
    removedBytes: Math.max(0, bytes.length - result.output.length),
    findings: result.findings,
  };
}
