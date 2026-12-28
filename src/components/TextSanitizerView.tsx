import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  Fingerprint,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  decodeInvisibleWatermarks,
  embedInvisibleWatermark,
  inspectAndCleanText,
  type EmbedWatermarkMode,
  type TextToken,
} from '../core/privacy/textUnicode';
import { DICTIONARY, type Lang } from '../i18n';

interface TextSanitizerViewProps {
  lang: Lang;
}

type TextMode = 'embed' | 'inspect';
type ResultTab = 'xray' | 'clean';

interface CollapsedToken {
  isHidden: boolean;
  text: string;
  count: number;
  summaryTitle: string;
}

const DEFAULT_DEMO_ARTICLE_ZH = `真正的好内容，值得被看见，也值得被保护。

把这段话复制发出去，肉眼看不出任何变化，但贴到「查隐藏 & 清洗」就能立刻解出你的署名。`;

const DEFAULT_DEMO_ARTICLE_EN = `Good writing deserves to be seen and protected.

Copy and share this text anywhere—it looks completely ordinary, yet reveals your signature in Inspect & Clean.`;

/**
 * 通用剪贴板写入函数，兼容非 HTTPS 环境下的降级复制
 */
async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 剪贴板 API 受限时继续尝试传统 execCommand 降级
  }

  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '-9999px';
    helper.style.left = '-9999px';
    document.body.appendChild(helper);
    helper.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(helper);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 将连续的隐形字符归并成单枚紧凑徽章，避免透视视图出现大量刷屏编码
 */
function collapseHiddenTokens(tokens: TextToken[]): CollapsedToken[] {
  const result: CollapsedToken[] = [];
  let hiddenCount = 0;
  const hiddenDetails: string[] = [];

  const flushHidden = () => {
    if (hiddenCount === 0) return;
    const uniqueLabels = Array.from(new Set(hiddenDetails)).slice(0, 4);
    result.push({
      isHidden: true,
      text: '',
      count: hiddenCount,
      summaryTitle: `${uniqueLabels.join('、')}${hiddenDetails.length > 4 ? ' ...' : ''}`,
    });
    hiddenCount = 0;
    hiddenDetails.length = 0;
  };

  for (const tok of tokens) {
    if (tok.isHidden) {
      hiddenCount++;
      hiddenDetails.push(`${tok.codePointHex} (${tok.label})`);
    } else {
      flushHidden();
      result.push({
        isHidden: false,
        text: tok.text,
        count: 0,
        summaryTitle: '',
      });
    }
  }
  flushHidden();
  return result;
}

/**
 * 生成内置可解码的极简演示文本
 */
function buildCleanDemoText(lang: Lang): string {
  const prose =
    lang === 'zh'
      ? '这是一段看似普通的文字，其实里面藏着肉眼看不见的作者署名。'
      : 'This looks like ordinary text, yet it hides an invisible author signature inside.';
  return embedInvisibleWatermark(prose, '© GaryLee1314', 'dispersed').watermarkedText;
}

/**
 * 文字隐形水印工坊（居中单栏极简工作流）
 */
