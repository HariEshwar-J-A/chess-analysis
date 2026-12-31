import type { BrowserContext } from '@playwright/test';
import { buildLine } from '../../src/core/game';
import { OPERA } from '../fixtures/opera';

const line = buildLine(OPERA);

/** What the fake site serves, changed by tests while pages are open. */
export interface Fake {
  shown: number;
  moves: number;
  status: { id: number; name: string };
  spectator: boolean;
}

/** Same shapes the real pages had on 2026-12-31, including Lichess's isolation headers. */
export async function fakeSites(context: BrowserContext, fake: Fake): Promise<void> {
  const round = () => ({
    game: { id: 'AbCd1234', variant: { key: 'standard', name: 'Standard' }, status: fake.status, winner: fake.status.id >= 30 ? 'white' : undefined },
    player: { color: 'white', user: { username: 'Morphy' }, rating: 2690, ...(fake.spectator ? { spectator: true } : {}) },
    opponent: { color: 'black', user: { username: 'Duke' }, rating: 2100 },
    clock: { initial: 180, increment: 0 },
    steps: line.fens.slice(0, fake.moves + 1).map((fen, i) => ({ fen, san: i ? line.plies[i - 1].san : null })),
  });
  await context.route('https://lichess.org/**', async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.startsWith('/game/export/')) return r.fulfill({ contentType: 'application/x-chess-pgn', body: `[White "Morphy"]\n[Black "Duke"]\n[Result "1-0"]\n\n${line.plies.map((p, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${p.san} { [%clk 0:0${2 - Math.floor(i / 17)}:${String(59 - ((i * 3) % 50)).padStart(2, '0')}] }`).join(' ')} 1-0` });
    if (r.request().headers().accept === 'application/json') return r.fulfill({ json: round() });
    if (!/^\/(AbCd1234|training)$/.test(url.pathname)) return r.fulfill({ status: 404, body: '' });
    await r.fulfill({
      contentType: 'text/html',
      headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'; frame-src 'self'" },
      body: `<!doctype html><title>game</title><body style="background:#ddd"><main class="round"><div class="round__app variant-standard">
        <div class="round__app__board main-board"><div class="cg-wrap orientation-white manipulable"><cg-container style="width:480px;height:480px;display:block"><cg-board style="display:block;width:480px;height:480px;position:relative;background:#b58863"></cg-board></cg-container></div></div>
        <r7lv><dv2x></dv2x></r7lv></div></main><script>
        const L=${JSON.stringify({ fens: line.fens, sans: line.plies.map((p) => p.san) })}, N={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};
        window.show=(shown,moves,over)=>{const b=document.querySelector('cg-board');b.innerHTML='';L.fens[shown].split(' ')[0].split('/').forEach((row,y)=>{let x=0;for(const c of row){if(+c){x+=+c;continue}const p=document.createElement('piece');p.className=(c<'a'?'white ':'black ')+N[c.toLowerCase()];p.style.transform='translate('+x*60+'px, '+y*60+'px)';b.append(p);x++}});
          document.querySelector('dv2x').innerHTML=L.sans.slice(0,moves).map((s,i)=>(i%2?'':'<ukxz>'+(i/2+1)+'</ukxz>')+'<aux8>'+s+'</aux8>').join('')+(over?'<div class="result-wrap"><p class="result">1-0</p></div>':'');
          document.querySelectorAll('aux8').forEach((e,i)=>e.addEventListener('mousedown',()=>show(i+1,moves,over)))};
        show(${fake.shown},${fake.moves},${fake.status.id >= 30});</script>`,
    });
  });
  await context.route('https://www.chess.com/**', (r) => r.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>game</title><body><wc-chess-board class="board" style="display:block;width:400px;height:400px;background:#779556"></wc-chess-board><script>
      const L=${JSON.stringify({ fens: line.fens, sans: line.plies.map((p) => p.san) })};
      window.g={ply:33,mode:'observing',as:undefined,result:'1-0'};
      document.querySelector('wc-chess-board').game={getMode:()=>({name:g.mode}),getPlayingAs:()=>g.as,getResult:()=>g.result,getVariant:()=>'chess',
        getHeaders:()=>({White:'Morphy',Black:'Duke',Result:g.result,TimeControl:'180'}),getRawLines:()=>[L.sans.map((san,i)=>({san,beforeFen:L.fens[i]}))],
        getSelectedNode:()=>g.ply?{ids:{move:g.ply-1,line:0}}:undefined,getFEN:()=>L.fens[g.ply],getPGN:()=>'',getOptions:()=>({flipped:false}),
        moveForward:()=>{g.ply++},moveBackward:()=>{g.ply--}};</script>`,
  }));
}
