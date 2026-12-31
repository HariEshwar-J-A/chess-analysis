import type { ActiveGame } from './core/fairplay';

/**
 * Keeps the list of tabs where the user is playing a person. Every panel watches it and shuts its
 * engine while it is not empty. Kept in session storage: it survives the worker being suspended
 * and is gone when the browser closes.
 */
let queue: Promise<unknown> = Promise.resolve();

function update(change: (games: ActiveGame[]) => ActiveGame[]): void {
  queue = queue
    .then(async () => {
      const { active = [] } = (await chrome.storage.session.get('active')) as { active?: ActiveGame[] };
      const next = change(active);
      if (JSON.stringify(next) !== JSON.stringify(active)) await chrome.storage.session.set({ active: next });
    })
    .catch(() => undefined);
}

const drop = (tabId: number) => update((g) => g.filter((x) => x.tabId !== tabId));

const leaving = new Map<number, ReturnType<typeof setTimeout>>();
const stay = (tabId: number) => {
  clearTimeout(leaving.get(tabId));
  leaving.delete(tabId);
};

chrome.runtime.onMessage.addListener((m, sender) => {
  const tabId = sender.tab?.id;
  if (sender.id !== chrome.runtime.id || m?.type !== 'playing' || tabId === undefined) return;
  stay(tabId);
  update((g) => {
    const rest = g.filter((x) => x.tabId !== tabId);
    return m.playing ? [...rest, { tabId, site: String(m.site), gameId: String(m.gameId) }] : rest;
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  stay(tabId);
  drop(tabId);
});

// A reload must not open a gap in the lock, so the entry outlives the page for a few seconds.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'loading') return;
  stay(tabId);
  leaving.set(tabId, setTimeout(() => (leaving.delete(tabId), drop(tabId)), 12_000));
});

chrome.action.onClicked.addListener(async (tab) => {
  const reply = tab.id === undefined ? null : await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => null);
  if (!reply?.handled) await chrome.tabs.create({ url: chrome.runtime.getURL('panel.html?standalone=1') });
});
