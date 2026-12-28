/**
 * Layer A 隐形文本水印检测与清除引擎（纯浏览器端实现）
 *
 * 覆盖码位类别（参考 guillaumemeyer/watermarks-remover Unicode 清洗规范）：
 * 1. 零宽控制符与不可见分隔符（ZWSP U+200B, ZWNJ U+200C, ZWJ U+200D, Word Joiner U+2060, BOM U+FEFF, Soft Hyphen U+00AD 等）
 * 2. 双向排版控制符（Bidi: LRM/RLM/LRE/RLE/PDF/LRO/RLO/LRI/RLI/FSI/PDI）
 * 3. 变体选择符（FE00–FE0F 与增补平面 E0100–E01EF）
 * 4. Tag 隐写区与保留可忽略码位（E0000–E007F, E0080–E00FF 等）与 Unicode 66 个永久非字符
 * 5. 16 种异形空格同形字（NBSP U+00A0, Em/En Space U+2000–U+200A, 全角空格 U+3000 等）
 */

export type InvisibleCharCategory =
  | 'zero-width'
  | 'bidi'
  | 'variation'
  | 'tag-reserved'
  | 'space-homoglyph';

export interface TextToken {
  text: string;
  isHidden: boolean;
  codePointHex?: string;
  label?: string;
  category?: InvisibleCharCategory;
}

export interface TextInspectReport {
  totalCodePoints: number;
  hiddenCount: number;
  spaceHomoglyphCount: number;
  byCategory: Record<InvisibleCharCategory, number>;
  byCodePoint: Array<{ hex: string; label: string; category: InvisibleCharCategory; count: number }>;
  tokens: TextToken[];
  cleanedText: string;
}

const ZERO_WIDTH_MAP: Record<number, string> = {
  0x00ad: 'SHY (软连字符)',
  0x034f: 'CGJ (组合字形连接符)',
  0x061c: 'ALM (阿拉伯字母标记)',
  0x115f: 'HCF (韩文初声填充)',
  0x1160: 'HJF (韩文中声填充)',
  0x17b4: 'KVAQ (高棉元音)',
  0x17b5: 'KVAA (高棉元音)',
  0x180e: 'MVS (蒙古文元音分隔)',
  0x200b: 'ZWSP (零宽空格)',
  0x200c: 'ZWNJ (零宽非连字)',
  0x200d: 'ZWJ (零宽连字)',
  0x2060: 'WJ (词连接符)',
  0x2061: 'FA (函数应用)',
  0x2062: 'IT (不可见乘号)',
  0x2063: 'IS (不可见分隔符)',
  0x2064: 'IP (不可见加号)',
  0x3164: 'HF (韩文空白填充)',
  0xfeff: 'BOM / ZWNBSP',
  0xffa0: 'HWHF (半宽填充符)',
};

const BIDI_MAP: Record<number, string> = {
  0x200e: 'LRM (左至右标记)',
  0x200f: 'RLM (右至左标记)',
  0x202a: 'LRE (左至右嵌入)',
  0x202b: 'RLE (右至左嵌入)',
  0x202c: 'PDF (弹出方向格式)',
  0x202d: 'LRO (左至右覆盖)',
  0x202e: 'RLO (右至左覆盖)',
  0x2066: 'LRI (左至右隔离)',
  0x2067: 'RLI (右至左隔离)',
  0x2068: 'FSI (首强隔离)',
  0x2069: 'PDI (弹出方向隔离)',
};

const SPACE_HOMOGLYPHS: Record<number, string> = {
  0x00a0: 'NBSP (不间断空格)',
  0x1680: 'Ogham Space',
  0x2000: 'En Quad',
  0x2001: 'Em Quad',
  0x2002: 'En Space',
  0x2003: 'Em Space',
  0x2004: 'Three-Per-Em',
  0x2005: 'Four-Per-Em',
  0x2006: 'Six-Per-Em',
  0x2007: 'Figure Space',
  0x2008: 'Punctuation Space',
  0x2009: 'Thin Space',
  0x200a: 'Hair Space',
  0x202f: 'NNBSP (窄不间断空格)',
  0x205f: 'MMSP (数学中空格)',
  0x3000: 'Ideographic Space (全角空格)',
};

