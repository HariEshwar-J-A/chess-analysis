import { describe, expect, it } from 'vitest';
import { engineAllowed, judge } from '../../src/core/fairplay';
import { roleOf, stateFromRound, type RoundJson } from '../../src/sites/lichess';
import { roleOfChessCom, stateFromSnapshot, type ChessComSnapshot } from '../../src/sites/chesscom';
import { stateFromChessTempo } from '../../src/sites/chesstempo';

const other = [{ tabId: 7, site: 'Lichess', gameId: 'x' }];

describe('judge', () => {
  it('allows analysis only when finished or spectating', () => {
    expect(judge({ role: 'finished' }, []).mode).toBe('review');
    expect(judge({ role: 'spectating' }, []).mode).toBe('live');
    for (const role of ['playing', 'unknown', 'none'] as const) expect(engineAllowed(judge({ role }, []))).toBe(false);
    expect(engineAllowed(judge(null, []))).toBe(false);
  });
  it('locks every tab while a game is being played in any of them', () => {
    for (const role of ['finished', 'spectating', 'none', 'unknown', 'playing'] as const) expect(judge({ role }, other).mode).toBe('locked');
  });
});

const round = (over: Partial<RoundJson['player']>, status = { id: 20, name: 'started' }): RoundJson => ({
  game: { id: 'abcdefgh', variant: { key: 'standard', name: 'Standard' }, status },
  player: { color: 'black', user: { username: 'me' }, ...over },
  opponent: { color: 'white', user: { username: 'them' } },
  steps: [{ san: null, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' }, { san: 'e4', fen: '' }],
});

describe('Lichess role', () => {
  it('needs an explicit spectator flag to count as watching', () => {
    expect(roleOf(round({ spectator: true }))).toBe('spectating');
    expect(roleOf(round({}))).toBe('playing');
    expect(roleOf(round({ spectator: false }))).toBe('playing');
    expect(roleOf(round({ spectator: 'true' as never }))).toBe('playing');
  });
  it('unlocks once the game is over, for players too', () => {
    expect(roleOf(round({}, { id: 31, name: 'resign' }))).toBe('finished');
    expect(roleOf(round({}, { id: 25, name: 'aborted' }))).toBe('none');
  });
  it('does not trust a document without a status', () => {
    expect(roleOf({ ...round({ spectator: true }), game: {} } as never)).toBe('unknown');
  });
  it('assigns colours from the point of view of the document', () => {
    expect(stateFromRound(round({})).players).toMatchObject({ white: 'them', black: 'me' });
  });
});

const snap = (o: Partial<ChessComSnapshot>): ChessComSnapshot => ({
  path: '/game/live/1', mode: 'observing', playingAs: null, result: '*', headers: { White: 'a', Black: 'b' }, variant: 'chess',
  sans: ['e4'], initialFen: null, fen: 'f', ply: 1, flipped: false, user: null, hasPlayerControls: false, pgn: '', ...o,
});

describe('Chess.com role', () => {
  it('counts as watching only when every sign agrees', () => {
    expect(roleOfChessCom(snap({}))).toBe('spectating');
    expect(roleOfChessCom(snap({ playingAs: 1 }))).toBe('playing');
    expect(roleOfChessCom(snap({ mode: 'playing' }))).toBe('playing');
    expect(roleOfChessCom(snap({ hasPlayerControls: true }))).toBe('playing');
    expect(roleOfChessCom(snap({ user: 'B' }))).toBe('playing');
  });
  it('stays locked on boards it cannot vouch for', () => {
    expect(roleOfChessCom(snap({ mode: null }))).toBe('unknown');
    expect(roleOfChessCom(snap({ mode: 'analysis', path: '/analysis/game/live/1' }))).toBe('unknown');
    expect(roleOfChessCom(snap({ result: null }))).toBe('unknown');
  });
  it('ignores free analysis boards, even with a result typed in', () => {
    expect(roleOfChessCom(snap({ path: '/analysis', result: '1-0' }))).toBe('none');
  });
  it('opens after your own game ends', () => {
    expect(roleOfChessCom(snap({ mode: 'playing', playingAs: 1, result: '0-1' }))).toBe('finished');
  });
  it('sends no moves or position while playing', () => {
    const s = stateFromSnapshot(snap({ playingAs: 1 }));
    expect(s.sans).toEqual([]);
    expect(s.ply).toBeNull();
    expect(s.variationFen).toBeUndefined();
    expect(s.humanOpponent).toBe(true);
  });
  it('does not lock other tabs for a game against a bot', () => {
    expect(stateFromSnapshot(snap({ playingAs: 1, path: '/play/computer', headers: { Event: 'Play vs Bot' } })).humanOpponent).toBe(false);
  });
});

describe('ChessTempo role', () => {
  it('needs a loaded game with a result', () => {
    expect(stateFromChessTempo('/game-database/', '1. e4 e5', '', 'A - B', null, false).role).toBe('unknown');
    expect(stateFromChessTempo('/game-database/', '1. e4 e5 1-0', '1-0', '', null, false).role).toBe('unknown');
    expect(stateFromChessTempo('/game-database/', '1. e4 e5 1-0', '1-0', 'A - B', null, false).role).toBe('finished');
    expect(stateFromChessTempo('/play-chess-online/', '1. e4 e5 1-0', '1-0', 'A - B', null, false).role).toBe('none');
  });
});
