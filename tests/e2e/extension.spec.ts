import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { OPERA_PGN } from '../fixtures/opera';
import { fakeSites, type Fake } from './sites';

const test = base.extend<{ fake: Fake; context: BrowserContext }>({
  // eslint-disable-next-line no-empty-pattern
  fake: async ({}, use) => use({ shown: 33, moves: 33, status: { id: 30, name: 'mate' }, spectator: true }),
  context: async ({ fake }, use) => {
    const dist = resolve('dist');
    const ctx = await chromium.launchPersistentContext('', {
      headless: true, executablePath: process.env.CHROMIUM, viewport: { width: 1200, height: 860 },
      args: ['--headless=new', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--no-sandbox'],
    });
    await fakeSites(ctx, fake);
    await use(ctx);
    await ctx.close();
  },
});

// The overlay lives in a closed shadow root, so tests reach the panel as a frame.
const panelOf = async (page: Page) => {
  await expect.poll(() => page.frames().some((f) => f.url().endsWith('/panel.html')), { timeout: 15_000 }).toBe(true);
  return page.frames().find((f) => f.url().endsWith('/panel.html'))!;
};
const hasPanel = (page: Page) => page.frames().some((f) => f.url().includes('/panel.html'));
const extensionId = async (ctx: BrowserContext) => (ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))).url().split('/')[2];
type Show = { show(shown: number, moves: number, over: boolean): void };
type Board = { g: { ply: number; mode: string; as?: number; result: string } };

test('reviews a finished Lichess game under the site\'s isolation headers', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('https://lichess.org/AbCd1234');
  const panel = await panelOf(page);
  await expect(panel.locator('#players')).toContainText('Morphy');
  await expect(panel.locator('#players')).toContainText('Philidor');
  await expect(panel.locator('#footer')).toContainText('Stockfish 19', { timeout: 90_000 });
  await panel.getByRole('tab', { name: 'Game report' }).click();
  await expect(panel.locator('.acc strong').first()).toHaveText(/^\d/);
  await expect(panel.locator('.moment').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/report.png' });

  // Clicking a moment moves the page's board, and the panel follows the board.
  await panel.getByRole('tab', { name: 'Position' }).click();
  await panel.locator('#moves button', { hasText: 'Nxb5' }).click();
  await expect(panel.locator('#insight')).toContainText('Nxb5');
  await page.evaluate(() => (window as unknown as Show).show(18, 33, true));
  await expect(panel.locator('#insight')).toContainText('b5');
  await expect(panel.locator('#insight')).toContainText('9…');
  await expect(panel.locator('.pv').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/position.png' });
});

test('follows a live game move by move, then turns into a review', async ({ context, fake }) => {
  Object.assign(fake, { shown: 6, moves: 6, status: { id: 20, name: 'started' } });
  const page = await context.newPage();
  await page.goto('https://lichess.org/AbCd1234');
  const panel = await panelOf(page);
  await expect(panel.locator('#players')).toContainText('Live');
  await expect(panel.locator('#moves button')).toHaveCount(6);
  await page.evaluate(() => (window as unknown as Show).show(7, 7, false));
  await expect(panel.locator('#moves button')).toHaveCount(7, { timeout: 2000 });
  await expect(panel.locator('#moves [aria-current]')).toHaveText(/dxe5/);
  await page.evaluate(() => (window as unknown as Show).show(3, 8, false)); // scrolled back while a move arrives
  await expect(panel.locator('#moves button')).toHaveCount(8);
  await expect(panel.locator('#moves [aria-current]')).toHaveText(/Nf3/);
  Object.assign(fake, { moves: 33, status: { id: 30, name: 'mate' } });
  await page.evaluate(() => (window as unknown as Show).show(33, 33, true));
  await expect(panel.locator('#players')).not.toContainText('Live');
  await expect(panel.locator('#moves button')).toHaveCount(33);
});

test('playing locks this tab and every other one, until the game ends', async ({ context, fake }) => {
  const watching = await context.newPage();
  await watching.goto('https://www.chess.com/game/live/1');
  const other = await panelOf(watching);
  await watching.evaluate(() => ((window as unknown as Board).g.ply = 10)); // the last position is mate, with no line to show
  await expect(other.locator('.pv').first()).toBeVisible({ timeout: 30_000 });

  Object.assign(fake, { shown: 6, moves: 6, status: { id: 20, name: 'started' }, spectator: false });
  const mine = await context.newPage();
  await mine.goto('https://lichess.org/AbCd1234');
  await watching.bringToFront();
  await expect(other.locator('#notice')).toContainText('You have a game running on Lichess');
  await expect(other.locator('#content')).toBeHidden();
  expect(hasPanel(mine)).toBe(false);
  await expect.poll(() => watching.workers().length).toBe(0);

  await mine.reload(); // no gap in the lock while the page reloads
  await watching.waitForTimeout(1500);
  await expect(other.locator('#content')).toBeHidden();

  fake.status = { id: 31, name: 'resign' };
  await mine.evaluate(() => (window as unknown as Show).show(6, 6, true));
  await panelOf(mine);
  await expect(other.locator('#content')).toBeVisible();
});

test('Chess.com: follows the board, and shuts as soon as the user is a player', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('https://www.chess.com/game/live/1');
  const panel = await panelOf(page);
  await expect(panel.locator('#moves [aria-current]')).toHaveText(/Rd8#/);
  await panel.locator('#moves button', { hasText: 'Qb3' }).click();
  await expect(panel.locator('#moves [aria-current]')).toHaveText(/Qb3/);
  expect(await page.evaluate(() => (window as unknown as Board).g.ply)).toBe(13);
  await page.evaluate(() => Object.assign((window as unknown as Board).g, { mode: 'playing', as: 1, result: '*' }));
  await expect.poll(() => hasPanel(page)).toBe(false);
  await page.evaluate(() => Object.assign((window as unknown as Board).g, { mode: 'analysis', as: undefined, result: '*' }));
  await page.waitForTimeout(600);
  expect(hasPanel(page)).toBe(false);
});

test('tabs are independent', async ({ context }) => {
  const [a, b] = [await context.newPage(), await context.newPage()];
  await a.goto('https://www.chess.com/game/live/1');
  await b.goto('https://www.chess.com/game/live/2');
  const [pa, pb] = [await panelOf(a), await panelOf(b)];
  await b.evaluate(() => ((window as unknown as Board).g.ply = 4));
  await expect(pb.locator('#moves [aria-current]')).toHaveText(/d6/);
  await a.bringToFront();
  await expect(pa.locator('#moves [aria-current]')).toHaveText(/Rd8#/);
});

test('standalone page imports finished games only', async ({ context }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${await extensionId(context)}/panel.html?standalone=1`);
  await page.getByLabel('PGN').fill(OPERA_PGN.replaceAll('1-0', '*'));
  await page.getByRole('button', { name: 'Analyse' }).click();
  await expect(page.getByRole('status').first()).toContainText('no final result');
  await page.getByLabel('PGN').fill(OPERA_PGN);
  await page.getByRole('button', { name: 'Analyse' }).click();
  await expect(page.locator('#players')).toContainText('Paul Morphy');
  for (let i = 0; i < 19; i++) await page.getByRole('button', { name: 'Next move' }).click();
  await expect(page.locator('#insight')).toContainText('Nxb5');
  await expect(page.locator('#footer')).toContainText('Stockfish 19', { timeout: 90_000 });
  await page.screenshot({ path: 'test-results/standalone.png' });
});