function isNoncharacter(cp: number): boolean {
  if (cp >= 0xfdd0 && cp <= 0xfdef) return true;
  return (cp & 0xffff) === 0xfffe || (cp & 0xffff) === 0xffff;
}

function classifyCodePoint(
  cp: number,
  options: { normalizeSpaces: boolean },
): { category: InvisibleCharCategory; label: string; replacement: string } | null {
  if (cp in ZERO_WIDTH_MAP) {
    return { category: 'zero-width', label: ZERO_WIDTH_MAP[cp], replacement: '' };
  }
  if (cp in BIDI_MAP) {
    return { category: 'bidi', label: BIDI_MAP[cp], replacement: '' };
  }
  if ((cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) {
    return { category: 'variation', label: 'VS (变体选择符)', replacement: '' };
  }
  if (
    cp === 0x2065 ||
    (cp >= 0x206a && cp <= 0x206f) ||
    (cp >= 0xfff0 && cp <= 0xfffb) ||
    (cp >= 0xe0000 && cp <= 0xe00ff) ||
    (cp >= 0xe01f0 && cp <= 0xe0fff) ||
    isNoncharacter(cp)
  ) {
    return { category: 'tag-reserved', label: 'Tag / Reserved Ignorable', replacement: '' };
  }
  if (options.normalizeSpaces && cp in SPACE_HOMOGLYPHS) {
    return { category: 'space-homoglyph', label: SPACE_HOMOGLYPHS[cp], replacement: ' ' };
  }
  return null;
}

/** 扫描并清洗文本中的隐形 Unicode 水印标记 */
export function inspectAndCleanText(
  input: string,
  options: { normalizeSpaces?: boolean } = {},
): TextInspectReport {
  const normalizeSpaces = options.normalizeSpaces ?? true;
  const tokens: TextToken[] = [];
  const byCategory: Record<InvisibleCharCategory, number> = {
    'zero-width': 0,
    bidi: 0,
    variation: 0,
    'tag-reserved': 0,
    'space-homoglyph': 0,
  };
  const cpCounter = new Map<
    string,
    { hex: string; label: string; category: InvisibleCharCategory; count: number }
  >();

  let buffer = '';
  let cleaned = '';
  let totalCodePoints = 0;
  let hiddenCount = 0;
  let spaceHomoglyphCount = 0;

  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    totalCodePoints++;
    const hit = classifyCodePoint(cp, { normalizeSpaces });

    if (!hit) {
      buffer += ch;
      cleaned += ch;
      continue;
    }

    if (buffer) {
      tokens.push({ text: buffer, isHidden: false });
      buffer = '';
    }

    const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    byCategory[hit.category]++;
    hiddenCount++;
    if (hit.category === 'space-homoglyph') {
      spaceHomoglyphCount++;
    }

    const existing = cpCounter.get(hex);
    if (existing) {
      existing.count++;
    } else {
      cpCounter.set(hex, { hex, label: hit.label, category: hit.category, count: 1 });
    }

    tokens.push({
      text: ch,
      isHidden: true,
      codePointHex: hex,
      label: hit.label,
      category: hit.category,
    });
    cleaned += hit.replacement;
  }

  if (buffer) {
    tokens.push({ text: buffer, isHidden: false });
  }

  return {
    totalCodePoints,
    hiddenCount,
    spaceHomoglyphCount,
    byCategory,
    byCodePoint: Array.from(cpCounter.values()).sort((a, b) => b.count - a.count),
    tokens,
    cleanedText: cleaned,
  };
}

/** 生成用于展示的内置含隐形水印测试文本 */
export function buildDemoWatermarkedText(): string {
  return (
    'Artificial\u200b Intelligence\u200c content\u200d provenance\u2060 watermarking\u202e\u202c ' +
    'embed\u00a0covert\u2003tracking\u2009tags\uFEFF across\u200b paragraphs.\n' +
    '这段示例文本中隐藏了\u200b零宽空格、\u200c零宽非连字、\u00a0不间断空格以及\u2003异形全角/宽空格\u200b等隐形标记。'
  );
}

