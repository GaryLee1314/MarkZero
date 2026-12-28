import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Eye,
  Fingerprint,
  Lock,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  buildDemoWatermarkedText,
  decodeInvisibleWatermarks,
  embedInvisibleWatermark,
  inspectAndCleanText,
  type EmbedWatermarkMode,
} from '../core/privacy/textUnicode';
import { DICTIONARY, type Lang } from '../i18n';

interface TextSanitizerViewProps {
  lang: Lang;
}

type TextMode = 'inspect' | 'embed';

const DEFAULT_DEMO_ARTICLE_ZH = `在构建纯浏览器端侧工具时，隐私与性能并不是非此即彼的选择。通过 Web Workers 隔离重型算力，我们可以在零服务端成本下提供流畅体验。

\`\`\`ts
// 代码块内部绝不会被插入隐形字符，读者复制可直接运行
console.log("Safe code block");
\`\`\`

欢迎将这段带有版权指纹的文字任意裁剪其中一段，再送到「透视解码与清洗」页面验证防摘抄溯源效果。`;

const DEFAULT_DEMO_ARTICLE_EN = `When building client-side developer tools, strict privacy and smooth 60fps performance go hand in hand. By isolating heavy compute inside Web Workers, zero server cost becomes practical.

\`\`\`ts
// Code blocks are automatically skipped so copied snippets never break
console.log("Safe code block");
\`\`\`

Try copying any excerpt of this text into the Inspector tab to decode the hidden copyright signature.`;

/**
 * 文本隐形水印工坊（透视解码清洗 + 零宽版权水印嵌入）
 */
