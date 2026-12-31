import { buildLine, findPly, placement } from '../core/game';
import type { FromPanel, GameState, ToPanel } from '../core/types';
import type { SiteAdapter } from '../sites/adapter';
import { ChessComAdapter } from '../sites/chesscom';
import { ChessTempoAdapter } from '../sites/chesstempo';
import { LichessAdapter } from '../sites/lichess';
import { Overlay } from './overlay';

const host = location.hostname;
const adapter: SiteAdapter | null = host.endsWith('lichess.org')
  ? new LichessAdapter()
  : host.endsWith('chess.com')
    ? new ChessComAdapter()
    : host.endsWith('chesstempo.com')
      ? new ChessTempoAdapter()
      : null;

if (adapter && window.top === window) run(adapter);

function run(site: SiteAdapter): void {
  let state: GameState | null = null;
  let port: chrome.runtime.Port | null = null;
  let told = '';

  const overlay = new Overlay(() => site.board(), () => {
    overlay.minimised = !overlay.minimised;
    render();
  });

  chrome.storage.local.get({ autoOpen: true }).then((s) => {
    overlay.minimised = !s.autoOpen;
    render();
  });

  const send = () => {
    if (port && state) port.postMessage({ type: 'state', state } satisfies ToPanel);
  };

  // The panel opens this port straight to its own tab, so tabs never see each other's games.
  chrome.runtime.onConnect.addListener((p) => {
    if (p.name !== 'kibitz-panel' || p.sender?.id !== chrome.runtime.id) return;
    port = p;
    p.onDisconnect.addListener(() => port === p && (port = null));
    p.onMessage.addListener((m: FromPanel) => {
      const watching = state?.role === 'spectating' || state?.role === 'finished';
      if (m.type === 'arrows') overlay.setArrows(watching ? m.arrows : [], state?.flipped ?? false);
      else if (m.type === 'jump' && watching) site.jump(m.ply);
    });
    send();
  });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id || m?.type !== 'toggle') return;
    const has = !!state && state.role !== 'none';
    if (has) {
      overlay.minimised = !overlay.minimised;
      render();
    }
    reply({ handled: has });
  });

  function render(): void {
    if (!state || state.role === 'none') return overlay.hide();
    if (state.role === 'playing') return overlay.showNotice('Kibitz: analysis opens when your game ends');
    if (state.role === 'unknown') return overlay.showNotice("Kibitz: can't tell if you're only watching, so it stays off");
    overlay.showPanel();
  }

  site.start((next) => {
    if (next.ply === null && next.variationFen) {
      try {
        const ply = findPly(buildLine(next.sans, next.initialFen).fens, placement(next.variationFen), next.sans.length);
        if (ply !== null) next = { ...next, ply, variationFen: undefined };
      } catch { /* leave it as a variation */ }
    }
    state = next;
    const playing = next.role === 'playing' && !!next.humanOpponent;
    const key = playing ? next.gameId : '';
    if (key !== told) {
      told = key;
      void chrome.runtime.sendMessage({ type: 'playing', playing, site: next.site, gameId: next.gameId }).catch(() => {});
    }
    render();
    send();
  });
}