// ==================== 零宽隐形版权水印编码与解码 ====================

const FRAME_BOUNDARY = '\u2063';
const QUAD_ALPHABET = ['\u200b', '\u200c', '\u200d', '\u2060'] as const;
const QUAD_INDEX_MAP: Record<string, number> = {
  '\u200b': 0,
  '\u200c': 1,
  '\u200d': 2,
  '\u2060': 3,
};

export type EmbedWatermarkMode = 'dispersed' | 'single';

export interface EmbedWatermarkResult {
  watermarkedText: string;
  signature: string;
  copiesInserted: number;
  hiddenCharsAdded: number;
  protectedBlocksSkipped: number;
}

export interface DecodedWatermarkResult {
  found: boolean;
  signatures: Array<{ signature: string; occurrences: number }>;
  totalValidFrames: number;
}

/** 计算简单 8 位校验和，避免随机零宽干扰字符被误解码为乱码 */
function computeChecksum8(bytes: Uint8Array): number {
  let hash = 0x5a;
  for (let i = 0; i < bytes.length; i++) {
    hash = ((hash ^ bytes[i]) * 31 + 17) & 0xff;
  }
  return hash;
}

/** 将版权署名编码为四进制零宽字符串帧 */
function encodeSignatureFrame(signature: string): string {
  const raw = new TextEncoder().encode(signature);
  const payload = raw.length > 250 ? raw.subarray(0, 250) : raw;
  const packet = new Uint8Array(2 + payload.length);
  packet[0] = payload.length;
  packet.set(payload, 1);
  packet[packet.length - 1] = computeChecksum8(payload);

  let body = '';
  for (let i = 0; i < packet.length; i++) {
    const b = packet[i];
    body +=
      QUAD_ALPHABET[(b >> 6) & 0x03] +
      QUAD_ALPHABET[(b >> 4) & 0x03] +
      QUAD_ALPHABET[(b >> 2) & 0x03] +
      QUAD_ALPHABET[b & 0x03];
  }
  return FRAME_BOUNDARY + body + FRAME_BOUNDARY;
}

/** 扫描文本中受保护区间（Markdown 代码块、行内代码与 URL），绝不向其中注入零宽字符 */
function findProtectedRanges(text: string): {
  ranges: Array<[number, number]>;
  codeBlockCount: number;
} {
  const ranges: Array<[number, number]> = [];
  let codeBlockCount = 0;
  const pattern = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s)>\]"']+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
    if (match[0].startsWith('`')) {
      codeBlockCount++;
    }
  }
  return { ranges, codeBlockCount };
}

function isInsideProtectedRange(index: number, ranges: Array<[number, number]>): boolean {
  for (let i = 0; i < ranges.length; i++) {
    if (index > ranges[i][0] && index < ranges[i][1]) {
      return true;
    }
  }
  return false;
}

/**
 * 向正文中嵌入肉眼不可见的版权水印字符
 * - 默认采用多段分散冗余模式，防止他人仅摘抄其中某一段时丢失标记；
 * - 自动避开 Markdown 代码块、行内代码及 URL，确保技术文章复制代码不报错。
 */