export function TextSanitizerView({ lang }: TextSanitizerViewProps) {
  const t = DICTIONARY[lang];
  const [subMode, setSubMode] = useState<TextMode>('embed');

  // 加隐形水印状态
  const [sourceProse, setSourceProse] = useState<string>(() =>
    lang === 'zh' ? DEFAULT_DEMO_ARTICLE_ZH : DEFAULT_DEMO_ARTICLE_EN,
  );
  const [signature, setSignature] = useState<string>('© GaryLee1314');
  const [embedMode, setEmbedMode] = useState<EmbedWatermarkMode>('dispersed');
  const [showEmbedMarkers, setShowEmbedMarkers] = useState(false);
  const [copiedWatermarked, setCopiedWatermarked] = useState(false);

  // 查隐藏 & 清洗状态
  const [inputText, setInputText] = useState<string>(() => buildCleanDemoText(lang));
  const [normalizeSpaces, setNormalizeSpaces] = useState(true);
  const [resultTab, setResultTab] = useState<ResultTab>('xray');
  const [copiedClean, setCopiedClean] = useState(false);

  const embedResult = useMemo(
    () => embedInvisibleWatermark(sourceProse, signature, embedMode),
    [sourceProse, signature, embedMode],
  );

  // 仅当用户主动点击“透视隐藏位置”时才计算标记位置
  const embedPreviewTokens = useMemo(() => {
    if (!showEmbedMarkers) return [];
    return collapseHiddenTokens(inspectAndCleanText(embedResult.watermarkedText).tokens);
  }, [embedResult.watermarkedText, showEmbedMarkers]);

  const report = useMemo(
    () => inspectAndCleanText(inputText, { normalizeSpaces }),
    [inputText, normalizeSpaces],
  );

  const collapsedInspectTokens = useMemo(
    () => collapseHiddenTokens(report.tokens),
    [report.tokens],
  );

  const decodedReport = useMemo(() => decodeInvisibleWatermarks(inputText), [inputText]);

  const handleCopyWatermarked = async () => {
    if (embedResult.copiesInserted === 0) return;
    const ok = await copyTextSafely(embedResult.watermarkedText);
    if (ok) {
      setCopiedWatermarked(true);
      setTimeout(() => setCopiedWatermarked(false), 1800);
    }
  };

  const handleCopyCleaned = async () => {
    const ok = await copyTextSafely(report.cleanedText);
    if (ok) {
      setCopiedClean(true);
      setTimeout(() => setCopiedClean(false), 1800);
    }
  };

  const handleSendToInspect = () => {
    setInputText(embedResult.watermarkedText);
    setResultTab('xray');
    setSubMode('inspect');
  };

  return (
    <section className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      {/* 顶部标题 + 模式胶囊 */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#F4EFE6]">{t.textTitle}</h2>
          <p className="mt-1 text-sm text-[#CFC4D6]">{t.textDesc}</p>
        </div>

        <div className="flex shrink-0 self-start rounded-xl border border-[#3B2B42] bg-[#130E16] p-1 sm:self-auto">
          <button
            type="button"
            onClick={() => setSubMode('embed')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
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
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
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
        /* ==================== 模式一：上输入、下成品单流 ==================== */
        <div className="space-y-4">
          {/* 上卡：原料输入（无水印原文 + 署名） */}
          <div className="monograph-card space-y-4 rounded-2xl p-5">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedSourceLabel}
                </label>
                {sourceProse && (
                  <button
                    type="button"
                    onClick={() => setSourceProse('')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9F8EA8] transition-colors hover:text-[#F4EFE6]"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>{t.textClearInput}</span>
                  </button>
                )}
              </div>
              <textarea
                value={sourceProse}
                onChange={(e) => setSourceProse(e.target.value)}
                rows={4}
                placeholder={
                  lang === 'zh'
                    ? '输入或粘贴要保护的原文，下方将实时生成带隐形水印的成品...'
                    : 'Enter your original text here...'
                }
                className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 text-sm leading-relaxed text-[#F4EFE6] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label className="mb-1.5 block text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedSigLabel}
                </label>
                <input
                  type="text"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder={t.textEmbedSigPlaceholder}
                  className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] px-3.5 py-2 text-sm text-[#E5A93C] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-5">
                <span className="mb-1.5 block text-xs font-semibold text-[#F4EFE6]">
                  {t.textEmbedModeLabel}
                </span>
                <div className="grid grid-cols-2 rounded-xl border border-[#3B2B42] bg-[#130E16] p-1">
                  <button
                    type="button"
                    onClick={() => setEmbedMode('dispersed')}
                    className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      embedMode === 'dispersed'
                        ? 'bg-[#3B2B42] text-[#E5A93C]'
                        : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                    }`}
                  >
                    {t.textEmbedDispersed}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmbedMode('single')}
                    className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      embedMode === 'single'
                        ? 'bg-[#3B2B42] text-[#E5A93C]'
                        : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                    }`}
                  >
                    {t.textEmbedSingle}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 下卡：带水印成品（用户直接拖选此处复制或点按钮复制都是真带水印文本） */}
          {embedResult.copiesInserted > 0 && (
            <div className="monograph-card space-y-3.5 rounded-2xl border border-[#E5A93C]/30 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-[#E5A93C]" />
                  <span className="text-xs font-semibold text-[#F4EFE6]">
                    {t.textEmbedOutputLabel}
                  </span>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                    {t.textEmbedReadyNote} {embedResult.copiesInserted} {t.textEmbedCopiesUnit} · +
                    {embedResult.hiddenCharsAdded} {t.textEmbedCharsUnit}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowEmbedMarkers((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    showEmbedMarkers
                      ? 'border-[#E5A93C] bg-[#E5A93C]/15 text-[#E5A93C]'
                      : 'border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:text-[#F4EFE6]'
                  }`}
                >
                  {showEmbedMarkers ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  <span>{t.textEmbedShowMarkers}</span>
                </button>
              </div>

              {showEmbedMarkers ? (
                <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 text-sm leading-relaxed text-[#CFC4D6]">
                  {embedPreviewTokens.map((tok, i) =>
                    tok.isHidden ? (
                      <span
                        key={i}
                        title={tok.summaryTitle}
                        className="mx-0.5 inline-flex items-center gap-0.5 rounded border border-[#E5A93C]/50 bg-[#E5A93C]/20 px-1.5 py-0.2 align-middle font-mono text-[11px] font-semibold text-[#E5A93C]"
                      >
                        <Lock className="h-2.5 w-2.5" />
                        <span>×{tok.count}</span>
                      </span>
                    ) : (
                      <span key={i}>{tok.text}</span>
                    ),
                  )}
                </div>
              ) : (
                <textarea
                  readOnly
                  value={embedResult.watermarkedText}
                  rows={4}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 text-sm leading-relaxed text-[#F4EFE6] focus:border-[#E5A93C]/60 focus:outline-none"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div>
                  {embedResult.protectedBlocksSkipped > 0 && (
                    <span className="text-[11px] text-[#9F8EA8]">
                      {t.textEmbedBlocksSkipped} ×{embedResult.protectedBlocksSkipped}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleSendToInspect}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#894CAA] bg-[#894CAA]/15 px-4 py-2 text-xs font-semibold text-[#D8ACEE] transition-colors hover:bg-[#894CAA]/30"
                  >
                    <span>{t.textEmbedVerify}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyWatermarked}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5A93C] px-5 py-2 text-xs font-bold text-[#18111B] transition-colors hover:bg-[#f0ba59]"
                  >
                    {copiedWatermarked ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    <span>{copiedWatermarked ? t.copied : t.textEmbedCopy}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ==================== 模式二：上下两卡流（粘贴 -> 结果） ==================== */
        <div className="space-y-4">
          {/* 上卡：待检测输入 */}
          <div className="monograph-card space-y-3 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4EFE6]">
                {t.textInspectPrompt}
              </span>

              <div className="flex items-center gap-2">
                {inputText && (
                  <button
                    type="button"
                    onClick={() => setInputText('')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[#9F8EA8] transition-colors hover:text-[#F4EFE6]"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>{t.textClearInput}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setInputText(buildCleanDemoText(lang))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2B42] bg-[#211725] px-3 py-1.5 text-xs font-medium text-[#CFC4D6] transition-colors hover:border-[#E5A93C] hover:text-[#F4EFE6]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#E5A93C]" />
                  <span>{t.textLoadDemo}</span>
                </button>
              </div>
            </div>

            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={t.textPlaceholder}
              rows={4}
              className="w-full rounded-xl border border-[#3B2B42] bg-[#130E16] p-3.5 text-sm leading-relaxed text-[#F4EFE6] placeholder-[#9F8EA8]/60 focus:border-[#894CAA] focus:outline-none"
            />
          </div>

          {/* 下卡：解码结论 + 透视/纯文本切换 + 一键复制 */}
          {inputText.trim().length > 0 && (
            <div className="monograph-card space-y-4 rounded-2xl p-5">
              {/* 醒目的解码署名结果条（若有） */}
              {decodedReport.found && (
                <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E5A93C]/45 bg-[#E5A93C]/10 px-4 py-3">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-[#E5A93C]" />
                  <span className="text-xs font-semibold text-[#E5A93C]">
                    {t.textDecodedTitle}:
                  </span>
                  {decodedReport.signatures.map((item) => (
                    <span
                      key={item.signature}
                      className="rounded-lg border border-[#E5A93C]/40 bg-[#18111B] px-2.5 py-0.5 font-mono text-sm font-bold text-[#F4EFE6]"
                    >
                      {item.signature}
                      {item.occurrences > 1 && (
                        <span className="ml-1.5 text-xs font-normal text-[#E5A93C]">
                          ×{item.occurrences}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {/* 状态切换栏 + 复制干净文本 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex rounded-lg border border-[#3B2B42] bg-[#130E16] p-0.5">
                    <button
                      type="button"
                      onClick={() => setResultTab('xray')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        resultTab === 'xray'
                          ? 'bg-[#3B2B42] text-[#F4EFE6]'
                          : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                      }`}
                    >
                      {t.textInspectTabXray}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResultTab('clean')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        resultTab === 'clean'
                          ? 'bg-[#3B2B42] text-[#F4EFE6]'
                          : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
                      }`}
                    >
                      {t.textInspectTabClean}
                    </button>
                  </div>

                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                      report.hiddenCount > 0
                        ? 'border border-[#E5A93C]/35 bg-[#E5A93C]/10 text-[#E5A93C]'
                        : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {report.hiddenCount > 0
                      ? `${t.textHiddenFound}: ${report.hiddenCount}`
                      : t.textCleanReady}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#9F8EA8] hover:text-[#CFC4D6]">
                    <input
                      type="checkbox"
                      checked={normalizeSpaces}
                      onChange={(e) => setNormalizeSpaces(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[#553F60] bg-[#130E16] accent-[#894CAA]"
                    />
                    <span>{t.textNormalizeSpaces}</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleCopyCleaned}
                    disabled={!report.cleanedText}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#894CAA] px-4 py-2 text-xs font-semibold text-[#F4EFE6] transition-colors hover:bg-[#9c5bbf] disabled:opacity-40"
                  >
                    {copiedClean ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedClean ? t.copied : t.textClear}</span>
                  </button>
                </div>
              </div>

              {/* 单一内容展示区：透视位置 OR 干净纯文本 */}
              {resultTab === 'xray' ? (
                <div className="min-h-[120px] whitespace-pre-wrap break-words rounded-xl border border-[#3B2B42] bg-[#130E16] p-4 text-sm leading-relaxed text-[#CFC4D6]">
                  {collapsedInspectTokens.map((tok, i) =>
                    tok.isHidden ? (
                      <span
                        key={i}
                        title={tok.summaryTitle}
                        className="mx-0.5 inline-flex items-center gap-0.5 rounded border border-rose-500/50 bg-rose-500/20 px-1.5 py-0.2 align-middle font-mono text-[11px] font-semibold text-rose-300"
                      >
                        ×{tok.count}
                      </span>
                    ) : (
                      <span key={i}>{tok.text}</span>
                    ),
                  )}
                </div>
              ) : (
                <div className="min-h-[120px] whitespace-pre-wrap break-words rounded-xl border border-[#3B2B42] bg-[#130E16] p-4 text-sm leading-relaxed text-[#F4EFE6]">
                  {report.cleanedText}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
