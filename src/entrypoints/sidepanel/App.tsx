import { useEffect, useId, useRef, useState } from 'react';
import {
  consumeSidepanelTab,
  SIDEPANEL_TABS,
  watchSidepanelTab,
  type SidepanelTab,
} from '@/lib/sidepanel-nav';
import { getTheme } from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import type { Theme } from '@/lib/themes/schema';
import About from './sections/About';
import AiAccessSection from './sections/AiAccess';
import CalendarSection from './sections/Calendar';
import CardsSection from './sections/Cards';
import DarkModeSection from './sections/DarkMode';
import GradesSection from './sections/Grades';
import Sites from './sections/Sites';
import ThemeEditor, { createNewThemeDraft } from './sections/ThemeEditor';
import Themes from './sections/Themes';
import TodoSection from './sections/Todo';

type TabKey = SidepanelTab;

const TABS: readonly TabKey[] = SIDEPANEL_TABS;

interface EditorState {
  theme: Theme;
  isNew: boolean;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('themes');
  const [editorState, setEditorState] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  const openSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const baseId = useId();

  useEffect(() => {
    document.title = t.app.name;
    mountedRef.current = true;
    let cancelled = false;

    const applyRequestedTab = (nextTab: TabKey) => {
      openSeqRef.current++;
      setActiveTab(nextTab);
      if (nextTab !== 'themes') {
        setEditorState(null);
        setEditorError(null);
      }
    };

    const unsubscribe = watchSidepanelTab((tab) => {
      if (!cancelled) applyRequestedTab(tab);
    });

    void consumeSidepanelTab()
      .then((tab) => {
        if (!cancelled && tab !== null) applyRequestedTab(tab);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  function selectTab(nextTab: TabKey) {
    openSeqRef.current++;
    setActiveTab(nextTab);
    if (nextTab !== 'themes') {
      setEditorState(null);
      setEditorError(null);
    }
  }

  async function handleEditTheme(id: string) {
    if (id.startsWith('preset:')) return;
    const seq = ++openSeqRef.current;
    setEditorError(null);
    try {
      const theme = await getTheme(id);
      if (!mountedRef.current || openSeqRef.current !== seq) return;
      if (!theme || theme.id.startsWith('preset:')) {
        setEditorError(t.editor.loadError);
        return;
      }
      setEditorState({ theme, isNew: false });
    } catch {
      if (mountedRef.current && openSeqRef.current === seq) {
        setEditorError(t.editor.loadError);
      }
    }
  }

  async function handleNewTheme() {
    const seq = ++openSeqRef.current;
    setEditorError(null);
    try {
      const draft = await createNewThemeDraft();
      if (!mountedRef.current || openSeqRef.current !== seq) return;
      setEditorState({ theme: draft, isNew: true });
    } catch {
      if (mountedRef.current && openSeqRef.current === seq) {
        setEditorError(t.editor.loadError);
      }
    }
  }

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
      selectTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  }

  function renderPanel(tab: TabKey) {
    switch (tab) {
      case 'themes':
        if (editorState) {
          return (
            <ThemeEditor
              key={editorState.theme.id}
              initialTheme={editorState.theme}
              isNew={editorState.isNew}
              onClose={() => setEditorState(null)}
            />
          );
        }
        return (
          <>
            {editorError && (
              <p
                role="alert"
                className="mb-3 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
              >
                {editorError}
              </p>
            )}
            <Themes
              onEdit={(id) => void handleEditTheme(id)}
              onNew={() => void handleNewTheme()}
            />
          </>
        );
      case 'darkMode':
        return <DarkModeSection />;
      case 'cards':
        return <CardsSection />;
      case 'todo':
        return <TodoSection />;
      case 'grades':
        return <GradesSection />;
      case 'calendar':
        return <CalendarSection />;
      case 'aiAccess':
        return <AiAccessSection />;
      case 'sites':
        return <Sites />;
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
                onClick={() => selectTab(tab)}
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
