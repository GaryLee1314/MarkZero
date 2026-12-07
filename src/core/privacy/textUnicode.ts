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
