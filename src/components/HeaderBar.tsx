import { ArrowLeft, Languages, ShieldCheck, Sparkles, Type } from 'lucide-react';
import { DICTIONARY, type Lang } from '../i18n';

export type AppView = 'studio' | 'text';

interface HeaderBarProps {
  lang: Lang;
  onToggleLang: () => void;
  activeView: AppView;
  onChangeView: (view: AppView) => void;
}

/** 顶部全局导航栏，匹配个人主站的深茄紫视觉语言与返回入口 */
export function HeaderBar({
  lang,
  onToggleLang,
  activeView,
  onChangeView,
}: HeaderBarProps) {
  const t = DICTIONARY[lang];

  return (
    <header className="sticky top-0 z-40 border-b border-[#3B2B42] bg-[#18111B]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <a
            href="https://lishenghua.com"
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-1.5 rounded-full border border-[#3B2B42] bg-[#211725] px-3 py-1.5 text-xs font-medium text-[#CFC4D6] transition-colors hover:border-[#E5A93C] hover:text-[#F4EFE6] sm:inline-flex"
            title={t.backHome}
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#E5A93C]" />
            <span>{t.backHome}</span>
          </a>

          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#553F60] bg-[#2A1D2F] text-[#E5A93C]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-base font-bold tracking-tight text-[#F4EFE6] sm:text-lg">
                  {t.brand}
                </h1>
                <span className="hidden rounded border border-[#3B2B42] bg-[#130E16] px-1.5 py-0.5 font-mono text-[10px] text-[#D8ACEE] md:inline-block">
                  CLIENT-SIDE
                </span>
              </div>
              <p className="hidden text-[11px] text-[#9F8EA8] lg:block">{t.brandSub}</p>
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-1.5 sm:gap-2">
          <div className="flex rounded-lg border border-[#3B2B42] bg-[#130E16] p-0.5">
            <button
              type="button"
              onClick={() => onChangeView('studio')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeView === 'studio'
                  ? 'bg-[#894CAA] text-[#F4EFE6]'
                  : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t.navStudio}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeView('text')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeView === 'text'
                  ? 'bg-[#894CAA] text-[#F4EFE6]'
                  : 'text-[#9F8EA8] hover:text-[#F4EFE6]'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              <span>{t.navText}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1 rounded-lg border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-xs text-[#CFC4D6] transition-colors hover:border-[#894CAA] hover:text-[#F4EFE6]"
          >
            <Languages className="h-3.5 w-3.5 text-[#D8ACEE]" />
            <span>{lang === 'zh' ? 'EN' : '中文'}</span>
          </button>
        </nav>
      </div>

      {/* 隐私声明微条 */}
      <div className="border-t border-[#3B2B42]/60 bg-[#130E16]/80 px-4 py-1 text-center">
        <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#9F8EA8]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#E5A93C]" />
          <span>{t.privacyPill}</span>
        </p>
      </div>
    </header>
  );
}
