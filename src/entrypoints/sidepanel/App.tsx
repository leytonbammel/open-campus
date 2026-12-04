import { useEffect, useId, useRef, useState } from 'react';
import { t } from '@/lib/strings';
import About from './sections/About';
import Themes from './sections/Themes';

type TabKey = 'themes' | 'darkMode' | 'cards' | 'sites' | 'about';

const TABS: readonly TabKey[] = ['themes', 'darkMode', 'cards', 'sites', 'about'];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('themes');
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  const baseId = useId();

  useEffect(() => {
    document.title = t.app.name;
  }, []);

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = TABS[nextIndex]!;
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  }

  function renderPanel(tab: TabKey) {
    switch (tab) {
      case 'themes':
        return <Themes />;
      case 'darkMode':
        return <p className="text-xs text-slate-600 dark:text-slate-300">{t.sidepanel.placeholders.darkMode}</p>;
      case 'cards':
        return <p className="text-xs text-slate-600 dark:text-slate-300">{t.sidepanel.placeholders.cards}</p>;
      case 'sites':
        return <p className="text-xs text-slate-600 dark:text-slate-300">{t.sidepanel.placeholders.sites}</p>;
      case 'about':
        return <About />;
    }
  }

  const activeTabId = `${baseId}-tab-${activeTab}`;
  const activePanelId = `${baseId}-panel-${activeTab}`;

  return (
    <div className="min-h-screen w-full bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 px-3 pt-3 pb-2 dark:border-slate-700">
        <h1 className="text-base font-semibold tracking-tight">{t.app.name}</h1>

        <div
          role="tablist"
          aria-label={t.sidepanel.navLabel}
          className="mt-2.5 flex flex-wrap gap-1"
        >
          {TABS.map((tab, index) => {
            const isSelected = tab === activeTab;
            return (
              <button
                key={tab}
                ref={(el) => {
                  tabRefs.current[tab] = el;
                }}
                id={`${baseId}-tab-${tab}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`${baseId}-panel-${tab}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(tab)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 ${
                  isSelected
                    ? 'bg-sky-600 text-white dark:bg-sky-500'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {t.sidepanel.tabs[tab]}
              </button>
            );
          })}
        </div>
      </header>

      <main
        id={activePanelId}
        role="tabpanel"
        aria-labelledby={activeTabId}
        className="p-3"
      >
        {renderPanel(activeTab)}
      </main>
    </div>
  );
}