export function TextSanitizerView({ lang }: TextSanitizerViewProps) {
  const t = DICTIONARY[lang];
  const [subMode, setSubMode] = useState<TextMode>('embed');

  // 透视与清洗状态
  const [inputText, setInputText] = useState<string>(() => buildDemoWatermarkedText());
  const [normalizeSpaces, setNormalizeSpaces] = useState(true);
  const [copiedClean, setCopiedClean] = useState(false);

  // 嵌入防抄袭署名状态
  const [sourceProse, setSourceProse] = useState<string>(() =>
    lang === 'zh' ? DEFAULT_DEMO_ARTICLE_ZH : DEFAULT_DEMO_ARTICLE_EN,
  );
  const [signature, setSignature] = useState<string>('© GaryLee1314');
  const [embedMode, setEmbedMode] = useState<EmbedWatermarkMode>('dispersed');
  const [copiedWatermarked, setCopiedWatermarked] = useState(false);

  const report = useMemo(
    () => inspectAndCleanText(inputText, { normalizeSpaces }),
    [inputText, normalizeSpaces],
  );

  const decodedReport = useMemo(() => decodeInvisibleWatermarks(inputText), [inputText]);

  const embedResult = useMemo(
    () => embedInvisibleWatermark(sourceProse, signature, embedMode),
    [sourceProse, signature, embedMode],
  );

  const handleCopyCleaned = async () => {
    try {
      await navigator.clipboard.writeText(report.cleanedText);
      setCopiedClean(true);
      setTimeout(() => setCopiedClean(false), 1800);
    } catch {
      // 忽略无剪贴板权限错误
    }
  };

  const handleCopyWatermarked = async () => {
    try {
      await navigator.clipboard.writeText(embedResult.watermarkedText);
      setCopiedWatermarked(true);
      setTimeout(() => setCopiedWatermarked(false), 1800);
    } catch {
      // 忽略无剪贴板权限错误
    }
  };

  const handleSendToInspect = () => {
    setInputText(embedResult.watermarkedText);
    setSubMode('inspect');
  };

  return (
    <section className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      {/* 标题与子模式切换 */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#F4EFE6] sm:text-3xl">
            {t.textTitle}
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#CFC4D6]">{t.textDesc}</p>
        </div>

        <div className="flex self-start rounded-xl border border-[#3B2B42] bg-[#130E16] p-1 sm:self-auto">
          <button
            type="button"
            onClick={() => setSubMode('embed')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subMode === 'embed'
                ? 'bg-[#894CAA] text-[#F4EFE6]'
                : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
            }`}
          >
            <Fingerprint className="h-3.5 w-3.5" />
            <span>{t.textModeEmbed}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubMode('inspect')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subMode === 'inspect'
                ? 'bg-[#894CAA] text-[#F4EFE6]'
                : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{t.textModeInspect}</span>
          </button>
        </div>
      </div>

      {subMode === 'embed' ? (
        /* ==================== 模式一：嵌入防抄袭隐形水印 ==================== */
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textEmbedStatsCopies}</div>
              <div className="mt-1 font-display text-2xl font-bold text-[#E5A93C]">
                {embedResult.copiesInserted}
              </div>
            </div>
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textEmbedStatsAdded}</div>
              <div className="mt-1 font-display text-2xl font-bold text-[#D8ACEE]">
                {embedResult.hiddenCharsAdded}
              </div>
            </div>
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textEmbedStatsSkipped}</div>
              <div className="mt-1 font-display text-2xl font-bold text-emerald-400">
                {embedResult.protectedBlocksSkipped}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* 左侧参数与正文输入 */}
            <div className="monograph-card space-y-4 rounded-2xl p-5 lg:col-span-6">
              <div>
                <label className="mb-1.5 block font-mono text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedSigLabel}
                </label>
                <input
                  type="text"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder={t.textEmbedSigPlaceholder}
                  className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] px-3.5 py-2.5 font-mono text-xs text-[#E5A93C] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
                />
              </div>

              <div>
                <span className="mb-1.5 block font-mono text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedModeLabel}
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#3B2B42] bg-[#130E16] p-2.5 text-xs text-[#CFC4D6]">
                    <input
                      type="radio"
                      name="embed-mode"
                      checked={embedMode === 'dispersed'}
                      onChange={() => setEmbedMode('dispersed')}
                      className="accent-[#E5A93C]"
                    />
                    <span>{t.textEmbedDispersed}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#3B2B42] bg-[#130E16] p-2.5 text-xs text-[#CFC4D6]">
                    <input
                      type="radio"
                      name="embed-mode"
                      checked={embedMode === 'single'}
                      onChange={() => setEmbedMode('single')}
                      className="accent-[#E5A93C]"
                    />
                    <span>{t.textEmbedSingle}</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block font-mono text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedSourceLabel}
                </label>
                <textarea
                  value={sourceProse}
                  onChange={(e) => setSourceProse(e.target.value)}
                  rows={8}
                  className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 font-mono text-xs leading-relaxed text-[#F4EFE6] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
                />
              </div>
            </div>

            {/* 右侧带水印输出预览与操作 */}
            <div className="monograph-card flex flex-col justify-between space-y-4 rounded-2xl p-5 lg:col-span-6">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#F4EFE6]">
                    <Lock className="h-3.5 w-3.5 text-[#E5A93C]" />
                    <span>{t.textEmbedOutputLabel}</span>
                  </span>
                </div>
                <textarea
                  readOnly
                  value={embedResult.watermarkedText}
                  rows={11}
                  className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 font-mono text-xs leading-relaxed text-[#CFC4D6] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handleCopyWatermarked}
                  disabled={embedResult.copiesInserted === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5A93C] py-3 text-xs font-bold text-[#18111B] transition-colors hover:bg-[#f0ba59] disabled:opacity-40"
                >
                  {copiedWatermarked ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  <span>{copiedWatermarked ? t.copied : t.textEmbedCopy}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSendToInspect}
                  disabled={embedResult.copiesInserted === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#894CAA] bg-[#894CAA]/20 py-3 text-xs font-semibold text-[#D8ACEE] transition-colors hover:bg-[#894CAA]/35 disabled:opacity-40"
                >
                  <span>{t.textEmbedVerify}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ==================== 模式二：透视、解码版权署名与一键清洗 ==================== */
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setInputText(buildDemoWatermarkedText())}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#211725] px-3 py-2 text-xs font-medium text-[#CFC4D6] transition-colors hover:border-[#E5A93C] hover:text-[#F4EFE6]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#E5A93C]" />
              <span>{t.textLoadDemo}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyCleaned}
              disabled={!report.cleanedText}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#894CAA] px-4 py-2 text-xs font-semibold text-[#F4EFE6] transition-colors hover:bg-[#9c5bbf] disabled:opacity-40"
            >
              {copiedClean ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedClean ? t.copied : t.textClear}</span>
            </button>
          </div>

          {/* 若解码出 MarkZero 版权署名则高亮提示 */}
          {decodedReport.found && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5A93C]/50 bg-[#E5A93C]/10 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#E5A93C]" />
                <div>
                  <div className="font-mono text-xs font-semibold text-[#E5A93C]">
                    {t.textDecodedTitle}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {decodedReport.signatures.map((item) => (
                      <span
                        key={item.signature}
                        className="rounded border border-[#E5A93C]/40 bg-[#18111B] px-2.5 py-1 font-mono text-xs font-bold text-[#F4EFE6]"
                      >
                        {item.signature}
                        <span className="ml-2 text-[11px] font-normal text-[#E5A93C]">
                          ×{item.occurrences}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 统计指标卡 */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textStatTotal}</div>
              <div className="mt-1 font-display text-2xl font-bold text-[#F4EFE6]">
                {report.totalCodePoints}
              </div>
            </div>
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textStatHidden}</div>
              <div
                className={`mt-1 font-display text-2xl font-bold ${
                  report.hiddenCount > 0 ? 'text-[#E5A93C]' : 'text-emerald-400'
                }`}
              >
                {report.hiddenCount}
              </div>
            </div>
            <div className="monograph-card rounded-xl p-4">
              <div className="font-mono text-xs text-[#9F8EA8]">{t.textStatSpaces}</div>
              <div className="mt-1 font-display text-2xl font-bold text-[#D8ACEE]">
                {report.spaceHomoglyphCount}
              </div>
            </div>
          </div>

          {/* 控制选项 + 输入框 */}
          <div className="monograph-card rounded-2xl p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#CFC4D6]">
                <input
                  type="checkbox"
                  checked={normalizeSpaces}
                  onChange={(e) => setNormalizeSpaces(e.target.checked)}
                  className="h-4 w-4 rounded border-[#553F60] bg-[#130E16] accent-[#894CAA]"
                />
                <span>{t.textNormalizeSpaces}</span>
              </label>

              {report.byCodePoint.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {report.byCodePoint.map((item) => (
                    <span
                      key={item.hex}
                      className="rounded border border-[#E5A93C]/40 bg-[#E5A93C]/10 px-2 py-0.5 font-mono text-[11px] text-[#E5A93C]"
                      title={item.label}
                    >
                      {item.hex} ×{item.count}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={t.textPlaceholder}
              rows={5}
              className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 font-mono text-xs leading-relaxed text-[#F4EFE6] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
            />
          </div>

          {/* 双栏对比：隐形字符透视视图 vs 清洗后纯文本 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="monograph-card rounded-2xl p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#F4EFE6]">
                <Eye className="h-4 w-4 text-[#E5A93C]" />
                <span>{t.textVisualTitle}</span>
              </div>
              <div className="min-h-[160px] whitespace-pre-wrap break-words rounded-xl border border-[#3B2B42] bg-[#130E16] p-4 font-mono text-xs leading-loose text-[#CFC4D6]">
                {report.tokens.map((tok, i) =>
                  tok.isHidden ? (
                    <span
                      key={i}
                      title={tok.label}
                      className="mx-0.5 inline-block rounded border border-rose-500/50 bg-rose-500/20 px-1 py-0.2 text-[10px] font-semibold text-rose-300"
                    >
                      {tok.codePointHex}
                    </span>
                  ) : (
                    <span key={i}>{tok.text}</span>
                  ),
                )}
              </div>
            </div>

            <div className="monograph-card rounded-2xl p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#F4EFE6]">
                <Wand2 className="h-4 w-4 text-[#D8ACEE]" />
                <span>{t.textCleanedTitle}</span>
              </div>
              <div className="min-h-[160px] whitespace-pre-wrap break-words rounded-xl border border-[#3B2B42] bg-[#130E16] p-4 font-mono text-xs leading-loose text-[#F4EFE6]">
                {report.cleanedText}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
