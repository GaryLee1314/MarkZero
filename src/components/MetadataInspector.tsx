import { AlertTriangle, CheckCircle2, FileCode2, ShieldCheck, Trash2 } from 'lucide-react';
import type { InspectMetaResult } from '../core/privacy/imageMeta';
import { DICTIONARY, type Lang } from '../i18n';

interface MetadataInspectorProps {
  lang: Lang;
  report: InspectMetaResult | null;
  cleanedSize?: number | null;
  onStripDownload: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 二进制容器元数据透视面板：
 * 逐条展示从原始 JPEG/PNG/WebP 字节流中扫描到的 EXIF、XMP、C2PA 与文本标签块
 */
export function MetadataInspector({
  lang,
  report,
  cleanedSize,
  onStripDownload,
}: MetadataInspectorProps) {
  const t = DICTIONARY[lang];
  if (!report) return null;

  const hasFindings = report.findings.length > 0;

  return (
    <div className="monograph-card rounded-2xl p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#3B2B42] bg-[#130E16] text-[#D8ACEE]">
            <FileCode2 className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-display text-sm font-bold text-[#F4EFE6]">{t.metaTitle}</h3>
            <p className="font-mono text-[11px] text-[#9F8EA8]">
              {t.metaFormat}: {report.format.toUpperCase()} · {formatBytes(report.originalBytes)}
              {cleanedSize != null ? ` → ${formatBytes(cleanedSize)}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {report.hasAiHints || report.hasC2pa ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E5A93C]/50 bg-[#E5A93C]/10 px-2.5 py-1 font-mono text-[11px] text-[#E5A93C]">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{t.metaAiFlag}</span>
            </span>
          ) : hasFindings ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#894CAA]/50 bg-[#894CAA]/15 px-2.5 py-1 font-mono text-[11px] text-[#D8ACEE]">
              <FileCode2 className="h-3.5 w-3.5" />
              <span>{t.metaFoundFlag}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t.metaCleanFlag}</span>
            </span>
          )}
        </div>
      </div>

      {!hasFindings ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#3B2B42] bg-[#130E16] p-4 text-xs text-[#CFC4D6]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{t.metaEmpty}</span>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {report.findings.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#3B2B42] bg-[#130E16] p-3 text-xs transition-colors hover:border-[#553F60]"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-[#553F60] bg-[#211725] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#D8ACEE]">
                      {item.tag}
                    </span>
                    {item.hasAiHint && (
                      <span className="rounded bg-[#E5A93C]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#E5A93C]">
                        AI / C2PA
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[#9F8EA8]">
                    {formatBytes(item.bytes)} @ 0x{item.offset.toString(16)}
                  </span>
                </div>
                {item.preview && (
                  <p className="truncate font-mono text-[11px] text-[#9F8EA8]" title={item.preview}>
                    {item.preview}
                  </p>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#3B2B42] pt-3">
            <span className="font-mono text-xs text-[#CFC4D6]">
              {t.metaTotalMeta}:{' '}
              <strong className="text-[#E5A93C]">{formatBytes(report.totalMetadataBytes)}</strong> (
              {report.findings.length} chunks)
            </span>
            <button
              type="button"
              onClick={onStripDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#894CAA] px-3.5 py-2 text-xs font-semibold text-[#F4EFE6] transition-colors hover:bg-[#9c5bbf]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.runMetaStrip}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
