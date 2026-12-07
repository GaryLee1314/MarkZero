import { useState } from 'react';
import { HeaderBar, type AppView } from './components/HeaderBar';
import { StudioWorkspace } from './components/StudioWorkspace';
import { TextSanitizerView } from './components/TextSanitizerView';
import type { Lang } from './i18n';

/** 应用根组件：协调视图切换与中英双语状态 */
export function App() {
  const [lang, setLang] = useState<Lang>('zh');
  const [activeView, setActiveView] = useState<AppView>('studio');

  return (
    <div className="flex min-h-screen flex-col bg-[#18111B] text-[#F4EFE6]">
      <HeaderBar
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === 'zh' ? 'en' : 'zh'))}
        activeView={activeView}
        onChangeView={setActiveView}
      />

      <main className="flex-1">
        {activeView === 'studio' ? (
          <StudioWorkspace lang={lang} />
        ) : (
          <TextSanitizerView lang={lang} />
        )}
      </main>

      <footer className="border-t border-[#3B2B42] bg-[#130E16] py-5 text-center font-mono text-[11px] text-[#9F8EA8]">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 sm:flex-row sm:px-6">
          <span>© 2026 MarkZero Studio</span>
          <a
            href="https://github.com/GaryLee1314/MarkZero"
            target="_blank"
            rel="noreferrer"
            className="text-[#D8ACEE] transition-colors hover:text-[#E5A93C]"
          >
            GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}

export default App;
