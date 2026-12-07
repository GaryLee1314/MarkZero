import { useMemo, useState } from 'react';
import { Check, Copy, Eye, Sparkles, Wand2 } from 'lucide-react';
import {
  buildDemoWatermarkedText,
  inspectAndCleanText,
} from '../core/privacy/textUnicode';
import { DICTIONARY, type Lang } from '../i18n';

interface TextSanitizerViewProps {
  lang: Lang;
}

/**
 * Layer A 隐形文本水印“照妖镜”视图
 * 实时逐码位扫描并高亮展示隐藏在文本中的零宽字符、Bidi 方向符与异形空格
 */
export function TextSanitizerView({ lang }: TextSanitizerViewProps) {
  const t = DICTIONARY[lang];
  const [inputText, setInputText] = useState<string>(() => buildDemoWatermarkedText());
  const [normalizeSpaces, setNormalizeSpaces] = useState(true);
  const [copied, setCopied] = useState(false);

  const report = useMemo(
    () => inspectAndCleanText(inputText, { normalizeSpaces }),
    [inputText, normalizeSpaces],
  );

  const handleCopyCleaned = async () => {
    try {
      await navigator.clipboard.writeText(report.cleanedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // 忽略无剪贴板权限错误
    }
  };

  return (
    <section className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#F4EFE6] sm:text-3xl">
            {t.textTitle}
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#CFC4D6]">{t.textDesc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? t.copied : t.textClear}</span>
          </button>
        </div>
      </div>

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
    </section>
  );
}