export function embedInvisibleWatermark(
  plainText: string,
  signature: string,
  mode: EmbedWatermarkMode = 'dispersed',
): EmbedWatermarkResult {
  const trimmedSig = signature.trim();
  if (!plainText || !trimmedSig) {
    return {
      watermarkedText: plainText,
      signature: trimmedSig,
      copiesInserted: 0,
      hiddenCharsAdded: 0,
      protectedBlocksSkipped: 0,
    };
  }

  // 先清除已有零宽字符，避免旧水印和本次新水印帧边界互相污染
  const cleanSource = inspectAndCleanText(plainText, { normalizeSpaces: false }).cleanedText;
  const frame = encodeSignatureFrame(trimmedSig);
  const { ranges, codeBlockCount } = findProtectedRanges(cleanSource);

  // 收集安全插入点（非空白可见字符之后且不在受保护代码块/URL 内）
  const safeSlots: number[] = [];
  for (let i = 0; i < cleanSource.length; i++) {
    const ch = cleanSource[i];
    if (/\s/.test(ch)) continue;
    const insertAt = i + 1;
    if (!isInsideProtectedRange(insertAt, ranges)) {
      safeSlots.push(insertAt);
    }
  }

  if (safeSlots.length === 0) {
    // 若整段文本皆为代码块或空白，直接附加在末尾（不破坏代码内部）
    return {
      watermarkedText: cleanSource + frame,
      signature: trimmedSig,
      copiesInserted: 1,
      hiddenCharsAdded: frame.length,
      protectedBlocksSkipped: codeBlockCount,
    };
  }

  const chosenSlots: number[] = [];
  if (mode === 'single' || safeSlots.length < 24) {
    chosenSlots.push(safeSlots[Math.min(safeSlots.length - 1, Math.floor(safeSlots.length * 0.25))]);
  } else {
    // 按正文规模均匀嵌入 2~5 份完整冗余副本，覆盖不同段落
    const targetCopies = Math.min(5, Math.max(2, Math.floor(safeSlots.length / 60)));
    for (let k = 0; k < targetCopies; k++) {
      const idx = Math.floor(((k + 0.5) / targetCopies) * safeSlots.length);
      const pos = safeSlots[idx];
      if (!chosenSlots.includes(pos)) {
        chosenSlots.push(pos);
      }
    }
  }

  chosenSlots.sort((a, b) => a - b);
  let output = '';
  let last = 0;
  for (const slot of chosenSlots) {
    output += cleanSource.slice(last, slot) + frame;
    last = slot;
  }
  output += cleanSource.slice(last);

  return {
    watermarkedText: output,
    signature: trimmedSig,
    copiesInserted: chosenSlots.length,
    hiddenCharsAdded: chosenSlots.length * frame.length,
    protectedBlocksSkipped: codeBlockCount,
  };
}

/** 从任意文本（含部分摘抄的片段）中解码并校验隐藏的零宽版权署名 */
export function decodeInvisibleWatermarks(input: string): DecodedWatermarkResult {
  if (!input.includes(FRAME_BOUNDARY)) {
    return { found: false, signatures: [], totalValidFrames: 0 };
  }

  const parts = input.split(FRAME_BOUNDARY);
  const sigCount = new Map<string, number>();
  let totalValidFrames = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  // 成对定界符之间的区域才可能是有效编码帧
  for (let i = 1; i < parts.length - 1; i++) {
    const rawSegment = parts[i];
    if (!rawSegment) continue;

    // 过滤出四进制零宽字母表，任何杂入正常正文字符的残片直接跳过
    const digits: number[] = [];
    let validQuadStream = true;
    for (const ch of rawSegment) {
      if (ch in QUAD_INDEX_MAP) {
        digits.push(QUAD_INDEX_MAP[ch]);
      } else {
        validQuadStream = false;
        break;
      }
    }

    if (!validQuadStream || digits.length < 12 || digits.length % 4 !== 0) {
      continue;
    }

    const bytes = new Uint8Array(digits.length / 4);
    for (let b = 0; b < bytes.length; b++) {
      const q = b * 4;
      bytes[b] = (digits[q] << 6) | (digits[q + 1] << 4) | (digits[q + 2] << 2) | digits[q + 3];
    }

    const expectedLen = bytes[0];
    if (expectedLen === 0 || bytes.length !== expectedLen + 2) {
      continue;
    }

    const payload = bytes.subarray(1, 1 + expectedLen);
    const checksum = bytes[bytes.length - 1];
    if (computeChecksum8(payload) !== checksum) {
      continue;
    }

    try {
      const sig = decoder.decode(payload);
      if (sig) {
        totalValidFrames++;
        sigCount.set(sig, (sigCount.get(sig) ?? 0) + 1);
      }
    } catch {
      // 忽略无效 UTF-8
    }
  }

  const signatures = Array.from(sigCount.entries())
    .map(([signature, occurrences]) => ({ signature, occurrences }))
    .sort((a, b) => b.occurrences - a.occurrences);

  return {
    found: signatures.length > 0,
    signatures,
    totalValidFrames,
  };
}
