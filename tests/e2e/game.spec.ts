import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { TOPICS, listedTopics, shownYears, STRANDS, YEARS, type Strand, type Topic, type YearInfo } from '../../src/curriculum';
import { groupTopics, topicsHTML } from '../../src/ui/topic-groups';
import { AVATARS, VILLAIN } from '../../src/avatars';
import { SAVE_VERSION } from '../../src/storage';
import { itemById } from '../../src/game/shop';
import { ARITHMETIC, GRAMMAR } from '../../src/game/sprint-pools';
import { dailyChallenges } from '../../src/game/dojo';
import type { PlayHooks, MemoryHooks } from '../../src/ui/hooks';
import { expectFitsViewport, gateProduct } from './viewport';
import { fakeBackButton, pressBack, pressBackThenSnapshot } from './back-button';
import { seededRng } from '../../src/game/rng';
import { renderVisual } from '../../src/ui/visuals';
import { CARD_TEXT_WIDTH_390, PROMPT_FS_PHONE, PROMPT_FS_SHORT, promptLines } from '../unit/helpers/card-budget';
import { COMPACT_VARS, islandsHTML, mapLayout } from '../../src/ui/map-layout';
import { keypadHTML } from '../../src/ui/keypad';
/** A context with nothing stored: the 3-D setting at its default, `auto` — the opt-out from `THREE_OFF`. */
const NO_STORED_STATE = { cookies: [], origins: [] };   // #380 review round 5, B1: the rail this repo already built for a screen that does not fit (#107, #109, #110)

// #748: the suite's game-speed multiplier, overridable so a CI trial can measure a candidate value without
// editing this file. `Number('') || 4` would silently accept a typo'd override the same way #123's PW_PORT
// review found for a port — an explicit, malformed PW_FAST is a loud startup error instead of a silent 4.
const rawFast = process.env.PW_FAST;
if (rawFast !== undefined && !/^\d+$/.test(rawFast)) throw new Error(`PW_FAST must be a plain integer, got "${rawFast}"`);
export const FAST = rawFast ? Number(rawFast) : 8;

declare global {
  interface Window { __lastVoiceLine?: SpeechSynthesisUtterance }   // #65: the stubbed engine parks the last line here for a test to start by hand
  interface Window { __spoken?: string[] }                          // #380 review B2: every line the engine was handed, in order
  interface Window { __seedMiss?: boolean }                         // #518: true when a dojo seed keyed by date missed the page's own day
  interface Window { __cancelled?: number }                         // #884: how many times the engine's cancel() ran — hush() reaches it
  interface Window { __tutShown?: boolean; __tutText?: string }                         // #1648: the tutorial hand was rendered visible at least once
  interface Window { __saved?: string | null; __wasDisabled?: boolean | null }   // #1797: the certificate test's fake `save` — the filename it was handed, and `#cert.disabled` as it stood when the save began
}

// The live screen sets `__sna` to PlayHooks or MemoryHooks; a given test knows which, so the spec views it as
// the union of both surfaces (#34, replacing `__sna: any`). tests/e2e is outside tsconfig's `include`, so this
// augmentation and the `__sna?: SnaHooks` one in hooks.ts never meet in a single type-check pass.
declare global { interface Window { __sna: PlayHooks & MemoryHooks; __SNA_FAST?: number } }

/** Record every line handed to the engine, so a test can assert a sentence was *spoken* and not only printed.
 *  Also counts cancel() calls (#884): hush() reaches the engine through it, and nothing else in this stub says so. */
const captureSpeech = (page: Page) => page.addInitScript(() => {
  window.__spoken = []; window.__cancelled = 0;
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      speaking: false, pending: false, getVoices: () => [], cancel: () => { window.__cancelled!++; }, onvoiceschanged: null,
      speak: (u: SpeechSynthesisUtterance) => { window.__spoken!.push(u.text); },
    },
  });
});

/**
 * Walk the avatar screen the way a child does, on a cleared save. Kept for the handful of tests that are
 * *about* that screen — the pick itself, the Master Ninja unlock, the sticky-button layout — and for the one
 * cold-start path below that proves seeding and walking land a test in the same place (#138).
 */
async function pickAvatar(page: Page, id = 'volt', name = 'Ada') {
  await page.goto('/?reset=1');
  await expect(page.locator('.avatar-screen')).toBeVisible();
  await expect(page.locator('#next')).toBeDisabled();
  await page.click(`.avatar-card[data-id="${id}"]`);
  await page.click('#next');                                 // #67: ninja step → name step, its own screen
  await page.fill('#name', name);
  await page.click('#go');
  await expect(page.locator('.intro-card')).toBeVisible();   // #67: first run continues into the introduction
  await page.click('#intro-skip');
  await expect(page.locator('.home')).toBeVisible();
}
/**
 * #138: land on the sky map with the avatar already chosen, by writing the save `chooseNinjaScreen`/`nameScreen`
 * would have written (`src/storage.ts`: key `sna:v1`, `save({ avatar })` then `save({ name })`) before the app boots.
 * A test that is not about the avatar screen gets the same starting state without rendering eleven portraits
 * and making three round trips for them.
 *
 * The init script runs on **every** navigation in the page, so it writes only when the slot is empty — a test
 * that reloads to check something persisted (the Daily Dojo, the remembered home screen) must find its own
 * save, not this seed, waiting for it. That also makes `?reset=1` unnecessary: the context starts with an
 * empty localStorage, so the seed *is* the clean slate.
 */
async function seedPlayer(page: Page, id = 'volt', name = 'Ada', extra: Record<string, unknown> = {}) {
  await page.addInitScript(save => {
    if (!localStorage.getItem('sna:v1')) localStorage.setItem('sna:v1', save);
  }, JSON.stringify({ v: 1, name, avatar: id, ...extra }));
  await page.goto('/');
  await expect(page.locator('.home')).toBeVisible();
}
/** #1052: put every `YEARS` row on the map (the `sna:years` preview key, #1032). An init script applies from the
 *  next navigation, so call this **before** `seedPlayer` — which navigates. A test that never calls it sees only the gated years. */
async function seedPreview(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
}
/** Open the grown-ups dashboard from the map, answering the maths gate with the product it asks for. */
async function openGrownUps(page: Page) {
  await page.click('#grownups');
  await expect(page.locator('.parents .gate')).toBeVisible();
  const q = await page.locator('#gate-q').textContent();          // e.g. "6 × 8"
  await page.fill('#gate-input', String(gateProduct(q!)));
  await page.click('#gate-go');
  await expect(page.locator('.parents-dash')).toBeVisible();
}
async function startTopic(page: Page, year: string, topic: string) {
  if (await page.locator('.island-screen').count()) await page.click('#back');
  await page.click(`.island[data-year="${year}"]`);
  await expect(page.locator('.island-screen')).toBeVisible();
  const subjectTab = TOPICS.find(t => t.id === topic)?.subject ?? 'maths';   // from the registry, not a topic-id regex (#27)
  await page.click(`.tab[data-s="${subjectTab}"]`);
  await page.click(`.topic[data-id="${topic}"]`);
  await expect(page.locator('.play')).toBeVisible();
  await page.waitForFunction(() => window.__sna?.state().prompt);
}
/** #887: a live play screen's first back press now opens Pause, not leave — a second press actually leaves.
 *  For a test that just wants off this screen and onto the island, not exercising the pause mechanism itself. */
async function leavePlayScreen(page: Page) {
  await page.evaluate(() => history.back());
  await expect(page.locator('#resume')).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.locator('.island-screen')).toBeVisible();
}
/**
 * Real-pointer slice through the correct bubble. Pointer round trips are slow under headless software
 * rendering (hundreds of ms each), so the wave is frozen in place first: this test checks the pointer →
 * canvas → segment hit → session path, not the physics (the other tests cover flight and falling).
 */
/** Freeze every bubble where it is and read them back with the canvas box offset. */
async function freezeWave(page: Page) {
  return page.evaluate(() => {                      // freeze every bubble where it is; never launch the rest of the wave
    const a = window.__sna.arena;
    for (const x of a.bubbles) { if (x.launched) { x.vx = 0; x.vy = 0; x.g = 0; } else x.launchAt = Infinity; }
    // bubbles() returns canvas-space coords (arena.pos subtracts the canvas rect); the arena is now centred and
    // capped (#67), so page.mouse (viewport coords) must add the canvas box offset — 0 on a phone, non-zero on desktop.
    const rect = (document.getElementById('arena') as HTMLCanvasElement).getBoundingClientRect();
    return { others: window.__sna.bubbles(), W: a.W, H: a.H, top: a.topInset, ox: rect.left, oy: rect.top };
  });
}
/** Wait for the bubble that answers the current question, freeze the wave, and return it with its neighbours. */
async function frozenTarget(page: Page) {
  const b = await page.waitForFunction(() => {
    const s = window.__sna; if (!s || s.state().waiting) return null;
    const label = s.session.current.sequence ? s.session.remaining()[0] : s.session.current.answer;   // the bubble answer() slices (#1540)
    const hit = s.bubbles().find((x: any) => x.label === label && x.y > 60 && x.y < window.innerHeight - 20);
    return hit ? JSON.stringify(hit) : null;
  }, null, { timeout: 15000 });
  const label = JSON.parse(await b.jsonValue() as string).label as string;
  const { others, W, H, top, ox, oy } = await freezeWave(page);
  const target = others.find((x: any) => x.label === label);   // position after the freeze, not before the round trip
  return { target, others, W, H, top, ox, oy };
}
async function swipeAnswer(page: Page) {
  const { target, others, W, H, top, ox, oy } = await frozenTarget(page);
  // Approach from a side with no other bubble in the way (a stroke through a decoy counts as a wrong answer),
  // and whose start point is still on the canvas (edge bubbles sit r+8 from the side; the question card covers the top).
  const decoys = others.filter((x: any) => x.label !== target.label);
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const onCanvas = (dx: number, dy: number) => { const sx = target.x + dx * target.r * 1.6, sy = target.y + dy * target.r * 1.6; return sx > 4 && sx < W - 4 && sy > top + 4 && sy < H - 4; };
  const clear = (dx: number, dy: number) => onCanvas(dx, dy) && decoys.every((o: any) => [1.6, 1.1, 0.6].every(k => Math.hypot(o.x - (target.x + dx * target.r * k), o.y - (target.y + dy * target.r * k)) > o.r * 1.2 + 4));
  const [dx, dy] = dirs.find(([x, y]) => clear(x, y)) ?? dirs.find(([x, y]) => onCanvas(x, y)) ?? dirs[0];
  await page.mouse.move(ox + target.x + dx * target.r * 1.6, oy + target.y + dy * target.r * 1.6);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) { const k = 1.6 - (1.8 * i) / 4; await page.mouse.move(ox + target.x + dx * target.r * k, oy + target.y + dy * target.r * k); }
  await page.mouse.up();
}
const answer = (page: Page) => page.evaluate(() => window.__sna.answer());
// #1540: every wait here names the next bubble as `session.remaining()[0]` — the one `answer()` slices
// (`play.ts`) — never `sequence[seqIndex]`. The two agree on a spelling, but `seqIndex` stands still on an
// any-order card (`session.ts`'s `remainingOf`), so after the first slice that wait watched a bubble already
// `hit` while the rest of the wave relaunched (#591) and fell: a decisive miss (#918) that `solveCurrent` then
// covered by solving the NEXT question. Year 1's mixed pool of 43 topics draws `y1-skip-anyorder` about one card
// in 43, often enough that the ten-card Relaxed test (#937) lost about one run in eight — 6/10, then 20 s on a
// finished game. Rail: tests/unit/e2e-next-target.test.ts.
const waitForTarget = (page: Page) => page.waitForFunction(() => { const s = window.__sna?.state(); if (!s || s.waiting) return false; const c = window.__sna.session.current; const label = c.sequence ? window.__sna.session.remaining()[0] : c.answer; return window.__sna.bubbles().some((b: any) => b.label === label); }, null, { timeout: 20000 });
/** Wait until a specific labelled bubble is launched and hittable, for slicing a chosen (not first-remaining) target. */
const waitForLabel = (page: Page, label: string) => page.waitForFunction((l) => { const s = window.__sna; if (!s || s.state().waiting) return false; return s.bubbles().some((b: any) => b.label === l); }, label, { timeout: 20000 });
const state = (page: Page) => page.evaluate(() => window.__sna.state());
/**
 * Bring up a Sky Storm wave carrying a TNT. Bombs ride every third question (`play-session.ts`), but never a
 * sequence one, and Storm draws its topic at random from the year's pool — so the helper pins the pool to a
 * maths topic that never emits a sequence question *before* it forces "question 6". The wave that follows
 * then carries a bomb by the spawn rule alone, with nothing left to the RNG.
 *
 * guard rail (#278): the earlier helper left the pool alone and retried three times, spending an attempt
 * on every sequence draw. Three such draws in a row — a coin toss the tree under test has no say in — threw
 * "no TNT wave after 3 attempts" and held PR #274's merge (run 35432297494) on a diff that touched no game
 * code. A helper here never samples the RNG for a condition the game guarantees: pin the draw instead.
 *
 * `bubbles()` shows only launched bubbles and a bomb can ride the second batch seconds later, so the final
 * wait reads the launched list with a deadline rather than a count, and its predicate returns a boolean — a
 * JSON string would be truthy on the first frame and resolve the wait immediately.
 */
async function nextWaveWithBomb(page: Page) {
  const pinned = await page.evaluate(() => {
    const s = window.__sna.session;
    s.o.pool = s.o.pool!.filter(t => t.id === 'y2-tables');            // a maths topic: no generator path makes a sequence
    s.questionsAsked = 5;
    return s.o.pool.length;
  });
  expect(pinned, 'the Storm pool must still hold the pinned topic').toBe(1);
  await solveCurrent(page);                                              // the wave this spawns is "question 6"
  const drawn = await page.evaluate(() => {
    const s = window.__sna.session;
    return { ended: s.ended, asked: s.questionsAsked, sequence: !!s.current?.sequence, topic: s.currentTopic?.id };
  });
  if (drawn.ended) throw new Error('the Storm ended before the TNT wave came up');
  expect(drawn, 'question 6 came from the pinned topic and is not a sequence').toEqual({ ended: false, asked: 6, sequence: false, topic: 'y2-tables' });
  await page.waitForFunction(() => window.__sna.bubbles()                // let the TNT rise into a tappable spot
    .some((b: any) => b.label === '💣' && b.vy < 0 && b.y > 80 && b.y < window.innerHeight - 40), null, { timeout: 15000 });
}

/**
 * Skip a staged mission straight to the start of `stage`, without playing the stages before it — for a test
 * whose subject is that later stage's own content, not the stages leading up to it (#749). Calls the same
 * `nextStage()` the "Next" button calls on a real stage-clear, directly through the hook, so the arena/HUD
 * update exactly as they do after any other `nextQuestion()` — no bespoke render path to keep in sync.
 *
 * Never reaches for a stage the mission cannot have (`target` must be `<= session.stages`), and never used
 * where the skipped stages' stars/coins matter: `nextStage()` advances the stage counter without recording
 * any star for the stage it skips past, so a mission ended after this has an incomplete `stageStars` — fine
 * for a test that only reads the *next* stage's own content, wrong for one that reads the mission's result.
 */
async function skipToStage(page: Page, stage: number) {
  // `nextStage()` ends the mission instead of advancing once `stage >= stages`, so a `target` past the
  // mission's own stage count would make this loop exit on `s.ended` having never reached `target` — asserted
  // here, rather than left to surface later as a generic "no card ever appeared" timeout downstream.
  const landed = await page.evaluate((target) => {
    const s = window.__sna.session;
    while (s.stage < target && !s.ended) s.nextStage();
    return { stage: s.stage, ended: s.ended };
  }, stage);
  expect(landed, `skipToStage(${stage}) must land on that stage, not end the mission first`).toEqual({ stage, ended: false });
}

/**
 * Skip every stage via `nextStage()` and end the mission with a win — the precondition for a test whose claim
 * is about what happens to an already-won mission (a certificate/store test, a corrupted-save writer), not
 * about how the mission was played (#749). Unlike `skipToStage()` above, this is safe exactly where that one
 * is not: `stars`/`coins` are still genuine, `won`-gated numbers (`modes.ts`'s `stars`/`coins` read `c.won`,
 * not how many questions were answered) — only ever the minimum tier, since `Math.max(1, …)` floors an
 * unplayed run's star count at 1 rather than 0, and mission mode's own `+20` win bonus never depends on
 * `correct` at all. A test that needs a *specific*, played-for-real medal still has to play for it.
 */
async function winMission(page: Page) {
  const ended = await page.evaluate(() => {
    const s = window.__sna.session;
    while (!s.ended) s.nextStage();
    return s.ended;
  });
  expect(ended, 'winMission() must end the mission').toBe(true);
}

/** Answer the current question via the hook and wait for the next one (a sequence question needs one slice per letter). */
async function solveCurrent(page: Page) {
  const before = await page.evaluate(() => window.__sna.session.questionsAsked as number);
  for (let k = 0; k < 16; k++) {
    await waitForTarget(page);
    if (!await answer(page)) {
      // The target was not hittable in the one round trip between the wait and the slice. Benign while
      // `waiting` is still false — a required sequence bubble that left the arena un-hit relaunches (#591, in
      // every year), a gentle year's single answer gets its deferred free trip (#742) — so try again. But
      // `waiting` true means `session.fall()` has already decided this question as a miss: `questionsAsked`
      // only moves after the reveal hold (`play-session.ts`'s `waveEnd`), so looping on would wait that hold
      // out and solve the NEXT question in this one's place, handing the caller a count one short (#1540). A
      // lost question is the test's failure, named here, not routed around.
      if (await page.evaluate(() => window.__sna.state().waiting)) throw new Error('solveCurrent: the target fell before answer() could slice it — session.fall() decided the question as a miss, so it was lost, not solved (#1540)');
      continue;
    }
    if (await page.evaluate(() => window.__sna.state().waiting)) break;   // decided; otherwise it was a step in a sequence
  }
  await page.waitForFunction((n) => window.__sna.session.questionsAsked > n || window.__sna.state().ended, before);
}
/** Wait until a wrong bubble can be sliced on a live question — or the game has ended. */
const waitForWrongOrEnd = (page: Page) => page.waitForFunction(() => { const s = window.__sna?.state(); if (!s) return false; if (s.ended) return true; if (s.waiting) return false; const c = window.__sna.session.current; const t = c.sequence ? window.__sna.session.remaining()[0] : c.answer; const bs = window.__sna.bubbles(); return bs.some((b: any) => b.label === t) && bs.some((b: any) => b.label !== t && b.label !== '💣'); }, null, { timeout: 20000 });   // a decoy must be in flight too (every 3rd Storm wave adds a TNT bubble, which never counts as a wrong slice)
/** `answerAll`'s wait: the next bubble `answer()` would slice is in flight and the question is still live.
 *  Resolves to that question's `questionsAsked` — the pin every slice below is checked against. */
const waitForNext = async (page: Page) => (await page.waitForFunction(() => { const s = window.__sna?.state(); return s && !s.waiting && window.__sna.bubbles().some((b: any) => b.label === (window.__sna.session.current.sequence ? window.__sna.session.remaining()[0] : s.answer)) ? { asked: window.__sna.session.questionsAsked } : null; })).jsonValue();
/** `answer()` on the question pinned by `asked`, in ONE round trip: the count is read beside the slice, so a
 *  question that moved on while the Node side was between two evaluates is reported as `'moved'` instead of
 *  being sliced — a slice there would land on the NEXT question's target and return true (review of #1797, B1). */
const sliceOn = (page: Page, asked: number) => page.evaluate((a) => window.__sna.session.questionsAsked !== a ? 'moved' as const : window.__sna.answer(), asked);
async function answerAll(page: Page, n: number) {
  for (let i = 0; i < n; i++) {
    const { asked } = (await waitForNext(page))!;
    const lost = (why: string) => new Error(`answerAll: question ${i + 1} of ${n} — ${why}, so the question was decided as a miss and lost, not answered (#1797)`);
    let sliced = await sliceOn(page, asked);
    if (sliced === 'moved') throw lost('the question moved on between the wait and the slice');
    if (!sliced) {
      // The wait and the slice are two round trips, and under load (five workers on a ten-core Mac, #1797) the
      // target the wait just saw can leave the arena before `answer()` runs — the window `solveCurrent` above
      // handles since #1540. Benign while the question is still live: the bubble relaunches (#591, every
      // ordered label) or a gentle year gives it its free trip (#742), so wait for THIS question to settle one
      // way or the other — the target back in flight, or decided — and slice once more. Decided is any of
      // `waiting`, `ended`, or `questionsAsked` past the pin — all three, because `waiting` is a window, not a
      // state: `fall()` sets it, and the miss hold plus `waveEnd()`'s breath later (about 270 ms at FAST 8)
      // `advance()` → `nextQuestion()` clears it and moves the count in one statement, with the next question's
      // target then in flight; `session.waveEnd()`'s undecided branch (only decoys fell) and an armed
      // question's `expire()` decide the miss and `advance()` in the same synchronous call, so `waiting` true
      // is never pollable there at all. A lost question is the test's failure, named here, never a count one
      // short later, and never a slice that lands on the NEXT question's target — which is why the pin is
      // read in the same evaluate as every slice (`sliceOn`), not a round trip apart from it.
      const back = await page.waitForFunction((a) => { const s = window.__sna.state(); if (s.waiting || s.ended || window.__sna.session.questionsAsked > a) return 'lost'; const c = window.__sna.session.current; return window.__sna.bubbles().some((b: any) => b.label === (c.sequence ? window.__sna.session.remaining()[0] : s.answer)) ? 'back' : null; }, asked);
      if (await back.jsonValue() === 'lost') throw lost('the target fell before answer() could slice it');
      sliced = await sliceOn(page, asked);
      if (sliced === 'moved') throw lost('the question moved on between the target coming back and the second slice');
    }
    expect(sliced, `answerAll: question ${i + 1} of ${n} — answer() found nothing to slice on two attempts, with the question still live (#1797)`).toBe(true);
    await page.waitForFunction((i) => { const s = window.__sna?.state(); return s && (s.index > i || s.ended || document.querySelector('.celebrate')); }, i);
  }
}
/**
 * A store that takes every `setItem` and throws. Registered as its own `addInitScript` AFTER whatever seeded
 * localStorage, so `addInitScript`s' registration order (#380 review) lets the seed land and only refuses the
 * running game's own writes from then on. Module-scoped so both the profile-picker suite and any other
 * describe block here can reuse it rather than each keeping its own copy.
 */
const refuseWrites = (page: Page) => page.addInitScript(() => {
  const proto = Object.getPrototypeOf(localStorage) as Storage;
  proto.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
});

test.describe('Sharpwise', () => {
  // #32: run the whole suite at 8× game speed (#748 raised it from 4× once a paired CI trial, run four
  // times, showed a consistent 7-10% wall-clock win with no regressions). The app reads `window.__SNA_FAST`
  // at boot (src/game/speed.ts) and divides only the scheduled waits — outcome holds, the inter-question
  // gap, the launch stagger and the bubble flight time — so the suite runs in a fraction of real game time
  // without touching the clock the guard rails read. One test below overrides this to 1 to pin the holds to
  // their curriculum values.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  });

  test('avatar selection is required, saved and shown on the home screen', { tag: '@smoke' }, async ({ page }) => {
    await pickAvatar(page, 'blaze', 'Zoe');
    await expect(page.locator('.hero b')).toHaveText('Zoe');
    await expect(page.locator('.hero small')).toContainText('Blaze');
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible(); // remembered
  });

  test('Master Ninja is locked until every topic has a star, then becomes a playable avatar', async ({ page }) => {
    await page.goto('/?reset=1');
    const card = page.locator('.avatar-card[data-id="master"]');
    await expect(page.locator('.avatar-card')).toHaveCount(11);
    await expect(card).toHaveClass(/locked/);
    await expect(card.locator('.lock')).toBeVisible();
    await expect(card.locator('small')).toHaveText('0/3 islands ★');   // #1039 Decision D7: fixed at three islands, never every topic in the registry
    await card.click();
    await expect(page.locator('#next')).toBeDisabled();                               // a locked card never selects
    await expect(card).not.toHaveClass(/sel/);
    // Star every topic (as a finished player would have) and come back: the Master is unlocked.
    await page.evaluate((ids) => {
      const progress = Object.fromEntries(ids.map(id => [id, { stars: 1, best: 10, plays: 1 }]));
      localStorage.setItem('sna:v1', JSON.stringify({ v: 1, name: 'Ada', avatar: null, progress }));
    }, TOPICS.map(t => t.id));
    await page.goto('/');
    await expect(card).not.toHaveClass(/locked/);
    await expect(card.locator('small')).toHaveText('Sensei of all elements');
    await card.click();
    await expect(card).toHaveClass(/sel/);
    await page.click('#next');
    await expect(page.locator('#name')).toHaveValue('Ada');   // carried over from the seeded save
    await page.click('#go');
    await expect(page.locator('.intro-card')).toBeVisible();   // #67: first run continues into the introduction
    await page.click('#intro-skip');
    await expect(page.locator('.hero small')).toContainText('Master Ninja');
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#train img')).toHaveAttribute('src', /sensei/);         // Sensei fronts the training button
    await page.click('.tab[data-s="maths"]'); await page.click('.topic[data-id="y1-add"]');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => window.__sna.arena.fx)).toBe('master');             // the trail mixes every element
    await expect(page.locator('.tutorial .tut-sensei img')).toHaveAttribute('src', /sensei/);
  });

  test('avatar screen: the last card row is never left under the sticky Continue button (#51)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });        // the shortest phone we support
    await page.goto('/?reset=1');
    await expect(page.locator('.avatar-card')).toHaveCount(11);
    const clearance = () => page.evaluate(() => {
      const cards = document.querySelectorAll('.avatar-card');
      const last = cards[cards.length - 1].getBoundingClientRect();  // Master, bottom-right
      const next = (document.querySelector('#next') as HTMLElement).getBoundingClientRect();
      return Math.round(next.top - last.bottom);                     // px between the last card and the button (≥ 0 = clear)
    });
    // From the top the last row is below the fold; tapping it must scroll it fully clear of the sticky button.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.avatar-card').last().click();               // locked Master → shakes and reveals itself
    await expect.poll(clearance, { timeout: 3000 }).toBeGreaterThanOrEqual(0);
    // and there is enough scroll runway to bring the row fully above the button
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await clearance()).toBeGreaterThanOrEqual(0);
  });

  /**
   * #110, both halves — now the wizard-split version (#67). The field used to be the last thing on a page
   * that also carried all eleven cards, and `Let's go!` only ever asked for an avatar — so a child could walk
   * straight past it and every screen downstream fell back to the literal "Ninja", the printed certificate
   * included. Splitting the ninja pick and the name onto their own screens makes "visible without hunting
   * for it" structural rather than a matter of ordering: the name screen has nothing else on it to be under.
   *
   * "Visible without hunting for it" is measured as *on screen at first paint, before anything scrolls*,
   * which is the thing the old layout failed; `toBeInViewport` on its own would pass after a scroll.
   */
  test('avatar wizard: the name field is on screen from the start, and is required (#110, #67)', async ({ page }) => {
    await page.goto('/?reset=1');
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await expect(page.locator('.avatar-card')).toHaveCount(11);
    await expect(page.locator('#name'), 'step 1 has no name field at all to bury (#110)').toHaveCount(0);

    // Required: an avatar alone advances past step 1, but not further.
    await expect(page.locator('#next')).toBeDisabled();
    await page.click('.avatar-card[data-id="volt"]');
    await expect(page.locator('#next')).toBeEnabled();
    await page.click('#next');

    // Step 2: on screen at first paint — no scrolling, nothing else on the screen to sit below.
    expect(await page.evaluate(() => window.scrollY), 'the screen must not have scrolled yet').toBe(0);
    await expect(page.locator('.avatar-grid'), 'step 2 has no avatar grid to bury the name field under (#110)').toHaveCount(0);
    await expect(page.locator('#name')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#name-hint')).toHaveText(/name/i);   // a friendly nudge, not an error

    // A space bar is not a name.
    await expect(page.locator('#go')).toBeDisabled();
    await page.fill('#name', '   ');
    await expect(page.locator('#go')).toBeDisabled();
    await page.fill('#name', 'Ada');
    await expect(page.locator('#go')).toBeEnabled();
    await expect(page.locator('#name-hint')).toBeEmpty();           // the nudge clears once there is a name
    await page.fill('#name', '');                                   // and comes back if the name is cleared again
    await expect(page.locator('#go')).toBeDisabled();
    await expect(page.locator('#name-hint')).toHaveText(/name/i);

    await page.fill('#name', 'Ada');
    await page.click('#go');
    // #67: first run continues into the introduction step, not straight to the map.
    await expect(page.locator('.intro-card')).toBeVisible();
    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();

    // A returning player re-enters via #change-av for the ninja only (#67) — never the name field again,
    // and never the introduction a second time.
    await page.click('#change-av');
    await expect(page.locator('.change-avatar')).toBeVisible();
    await expect(page.locator('#name')).toHaveCount(0);
    await expect(page.locator('.intro-card')).toHaveCount(0);
    await expect(page.locator('.avatar-card.sel')).toHaveAttribute('data-id', 'volt');
    await page.click('#change-save');
    await expect(page.locator('.home')).toBeVisible();
  });

  /**
   * #67: the introduction step. First run only, personalised, read aloud, skippable, and never shown again —
   * a returning save already carries `onboarded: true` (set by the wizard, or by `migrate()` for anyone who
   * already has an avatar chosen — `storage.test.ts` covers that half without a browser).
   */
  test('onboarding: the introduction greets the child by name, reads aloud, and is skippable', async ({ page }) => {
    await stubSilentEngine(page, true);   // #65: headless Chromium's engine never actually starts a line
    await page.goto('/?reset=1');
    await page.click('.avatar-card[data-id="blaze"]');
    await page.click('#next');
    await page.fill('#name', 'Zoe');
    await page.click('#go');

    await expect(page.locator('.intro-card')).toBeVisible();
    await expect(page.locator('#intro-heading')).toHaveText(/Zoe/);
    await expect(page.locator('.intro-text')).toContainText('Zoe');
    await expect(page.locator('#intro-heading')).toBeFocused();          // focus moves to the new step (#67 a11y)
    await expect.poll(() => page.evaluate(() => window.__lastVoiceLine?.text)).toContain('Zoe');   // read aloud

    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).onboarded)).toBe(true);

    // A fresh load of the same profile never shows the wizard again.
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('.avatar-screen')).toHaveCount(0);
  });

  test('onboarding: hardware/browser back moves between all three wizard steps', async ({ page }) => {
    await page.goto('/?reset=1');
    await page.click('.avatar-card[data-id="volt"]');
    await page.click('#next');
    await expect(page.locator('#name')).toBeVisible();
    await page.fill('#name', 'Ada');
    await page.click('#go');
    await expect(page.locator('.intro-card')).toBeVisible();

    // step 3 → step 2: the name typed before moving on was not lost
    await page.goBack();
    await expect(page.locator('#name')).toHaveValue('Ada');

    // step 2 → step 1: the ninja picked two steps back was not lost either
    await page.goBack();
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await expect(page.locator('.avatar-card.sel')).toHaveAttribute('data-id', 'volt');

    await page.goForward();
    await expect(page.locator('#name')).toHaveValue('Ada');

    await page.goForward();
    await expect(page.locator('.intro-card')).toBeVisible();

    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();
  });

  /** #947: "Let's go!" starts the first Mission on the island's first Maths topic; Back goes island → map. */
  test("onboarding: \"Let's go!\" starts the first mission with the tutorial hand, and Back unwinds island then map (#947)", async ({ page }) => {
    await page.goto('/?reset=1');
    await page.click('.avatar-card[data-id="volt"]');
    await page.click('#next');
    await page.fill('#name', 'Ada');
    await page.click('#go');
    await expect(page.locator('.intro-card')).toBeVisible();
    await page.click('#intro-go');
    // #1055: a child with no school year yet is asked on the map first; that tap starts the mission.
    await expect(page.locator('.home .section-title')).toHaveText('Tap your school year');
    // The hand shows for ~1.1 s at 8× speed (play.ts: scaled(9000)); a loaded runner can poll past that window
    // (nightly 2026-10-08), so record that it was shown rather than racing to catch it live.
    await page.evaluate(() => {
      window.__tutShown = false;
      new MutationObserver(() => {
        const t = document.querySelector<HTMLElement>('#tutorial');
        if (t && !t.hidden && t.checkVisibility()) window.__tutShown = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
    });
    await page.click('.island[data-year="reception"]');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__tutShown);
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).onboarded)).toBe(true);
    await page.goBack();   // #887: the first back pauses a live mission, the second leaves it
    await page.goBack();
    await expect(page.locator('.island-screen')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('.intro-card')).toHaveCount(0);
  });

  test("onboarding: \"Skip\" still lands on the sky map (#947)", async ({ page }) => {
    await page.goto('/?reset=1');
    await page.click('.avatar-card[data-id="volt"]');
    await page.click('#next');
    await page.fill('#name', 'Ada');
    await page.click('#go');
    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('.play')).toHaveCount(0);
  });

  test('onboarding: a reload mid-wizard does not lose the ninja that was already picked', async ({ page }) => {
    await page.goto('/?reset=1');
    await page.click('.avatar-card[data-id="terra"]');
    // Closing the app before the name/introduction steps must not lose the avatar choice (#67 acceptance).
    // Plain reload would re-clear the profile — `?reset=1` wipes storage on every load it appears in, this
    // test's own first line included — so the next launch is `/`, exactly like a real relaunch would be.
    await page.goto('/');
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await expect(page.locator('.avatar-card.sel')).toHaveAttribute('data-id', 'terra');
  });

  /**
   * Review on PR #197: a reload while sitting on the name or intro step leaves that step's history entry
   * current (unlike a fresh boot, a same-URL reload reuses the entry in place rather than pushing a new
   * one), but boot always restarts at `chooseNinjaScreen` regardless of what that entry says. A fresh
   * walk-through then pushes two *more* entries on top of the stale one, and finishing unwinds a fixed
   * `history.go(-2)` — which landed back on the stale entry instead of the map, so "Let's go!" silently did
   * nothing. Reproduced independently before the fix (real build, real reload, real Chromium) and confirmed
   * fixed by gating the popstate handler's `onboard-name`/`onboard-intro` branches on `!load().onboarded`:
   * once the wizard is finished, a stale wizard-tagged entry from before the reload is inert no matter how
   * a later back-navigation reaches it.
   */
  for (const step of ['name', 'intro'] as const) {
    test(`onboarding: a reload on the ${step} step does not strand "Let's go!" (#197 review)`, async ({ page }) => {
      // Plain `/`, not `/?reset=1` — each test already gets a fresh, storage-free browser context, and this
      // test's own final back-navigation must never revisit a `?reset=1` URL still sitting in history: doing
      // so would re-trigger the reset param's storage wipe, which is a test-harness artefact, not this bug.
      await page.goto('/');
      await page.click('.avatar-card[data-id="volt"]');
      await page.click('#next');
      await page.fill('#name', 'Ada');
      if (step === 'intro') { await page.click('#go'); await expect(page.locator('.intro-card')).toBeVisible(); }
      else await expect(page.locator('#name')).toBeVisible();

      await page.goto('/');   // a real relaunch, mid-wizard — the stale history entry this regression needs

      // The wizard restarts at step 1 (chooseNinjaScreen always does, regardless of the stale entry), with
      // the ninja already picked carried over from storage.
      await expect(page.locator('.avatar-screen')).toBeVisible();
      await expect(page.locator('.avatar-card.sel')).toHaveAttribute('data-id', 'volt');

      // Walking the wizard through to the end must actually reach the map this time.
      await page.click('#next');
      await expect(page.locator('#name')).toBeVisible();
      await page.fill('#name', 'Ada');
      await page.click('#go');
      await expect(page.locator('.intro-card')).toBeVisible();
      await page.click('#intro-skip');
      await expect(page.locator('.home')).toBeVisible();

      // And the stale entry from before the reload, wherever `history.go(-2)` actually left it in the
      // stack, is inert: one more hardware back does not resurrect a wizard screen now that onboarding is
      // done.
      await page.goBack();
      await expect(page.locator('.avatar-screen')).toHaveCount(0);
    });
  }

  /** #67 acceptance: "progress is obvious to a child" — a small dot rail across all three first-run steps. */
  test('onboarding: the wizard progress rail advances across all three steps, and is not shown to a returning player', async ({ page }) => {
    await page.goto('/?reset=1');
    await expect(page.locator('.wizard-progress')).toHaveAttribute('aria-label', 'Step 1 of 3');
    await expect(page.locator('.wizard-progress .dot.active')).toHaveCount(1);
    await expect(page.locator('.wizard-progress .dot').nth(0)).toHaveClass(/active/);

    await page.click('.avatar-card[data-id="blaze"]');
    await page.click('#next');

    await expect(page.locator('#name')).toBeVisible();
    await expect(page.locator('.wizard-progress')).toHaveAttribute('aria-label', 'Step 2 of 3');
    await expect(page.locator('.wizard-progress .dot.active')).toHaveCount(1);
    await expect(page.locator('.wizard-progress .dot').nth(1)).toHaveClass(/active/);

    await page.fill('#name', 'Zoe');
    await page.click('#go');

    await expect(page.locator('.intro-card')).toBeVisible();
    await expect(page.locator('.wizard-progress')).toHaveAttribute('aria-label', 'Step 3 of 3');
    await expect(page.locator('.wizard-progress .dot.active')).toHaveCount(1);
    // it is the *third* dot that is active on step 3, not the first or second
    await expect(page.locator('.wizard-progress .dot').nth(2)).toHaveClass(/active/);

    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();

    // a returning player re-entering via #change-av is not mid-wizard — no step rail to show them
    await page.click('#change-av');
    await expect(page.locator('.change-avatar')).toBeVisible();
    await expect(page.locator('.wizard-progress')).toHaveCount(0);
  });

  test('the Maths/Writing tabs announce the selected one and the panel they control (#901)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    const topics = page.locator('#topics');
    await expect(topics).toHaveAttribute('role', 'tabpanel');
    const expectState = async (on: 'maths' | 'writing', off: 'maths' | 'writing') => {
      await expect(page.locator(`#tab-${on}`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`#tab-${off}`)).toHaveAttribute('aria-selected', 'false');
      await expect(topics).toHaveAttribute('aria-labelledby', `tab-${on}`);
    };
    await expect(page.locator('#tab-maths')).toHaveAttribute('aria-controls', 'topics');
    await expect(page.locator('#tab-writing')).toHaveAttribute('aria-controls', 'topics');
    await expectState('maths', 'writing');
    await page.click('#tab-writing'); await expectState('writing', 'maths');
    await page.click('#tab-maths'); await expectState('maths', 'writing');
  });

  // #1049: Memory Match's Reception-deck fallback is gone, so the button is hidden rather than handing a
  // year with no decks of its own a Reception board. Every KS1 island still has decks, so it still shows.
  test('Memory Match shows on every KS1 island (Reception, Year 1, Year 2)', async ({ page }) => {
    await seedPlayer(page);
    for (const y of ['reception', 'year1', 'year2']) {
      await page.click(`.island[data-year="${y}"]`);
      await expect(page.locator('#memory')).toBeVisible();
      await page.click('#back'); await expect(page.locator('.map')).toBeVisible();
    }
  });

  test('real swipe slices the correct bubble and scores', { tag: '@smoke' }, async ({ page }) => {
    // #2008: real time. At the suite's 8x the `.toast.good` lives ~125 ms (a polled expect can miss it) and the wave can move on
    // before `swipeAnswer`'s first read finds its target; nothing in this test needs the speed (7 failures in 90 runs at five workers).
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await swipeAnswer(page);
    await expect(page.locator('#score')).not.toHaveText('0');
    await expect(page.locator('.toast.good')).toBeVisible();
  });

  test('a tap throws the ninja star: scored at the tap, and a swipe throws nothing (#48)', async ({ page }) => {
    await seedPlayer(page, 'kai');
    await startTopic(page, 'year1', 'y1-add');
    const { target, ox, oy } = await frozenTarget(page);
    await page.mouse.click(ox + target.x, oy + target.y);                          // a single tap, no swipe
    await expect(page.locator('#score')).not.toHaveText('0');                      // the score settles at the tap…
    const s = await state(page); expect(s.shots).toBe(1); expect(s.waiting).toBe(true);
    const live = await page.evaluate(() => window.__sna.bubbles().map((b: any) => b.label));
    expect(live).not.toContain(target.label);                                      // …and the bubble is resolved there too
    await expect(page.locator('.toast.good')).toBeVisible();
    await page.waitForFunction(() => !window.__sna.state().waiting && window.__sna.bubbles().length > 0);
    await swipeAnswer(page);
    await expect(page.locator('.toast.good')).toBeVisible();
    expect((await state(page)).shots).toBe(1);                                     // the slice popped it in place
  });

  // #48 review of PR #60: a tapped TNT threw a star at it, so it burst once from the BOMB branch and again
  // when the star landed — and the landing played the avatar's slice sound, rewarding the child for hitting
  // the bomb, while the exploded bubble kept falling for the 150 ms flight. Both failures are visible here:
  // a thrown star would raise `shots`, and a bubble waiting to be popped on landing would still be alive.
  test('a tapped TNT blows up under the finger — no star is thrown at it (#48)', async ({ page }) => {
    await seedPlayer(page, 'blaze', 'Ivy');
    await page.click('.island[data-year="year2"]');
    await page.click('#endless');                                                  // Sky Storm: Hammer Man drops TNT in
    await expect(page.locator('.villain img')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    await nextWaveWithBomb(page);
    const { others, ox, oy } = await freezeWave(page);
    const bomb = others.find((x: any) => x.label === '💣');
    const before = await state(page);
    await page.mouse.click(ox + bomb.x, oy + bomb.y);
    await expect(page.locator('.toast.bad')).toContainText('TNT');
    const after = await state(page);
    expect(after.shots).toBe(before.shots);                                        // nothing was thrown at the bomb
    expect(after.lives).toBe(before.lives - 1);
    expect(await page.evaluate(() => window.__sna.arena!.bubbles.find((b: any) => b.label === '💣')!.dead)).toBe(true);
    expect(await page.evaluate(() => window.__sna.arena!.shots.length)).toBe(0);    // and none is in flight
  });

  test('wrong slice loses a life and shows the answer; correct then continues', { tag: '@smoke' }, async ({ page }) => {
    // #2006: at the suite's 8× the first wave can expire before this test's first round trip under load (two lives
    // already gone, measured with the before-count below), and nothing here needs the speed: real time, as the #32 test does.
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    // #2006: read what the slice did in the SAME evaluate that makes it. The suite runs at 8× game speed, so by the
    // time two polled `expect`s are scheduled under load the rest of the wave has fallen and cost the other lives
    // (received 3 where 1 was expected): the count is one only at the instant of the slice.
    const at = await page.evaluate(() => {
      const lost = () => document.querySelectorAll('.lives span.off').length;
      const before = lost(), sliced = window.__sna.wrong();
      return { sliced, before, off: lost(), toast: document.querySelector('.toast.bad')?.textContent ?? '' };
    });
    expect(at.sliced).toBe(true);
    expect([at.before, at.off], 'no life lost before the slice, exactly one at the instant of it').toEqual([0, 1]);
    expect(at.toast).toContain('Not quite');
    await page.waitForFunction(() => window.__sna.state().index === 1);
  });

  // #2286: the verdict used to overwrite the hint, and in a measure game the hint is the only place the values being
  // compared appear. Both lines are on the card after a wrong slice: the values, then the verdict below them.
  test('a wrong slice in a measure game keeps the values on the card beside the verdict (#2286)', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-length');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const seen = await page.evaluate(() => {
      const hint = document.querySelector('#hint') as HTMLElement, before = hint.textContent ?? '';
      window.__sna.wrong();
      const out = document.querySelector('#outcome') as HTMLElement;
      return { before, hint: hint.textContent ?? '', outcome: out.textContent ?? '', shown: getComputedStyle(out).display };
    });
    expect(seen.hint, 'the values are still there after the slice').toBe(seen.before);
    expect(seen.hint).toMatch(/: ?\d+ ?(cm|m|g|kg|ml)\b/);
    expect(seen.outcome).toContain('The answer is');
    expect(seen.shown).not.toBe('none');
  });

  // #2316: a wrong slice in a bonds game says why on the line under the answer, and the card still fits a 390×844 phone.
  test('a wrong slice in y1-bonds shows the why line under the answer (#2316)', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-bonds');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const seen = await page.evaluate(() => {
      window.__sna.wrong();
      const hint = document.querySelector('#hint') as HTMLElement;
      return { text: hint.textContent ?? '', fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
    });
    expect(seen.text).toContain('The answer is');
    expect(seen.text).toMatch(/\d+ \+ \d+ = 10/);
    expect(seen.fits).toBe(true);
  });

  // #893: the right answer is told, not only shown, so a pre-reader gets the correction too — never in Ninja
  // Sprint, whose pace has no room for it (`hud.ts`'s `speakCorrection`). `y2-tables` answers a bare number,
  // so `correctionLine` is never null here.
  test('Rest prompt: the grown-ups setting persists, and its row fits a 390×664 phone (#940)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await openGrownUps(page);
    await page.click('button[data-rest="20"]');
    await expect(page.locator('button[data-rest="20"]')).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => localStorage.getItem('sna:rest'))).toBe('20');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.reload();
    await openGrownUps(page);
    await expect(page.locator('button[data-rest="20"]')).toHaveAttribute('aria-checked', 'true');
  });

  // #1289: the grown-ups page reads the word record out of `ks2.words`; nothing of it is shown to the child.
  test('Spelling word lists: the grown-ups page shows "of 100 secure" and the words not yet secure, on a 390×664 phone (#1289)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page, 'volt', 'Ada', { ks2: { facts: {}, checks: [], words: { accident: 'rrr', address: 'rw', answer: 'w' } } });
    await openGrownUps(page);
    const section = page.locator('.parents-dash');
    await expect(section).toContainText('Year 3–4 words: 1 of 100 secure · 2 not yet secure · 97 not tried yet');
    await expect(section).toContainText('address, answer');
    await expect(section).not.toContainText('Year 5–6 words');
    await expect(page.locator('button[data-words="0"]')).toHaveText('Copy these words');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  // #1289 round 3: the copy button's paths — a working clipboard, and none (select by hand) — and that button 1 copies list 1's words.
  // The selection's range text: the words element it was set on (selection.toString() is empty in headless Chromium for a programmatic range).
  const selectedWords = (page: Page) => page.evaluate(() => { const s = window.getSelection()!; return s.rangeCount ? s.getRangeAt(0).toString() : ''; });
  const seedBothLists = (page: Page) => seedPlayer(page, 'volt', 'Ada', { ks2: { facts: {}, checks: [], words: { address: 'w', answer: 'w', accommodate: 'w', accompany: 'w' } } });

  test('Spelling word lists: each "Copy these words" button copies its own list and says Copied (#1289)', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as any).__copied.push(t); } }, configurable: true }); });
    await seedBothLists(page);
    await openGrownUps(page);
    await page.locator('button[data-words="0"]').click();
    await expect(page.locator('#words-msg')).toContainText('Copied');
    await page.locator('button[data-words="1"]').click();
    expect(await page.evaluate(() => (window as any).__copied as string[])).toEqual(['address, answer', 'accommodate, accompany']);
  });

  test('Spelling word lists: with no clipboard, or one that refuses, the words are selected and the by-hand message shows (#1289)', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
    await seedBothLists(page);
    await openGrownUps(page);
    await page.locator('button[data-words="1"]').click();
    await expect(page.locator('#words-msg')).toContainText('by hand');
    expect(await selectedWords(page)).toBe('accommodate, accompany');
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true }); document.getElementById('words-msg')!.hidden = true; window.getSelection()!.removeAllRanges(); });
    await page.locator('button[data-words="0"]').click();
    await expect(page.locator('#words-msg')).toContainText('by hand');
    expect(await selectedWords(page)).toBe('address, answer');
  });

  test('Calm motion: On calms a wrong-answer card with no OS preference, Auto leaves it, and the row fits a phone (#906)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await openGrownUps(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(page.locator('button[data-calm="auto"]')).toHaveAttribute('aria-checked', 'true');
    await page.click('button[data-calm="on"]');
    expect(await page.evaluate(() => localStorage.getItem('sna:calm'))).toBe('on');
    await page.reload();
    await openGrownUps(page);
    await expect(page.locator('button[data-calm="on"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('html')).toHaveClass(/calm/);
    const wrongCardAnimation = async () => {
      await page.click('#back');
      await startTopic(page, 'year2', 'y2-tables');
      await page.waitForFunction(() => window.__sna.bubbles().length > 1);
      expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
      return page.locator('.qcard.bad').evaluate(el => getComputedStyle(el).animationName);
    };
    expect(await wrongCardAnimation()).toBe('none');
    expect(await page.evaluate(() => (window.__sna.arena as any).reducedMotion)).toBe(true);
    await page.evaluate(() => localStorage.removeItem('sna:calm'));
    await page.reload();
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    expect(await page.locator('.qcard.bad').evaluate(el => getComputedStyle(el).animationName)).not.toBe('none');
  });

  test('Time arrangements: Extra time and the beep persist, and a Sprint then runs 90 seconds (#1121)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await openGrownUps(page);
    expect(await page.locator('button[data-timex]').evaluateAll(b => b.map(x => (x as HTMLElement).dataset.timex))).toEqual(['1', '1.5', '0']);   // Normal first
    await page.click('button[data-timex="1.5"]');
    await page.click('button[data-beep="on"]');
    expect(await page.evaluate(() => localStorage.getItem('sna:beep'))).toBe('on');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.reload();
    await openGrownUps(page);
    await expect(page.locator('button[data-timex="1.5"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('button[data-beep="on"]')).toHaveAttribute('aria-checked', 'true');
    await page.click('#back');
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');
    await expect(page.locator('#timer')).toContainText(/⏱ (90|89|88)/);
  });

  test('Easy-read card: the switch turns it on and survives a reload, a refused write says so, and the prompt and hint get 1.5 / 0.12em (#907)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await openGrownUps(page);
    await expect(page.locator('button[data-easy="off"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('button[data-easy="on"]')).toHaveAttribute('aria-checked', 'false');
    await page.evaluate(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k: string, v: string) { if (k === 'sna:easyread') throw new Error('quota'); return real.call(this, k, v); }; });
    await page.click('button[data-easy="on"]');
    await expect(page.locator('#easy-msg')).toBeVisible();
    await expect(page.locator('button[data-easy="off"]')).toHaveAttribute('aria-checked', 'true');
    await page.reload();
    await seedPlayer(page);
    await openGrownUps(page);
    expect(await page.evaluate(() => localStorage.getItem('sna:easyread'))).toBeNull();
    await page.click('button[data-easy="on"]');
    expect(await page.evaluate(() => localStorage.getItem('sna:easyread'))).toBe('on');
    await expect(page.locator('button[data-easy="on"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('button[data-easy="off"]')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#easy-msg')).toBeHidden();
    await page.reload();
    await seedPlayer(page);
    await openGrownUps(page);
    await expect(page.locator('button[data-easy="on"]')).toHaveAttribute('aria-checked', 'true');
    const ratios = (sel: string) => page.locator(sel).evaluate(el => { const c = getComputedStyle(el), fs = parseFloat(c.fontSize); return { ls: parseFloat(c.letterSpacing) / fs, lhr: parseFloat(c.lineHeight) / fs }; });
    for (const [year, id] of [['year2', 'y2-sentence'], ['reception', 'r-build']] as const) {   // a long sentence prompt and a sequence prompt
      await page.reload();
      await seedPlayer(page);
      await startTopic(page, year, id);
      for (const sel of ['#prompt', '#hint']) { const r = await ratios(sel); expect(r.lhr, `${id} ${sel} line height`).toBeCloseTo(1.5, 2); expect(r.ls, `${id} ${sel} letter spacing`).toBeCloseTo(0.12, 2); }
      expect(await page.evaluate(() => { const q = document.querySelector('#qcard') as HTMLElement, p = document.querySelector('#prompt') as HTMLElement; return q.scrollWidth <= q.clientWidth && p.scrollWidth <= p.clientWidth; }), `${id} fits the card`).toBe(true);
    }
  });

  test('Easy-read card: off keeps today\'s prompt and hint spacing (#907)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    const prompt = await page.locator('#prompt').evaluate(el => { const c = getComputedStyle(el); return { lh: c.lineHeight, ls: parseFloat(c.letterSpacing) / parseFloat(c.fontSize) }; });
    expect(prompt.lh).toBe('normal');
    expect(prompt.ls).toBeCloseTo(0.02, 2);
    expect(await page.locator('#hint').evaluate(el => getComputedStyle(el).lineHeight)).toBe('normal');
  });

  test('Rest prompt: 10 min shows one calm line after 10 visible minutes, then waits for another 10 (#940)', async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => localStorage.setItem('sna:rest', '10'));
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await page.clock.fastForward('11:00');
    await winMission(page);
    await expect(page.locator('.results .best-pill', { hasText: 'little break' })).toBeVisible();
    await expect(page.locator('#again')).toBeEnabled();                      // nothing blocks or locks
    await page.click('#again');                                              // the next game, same session: the clock restarted
    await expect(page.locator('.play')).toBeVisible();
    await winMission(page);
    await expect(page.locator('.results')).toBeVisible();
    await expect(page.locator('.results .best-pill', { hasText: 'little break' })).toHaveCount(0);
  });

  test('a wrong slice speaks "It\'s <answer>." before the next question, in Mission (#893)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);   // a decoy must be in flight to slice wrong
    const wrongAnswer = await page.evaluate(() => window.__sna.session.current.answer as string);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index === 1);   // the next question is already up
    const spoken = (await page.evaluate(() => window.__spoken))!;
    const at = spoken.indexOf(`It's ${wrongAnswer}.`);
    expect(at, `the correction must be spoken; got ${JSON.stringify(spoken)}`).toBeGreaterThanOrEqual(0);
    expect(spoken.length, 'the next question\'s own prompt was spoken after the correction').toBeGreaterThan(at + 1);
  });

  test('Legend run: only with a 3★ topic; winning one crowns the topic card (#932)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y1-add': { stars: 3, best: 100, plays: 1 } } });
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#legend')).toBeVisible();
    await expect(page.locator('.topic[data-id="y1-add"] .pill')).toHaveCount(0);
    await page.click('#legend');
    await expect(page.locator('#island-overlay .topic')).toHaveCount(1);
    await expect(page.locator('#island-overlay .topic[data-id="y1-add"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-add"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    expect(await page.evaluate(() => window.__sna.session.difficulty)).toBe(3);   // the Session itself plays at d3, not only the crown
    await winMission(page);
    await page.click('#again');                                                   // "Play again" keeps the Legend run
    await expect(page.locator('.play')).toBeVisible();
    expect(await page.evaluate(() => window.__sna.session.difficulty)).toBe(3);
    await winMission(page);
    const crown = await page.waitForFunction(() => JSON.parse(localStorage.getItem('sna:v1')!).progress['y1-add']?.crown === true);
    expect(crown).toBeTruthy();
    await page.reload();
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('.topic[data-id="y1-add"] .pill')).toHaveText('👑');
  });

  test('Legend run · Pro: one fewer life, same crown; absent on Reception (#1297)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y1-add': { stars: 3, best: 100, plays: 1 } } });
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#legend-pro')).toBeVisible();
    await page.click('#legend-pro');
    await expect(page.locator('#island-overlay .topic[data-id="y1-add"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-add"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    expect(await page.evaluate(() => (window.__sna.session as unknown as { o: { year: { lives: number } } }).o.year.lives)).toBe(YEARS.find(y => y.id === "year1")!.lives - 1);   // read the run's year, not the live count: a Pro bubble may already have slipped
    const runLives = () => page.evaluate(() => (window.__sna.session as unknown as { o: { year: { lives: number } } }).o.year.lives);
    await winMission(page);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('sna:v1')!).progress['y1-add']?.crown === true);
    await page.click('#again');                                                   // "Play again" keeps the Pro run
    await expect(page.locator('.play')).toBeVisible();
    expect(await runLives()).toBe(YEARS.find(y => y.id === 'year1')!.lives - 1);
    await winMission(page);
    await page.click('#next-topic');                                              // review #1967: "Next topic" is an ordinary mission on the canonical year
    await expect.poll(runLives, { timeout: 15_000 }).toBe(YEARS.find(y => y.id === 'year1')!.lives);   // polled: the old play screen is still up for a beat; 15 s, not the 5 s default, which the full desktop run's load beat on 2026-11-10 (#2594)
  });

  test('no Legend run · Pro row on Reception (#1297)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'r-count': { stars: 3, best: 100, plays: 1 } } });
    await page.click('.island[data-year="reception"]');
    await expect(page.locator('#legend')).toBeVisible();                          // the Legend row is there, so the missing Pro row is the gentle-year rule
    await expect(page.locator('#legend-pro')).toHaveCount(0);
  });

  test('no Legend run row without a 3★ topic (#932)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y1-add': { stars: 2, best: 100, plays: 1 } } });
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('.mode-grid')).toBeVisible();
    await expect(page.locator('#legend')).toHaveCount(0);
  });

  test('Ninja Sprint speaks no correction line after a wrong slice (#893)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await waitForWrongOrEnd(page);
    const before = await page.evaluate(() => window.__sna.session.questionsAsked as number);
    const wrongAnswer = await page.evaluate(() => window.__sna.session.current.answer as string);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction((n) => window.__sna.session.questionsAsked > n || window.__sna.state().ended, before);
    const spoken = (await page.evaluate(() => window.__spoken))!;
    expect(spoken, `Sprint must stay silent on the correction; got ${JSON.stringify(spoken)}`).not.toContain(`It's ${wrongAnswer}.`);
  });

  test('guest play saves nothing and ends cleanly, from behind the gate only (#948)', async ({ page }) => {
    test.setTimeout(150_000);
    // `voice` is seeded so the 4 s speech-voice probe has nothing to write: it otherwise saves `voice:"no"` to the
    // real profile whenever it fires, and on a loaded runner that landed between `before` and Guest play (nightly 2026-10-16).
    await seedPlayer(page, 'volt', 'Ada', { voice: 'no' });
    await openGrownUps(page);
    const keys = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const before = await keys();
    await page.click('#guest-start');
    await expect(page.locator('.home')).toBeVisible();
    // The same mission the smoke test above plays as a saving player, where it ends with three `.unlock` cards, a
    // `.dojo-bonus` and a `#cert` button; here none of them may appear, because none was kept (#518 semantics).
    await startTopic(page, 'reception', 'r-count');
    for (let stage = 1; stage <= 5; stage++) {
      await answerAll(page, 5);
      await expect(page.locator('.celebrate')).toBeVisible();
      await page.click('#next');
    }
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText('Mission complete!');
    await expect(results.locator('.unlock')).toHaveCount(0);
    await expect(results.locator('.dojo-bonus')).toHaveCount(0);
    await expect(results.locator('#cert')).toHaveCount(0);
    expect(await keys(), 'localStorage is byte-identical after a full guest mission').toBe(before);
    await page.reload();
    await expect(page.locator('.home')).toBeVisible();
    expect(await keys()).toBe(before);
  });

  test('Whiteboard mode: a topic tap is Relaxed practice, nothing is saved (#949)', async ({ page }) => {
    // `voice` is seeded for the same reason as the guest-play test above (#1906): the speech-voice probe otherwise
    // saves `voice:"no"` to the real profile mid-test on a loaded runner (manual full run 2026-10-16).
    await seedPlayer(page, 'volt', 'Ada', { voice: 'no' });
    await openGrownUps(page);
    const keys = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const before = await keys();
    await page.click('#whiteboard-start');
    await expect(page.locator('.home')).toBeVisible();
    await startTopic(page, 'reception', 'r-count');
    const lives = await page.evaluate(() => window.__sna.state().lives);
    await waitForWrongOrEnd(page);
    const asked = await page.evaluate(() => window.__sna.session.questionsAsked as number);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction((n) => window.__sna.session.questionsAsked > n, asked);
    expect(await page.evaluate(() => window.__sna.state().lives), 'Relaxed practice loses no life').toBe(lives);
    expect(await keys(), 'localStorage is byte-identical').toBe(before);
  });

  // #1296: Whiteboard mode adds two Daily Ten rows to every island; outside it the rows are absent.
  test('Daily Ten (#1296): in Whiteboard mode an island offers it, ten questions end the run, no life is lost and nothing is saved', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { voice: 'no' });
    await openGrownUps(page);
    const keys = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const before = await keys();
    await page.click('#whiteboard-start');
    await expect(page.locator('.home')).toBeVisible();
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('#daily10')).toBeVisible();
    await expect(page.locator('#daily10t')).toBeVisible();
    await expectFitsViewport(page, 'island menu with the Daily Ten rows');
    await page.click('#daily10');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    const lives = await page.evaluate(() => window.__sna.state().lives);
    // `wrong()` needs a launched, live decoy; `waitForWrongOrEnd` only sees one on screen, so on a slow machine the
    // hook can lag the wait by a frame — the polls below retry the hook itself (it stops at the first slice that lands).
    await waitForWrongOrEnd(page);
    let asked = await page.evaluate(() => window.__sna.session.questionsAsked as number);
    await expect.poll(() => page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction((n) => window.__sna.session.questionsAsked > n, asked);
    await waitForWrongOrEnd(page);
    asked = await page.evaluate(() => window.__sna.session.questionsAsked as number);
    await expect.poll(() => page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction((n) => window.__sna.session.questionsAsked > n, asked);
    for (let i = 0; i < 8; i++) await solveCurrent(page);   // any card type: a sequence or any-order card takes more than one slice
    await page.waitForFunction(() => window.__sna.state().ended);
    expect(await page.evaluate(() => window.__sna.session.questionsAsked as number), 'exactly ten questions').toBe(10);
    expect(await page.evaluate(() => window.__sna.state().lives), 'no life lost').toBe(lives);
    expect(await keys(), 'localStorage is byte-identical').toBe(before);
  });

  test('Daily Ten (#1296): the 60-second variant ends after ten cards, and Play again deals a fresh ten-card deck', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { voice: 'no' });
    await openGrownUps(page);
    await page.click('#whiteboard-start');
    await expect(page.locator('.home')).toBeVisible();
    await page.click('.island[data-year="year2"]');
    await page.click('#daily10t');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => window.__sna.session.o.deck?.length), 'a ten-card deck').toBe(10);
    for (let i = 0; i < 10; i++) await solveCurrent(page);
    await page.waitForFunction(() => window.__sna.state().ended);
    expect(await page.evaluate(() => window.__sna.session.questionsAsked as number)).toBe(10);
    expect(await page.evaluate(() => window.__sna.state().timeLeft), 'ended with the clock still running').toBeGreaterThan(0);
    await page.click('#again');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => window.__sna.session.o.deck?.length), 'Play again deals a ten-card deck too').toBe(10);
    expect(await page.evaluate(() => window.__sna.session.questionsAsked as number), 'a new run, on its first card').toBeLessThanOrEqual(1);
  });

  test('Daily Ten (#1296): outside Whiteboard mode the island menu has no Daily Ten rows', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('.mode-btn').first()).toBeVisible();
    await expect(page.locator('#daily10')).toHaveCount(0);
    await expect(page.locator('#daily10t')).toHaveCount(0);
  });

  test('Relaxed practice: wrong slices cost nothing, ten questions, one coin each right, no stars and no Storm best (#937)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#relaxed');
    await page.click('.topic[data-mixed]');
    await expect(page.locator('.play')).toBeVisible();
    const lives = await page.evaluate(() => window.__sna.state().lives);
    for (let i = 0; i < 3; i++) {
      await waitForWrongOrEnd(page);
      const before = await page.evaluate(() => window.__sna.session.questionsAsked as number);
      expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
      await page.waitForFunction((n) => window.__sna.session.questionsAsked > n, before);
      expect(await page.evaluate(() => window.__sna.state().lives), 'a wrong slice costs no life').toBe(lives);
    }
    for (let i = 0; i < 7; i++) await solveCurrent(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results).toContainText('Practice done!');
    await expect(results).toContainText('7/10');
    await expect(results.locator('.coin-gain')).toContainText('+7');
    await expect(results.locator('.stars')).toHaveCount(0);
    await page.click('#home');
    await expect(page.locator('#endless small')).toContainText('best 0');
  });

  // #2278: the results box clips what overhangs `.scroll`, so the avatar's speech bubble lost its right edge on a
  // phone ("Zap! Super shar"). The bubble must sit inside the scroll box, whatever the praise line's length.
  for (const width of [390, 360]) {
    test(`the results speech bubble stays inside the results box at ${width} px wide (#2278)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await seedPlayer(page);
      await page.click('.island[data-year="year2"]');
      await page.click('#relaxed');
      await page.click('.topic[data-mixed]');
      await expect(page.locator('.play')).toBeVisible();
      for (let i = 0; i < 10; i++) await solveCurrent(page);
      const results = page.locator('.results');
      await expect(results).toBeVisible();
      await page.evaluate(() => { document.querySelector('.results .speech')!.textContent = 'Lightning fast, Ada! Super sharp slicing today!'; });
      const speech = (await results.locator('.speech').boundingBox())!;
      const box = (await results.locator('.scroll').boundingBox())!;
      expect(speech.x + speech.width, 'the bubble must not overhang the scroll box that clips it').toBeLessThanOrEqual(box.x + box.width);
      expect(speech.x, 'nor start left of it').toBeGreaterThanOrEqual(box.x);
    });
  }

  // #897: a pre-reader taps a topic and is dropped straight into the first question with no spoken name —
  // the topic's title now folds into that first question's own utterance, one `say()`, so a separate, earlier
  // line naming the topic cannot be cancelled by the question that follows it (`duel.ts`'s hand-over does the
  // same for Ninja Duel's round 1, pinned by `tests/e2e/duel.spec.ts:37-42`).
  test('starting a topic mission speaks the topic\'s title folded into question 1, one utterance (#897)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const title = TOPICS.find(t => t.id === 'y2-tables')!.title;
    const spoken = (await page.evaluate(() => window.__spoken))!;   // an island-name line and, on a first-ever play, a tutorial hint precede it
    const last = spoken[spoken.length - 1];
    expect(last.startsWith(`${title}! `), `the last line spoken so far must open with the topic title; got ${JSON.stringify(spoken)}`).toBe(true);
  });

  // #897: the results screen now speaks how the child did, not only a praise line — "You got N right." (plus
  // the star tier on a won mission), queued straight after the headline and before any #896 announcement.
  test('the results screen speaks the headline then the score line, in order (#897)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    // winMission()'s own cheat, inline: exact stars/correct do not matter here. Every stage this skips through
    // still asks (and speaks) its own first question on the way, so the score line is found by position from
    // the end, not by index from the start.
    await page.evaluate(() => { const s = window.__sna.session; while (!s.ended) s.nextStage(); });
    await expect(page.locator('.results')).toBeVisible();
    const spoken = (await page.evaluate(() => window.__spoken))!;
    expect(spoken.length, `expected at least a headline and a score line; got ${JSON.stringify(spoken)}`).toBeGreaterThanOrEqual(2);
    expect(spoken[spoken.length - 1], `the score line must be the last line spoken; got ${JSON.stringify(spoken)}`).toMatch(/^You got \d+ right\./);
  });

  test('statistics: the tally chart, then the pictogram and its key, reach the card (#8)', async ({ page }) => {
    // Reaching difficulty 2 means playing out stage 1, which is longer than the 60 s default — the same
    // reason the full-mission test raises its own. The pictogram is the only chart with arithmetic in its
    // rendering, so paying ~40 s once is worth more than leaving it unrendered in a browser.
    test.setTimeout(120_000);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-stats');
    // Stage 1 is difficulty 1, the tally chart. The drawing is the data for this topic, so if it does not
    // reach the card the question is unanswerable — a unit test of the renderer cannot see that.
    await expect(page.locator('.vis .chart.tally')).toBeVisible();
    await expect(page.locator('.vis .chart .chart-row')).toHaveCount(3);
    await expect(page.locator('.vis .chart .tal').first()).toBeVisible();
    // `bubbles().length > 1` is not enough to slice: it is true while the answer bubble is still to launch,
    // which is why every other topic test waits on `waitForTarget` for the labelled bubble itself.
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
    // No `|| ended` here: the one assertion meant to prove the question was answered must not also pass on a
    // session that ended for some other reason (#8 review).
    await page.waitForFunction(() => window.__sna.state().index > 0);

    // Stage 2 is difficulty 2, the pictogram — the kind with real arithmetic in its rendering, and the only
    // place the key line exists. Without this it never rendered in a browser at any viewport. The stage
    // length is read from the session rather than copied from `YEARS`, so this does not rot if it changes.
    const perStage = await page.evaluate(() => window.__sna.session.perStage as number);
    await answerAll(page, perStage - 1);
    await expect(page.locator('.celebrate h2')).toContainText('Stage 1 clear');
    await page.click('#next');
    await expect(page.locator('.vis .chart.pictogram')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.vis .chart .key')).toContainText(/^1 \S+ = [25]$/);
    const pics = await page.locator('.vis .chart .pic').count();
    expect(pics).toBeGreaterThan(0);
    // The symbol is deliberately not one of the categories, so no row is drawn in another row's emoji.
    const symbol = (await page.locator('.vis .chart .key').innerText()).split(' ')[1];
    for (const label of await page.locator('.vis .chart .cat').allInnerTexts()) expect(label).not.toContain(symbol);
  });

  // #137 "5. Smaller, same family": the block diagram (d3) never rendered in a browser at all — the e2e rail
  // above stops at d2, and unit tests cannot see CSS layout. Year 2's `diffs` array (`src/curriculum/types.ts`)
  // is `[1, 2, 2, 3, 3]`, so difficulty 3 is not reached until stage 4 — reached here via `skipToStage`
  // rather than played (#749), which is why this is its own test rather than an extension of the one above.
  test('statistics: the block diagram reaches the card without overflowing a narrow viewport (#137)', async ({ page }) => {
    test.setTimeout(240_000);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-stats');
    const perStage = await page.evaluate(() => window.__sna.session.perStage as number);
    // #749: stage 4 is the subject, not stages 1-3 — nobody here reads a star, a coin or the mission result,
    // so playing three whole stages for real bought nothing but render time. `skipToStage` reaches the same
    // stage 4 through the hook `nextStage()` already exposes.
    await skipToStage(page, 4);
    await waitForTarget(page);
    // Every question from here is difficulty 3: `y2Stats`'s `kind` is a pure function of `d`
    // (`src/curriculum/year2.ts`), so every one of this stage's questions is a block diagram — nothing here
    // depends on which survey or which `ask` was rolled. What *is* random is each row's count (`ri(rng, 1, 9)`
    // per row, capped at 10 by the unit rail in `tests/unit/curriculum.test.ts`), which is exactly the input
    // the CSS in `src/style.css` (`.chart .blk`, `clamp(14px, 4.4vw, 20px)` each) has never been checked
    // against in a real layout engine — checking every question in the stage, not just the first, gives this a
    // real chance of drawing the worst case (nine `.blk` boxes in one row) at least once.
    for (let i = 0; i < perStage; i++) {
      await expect(page.locator('.vis .chart.block')).toBeVisible();
      await expect(page.locator('.vis .chart .blk').first()).toBeVisible();
      // `.vis` is the row's own scroller (`src/ui/visuals.ts`'s wrapper div): scrollWidth outgrowing
      // clientWidth means a row of blocks has pushed past the edge of the phone screen, which is unreadable
      // rather than merely ugly — the whole point of #137 item 1's sibling check for the tally gate.
      const overflow = await page.locator('.vis').evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow, `a chart row overflowed the viewport by ${overflow}px`).toBeLessThanOrEqual(1);
      await waitForTarget(page);
      expect(await answer(page)).toBe(true);
      await page.waitForFunction((idx) => { const s = window.__sna?.state(); return s && (s.index > idx || s.ended || document.querySelector('.celebrate')); }, i);
    }
  });

  // #981: y1-story is the first problem-in-context topic in the game — a unit test of the generator cannot
  // see whether the objects visual actually renders, whether the take-away form's cross-out markup actually
  // appears in a real DOM, or whether a story sentence (up to 65 characters) fits the shortest phone we
  // support without pushing the bubbles off screen.
  //
  // Stage 1 is difficulty 1, which only ever draws the add or take-away form (never the d3-only missing-part
  // one — `tests/unit/topic-y1-story.test.ts` covers that one's oracle and visual maths directly, since
  // reaching it here would need `skipToStage` plus retrying against a real random draw for no `__sna` hook
  // this repo has to force a topic's own internal `kind` choice).
  test('y1-story: the story card, its objects and the bubbles reach the card on the shortest phone (#981)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-story');
    await expect(page.locator('.vis.objs')).toBeVisible();
    const overflow = await page.locator('.vis').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed the viewport by ${overflow}px`).toBeLessThanOrEqual(1);
    // Whichever of the two d1 forms was drawn, its own picture actually rendered: add's two separate groups,
    // or take-away's cross-out on exactly the departed objects — never a bare uniform group either way.
    const n2 = await page.evaluate(() => (window.__sna.session.current.visual as { n2?: number }).n2);
    if (n2! < 0) await expect(page.locator('.vis.objs .obj.gone').first()).toBeVisible();
    else await expect(page.locator('.vis.objs.two .grp')).toHaveCount(2);
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
  });

  // #1018: Story Time prints its story on the card and asks the question; the story must fit the shortest phone.
  test('y1-storytime: the story card and its question reach the shortest phone without overflow (#1018)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-storytime');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    const overflow = await page.locator('.vis.sentence').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed by ${overflow}px`).toBeLessThanOrEqual(1);
    const q = await page.evaluate(() => window.__sna.session.current);
    expect(q.story, 'the card holds the story').toBeTruthy();
    expect(await page.locator('.vis.sentence').innerText()).toContain(q.story!.split('.')[0]);
    expect(await page.evaluate(() => window.__sna.state().prompt)).toBe(q.prompt);
    await expect(page.locator('#prompt')).toHaveText(q.prompt);
    const promptOverflow = await page.locator('#prompt').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(promptOverflow, `the question overflowed by ${promptOverflow}px`).toBeLessThanOrEqual(1);
  });

  // #1019: Story Time prints its story on the card and asks the question; the story must fit the shortest phone.
  test('y2-storytime: the story card and its question reach the shortest phone without overflow (#1019)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-storytime');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    const overflow = await page.locator('.vis.sentence').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed by ${overflow}px`).toBeLessThanOrEqual(1);
    const q = await page.evaluate(() => window.__sna.session.current);
    expect(q.story, 'the card holds the story').toBeTruthy();
    expect(await page.locator('.vis.sentence').innerText()).toContain(q.story!.split('.')[0]);
    expect(await page.evaluate(() => window.__sna.state().prompt)).toBe(q.prompt);
    await expect(page.locator('#prompt')).toHaveText(q.prompt);
    const promptOverflow = await page.locator('#prompt').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(promptOverflow, `the question overflowed by ${promptOverflow}px`).toBeLessThanOrEqual(1);
  });

  // #1130: Retrieving Information prints its passage on the card and asks the question; the passage must fit the shortest phone.
  test('y4-retrieve: the passage card and its question reach the shortest phone without overflow (#1130)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'year4', 'y4-retrieve');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    const overflow = await page.locator('.vis.sentence').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed by ${overflow}px`).toBeLessThanOrEqual(1);
    const q = await page.evaluate(() => window.__sna.session.current);
    expect(q.story, 'the card holds the passage').toBeTruthy();
    await expect(page.locator('#prompt')).toHaveText(q.prompt);
    const promptOverflow = await page.locator('#prompt').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(promptOverflow, `the question overflowed by ${promptOverflow}px`).toBeLessThanOrEqual(1);
  });

  // #1240: Year 6 Inference prints a three-sentence passage on the card; it must fit the shortest phone.
  test('y6-inference: the story card and its question fit the shortest phone (#1240)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'year6', 'y6-inference');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    const overflow = await page.locator('.vis.sentence').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed by ${overflow}px`).toBeLessThanOrEqual(1);
    const q = await page.evaluate(() => window.__sna.session.current);
    expect(q.story, 'the card holds the story').toBeTruthy();
    const promptOverflow = await page.locator('#prompt').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(promptOverflow, `the question overflowed by ${promptOverflow}px`).toBeLessThanOrEqual(1);
  });

  // #1020: Reception Story Time answers by picture, so every bubble label must fit and the card must fit the phone.
  test('r-storytime: the story card fits the shortest phone and every picture bubble fits (#1020)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-storytime');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    const overflow = await page.locator('.vis.sentence').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow, `the story card overflowed by ${overflow}px`).toBeLessThanOrEqual(1);
    await waitForTarget(page);
    const states = await page.evaluate(() => window.__sna.bubbles().map((b: { label: string; labelState: string }) => `${b.label}:${b.labelState}`));
    expect(states.length).toBeGreaterThan(0);
    for (const s of states) expect(s.endsWith(':ok'), `a bubble label did not fit: ${s}`).toBe(true);
    // The card holds the story and the question is asked, at d1 (pictures) and then at d3 (the digits 1-5).
    const q1 = await page.evaluate(() => window.__sna.session.current);
    expect(await page.locator('.vis.sentence').innerText()).toContain(q1.story!.split('.')[0]);
    expect(await page.evaluate(() => window.__sna.state().prompt)).toBe(q1.prompt);
    await skipToStage(page, 5);   // Reception's `diffs` are [1, 1, 2, 2, 3]: d3 is the last stage only
    await waitForTarget(page);
    const q3 = await page.evaluate(() => window.__sna.session.current);
    expect(q3.prompt, 'the last stage is the counting rung').toMatch(/^How many/);
    const digits = await page.evaluate(() => window.__sna.bubbles().map((b: { label: string; labelState: string }) => `${b.label}:${b.labelState}`));
    expect(digits.length).toBeGreaterThan(0);
    for (const s of digits) expect(/^[1-5]:ok$/.test(s), `a digit bubble did not fit: ${s}`).toBe(true);
  });

  // #299 slice 4: for `y2-symmetry` the drawing *is* the question — "Is the dotted line a line of symmetry?"
  // is unanswerable without the picture and the line, and a unit test of `renderVisual` cannot see whether
  // the SVG is laid out, sized or visible in a browser. Stage 1 is difficulty 1 (`YEARS[year2].diffs` is
  // `[1, 2, 2, 3, 3]`), which `y2Symmetry` makes the drawn card unconditionally, so the first question is
  // always this visual — nothing here depends on the roll. Every `SYM_HALVES` entry is 4 rows of a 3-square
  // half, so the mirrored grid is always 4×6 = 24 cells.
  test('symmetry: the mirror line and both halves of the picture reach the card (#299)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-symmetry');
    await expect(page.locator('.vis .symgrid')).toBeVisible();
    // `toBeVisible()` is not the check for the fold line: an SVG `<line>` is zero-wide, so Playwright reads
    // its bounding box as empty and calls it hidden. Its geometry below is what proves it was laid out.
    await expect(page.locator('.vis .symgrid .mirror')).toHaveCount(1);
    expect(await page.locator('.vis .symgrid rect').count(), 'every one of the 24 cells is drawn').toBe(24);
    expect(await page.locator('.vis .symgrid rect.on').count(), 'a card of empty slots is a picture of nothing').toBeGreaterThan(0);
    // The fold line sits on the middle of the grid, and a filled square on each side of it is what "both
    // halves reach the card" actually means — a regression drawing only the left half still centres the fold
    // (the viewBox is recomputed from `cols`) and still draws a filled square, so neither check above would
    // catch it (#391 item 4). `getComputedStyle` on a filled and an unfilled rect also raises item 6's CSS
    // rail past a class-name check, to the fill colour a child actually sees.
    const geom = await page.locator('.vis .symgrid').evaluate(el => {
      const svg = el as unknown as SVGSVGElement, box = svg.getBoundingClientRect();
      const line = svg.querySelector('line')!.getBoundingClientRect(), midX = line.left + line.width / 2;
      const rects = [...svg.querySelectorAll('rect')];
      const onEachSide = (side: 'left' | 'right') => rects.some(r => {
        if (r.getAttribute('class') !== 'on') return false;
        const cx = r.getBoundingClientRect().left + r.getBoundingClientRect().width / 2;
        return side === 'left' ? cx < midX : cx > midX;
      });
      const on = rects.find(r => r.getAttribute('class') === 'on'), off = rects.find(r => r.getAttribute('class') !== 'on');
      return {
        centre: box.left + box.width / 2, line: midX, span: line.height, height: box.height, width: box.width,
        overflow: el.parentElement!.scrollWidth - el.parentElement!.clientWidth,
        leftFilled: onEachSide('left'), rightFilled: onEachSide('right'),
        hasOn: !!on, hasOff: !!off, onFill: on && getComputedStyle(on).fill, offFill: off && getComputedStyle(off).fill,
      };
    });
    expect(Math.abs(geom.centre - geom.line), 'the mirror line is down the middle').toBeLessThanOrEqual(1.5);
    expect(geom.span, 'the fold line runs the height of the picture').toBeGreaterThanOrEqual(geom.height * 0.9);
    // `.symgrid`'s own `clamp(120px, 34vw, 190px)` (src/style.css) is the readability floor; a bare `> 100`
    // is a non-zero check dressed as one, and passes even with the floor removed entirely.
    expect(geom.width, 'the picture is drawn at least at its CSS floor').toBeGreaterThanOrEqual(120);
    // `overflow` measures `.vis`, the picture's own scroller — not the viewport, which this element never
    // reaches directly and which the message used to claim.
    expect(geom.overflow, `the picture overflowed its box by ${geom.overflow}px`).toBeLessThanOrEqual(1);
    expect(geom.leftFilled, 'the left half of the picture is reached, not just the right').toBe(true);
    expect(geom.rightFilled, 'the right half of the picture is reached, not just the left').toBe(true);
    // Guard the check above from passing vacuously: every `SYM_HALVES` entry has both a filled and an unfilled
    // cell today, but this is what turns "no such rect" into a failure rather than into `undefined` quietly
    // comparing unequal to a real colour string.
    expect(geom.hasOn, 'a filled rect exists to read a fill colour from').toBe(true);
    expect(geom.hasOff, 'an unfilled rect exists to read a fill colour from').toBe(true);
    expect(geom.onFill, 'a filled square has a real fill colour applied').toBeTruthy();
    expect(geom.onFill, 'a filled and an unfilled square are visually distinct, not just class-named apart').not.toBe(geom.offFill);
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index > 0);
  });

  // #299 slice 4 / #391 item 8: the pattern strip is a `strip` visual, not a `sentence` (src/curriculum/types.ts),
  // specifically so it never word-wraps mid-pattern — a unit test can see the CSS class but not whether the
  // browser actually keeps it on one line. Stage 1 is difficulty 1, and `y2Patterns` draws the sentence visual
  // unconditionally, so the first question is always this strip.
  test('patterns: the glyph strip stays on one line, not wrapped mid-pattern (#391)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-patterns');
    const strip = page.locator('.vis.strip');
    await expect(strip).toBeVisible();
    await expect(strip.locator('.gap')).toHaveCount(1);
    const geom = await strip.evaluate(el => {
      const cs = getComputedStyle(el);
      return { whiteSpace: cs.whiteSpace, height: el.getBoundingClientRect().height, fontSize: parseFloat(cs.fontSize) };
    });
    expect(geom.whiteSpace, 'the strip must not wrap, or a pattern reads across two lines').toBe('nowrap');
    // A wrapped strip is at least two line-heights tall; a single line is under 1.6 — generous above a normal
    // line-height (~1.2–1.4×) and well under 2×, so this cannot pass by accident either way. Compared against
    // font-size rather than a fixed pixel count because both move together with the clamp()ed viewport size.
    expect(geom.height, 'the strip is drawn on one line, not wrapped onto two').toBeLessThan(geom.fontSize * 1.6);
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index > 0);
  });

  // #970: the Reception ABBC strip (9 cells at difficulty 3) must also stay on one line on a phone.
  test('r-patterns: the ABBC strip fits on one line on a phone (#970)', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-patterns');
    await skipToStage(page, 4);
    const strip = page.locator('.vis.strip');
    await expect(strip).toBeVisible();
    const w = await strip.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(w.scroll, 'the strip does not overflow its box').toBeLessThanOrEqual(w.client + 1);
  });

  test('completing stage 1 shows the avatar celebrating with a praise line', async ({ page }) => {
    await seedPlayer(page, 'kai', 'Sam');
    await startTopic(page, 'year1', 'y1-bonds');
    await answerAll(page, 6);
    const modal = page.locator('.celebrate');
    await expect(modal).toBeVisible();
    await expect(modal.locator('h2')).toContainText('Stage 1 clear');
    await expect(modal.locator('img')).toHaveAttribute('src', /kai\.webp/);
    await expect(modal.locator('.speech')).toContainText('Sam');
    await expect(modal.locator('.stars')).toContainText('★★★');
    await page.click('#next');
    await page.waitForFunction(() => window.__sna.state().stage === 2);
  });

  test('a full mission (5 stages) ends with results, medal, coins, a sticker and saved stars', { tag: '@smoke' }, async ({ page }) => {
    test.setTimeout(150_000);
    // #544: seeded with an avatar id `avatarById` cannot resolve, rather than a real one — this mission
    // already pays for a full playthrough, so the regression rides along on it instead of a second one
    // (#749 is about there being too many of those already). `avatarById` is total, so the drawn
    // certificate falls back to the default ninja (Volt); before the fix, the *album* row kept the raw,
    // unresolvable id (a second, independent read of the save) while the *drawn* keepsake showed the
    // fallback — two different signatures for the same certificate.
    await seedPlayer(page, 'not-a-real-ninja-id');
    await startTopic(page, 'reception', 'r-count');
    const stages = await page.evaluate(() => window.__sna.session.stages);
    expect(stages).toBe(5);
    for (let stage = 1; stage <= stages; stage++) {
      await answerAll(page, 5);
      const modal = page.locator('.celebrate');
      await expect(modal).toBeVisible();
      await expect(modal.locator('h2')).toContainText(`Stage ${stage} clear`);
      await page.click('#next');
    }
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('h2')).toHaveText('Mission complete!');
    await expect(results.locator('.medal')).toHaveText('🥇');
    await expect(results.locator('.coin-gain')).toContainText('+120');   // 25 correct + 15 stars×5 + 20 mission
    await expect(results.locator('.unlock')).toHaveCount(3);              // 120 coins → the three coin stickers at 30, 70, 120 (#114: the rest is achievement-based, not more coins)
    const dojoBonus = (await results.locator('.dojo-bonus .gain').allTextContents()).reduce((n, t) => n + Number(t.replace(/\D/g, '')), 0);   // today's Daily Dojo may pay for the mission / 3 stars / no slips / combo
    await expect(results.locator('#cert')).toBeVisible();                   // printable certificate for a completed mission
    // guard rail (#398 round 1/2, B1/B2), on the exact scenario the review found both in: a mission this tall
    // (a medal, three unlocks and a dojo bonus) overflows the overlay, which is what exposes them.
    // B1 — a `position: sticky` nav row held a fixed on-screen band for most of the scroll range, so
    // reordering the DOM only changed which *other* element's static position fell into that band, never
    // whether the overlap happened — caught only by sweeping scroll positions, not the one spot
    // `scrollIntoViewIfNeeded()` happens to land on (round 2 review). `.row.nav` is now a flex sibling outside
    // the scrolling `.scroll` region, so no scroll position should put anything underneath it.
    //
    // Settle `.modal`'s own 350ms pop-in (`transform: scale(.7 → 1)`) before capturing ANY position on this
    // overlay — found chasing `pr-test-analyzer`'s round-3 desktop flake (6/10 pass) and a real failure of
    // this exact assertion in my own desktop run. A scale still in flight shifts every descendant's rect by a
    // different amount from the transform origin, so `scrollerBox` captured mid-animation and `stepBox`
    // captured later, once it has settled, describe two different geometries — the sweep below can then miss
    // every position where the button is genuinely visible. See the K.O. test further down for the same
    // mechanism measured directly.
    await page.waitForTimeout(500);
    const scroller = results.locator('.scroll');
    const scrollerBox = (await scroller.boundingBox())!;
    const maxScroll = await scroller.evaluate(el => el.scrollHeight - el.clientHeight);
    expect(maxScroll, 'this scenario must actually overflow, or the sweep below proves nothing').toBeGreaterThan(0);
    let sawCertOnScreen = false;
    // A tolerance wider than one pixel: `scrollHeight`/`clientHeight` are integers and the fractional
    // `getBoundingClientRect()` values they are compared against are not, so the very last step or two of a
    // sweep can read a few px "short" of the scroller's box with no scroll position actually cutting it off.
    const slack = 24;
    // `maxScroll` itself is always swept explicitly (round 3 review, non-blocking B2): a fixed stride can
    // land short of it by up to (stride - 1)px on a viewport/content combination where `maxScroll` is not a
    // multiple of the stride, which left the last few pixels of real scroll range untested.
    const steps = []; for (let top = 0; top < maxScroll; top += 15) steps.push(top); steps.push(maxScroll);
    for (const top of steps) {
      await scroller.evaluate((el, t) => { el.scrollTop = t; }, top);
      const stepBox = (await results.locator('#cert').boundingBox())!;
      const onScreen = stepBox.y >= scrollerBox.y - slack && stepBox.y + stepBox.height <= scrollerBox.y + scrollerBox.height + slack;
      if (!onScreen) continue;   // cert clipped by the scroll region at this position — nothing visible to hit-test
      sawCertOnScreen = true;
      const atCertTop = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? `${el.id} ${el.className}` : '';
      }, { x: stepBox.x + stepBox.width / 2, y: stepBox.y + 2 });
      expect(atCertTop, `at scrollTop ${top}, the nav row must not paint over the certificate button`).not.toContain('nav');
      expect(atCertTop, `at scrollTop ${top}, the point must land on the certificate button itself`).toContain('cert');
    }
    expect(sawCertOnScreen, 'the sweep must actually see the certificate button visible at some scroll position').toBe(true);
    // B2 — `.modal.results` switching to a flex column stretched `.hero-big` (normally ~200px, shrink-wrapping
    // its avatar art) to the column's full width, which pushed `.speech` — positioned at 68% of ITS OWN box —
    // off the right edge of a phone screen on any headline longer than the shortest one.
    const heroBox = (await results.locator('.hero-big').boundingBox())!;
    expect(heroBox.width, 'hero-big must keep shrink-wrapping its ~200px avatar art').toBeLessThan(260);
    const speechBox = (await results.locator('.speech').boundingBox())!;
    expect(speechBox.x + speechBox.width, 'the speech bubble must stay on screen')
      .toBeLessThanOrEqual(page.viewportSize()!.width);
    const png = await page.evaluate(() => window.__sna.certificate());
    expect(png).toMatch(/^data:image\/png;base64,/); expect(png.length).toBeGreaterThan(20_000);

    // #205: the certificate is filed the moment it is *earned*, before the 🎓 button is touched — on the
    // Android tablet that button does nothing at all, and that is exactly the child whose certificate has
    // to survive the results overlay closing. Asserted here, above the delivery routes, so a regression
    // that only files on a successful save cannot hide behind the two that work.
    const filed = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).certs);
    const album = filed.filter((c: { belt?: true }) => !c.belt);
    expect(album).toHaveLength(1);
    // #953: the three stars cross the Yellow belt, which files its own certificate beside the mission's.
    expect(filed.filter((c: { belt?: true }) => c.belt)).toMatchObject([{ id: 'reception:belt-2', title: 'Yellow belt' }]);
    // `name` and `avatar` are the two fields the caller supplies to `certToStored()` rather than copying out
    // of `CertInfo` (#544) — the wiring nothing else checks. This test's seeded avatar id does not resolve, so
    // `avatar: 'volt'` here is the fallback `avatarById` draws, not the raw seed — proving the album row is a
    // narrowing of the same resolved `CertInfo` the certificate below is drawn from, never a second, independent
    // read of the save that could disagree with it. `name` comes from this test's own seed default, 'Ada'.
    expect(album[0]).toMatchObject({ id: 'reception:r-count', year: 'Reception', training: false, name: 'Ada', avatar: 'volt' });
    expect(album[0].stars).toBeGreaterThan(0);
    expect(album[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The drawn day and the stored day are one value now, not two reads of the clock a UTC/local split apart
    // (#410) — the mission-path half of the same property `duel.spec.ts` already pins for a duel win.
    const words = await page.evaluate(() => window.__sna.certWords());
    const longDate = new Date(`${album[0].date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    expect(words!.date, 'the album entry and the keepsake agree about the day').toBe(longDate);
    // #544: the drawn keepsake must name the same ninja the album row says earned it — the fallback Volt,
    // not the default's element name doubling as a coincidence. Before the fix this still passed (the drawn
    // side was always correct); it is the assertion above, on the *album* side, that used to fail.
    expect(words!.signed, "the fallback ninja `avatarById` draws for an unresolvable id, matching the album").toContain('Volt');

    // #50: the 🎓 button always delivers — it never silently does nothing.
    await page.evaluate(() => { (navigator as any).canShare = () => false; });   // exercise the non-share routes deterministically (headless can't complete a real Web Share)
    // (a) artifact viewer WITH the downloads grant → the save prompt
    // A deliberate delay in the fake `save`, not an instant resolve (#603, the same gap #409 item 2 named for
    // the duel path): a `toBeEnabled()` taken only after `page.click()` returns would pass whether or not the
    // handler ever disabled the button, since Playwright's auto-retry polls past a synchronous flip either way.
    // And the disabled state is read INSIDE the fake `save` (#1797), not polled from here: it lasts exactly as
    // long as that delay, and a `toBeDisabled()` from the Node side has to land its first poll inside it —
    // under load (five workers on a ten-core Mac) it did not, and the test failed on behaviour that is right.
    // The fake runs within the handler's own `try`, after `play-results.ts`'s synchronous `b.disabled = true`,
    // so `__wasDisabled` is that flag at the one moment the test is about. Rail: tests/unit/e2e-transient-disabled.test.ts.
    await page.evaluate(() => {
      window.__saved = null; window.__wasDisabled = null;
      (window as any).claude = { use: async (n: string) => n === 'downloads' ? { save: async (r: any) => { window.__wasDisabled = (document.querySelector('#cert') as HTMLButtonElement).disabled; window.__saved = r.filename; await new Promise(res => setTimeout(res, 60)); return { status: 'saved' }; } } : null };
    });
    await page.click('#cert');
    await expect(page.locator('#toast')).toContainText('saved');
    // Re-enabled once delivery settles — the handler's matching `b.disabled = false` — and disabled when the
    // save began, as the fake `save` saw it. The flag is read at the start of `save`, after the certificate is
    // drawn and inside the handler's own delivery, so it proves the button was still disabled that far in —
    // not where in the handler it was set, and not that it held through the fake's delay itself.
    await expect(page.locator('#cert')).toBeEnabled();
    expect(await page.evaluate(() => window.__wasDisabled), 'the 🎓 button is disabled when the save begins').toBe(true);
    expect(await page.evaluate(() => window.__saved)).toMatch(/^sky-ninja-certificate-.*\.png$/);
    // AND IT GOES AWAY AGAIN. The auto-hide is 1300ms, and nothing asserted it until now: PR #474's round-1
    // review found that a beat armed under the results screen's own hold was frozen and never armed, so this
    // toast pinned itself over the modal for the life of the screen — and the untested auto-hide made the
    // assertion above *steadier* while the behaviour broke. The worst of the four messages is
    // 'Could not make the certificate', which a child cannot clear by pressing the button again.
    await expect(page.locator('#toast'), 'the certificate toast hides itself again (PR #474 review, B1)')
      .not.toHaveClass(/show/, { timeout: 4000 });
    // (b) artifact viewer WITHOUT a downloads grant → the full-screen "press and hold" fallback
    await page.evaluate(() => { (window as any).claude = { use: async () => null }; });
    await page.click('#cert');
    const certView = page.locator('.cert-view');
    await expect(certView).toBeVisible();
    await expect(certView.locator('.cert-view-hint')).toContainText('Press and hold');
    await certView.getByRole('button', { name: 'Done' }).click();
    await expect(certView).toHaveCount(0);
    await page.evaluate(() => { delete (window as any).claude; });   // leave the runtime clean for the rest of the test

    await page.click('#home');
    await expect(page.locator('.island-screen')).toBeVisible();
    await expect(page.locator('.topic[data-id="r-count"] .stars')).toContainText('★★★');
    await page.click('#back');
    await expect(page.locator('.island[data-year="reception"] .isl-stars')).toContainText('★ 3/');
    await expect(page.locator('#rewards b')).toHaveText(String(120 + dojoBonus));
    await page.click('#rewards');
    await expect(page.locator('.rewards')).toBeVisible();
    await expect(page.locator('.sticker.got')).toHaveCount(3);
  });

  /**
   * #605 (#411/#604 follow-up): `duel.spec.ts:321`'s guard rail proves a certificate that *resolves* after its
   * screen tears down is dropped, not written into the new one — but that one only exercises the *successful*
   * outcome, never `play.ts`'s own `catch (e) { console.error('certificate delivery failed', e); toast(...) }`.
   * That catch turns out to be reachable from exactly one place: `deliverCertificate()`'s own
   * `if (!blob) throw ...` when `HTMLCanvasElement#toBlob` hands back `null` — every other failure inside it
   * (`saveViaClaude`'s `dl.save()` rejecting, `nav.share()` rejecting) is already caught internally and turned
   * into a returned outcome, never a rejected promise (`src/ui/certificate.ts`). So the held gate here is on
   * `toBlob`, not on a stubbed `claude.use('downloads')` save as the duel guard rail uses — that route can
   * never make `deliverCertificate` reject, whatever it resolves or rejects with, and a test built on it would
   * pass green without ever exercising this catch block at all.
   *
   * Landing on `#home` afterwards (the island screen, no `#toast` at all) would make the "not written into the
   * next screen" half of this pass whether or not `screenScope.toast()`'s `if (!alive) return` guard actually
   * fires — `document.querySelector('#toast')` finds nothing there regardless. `#again` (Rematch) is the real
   * collision `toast()`'s own comment names ("Rematch/Islands tore this screen down and built the next one"):
   * it mounts a *fresh* mission screen with its *own* `#toast` at the same id, which the disposed handler's
   * `document.querySelector('#toast')` would find and write into if the alive guard were missing. Proved red
   * first: with `if (!alive) return;` in `src/ui/screen.ts`'s `toast()` mutated to `if (false) return;`, this
   * test fails — `#toast` on the new mission screen picks up class `show` and the stale "Could not make the
   * certificate" text; reverted, it passes clean again.
   */
  test('guard rail: a mission certificate that fails to encode after the results screen tears down is dropped, not thrown or written into the next one (#605)', async ({ page }) => {
    test.setTimeout(150_000);
    // #32: the new mission's first wave is held behind the tutorial demo (tutorialSeen stays false —
    // winMission() never runs a real onHit to set it), and at the suite's default 8× speed that hold
    // compresses to ~225ms — not a real window to land #pause inside before a bubble could spawn and fall,
    // raising a genuine "Missed!" toast that would be indistinguishable from a stale write landing (pr-test-
    // analyzer review). Forced to real speed so the hold #pause below relies on is an actual hold.
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    // The win is the precondition here, not the claim (#749) — winMission() reaches the results screen with an
    // earned certificate without playing twenty-five real questions for it.
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('#cert')).toBeVisible();
    // Hold `toBlob`'s callback open so the test controls exactly when `deliverCertificate()` settles, rather
    // than racing the real timing — the same shape `duel.spec.ts:321`'s guard rail uses for its own gate.
    // Released with `null`, the one input that makes `deliverCertificate()` genuinely reject (see above).
    await page.evaluate(() => {
      let release: () => void;
      (window as any).__blobGate = new Promise<void>(r => { release = r; });
      (window as any).__releaseBlobGate = () => release!();
      const proto = HTMLCanvasElement.prototype as unknown as { toBlob: (cb: BlobCallback, type?: string, quality?: number) => void };
      proto.toBlob = function (cb: BlobCallback) { (window as any).__blobGate.then(() => cb(null)); };
    });
    await page.click('#cert');   // deliverCertificate is now suspended inside its own toBlob await
    await page.click('#again');  // cleanup() disposes the old scope (alive → false), then replay() mounts a fresh mission with its own #toast at the same id
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);   // the new mission is fully mounted, its own #toast in the DOM
    // Paused so the new mission's own gameplay cannot raise a real "Missed!"/"Not quite!" toast of its own
    // while this test is watching #toast — that would be noise indistinguishable from a stale write landing.
    await page.click('#pause');
    await expect(page.locator('#resume')).toBeVisible();
    const errors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await page.evaluate(() => (window as any).__releaseBlobGate());
    await page.waitForTimeout(200);
    expect(errors, "a torn-down mission's certificate failure must not throw once it finally settles").toEqual([]);
    expect(consoleErrors.some(t => t.includes('certificate delivery failed')), 'the failure is still logged — the disposed scope drops the toast it would have shown, not the diagnostic').toBe(true);
    // The NEW mission's own #toast, not the old screen's (that element is gone with it) — this is the element
    // a missing alive guard would write the stale outcome into, per the class this rail is proving closed.
    const toast = page.locator('#toast');
    await expect(toast, "the disposed screen's toast() call must not reach into the new mission screen's own #toast").not.toHaveClass(/show/);
    expect(await toast.textContent(), 'and must leave no stale text behind for the next toast to inherit').toBe('');
  });

  // #1943 (Apple Kids Category, App Review 1.3): the system share sheet is behind the grown-ups gate. The unit
  // tests prove the routing with stubs; this proves the real page asks, refuses a wrong answer, and that a child
  // who says "Not now" still gets the certificate and never reaches the share sheet.
  test('the certificate button asks a grown-up before any share sheet opens (#1943)', async ({ page }) => {
    await page.addInitScript(() => {
      (window as any).__shared = 0;
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: () => { (window as any).__shared++; return Promise.resolve(); } });
    });
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    await winMission(page);
    await page.click('#cert');
    const ask = page.locator('.gate-ask');
    await expect(ask).toBeVisible();
    expect(await page.evaluate(() => (window as any).__shared), 'the sheet must not open before the gate is answered').toBe(0);
    await page.fill('#ask-input', '1');   // the 6-9 times table never makes 1
    await page.click('#ask-go');
    await expect(page.locator('#ask-msg')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__shared)).toBe(0);
    await page.click('#ask-no');
    await expect(ask).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__shared), 'saying "Not now" must not share').toBe(0);
    await expect(page.locator('.results #cert')).toBeEnabled();   // the child is back on the results, certificate still on offer
    await page.click('#cert');
    const q = await page.locator('#ask-q').textContent();
    await page.fill('#ask-input', String(gateProduct(q!)));
    await page.press('#ask-input', 'Enter');   // the keyboard path of the same gate
    await expect.poll(() => page.evaluate(() => (window as any).__shared)).toBe(1);
    await expect(page.locator('.gate-ask')).toHaveCount(0);
  });

  // Every Reception maths topic starred except `unstarred` — derived from the registry, so a new topic cannot
  // leave the #929 tests below with a hand-written list that is one short (#971 r-measure did exactly that).
  const starAllExcept = (...unstarred: string[]) => Object.fromEntries(
    TOPICS.filter(t => t.year === 'reception' && t.subject === 'maths' && !t.drill && !unstarred.includes(t.id))
      .map(t => [t.id, { stars: 1, best: 5, plays: 1 }]),
  );

  /**
   * #929: the results row's one contextual action, real play through to a real second mission — the unit
   * tests (`results.test.ts`, `screen.test.ts`) pin `resultsAction()`'s precedence and the button's markup;
   * this is the one place `play.ts`'s own wiring (which topic "next" resolves to, and that tapping it starts
   * a mission on it) is exercised at all. Every Reception maths topic but
   * `r-count` (about to be won) and `r-doubles` is pre-starred (`starAllExcept`), so `r-doubles` is the only unstarred topic
   * left after the win and the "first after r-count, wrapping" rule has exactly one candidate to find.
   */
  test('results screen (#929): "Next topic →" starts the next unstarred topic in the same subject', async ({ page }) => {
    test.setTimeout(150_000);
    await seedPlayer(page, 'volt', 'Ada', {
      progress: starAllExcept('r-count', 'r-doubles'),
    });
    await startTopic(page, 'reception', 'r-count');
    await winMission(page);   // the precondition (#749) — commitResult() stars r-count before showResults() runs
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    const action = results.locator('#next-topic');
    await expect(action).toHaveText('Next topic →');
    await action.click();
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('.ttl')).toHaveText('Doubles');
    await expect(page.locator('.results')).toHaveCount(0);   // a fresh mission, not the old overlay left behind
  });

  /**
   * #929 review (pr-test-analyzer): the test above always plays `r-count`, the first Reception maths
   * topic, so `(i + k) % list.length` never once reaches `list.length` and the modulo wrap is a no-op —
   * the one line of `nextUnstarredTopic()` the wrap exists for was never actually exercised. This plays the
   * *last* topic (`r-oddeven`) with the only unstarred one sitting near the *start* (`r-subitise`), so the search has to run off the end of the array and wrap back round to find it.
   */
  test('results screen (#929): "Next topic →" wraps from the last topic in the subject back to an early one', async ({ page }) => {
    test.setTimeout(150_000);
    await seedPlayer(page, 'volt', 'Ada', {
      progress: starAllExcept('r-oddeven', 'r-subitise'),
    });
    await startTopic(page, 'reception', 'r-oddeven');
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    const action = results.locator('#next-topic');
    await expect(action).toHaveText('Next topic →');
    await action.click();
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('.ttl')).toHaveText('Quick Dots');   // r-subitise, wrapped past the end of the list
  });

  /** #952: the win that stars the last unstarred topic on an island files `<year>:island` and announces it; a replay does neither. */
  test('Island Master (#952): completing Reception files the certificate and announces it once', async ({ page }) => {
    test.setTimeout(150_000);
    const progress = Object.fromEntries(listedTopics().filter(t => t.year === 'reception' && t.id !== 'r-count').map(t => [t.id, { stars: 1, best: 5, plays: 1 }]));
    await seedPlayer(page, 'volt', 'Ada', { progress });
    await startTopic(page, 'reception', 'r-count');
    await winMission(page);
    const line = page.locator('.results .best-pill', { hasText: 'Island Master certificate saved' });
    await expect(line).toBeVisible();
    await expect(line).toContainText('You starred every topic on Reception Island!');
    const ids = () => page.evaluate(() => (JSON.parse(localStorage.getItem('sna:v1')!).certs as { id: string; island?: boolean }[]).map(c => c.id + (c.island ? '*' : '')));
    expect(await ids()).toContain('reception:island*');
    await page.goto('/');
    await startTopic(page, 'reception', 'r-count');
    await winMission(page);
    await expect(page.locator('.results')).toBeVisible();
    await expect(page.locator('.results .best-pill', { hasText: 'Island Master' })).toHaveCount(0);
    expect((await ids()).filter(i => i === 'reception:island*')).toHaveLength(1);
  });

  test('results screen (#929): no "Next topic →" once every topic in the subject is already starred', async ({ page }) => {
    test.setTimeout(150_000);
    await seedPlayer(page, 'volt', 'Ada', {
      progress: starAllExcept('r-count'),
    });
    await startTopic(page, 'reception', 'r-count');
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('#next-topic')).toHaveCount(0);
    await expect(results.locator('#again')).toBeVisible();   // the row still renders its two ordinary buttons
    await expect(results.locator('#home')).toBeVisible();
  });

  /**
   * #930: "Fix my mistakes" end to end — the unit tests (`session.test.ts`, `results.test.ts`) pin `fixDeck()`
   * and `resultsAction()`'s own precedence; this is the one place the whole wire-up (the button, the deck it
   * builds, the practice rule, the results screen it ends on) is exercised together. Two wrong slices on
   * `y1-add` (a bare-number answer, so #893's `correctionLine` is never null) give two misses; the mission is
   * then fast-forwarded to a win the same way #929's own tests do.
   */
  test('"Fix my mistakes" (#930): replays the misses newest first, costs no life, speaks each answer, pays nothing', async ({ page }) => {
    test.setTimeout(150_000);
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const firstMiss = await page.evaluate(() => ({ prompt: window.__sna.session.current.prompt as string, answer: window.__sna.session.current.answer as string }));
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index === 1);
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const secondMiss = await page.evaluate(() => ({ prompt: window.__sna.session.current.prompt as string, answer: window.__sna.session.current.answer as string }));
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index === 2);
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    const action = results.locator('#fix-mistakes');
    await expect(action).toHaveText('Fix my mistakes');
    // The real mission's own win pays coins first; only the fix round below must add nothing further.
    const coinsBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).coins);
    await page.evaluate(() => { window.__spoken = []; });   // isolate the fix round's own speech from the mission's
    await action.click();
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('.ttl')).toHaveText('Fix my mistakes');
    await page.waitForFunction(() => window.__sna?.state().prompt);
    // Newest first: the second miss comes back before the first.
    expect(await page.evaluate(() => window.__sna.state().prompt)).toBe(secondMiss.prompt);
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    // Spoken proactively, before any slice — unlike a normal mission, which only speaks it after a wrong one.
    await expect.poll(() => page.evaluate(() => window.__spoken ?? [])).toContain(`It's ${secondMiss.answer}.`);
    const livesBefore = await page.evaluate(() => window.__sna.state().lives);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);   // even a wrong slice in the fix round...
    await page.waitForFunction(prompt => window.__sna.state().prompt === prompt, firstMiss.prompt);
    expect(await page.evaluate(() => window.__sna.state().lives), 'a slip in a practice round costs no life').toBe(livesBefore);
    await waitForTarget(page);
    await expect.poll(() => page.evaluate(() => window.__spoken ?? [])).toContain(`It's ${firstMiss.answer}.`);
    expect(await answer(page)).toBe(true);
    await page.waitForFunction(() => window.__sna.state().ended);
    const fixResults = page.locator('.results');
    await expect(fixResults).toBeVisible();
    await expect(fixResults).toContainText('Mistakes fixed!');
    await expect(fixResults.locator('#fix-mistakes')).toHaveCount(0);   // never offers to fix its own fix round
    await expect(fixResults.locator('.coin-gain')).toHaveText('+0 🪙');
    const coinsAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).coins);
    expect(coinsAfter, 'a practice round pays nothing into the wallet').toBe(coinsBefore);
    // "Play again" restarts the ORIGINAL mission, not another run of the fix deck (`nav.play`'s `replay`
    // strips `deck`/`practice` in main.ts).
    await fixResults.locator('#again').click();
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('.ttl')).toHaveText('Adding to 20');
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => window.__sna.session.o.deck)).toBeUndefined();
  });

  /**
   * #931: "Retry stage N" end to end — a Year 1 mission lost in stage 3 offers the button, a loss in stage 2
   * does not, and tapping it restarts at stage 3 with full lives (the unit tests pin the star and coin maths).
   */
  test('"Retry stage N" (#931): a mission lost in stage 3 restarts at stage 3 with full lives', async ({ page }) => {
    test.setTimeout(150_000);
    await seedPlayer(page);
    const loseFrom = async (stage: number) => {
      await startTopic(page, 'year1', 'y1-add');
      await page.waitForFunction(() => window.__sna?.state().prompt);
      await skipToStage(page, stage);
      await page.waitForFunction(() => window.__sna.bubbles().length > 1);
      for (let i = 0; i < 10 && !(await page.evaluate(() => window.__sna.state().ended)); i++) {
        await waitForWrongOrEnd(page);
        await page.evaluate(() => window.__sna.wrong());
      }
      await page.waitForFunction(() => window.__sna.state().ended);
      await expect(page.locator('.results')).toBeVisible();
    };
    await loseFrom(2);
    await expect(page.locator('#retry-stage')).toHaveCount(0);
    await page.locator('#home').click();
    await loseFrom(3);
    const retry = page.locator('#retry-stage');
    await expect(retry).toHaveText('Retry stage 3');
    await retry.click();
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    const st = await page.evaluate(() => window.__sna.state());
    expect(st.stage).toBe(3); expect(st.ended).toBe(false);
    expect(st.lives, 'full lives for the year').toBe(await page.evaluate(() => window.__sna.session.o.year.lives));
  });

  /**
   * #470: `recordCert()`'s own `save()` swallows a refused `setItem` (#151) and the 🎓 row used to be drawn
   * from the in-memory certificate regardless, offering a keepsake the album does not actually hold. Same
   * shape as the Ninja Duel case (`tests/e2e/duel.spec.ts`), the other of the two `recordCert()` call sites.
   */
  test('a won mission on a refusing store offers no certificate row, and the album stays untouched (#470)', async ({ page }) => {
    test.setTimeout(150_000);
    await page.addInitScript(save => {
      if (!localStorage.getItem('sna:v1')) localStorage.setItem('sna:v1', save);
    }, JSON.stringify({ v: 1, name: 'Ada', avatar: 'terra' }));
    await refuseWrites(page);   // after the seed above, so only the running mission's own writes are refused
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible();
    await startTopic(page, 'reception', 'r-count');
    // The win is the precondition here, not the claim (#749) — skip every stage via winMission() rather than
    // play twenty-five real questions to reach it.
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('.medal')).toHaveText('🥉');   // any win reaches the cert path — skipping every stage still only earns the minimum tier (modes.ts's own floor for an unplayed run)
    await expect(results.locator('#cert'), 'a refused write earns no row, whatever was won').toHaveCount(0);
    // The seeded save from before `refuseWrites` took hold has no `certs` key at all — proving the album is
    // genuinely untouched rather than merely not re-read.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).certs), 'nothing reached the store').toBeUndefined();
    // What was EARNED is unaffected by the store refusing it (#470's own scope: it does not touch `save()`'s
    // swallow) — the `certificate()` hook answers the mission's own result, not the album's.
    const png = await page.evaluate(() => window.__sna.certificate());
    expect(png, 'the mission itself still earned one — only the album is missing it').toMatch(/^data:image\/png;base64,/);
  });

  /**
   * #470 review round 1 (silent-failure-hunter): the fix above only read `isWriteFailing()`, missing the
   * *other* refusal `recordCert()`'s own `save()` can hit — `isReadOnlySave()`'s latch (#232), set when the
   * active profile's stored blob is from a newer build. That is not hypothetical: it is exactly the
   * family-sharing-a-save scenario `tests/e2e/game.spec.ts`'s own onboarding/profile tests already cover
   * (`onboarding: a reload...`, `ninjas on this device`) — a device opens a slot this build cannot read, the
   * session runs on defaults, and the wizard walks through it exactly as a genuinely fresh child would, only
   * with nothing typed into it ever kept (`storage.ts`'s own doc comment on `readOnly`).
   */
  test('a won mission earned under a newer-build save offers no certificate row (#470 review round 1)', async ({ page }) => {
    test.setTimeout(150_000);
    await page.addInitScript(v => localStorage.setItem('sna:v1', v), JSON.stringify({ v: SAVE_VERSION + 1, name: 'Bo', avatar: 'blaze', coins: 99, onboarded: true }));
    await page.goto('/');
    // The future blob is unreadable, so `load()` latches read-only and hands back `DEFAULT` — onboarded: false —
    // which sends this session through the first-run wizard exactly as `avatar wizard:` above.
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await page.click('.avatar-card[data-id="volt"]');
    await page.click('#next');
    await page.fill('#name', 'Ada');
    await page.click('#go');
    await expect(page.locator('.intro-card')).toBeVisible();
    await page.click('#intro-skip');
    await expect(page.locator('.home')).toBeVisible();
    await startTopic(page, 'reception', 'r-count');
    // The win is the precondition here, not the claim (#749) — skip every stage via winMission() rather than
    // play twenty-five real questions to reach it.
    await winMission(page);
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('.medal')).toHaveText('🥉');   // any win reaches the cert path — skipping every stage still only earns the minimum tier (modes.ts's own floor for an unplayed run)
    await expect(results.locator('#cert'), 'a read-only latch earns no row, whatever was won').toHaveCount(0);
    // #518: the same read-only latch that withholds the certificate row also withholds these — starting from
    // `DEFAULT` (coins: 0), this mission's own 120 coins still cross all three sticker thresholds regardless.
    await expect(results.locator('.unlock'), 'a read-only latch earns no sticker card either').toHaveCount(0);
    await expect(results.locator('.dojo-bonus'), 'a read-only latch earns no Dojo row either').toHaveCount(0);
    // The stored blob is the untouched future save this build must never overwrite — not `Bo`'s bytes rewritten
    // as `Ada`'s session, and no `certs`/`stickers` key added to it.
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(stored.name, 'the newer-build blob on disk must survive this session untouched').toBe('Bo');
    expect(stored.certs, 'nothing reached the store').toBeUndefined();
    expect(stored.stickers, 'nothing reached the store').toBeUndefined();
    // What was EARNED this session is unaffected — the `certificate()` hook answers the mission's own result.
    const png = await page.evaluate(() => window.__sna.certificate());
    expect(png, 'the mission itself still earned one — only the album is missing it').toMatch(/^data:image\/png;base64,/);
  });

  /**
   * #518: `recordGameEnd()`'s own `save()` swallows a refused `setItem` (#151) the same way `recordCert()`'s
   * does (#470 above) — and the Dojo rows and sticker cards were drawn from the in-memory `dojo`/`fresh` outcome
   * regardless, offering a keepsake the album does not actually hold. Reuses the same full-mission scenario as
   * "a full mission (5 stages) ends with results..." above (120 coins → three coin stickers, deterministically),
   * so a refusal has a genuine, non-empty case to withhold rather than an already-empty one.
   */
  test('a won mission on a refusing store shows no Dojo row and no sticker card either (#518)', async ({ page }) => {
    test.setTimeout(150_000);
    await page.addInitScript(save => {
      if (!localStorage.getItem('sna:v1')) localStorage.setItem('sna:v1', save);
    }, JSON.stringify({ v: 1, name: 'Ada', avatar: 'terra' }));
    await refuseWrites(page);   // after the seed above, so only the running mission's own writes are refused
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible();
    await startTopic(page, 'reception', 'r-count');
    const stages = await page.evaluate(() => window.__sna.session.stages);
    for (let stage = 1; stage <= stages; stage++) {
      await answerAll(page, 5);
      const modal = page.locator('.celebrate');
      await expect(modal).toBeVisible();
      await page.click('#next');
    }
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    await expect(results.locator('.medal')).toHaveText('🥇');   // the mission was genuinely won, same 120-coin scenario
    await expect(results.locator('.unlock'), 'a refused write earns no sticker card, whatever coins crossed a threshold').toHaveCount(0);
    await expect(results.locator('.dojo-bonus'), 'a refused write earns no Dojo row, whatever the day\'s challenges finished').toHaveCount(0);
    await expect(results.locator('#cert'), 'the certificate row stays gated the same way (#470)').toHaveCount(0);
    // The seeded save from before `refuseWrites` took hold has no `stickers`/`dojo` keys at all — proving the
    // album is genuinely untouched rather than merely not re-read.
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(stored.stickers ?? [], 'nothing reached the store').toEqual([]);
    expect(stored.dojo, 'nothing reached the store').toBeUndefined();
  });

  /**
   * #484 (mirroring #375/#441's Ninja Duel fix — and its own round 2, which is exactly what this review round
   * found here too): a finished mission is committed the instant it is decided, not later inside a deferred
   * timer or behind a click the child might never make.
   *
   * Round 1 of this fix committed only from `nextStage()`/`end()`, reached solely through the "Next" click on
   * the LAST stage's clear overlay — but `advance()` (what fires that overlay at all) is itself reached only
   * through `play-session.ts`'s own deferred `waveEnd()`, `session.ts`'s pure logic having no timers of its
   * own. So two windows were still open on the mission, the mode the issue calls "at least as important as
   * the Duel instance PR #480 just fixed": quitting in the ~1–1.45s before the stage-clear overlay even
   * appeared lost everything (`advance()` never ran, so neither did `onStageClear`), and quitting FROM that
   * overlay without tapping Next lost it just as permanently (nothing else ever reaches `nextStage()`).
   * `session.ts` now fires `onCommit` — a new event, separate from `onEnd` — synchronously inside `hit()`
   * itself the instant the mission's last question is answered, before either window opens.
   *
   * The quit is driven at the true earliest point: the winning slice and the quit run inside one
   * `page.evaluate`, straight off `window.__sna.answer()` (no freeze, no swipe — the same hook `solveCurrent`
   * uses elsewhere in this file) — no timer of any kind, and no click, gets to run between the game being
   * decided and `#quit` reaching `scope.dispose()`. `index` stays at `perStage - 1` and `ended` stays `false`
   * in the state read back inside that same task, proving `advance()` never ran either.
   */
  test('a mission left through Pause the instant the last question is answered is still paid, recorded and filed (#484)', async ({ page }) => {
    test.setTimeout(150_000);
    await seedPlayer(page, 'terra');
    await startTopic(page, 'reception', 'r-count');
    const stages = await page.evaluate(() => window.__sna.session.stages);
    const perStage = await page.evaluate(() => window.__sna.session.perStage as number);
    expect(stages).toBe(5);
    // Not shortened (#749): unlike the two cert/store tests above, this one asserts an exact stars: 3 reached
    // the save — that number is only genuine when every stage, not just the last, was actually played to a
    // perfect clear (`session.ts`'s `stageStarsTotal` only ever counts a stage `advance()` actually cleared).
    // `winMission()`/`skipToStage()` would leave 4 of the 5 stages uncounted and sink this to the minimum tier.
    for (let stage = 1; stage < stages; stage++) {
      await answerAll(page, perStage);
      await expect(page.locator('.celebrate')).toBeVisible();
      await page.click('#next');
    }
    // Stage 5: every question but the last one, the normal way.
    await answerAll(page, perStage - 1);
    // The last question of the last stage: answer it and quit inside ONE task, before `advance()` — and so
    // `onStageClear`/the stage-clear overlay itself — has any chance to run at all.
    await waitForTarget(page);
    const quitState = await page.evaluate(() => {
      const ok = window.__sna.answer();        // the winning slice: onCommit fires inside this very call (#484)
      const s = window.__sna.state();
      (document.querySelector('#pause') as HTMLButtonElement).click();
      (document.querySelector('#quit') as HTMLButtonElement).click();
      return { ok, ...s };
    });
    expect(quitState, 'the mission is committed inside the slice itself, before advance() or the stage-clear overlay ever run')
      .toMatchObject({ ok: true, index: perStage - 1, ended: false });
    await expect(page.locator('.home'), 'the child is back on the islands').toBeVisible();
    // Neither overlay ran: this is the window, not a test that quit after either one paid out.
    await expect(page.locator('.celebrate')).toHaveCount(0);
    await expect(page.locator('.results')).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(saved.progress['r-count'], 'the topic star and best score reached the save').toMatchObject({ stars: 3, plays: 1 });
    expect(saved.progress['r-count'].best).toBeGreaterThan(0);
    expect(saved.coins, 'coins were paid though neither overlay ever opened').toBeGreaterThan(0);
    const missionCerts = saved.certs.filter((c: { belt?: true }) => !c.belt);   // #953: the 3 stars also cross the Yellow belt, filed beside it
    expect(missionCerts, 'and the win filed its certificate').toHaveLength(1);
    expect(missionCerts[0]).toMatchObject({ id: 'reception:r-count', name: 'Ada', avatar: 'terra' });
  });

  test('"My certificates" (#110): an earned certificate lists on the rewards screen, and View opens it full-screen with tap-to-zoom', async ({ page }) => {
    const cert = { id: 'reception:r-count', name: 'Ada', avatar: 'volt', year: 'Reception', title: 'Counting to 10', stars: 3, score: 250, correct: 20, attempts: 20, date: '2026-09-10' };
    // Seeded with a duel as well as a certificate (#415 round 2, note 3). With no duel on the page
    // `.cert-row:not(.duel-row)` is literally `.cert-row`, so the scoping this test depends on was green
    // even when reverted. One of each makes the split load-bearing here and in the two QA flow scripts.
    const duel = { at: 1_757_000_000_000, topic: 'y1-bonds', title: 'Number bonds', year: 'Year 1', winner: 'a', scoreA: 6, scoreB: 4, rounds: 10 };
    await seedPlayer(page, 'volt', 'Ada', { certs: [cert], duels: [duel] });
    await page.click('#rewards');
    await expect(page.locator('.rewards')).toBeVisible();
    await expect(page.locator('.cert-empty')).toHaveCount(0);
    // Scoped to the album, not the page: "Recent duels" borrows `cert-row`'s rule, so an unscoped locator
    // counts duel rows too and this test would fail pointing at the album (#415 review, note 1).
    const row = page.locator('.cert-row:not(.duel-row)');
    await expect(row).toHaveCount(1);
    // Both kinds are on the screen: unscoped, this would be 2, which is what the album's own test would have
    // started failing on the day a seed carried a duel.
    await expect(page.locator('.cert-row')).toHaveCount(2);
    await expect(page.locator('.duel-row')).toHaveCount(1);
    await expect(row, 'the scoped locator is the certificate, not the duel').toContainText('Counting to 10');
    await expect(row).toContainText('Counting to 10');
    await expect(row).toContainText('★★★');

    await page.click('.cert-open');
    const view = page.locator('.cert-view');
    await expect(view).toBeVisible();
    const img = view.locator('.cert-view-img');
    await expect(img).toHaveAttribute('src', /^data:image\/png/);
    await expect(view.locator('.cert-view-hint')).toContainText('Tap to zoom');

    await img.click();                                        // tap to zoom in
    await expect(img).toHaveClass(/zoomed/);
    await img.click();                                        // tap again to zoom back out
    await expect(img).not.toHaveClass(/zoomed/);

    await view.getByRole('button', { name: 'Done' }).click();
    await expect(view).toHaveCount(0);
  });

  test('"Recent duels" (#16): finished matches list on the rewards screen, newest first, in seat order', async ({ page }) => {
    // Seeded at `v: 1`, like every other save here, so this also climbs the ladder through the v3 → v4 step.
    // What kills a mutant in `MIGRATIONS[3]` is the unit test in `storage.test.ts`, not this: empty that
    // step's body and `duelHistory()`'s own filter drops the junk row anyway and this stays green (#415
    // review, note 4). What this proves is the whole path — a real save, migrated, read and rendered.
    const match = (at: number, extra: Record<string, unknown> = {}) =>
      ({ at, topic: 'y1-bonds', title: 'Number bonds', year: 'Year 1', winner: 'a', scoreA: 6, scoreB: 4, rounds: 10, ...extra });
    await seedPlayer(page, 'volt', 'Ada', {
      duels: [
        match(1_757_100_000_000, { topic: 'y1-days', title: 'Days of the week', winner: 'b', scoreA: 3, scoreB: 7 }),
        match(1_757_000_000_000),
        { topic: 'y1-bonds', title: 'junk' },                     // a hand-edited row: never reaches the list
      ],
    });
    await page.click('#rewards');
    await expect(page.locator('.rewards')).toBeVisible();

    const lines = page.locator('.duel-line');
    await expect(lines).toHaveCount(2);                           // the junk row is filtered, not rendered
    // Newest first, and the scoreline in seat order — Player 1's score stays on the left in BOTH rows, which
    // is the whole reason this line is not `duelHeadline`. Sorted by winner, row 0 would read "7–3".
    await expect(lines.nth(0)).toHaveText('Player 2 won · 3–7');
    await expect(lines.nth(1)).toHaveText('Player 1 won · 6–4');
    await expect(page.locator('.cert-row').filter({ hasText: 'Days of the week' })).toBeVisible();
    // The section's own heading and subtitle (#415 round 2, note 2): both were untested, so collapsing
    // `duelsSub` to a constant or deleting the heading line was green.
    await expect(page.getByText('Recent duels')).toBeVisible();
    await expect(page.getByText('your last 2 matches')).toBeVisible();
    await expect(page.locator('.duel-ava').first()).toBeVisible();
  });

  test('"Recent duels" (#16): a player who has never duelled gets the hint, not an empty box', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await page.click('#rewards');
    await expect(page.locator('.rewards')).toBeVisible();
    await expect(page.locator('.duel-line')).toHaveCount(0);
    // Its own class, not `.cert-empty`: that one means "no certificates" to the album test above, and a
    // screen showing both lists cannot have one class meaning two things.
    await expect(page.locator('.duel-empty')).toContainText('Hand the device to a friend and play a Ninja Duel');
    await expect(page.locator('.cert-empty'), 'the album keeps its own empty state').toHaveCount(1);
    // The other two `duelsSub` branches are the singular and the empty one; this is the empty one.
    await expect(page.getByText('Play a Ninja Duel with a friend')).toBeVisible();
  });

  // #163: `rewardsScreen()`'s progress bar and three-way banner had no test coverage at all.
  test('rewards screen banner (#163): fewer coins than the next sticker threshold names that threshold', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 10 });   // below STICKER_COST[0] (30)
    await page.click('#rewards');
    await expect(page.locator('.next-sticker')).toContainText('Next sticker at 🪙 30');
  });

  // #1292: two text lines inside the existing banner for a child with a KS2 record; a KS1 save's banner is byte for byte today's.
  test('rewards screen (#1292): a KS2 record adds "My record" lines to the banner and nothing else', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page, 'volt', 'Ada', { coins: 10, ks2: { facts: {}, checks: [], bestSpeed: 2.4, words: { accident: 'rrr', address: 'rw' } } });
    await page.click('#rewards');
    const banner = page.locator('.next-sticker');
    await expect(banner).toContainText('Next sticker at 🪙 30');
    await expect(banner).toContainText('My record · fastest tables: 2.4 seconds per answer');
    await expect(banner).toContainText('My record · spelling words secure: Year 3–4 1 of');
    await expect(page.locator('.reward-stats > div')).toHaveCount(3);
    await expectFitsViewport(page, 'rewards screen with a KS2 record');
  });

  test('rewards screen (#1292): a save with no KS2 record keeps today\'s banner exactly', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 10 });
    await page.click('#rewards');
    await expect(page.locator('.next-sticker')).toHaveJSProperty('innerHTML', '<span>Next sticker at 🪙 30</span><span class="isl-bar"><i style="width:33%"></i></span>');
  });

  test('rewards screen banner (#163): every coin sticker bought but achievements still open reads "earned by playing"', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 200, stickers: [] });   // past STICKER_COST[2] (120), no achievement stickers yet
    await page.click('#rewards');
    await expect(page.locator('.next-sticker')).toContainText('The rest of the album is earned by playing, not by coins — see each sticker below');
  });

  test('rewards screen banner (#163): every sticker owned reads "Album complete"', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { stickers: [...AVATARS.map(a => a.id), VILLAIN.id] });
    await page.click('#rewards');
    await expect(page.locator('.next-sticker')).toContainText('Album complete — legendary!');
  });

  test('rewards screen (#163): a locked achievement sticker shows its progress bar and fraction', async ({ page }) => {
    // 3 of the 5 topics `terra` (Star 5 topics) needs, so it stays locked with a part-filled bar.
    await seedPlayer(page, 'volt', 'Ada', {
      progress: {
        'r-subitise': { stars: 1, best: 5, plays: 1 },
        'r-compare': { stars: 1, best: 5, plays: 1 },
        'r-onemore': { stars: 1, best: 5, plays: 1 },
      },
    });
    await page.click('#rewards');
    const card = page.locator('.sticker').filter({ hasText: 'Star 5 topics' });
    await expect(card).not.toHaveClass(/\bgot\b/);
    await expect(card.locator('b')).toHaveText('???');
    await expect(card.locator('.prog')).toHaveText('3/5');
    await expect(card.locator('.isl-bar i')).toHaveAttribute('style', /width:60%/);
  });

  test('rewards screen (#163): finishing the fifth starred topic through real play unlocks the achievement sticker, on the rewards screen not just in memory', async ({ page }) => {
    test.setTimeout(150_000);
    // One topic short of `terra` (Star 5 topics): r-count, played below, will be the fifth.
    await seedPlayer(page, 'terra', 'Ada', {
      progress: {
        'r-subitise': { stars: 1, best: 5, plays: 1 },
        'r-compare': { stars: 1, best: 5, plays: 1 },
        'r-onemore': { stars: 1, best: 5, plays: 1 },
        'r-bonds': { stars: 1, best: 5, plays: 1 },
      },
    });
    await page.click('#rewards');
    const card = page.locator('.sticker').filter({ hasText: 'Star 5 topics' });
    await expect(card).not.toHaveClass(/\bgot\b/);
    await expect(card.locator('.prog')).toHaveText('4/5');
    await page.click('#back');
    await startTopic(page, 'reception', 'r-count');
    const stages = await page.evaluate(() => window.__sna.session.stages);
    const perStage = await page.evaluate(() => window.__sna.session.perStage as number);
    for (let stage = 1; stage <= stages; stage++) {
      await answerAll(page, perStage);
      await expect(page.locator('.celebrate')).toBeVisible();
      await page.click('#next');
    }
    const results = page.locator('.results');
    await expect(results).toBeVisible();
    // The results overlay's own "New sticker!" card — proven separately from the rewards screen below,
    // since the issue's own gap was a sticker offered from memory with nothing checking it was actually saved.
    await expect(results.locator('.unlock').filter({ hasText: 'Terra' })).toBeVisible();
    await page.click('#home');
    await expect(page.locator('.home')).toBeVisible();
    await page.click('#rewards');
    const unlockedCard = page.locator('.sticker').filter({ hasText: 'Terra' });
    await expect(unlockedCard).toHaveClass(/\bgot\b/);
    await expect(unlockedCard.locator('b')).toHaveText('Terra');
    await expect(unlockedCard.locator('small').first()).toHaveText('Earth Ninja');
    await expect(unlockedCard.locator('.prog')).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).stickers as string[]);
    expect(saved).toContain('terra');
  });

  test('ninja shop: buy a trail skin with the balance, stickers keep their lifetime unlocks, the skin is equipped', async ({ page }) => {
    test.slow();   // three navigations, and each one waits ~12 s for the blocked Google Fonts stylesheet in the sandbox
    const seed = async (patch: Record<string, unknown>) => {   // patch the save, then reopen the app (not reload(): the URL still carries ?reset=1)
      // #2713: a write from the outgoing page can land after the patch and put the old value back (the nightly read
      // balance 100 after `spent: 0`). So read the save back once the app is open and patch again if it did not stick.
      let last = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        await page.evaluate(p => { localStorage.setItem('sna:v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('sna:v1')!), ...p })); }, patch);
        await page.goto('/'); await expect(page.locator('.home')).toBeVisible();
        const r = await page.evaluate(p => { const raw = localStorage.getItem('sna:v1')!; const d = JSON.parse(raw); return { raw, ok: Object.keys(p).every(k => JSON.stringify(d[k]) === JSON.stringify(p[k])) }; }, patch);
        last = r.raw;
        if (r.ok) {
          if (attempt > 0) test.info().annotations.push({ type: 'seed-retry', description: `#2713: patch stuck on attempt ${attempt + 1}` });   // a retried pass is the evidence of the stale write
          return;
        }
      }
      throw new Error(`seed: the patched save did not stick after 3 attempts (#2713). patch=${JSON.stringify(patch)} stored=${last}`);
    };
    await seedPlayer(page);
    await seed({ coins: 200, spent: 100, stickers: ['volt', 'blaze', 'splash'] });                // lifetime 200, balance 100
    await page.click('#rewards'); await page.click('#shop');
    await expect(page.locator('.shop')).toBeVisible();
    await expect(page.locator('#balance b')).toHaveText('100');
    await expect(page.locator('.item[data-item="trail-element"] .pill.on')).toBeVisible();     // free default is equipped
    await expect(page.locator('.item[data-item="trail-gold"] [data-buy]')).toBeDisabled();     // 200 coins needed, balance is 100
    await seed({ spent: 0 });                                                                   // balance 200
    await page.click('#rewards'); await page.click('#shop');
    await expect(page.locator('#balance b')).toHaveText('200');                                 // the reseeded save was read, so Buy is enabled — a stale 100 fails here in seconds, not after a 3-minute click (#2700)
    await expect(page.locator('.item[data-item="trail-gold"] [data-buy]')).toBeEnabled();
    await page.click('.item[data-item="trail-gold"] [data-buy]');
    await expect(page.locator('#balance b')).toHaveText('0');
    await expect(page.locator('.item[data-item="trail-gold"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('.item[data-item="trail-element"] [data-equip]')).toBeVisible();
    await page.click('#back');                                                                  // pops the history entry back to Rewards
    await expect(page.locator('.rewards')).toBeVisible();
    await expect(page.locator('.sticker.got')).toHaveCount(3);                                  // the seeded stickers are untouched by spending
    await expect(page.locator('#rewards b')).toHaveText('0');                                   // the pill shows what is left to spend
    expect(await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('sna:v1')!); return [d.coins, d.spent, d.owned, d.equipped]; }))
      .toEqual([200, 200, ['trail-gold'], { trail: 'trail-gold' }]);                            // persisted
    await page.click('#back'); await expect(page.locator('.islands.big')).toBeVisible();        // Rewards → sky map (pops its history entry)
    await startTopic(page, 'reception', 'r-count');
    expect(await page.evaluate(() => window.__sna.state().trail)).toEqual({ color: '#ffd23a', core: '#fff6c4' });
  });

  // #510 round 2 review: every render of the same uncapped lifetime/balance number gets the same "9999+"
  // cap, not just the topbar's own coin-pill — the shop's balance pill, the Rewards screen's earned-coins
  // tile and the shop button's "spend" label all show the identical number in the identical failure shape.
  test('a five-figure balance shows "9999+" everywhere the coin count renders, not just the topbar (#510)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 12345, spent: 0 });
    await page.click('#rewards');
    await expect(page.locator('.rewards')).toBeVisible();
    await expect(page.locator('#rewards b')).toHaveText('9999+');                       // topbar pill
    await expect(page.locator('.reward-stats b').first()).toHaveText('🪙 9999+');       // "coins earned" tile
    await expect(page.locator('.shop-btn small')).toHaveText('spend 🪙 9999+');          // shop button label
    await page.click('#shop');
    await expect(page.locator('.shop')).toBeVisible();
    await expect(page.locator('#balance b')).toHaveText('9999+');                       // shop's own balance pill
  });

  test('ninja shop: a bought element trail overrides the avatar\'s own effect, not just its colour (#69)', async ({ page }) => {
    const water = itemById('trail-water')!;                                       // volt (the default seed avatar) is electric, not water
    await seedPlayer(page, 'volt', 'Ada', { coins: water.price, spent: 0 });
    await page.click('#rewards'); await page.click('#shop');
    await page.click(`.item[data-item="${water.id}"] [data-buy]`);
    await expect(page.locator(`.item[data-item="${water.id}"]`)).toHaveClass(/\bon\b/);
    await page.click('#back'); await expect(page.locator('.rewards')).toBeVisible();
    await page.click('#back'); await expect(page.locator('.islands.big')).toBeVisible();
    await startTopic(page, 'reception', 'r-count');
    expect(await page.evaluate(() => window.__sna.arena!.fx)).toBe('water');      // not volt's own 'electric'
    expect(await page.evaluate(() => window.__sna.state().trail)).toEqual(water.trail);
  });

  // #1295: once the trails are all bought, coins have nothing left to buy — a bought Dojo title is text only
  // (no art, no save version change) and shows under the child's name on the "Who is playing?" card instead.
  test('ninja shop: a bought Dojo title shows under the child\'s name on the "Who is playing?" card (#1295)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 500, spent: 0 });
    await page.click('#rewards'); await page.click('#shop');
    await expect(page.locator('.shop')).toBeVisible();
    await page.click('.item[data-item="title-scout"] [data-buy]');
    await expect(page.locator('.item[data-item="title-scout"]')).toHaveClass(/\bon\b/);
    await page.click('#back'); await expect(page.locator('.rewards')).toBeVisible();
    await page.click('#back'); await expect(page.locator('.islands.big')).toBeVisible();
    await page.click('#who');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.avatar-card[data-profile] small')).toHaveText('Sky Scout');
  });

  // #894: Daily Dojo rows, locked stickers and shop item cards have no action of their own for a pre-reader
  // to trigger, so tapping them just reads the card aloud. The title/blurb/fraction are read back from the
  // DOM rather than hardcoded, so these stay correct whichever Daily Dojo challenges the seeded date drew.
  test('menu tap-to-speak (#894): a Daily Dojo row reads its challenge and progress aloud', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    const row = page.locator('.dojo-item').first();
    const title = await row.locator('b').textContent();
    const [p, goal] = (await row.locator('.prog').textContent())!.split('/');   // undone: "p/goal"
    await row.click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining([`${title}. ${p} of ${goal} done.`]));
  });

  test('menu tap-to-speak (#894): a locked coin sticker reads its cost aloud', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'volt', 'Ada', { coins: 10 });   // below STICKER_COST[0] (30): the first sticker stays locked
    await page.click('#rewards');
    const card = page.locator('.sticker').first();
    await expect(card).not.toHaveClass(/\bgot\b/);
    await card.click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining(['This sticker costs 30 coins.']));
  });

  test('menu tap-to-speak (#894): a locked achievement sticker reads the achievement, not a cost', async ({ page }) => {
    await captureSpeech(page);
    // Same seed as the "#163: a locked achievement sticker" test above: 3 of 5 topics `terra` needs.
    await seedPlayer(page, 'volt', 'Ada', {
      progress: {
        'r-subitise': { stars: 1, best: 5, plays: 1 },
        'r-compare': { stars: 1, best: 5, plays: 1 },
        'r-onemore': { stars: 1, best: 5, plays: 1 },
      },
    });
    await page.click('#rewards');
    const card = page.locator('.sticker').filter({ hasText: 'Star 5 topics' });
    await expect(card).not.toHaveClass(/\bgot\b/);
    await card.click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining(['Star 5 topics']));
  });

  test('menu tap-to-speak (#894): a shop item card speaks its name and blurb; tapping Buy speaks only the purchase line', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'volt', 'Ada', { coins: 200, spent: 0 });   // trail-gold's price, exactly
    await page.click('#rewards'); await page.click('#shop');
    const card = page.locator('.item[data-item="trail-gold"]');
    const name = await card.locator('b').textContent();
    const blurb = await card.locator('small').textContent();
    const cardLine = `${name}. ${blurb}`;
    await card.click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining([cardLine]));
    await card.locator('[data-buy]').click();                     // the button inside the same card
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining([`You bought the ${name}!`]));
    const spoken = (await page.evaluate(() => window.__spoken))!;
    expect(spoken.filter(l => l === cardLine), 'the Buy tap must not also speak the card a second time').toHaveLength(1);
  });

  // pr-test-analyzer review of #894: the pure-function unit test covers the "Done!" boundary with a hand-built
  // Challenge, but nothing drove a real completed row through the actual DOM/progress binding — seeded for
  // both today and tomorrow (`dailyChallenges` is a pure function of the date string) so the page's own clock
  // decides which one applies, the same way the #518 Memory Match test above seeds across a midnight boundary.
  test('menu tap-to-speak (#894): a completed Daily Dojo row reads "Done!", not a fraction', async ({ page }) => {
    await captureSpeech(page);
    const dojoByDate: Record<string, unknown> = {};
    for (const offset of [0, 1]) {
      const dt = new Date(); dt.setUTCDate(dt.getUTCDate() + offset);
      const date = dt.toISOString().slice(0, 10);
      const cs = dailyChallenges(date);
      dojoByDate[date] = {
        date, progress: Object.fromEntries(cs.map(c => [c.id, c.goal])), done: cs.map(c => c.id),
        setDone: true, streak: { last: date, days: 1 }, total: cs.length,
      };
    }
    await page.addInitScript(({ save, dojoByDate }) => {
      if (localStorage.getItem('sna:v1')) return;
      const d = JSON.parse(save) as Record<string, unknown>;
      d.dojo = dojoByDate[new Date().toISOString().slice(0, 10)];
      localStorage.setItem('sna:v1', JSON.stringify(d));
    }, { save: JSON.stringify({ v: 1, name: 'Ada', avatar: 'volt' }), dojoByDate });
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible();
    const row = page.locator('.dojo-item.done').first();
    const title = await row.locator('b').textContent();
    await row.click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining([`${title}. Done!`]));
  });

  // pr-test-analyzer review of #894: `.sticker:not(.got)` is never given a listener, so an earned sticker
  // should stay silent — asserted here rather than only implied by the locked-sticker tests above.
  test('menu tap-to-speak (#894): an already-earned sticker stays silent on tap', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'volt', 'Ada', { stickers: ['volt'] });
    await page.click('#rewards');
    const card = page.locator('.sticker.got').first();
    await expect(card).toBeVisible();
    await card.click();
    expect((await page.evaluate(() => window.__spoken ?? [])).filter(l => l !== 'Tap your school year'), 'an earned sticker has no listener at all').toEqual([]);   // #1055: the map's own first-run line is not the tap's
  });

  // pr-test-analyzer review of #894: the "Using ✓" pill is a <span>, not a <button>, so the card handler's
  // `closest('button')` guard does not exclude it — a tap there speaks the card, deliberately, since the pill
  // performs no action of its own. The neighbouring "Use" button on the still-owned default trail DOES perform
  // an action (equip), and that path was covered only by code-reading before this test.
  test('menu tap-to-speak (#894): the equipped pill still speaks the card; the "Use" button does not', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'volt', 'Ada', { coins: 200, spent: 0, owned: ['trail-gold'], equipped: { trail: 'trail-gold' } });
    await page.click('#rewards'); await page.click('#shop');
    const goldCard = page.locator('.item[data-item="trail-gold"]');
    const goldLine = `${await goldCard.locator('b').textContent()}. ${await goldCard.locator('small').textContent()}`;
    await goldCard.locator('.pill.on').click();
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toEqual(expect.arrayContaining([goldLine]));

    const elementCard = page.locator('.item[data-item="trail-element"]');
    await expect(elementCard.locator('[data-equip]'), 'owned for free, not equipped — the "Use" button, not the pill').toBeVisible();
    const before = (await page.evaluate(() => window.__spoken ?? [])).length;
    await elementCard.locator('[data-equip]').click();
    await expect(elementCard.locator('.pill.on'), 'the equip itself must still have worked').toBeVisible();
    expect(await page.evaluate(() => window.__spoken ?? []), 'the Use button must not also speak the card').toHaveLength(before);
  });

  test('reception is gentle: missed bubbles re-ask without losing lives', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-onemore');
    await page.waitForFunction(() => window.__sna.bubbles().length > 0);
    await page.waitForFunction(() => window.__sna.bubbles().length === 0, null, { timeout: 30000 }); // let the wave fall
    await expect(page.locator('.lives span.off')).toHaveCount(0);
    await page.waitForFunction(() => window.__sna.state().index === 1 && !window.__sna.state().waiting);
  });

  test('spelling: letters must be sliced in order', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-build');
    const word = (await state(page)).answer as string;
    await expect(page.locator('.prompt .seq span')).toHaveCount(word.length);
    for (let i = 0; i < word.length; i++) {
      await page.waitForFunction(() => window.__sna.bubbles().some((b: any) => b.label === window.__sna.session.remaining()[0]));
      expect(await answer(page)).toBe(true);
      if (i < word.length - 1) await expect(page.locator('.prompt .seq .got')).toHaveCount(i + 1);
    }
    await expect(page.locator('.toast.good')).toBeVisible();
  });

  test('Story Sentences: the sentence is shown, and its words must be sliced in order', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-sentence');
    const sentence = (await state(page)).answer as string;
    const words = sentence.split(' ');
    await expect(page.locator('.vis.sentence')).toHaveText(sentence);
    await expect(page.locator('.prompt .seq span')).toHaveCount(words.length);
    await waitForWrongOrEnd(page);                                                     // a decoy must be in the air, not just the first word
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);           // a word out of order is a slip
    await expect(page.locator('.toast.bad')).toContainText('Not quite');
    await page.waitForFunction(() => window.__sna.state().index === 1);
    await solveCurrent(page);                                                          // whole sentence, word by word
    await expect(page.locator('#score')).not.toHaveText('0');
  });

  test('Story Order: the three-sentence card fits the phone and the pictures are sliced in order (#975)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-storyorder');
    await expect(page.locator('.vis.sentence')).toBeVisible();
    await expectFitsViewport(page, 'Story Order three-sentence card and bubbles');
    for (let i = 0; i < 3; i++) {
      await waitForTarget(page);
      expect(await answer(page)).toBe(true);
    }
  });

  test('guard rail: a pause inside the outcome hold holds the question — nothing advances behind the overlay (#301)', async ({ page }) => {
    // #301, the play-screen half of the same defect the duel carries. `hold(true)` paused the ARENA and left
    // the beats scheduled through `later()` running, so a pause pressed inside the ~1 s outcome hold let
    // `endWave`'s `clearWave` fire, `session.waveEnd()` advance, and the next question render, be SPOKEN and
    // spawn its wave with `launchAt` already in the past. The child came back to a wave flying at a question
    // they had never been shown. #65 stopped the peek's clock under an overlay; the outcome beats were left.
    await page.addInitScript(() => { window.__SNA_FAST = 1; });   // #32: real holds — a compressed one is not a hold anybody can press pause inside
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
    const before = await state(page);
    expect(before.waiting, 'the verdict is up and the hold has begun — this is the window the bug lives in').toBe(true);
    await page.click('#pause');
    await expect(page.locator('#resume')).toBeVisible();
    // Well past the correct hold AND the inter-question gap. Before the fix index had moved on by here.
    await page.waitForTimeout(3000);
    const held = await state(page);
    expect(held.index, 'the question does not advance behind the overlay').toBe(before.index);
    expect(held.prompt, 'nor is the next one written onto the card').toBe(before.prompt);
    expect(await page.evaluate(() => window.__sna.arena.frozen), 'and the sliced wave was never cleared').toBe(true);
    // And resuming spends the time the hold had LEFT, so the mission carries on rather than stalling.
    await page.click('#resume');
    await page.waitForFunction(i => window.__sna.state().index === i + 1 && !window.__sna.state().waiting,
      before.index as number, { timeout: 5000 });
  });

  test('outcome beat: a slice freezes the wave, spotlights the answer and fills in the card before moving on', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });   // #32: this test asserts the REAL outcome-beat pause (≥1200 ms) — it must run at game speed
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await waitForTarget(page);
    const expected = (await state(page)).answer as string;                        // read before the slice: the session moves on after the hold
    const t0 = Date.now(); expect(await answer(page)).toBe(true);
    // correct: wave frozen, the sliced bubble stays with a ✓, the card turns green with the answer filled in
    expect(await page.evaluate(() => window.__sna.arena.frozen)).toBe(true);
    expect(await page.evaluate(() => window.__sna.arena.bubbles.some((b: any) => b.mark === 'good' && !b.dead))).toBe(true);
    await expect(page.locator('.qcard.good .prompt .ans')).toHaveText(expected);
    await expect(page.locator('.qcard.good .hint', { hasText: "that's right" })).toHaveCount(1);   // #2286: a card with its own values keeps `.hint` and puts the verdict in `.hint.outcome`, so match the verdict line, not "the" hint
    await page.waitForFunction(() => window.__sna.state().index === 1 && !window.__sna.state().waiting);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1200);                       // a real pause before the next question
    await expect(page.locator('.qcard')).not.toHaveClass(/good|bad/);
    // wrong: the sliced bubble gets a ✗, the right one glows, the card goes red and names the answer
    await waitForWrongOrEnd(page);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    const marks = await page.evaluate(() => window.__sna.arena.bubbles.filter((b: any) => !b.dead && b.mark).map((b: any) => b.mark).sort());
    expect(marks).toEqual(['bad', 'good']);
    await expect(page.locator('.qcard.bad .hint', { hasText: 'The answer is' })).toHaveCount(1);
    expect(await page.evaluate(() => window.__sna.answer())).toBe(false);          // input is ignored while the outcome shows
    await page.waitForFunction(() => window.__sna.state().index === 2 && !window.__sna.state().waiting);
  });

  test('long sentences launch in batches that fit across the screen, never on top of each other', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });   // #32: samples flight every 400 ms over 2.4 s — tuned to real pacing; at the suite's compressed speed it would land on a miss-reveal freeze or a respawn, not free flight
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-sentence');
    await page.waitForFunction(() => window.__sna.arena.bubbles.length >= 5);
    const info = await page.evaluate(() => { const a = window.__sna.arena; const r = a.bubbles[0].r; return { n: a.bubbles.length, fits: Math.floor((a.W - 16) / (2 * r + 10)), queued: a.bubbles.filter((b: any) => !b.launched).length }; });
    if (info.n > info.fits) expect(info.queued).toBeGreaterThan(0);              // more words than fit across → later batches wait (phones)
    // sample the flight a few times: launched bubbles must not overlap
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(400);
      const worst = await page.evaluate(() => { const bs = window.__sna.arena.bubbles.filter((b: any) => b.launched && !b.dead && !b.hit); let w = Infinity; for (const a of bs) for (const b of bs) if (a !== b) w = Math.min(w, Math.hypot(a.x - b.x, a.y - b.y) / (a.r + b.r)); return w; });
      expect(worst).toBeGreaterThan(0.75);
    }
  });

  test('the play area is capped and centred on a wide screen, full-width on a phone (#67)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    const m = await page.evaluate(() => {
      const c = document.getElementById('arena')!.getBoundingClientRect();
      // #18 group A: --arena-w widens to `min(880px, 100% - 40px)` at >=900px, and `getComputedStyle(...)`
      // returns that expression's own text rather than a resolved length for a `min()`/`calc()` custom
      // property (browser-dependent; Chromium does this for BOTH the custom property on `.play` and the
      // regular `max-width` on `#arena` that reads it) — `parseFloat` on that text used to read the old
      // plain `600px` fine and silently returned NaN once the value became a function. A probe element
      // whose own `width` reads the same variable forces the browser to resolve it to a real used value,
      // the same way layout already has to for `#arena` itself.
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute; visibility:hidden; width:var(--arena-w);';
      document.querySelector('.play')!.appendChild(probe);
      const cap = probe.getBoundingClientRect().width;
      probe.remove();
      return { boxW: c.width, left: c.left, right: window.innerWidth - c.right, vw: window.innerWidth, W: window.__sna.arena.W, cap };
    });
    expect(m.W).toBeLessThanOrEqual(m.cap + 1);              // Arena.W follows the capped canvas box, not the window
    expect(Math.abs(m.boxW - m.W)).toBeLessThan(1.5);        // the physics width matches the CSS box
    if (m.vw > m.cap) {                                      // desktop / tablet: a bounded, centred arena
      expect(m.boxW).toBeLessThanOrEqual(m.cap + 1);
      expect(m.boxW).toBeLessThan(m.vw - 40);               // not window-wide
      expect(Math.abs(m.left - m.right)).toBeLessThan(2);   // centred, sky either side
    } else {                                                 // phone: the arena fills the width as before
      expect(m.boxW).toBeGreaterThan(m.vw - 2);
    }
  });

  /** #65: an engine that exists but never speaks — `speechSynthesis` present, no voices, `speak()` fires nothing. The APK's WebView without a TTS engine looks exactly like this (and so does headless Chromium). */
  const stubSilentEngine = (page: Page, keepLastLine = false) => page.addInitScript(keep => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false, pending: false, getVoices: () => [], cancel: () => {}, onvoiceschanged: null,
        speak: (u: SpeechSynthesisUtterance) => { if (keep) window.__lastVoiceLine = u; },
      },
    });
  }, keepLastLine);
  /**
   * #131: the opposite stub — an engine that starts every line synchronously, so the probe verdicts `yes`
   * straight away instead of racing the real 4 s `VOICE_START_MS` budget against however long the rest of a
   * test's actions take on a loaded runner. Headless Chromium exposes `speechSynthesis` but this container
   * never actually starts a line through it, which is exactly `stubSilentEngine`'s shape by accident rather
   * than by choice — a test that wants the spoken path and does not stub anything is at the mercy of that.
   */
  const stubSpeakingEngine = (page: Page) => page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false, pending: false, getVoices: () => [], cancel: () => {}, onvoiceschanged: null,
        speak: (u: SpeechSynthesisUtterance) => { (u.onstart as ((e: Event) => void) | null)?.(new Event('start')); },
      },
    });
  });
  const storedVoice = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!).voice as string);

  test('Sound Hunt: nothing to read on the card; the words appear only when read-aloud is off', async ({ page }) => {
    await stubSpeakingEngine(page);
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-soundhunt');
    await expect(page.locator('.prompt')).toHaveText('🔊 Listen!');
    await expect(page.locator('.vis')).toHaveCount(0);                                 // picture-free: no clue on the card
    const q = await page.evaluate(() => window.__sna.session.current);
    expect(q.say).toMatch(/^Listen: \w+, \w+, \w+\. Which sound/);                    // the sound is carried by spoken keywords only
    await waitForTarget(page); expect(await answer(page)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__sna.state().score)).toBeGreaterThan(0);
    // The stub actually started every line above (#131): the engine verdict is `yes`, so the keywords below
    // are read-aloud being turned off, not a real-time probe verdict landing by coincidence.
    await expect.poll(() => storedVoice(page)).toBe('yes');
    await page.click('#pause'); await page.click('#quit');
    await page.click('#spk');                                                          // read-aloud off → the card shows the words instead
    await startTopic(page, 'reception', 'r-soundhunt');
    const listen = await page.evaluate(() => window.__sna.session.current.listen as string);
    await expect(page.locator('.prompt')).toHaveText(listen);
    expect(listen.split(' · ')).toHaveLength(3);
  });

  test('Read It!: the word is shown but never said, the card fits the phone, and slicing its picture answers (#967)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-read');
    const q = await page.evaluate(() => window.__sna.session.current);
    const word = q.visual?.type === 'word' ? (q.visual as { text: string }).text : '';
    expect(word).not.toBe('');
    await expect(page.locator('.prompt')).toHaveText('Read it!');
    expect(q.prompt.toLowerCase()).not.toContain(word.toLowerCase());
    await expectFitsViewport(page, `Read It! word card ("${word}") and bubbles`);
    await waitForTarget(page); expect(await answer(page)).toBe(true);
  });

  test('a six-tick labelled number line fits the question card on the phone (#1061)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    // No topic draws a labelled line yet, so inject the app's own renderVisual output into the card.
    const html = renderVisual({ type: 'numberline', from: 0, to: 5, labels: ['0', '1/5', '2/5', '3/5', '4/5', '1'], marks: [{ label: 'A', at: 2 }] });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis .nline span')).toHaveCount(6);
    await expectFitsViewport(page, 'labelled number line');
  });

  test('a Roman-numeral clock face fits the question card on the phone (#1078)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, renderVisual({ type: 'clock', h: 10, m: 10, roman: true }));
    await expect(page.locator('#vis .clock text')).toHaveCount(12);
    await expectFitsViewport(page, 'Roman-numeral clock face');
  });

  test('y6-circles: a lettered circle, a two-circle card and a circle in a square fit the question card on the phone (#1248)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    const gen = TOPICS.find(t => t.id === 'y6-circles')!.gen;
    // No Year 6 card is reachable from the preview, so dress the card with the topic's own output, as the #1093 test does.
    for (const [d, seed] of [[1, 1248], [3, 1249], [3, 1250], [3, 1251], [2, 1252]] as const) {
      const q = gen(d, seededRng(seed));
      await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, renderVisual(q.visual!));
      await expect(page.locator('#vis .geo .circ')).not.toHaveCount(0);
      await expectFitsViewport(page, `y6-circles d${d} seed ${seed}`);
    }
  });

  test('y3-fracline: a lettered fraction line and a past-one line fit the question card on the phone (#1093)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    const gen = TOPICS.find(t => t.id === 'y3-fracline')!.gen;
    // Dress the card with the topic's own output, as the #1061 test does with a hand-built line: d2 lettered, d3 past one.
    for (const d of [2, 3] as const) {
      const q = gen(d, seededRng(1093 + d));
      await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, renderVisual(q.visual!));
      await expect(page.locator('#vis .nline span')).toHaveCount(q.visual?.type === 'numberline' ? q.visual.labels!.length : 0);
      await expectFitsViewport(page, `y3-fracline d${d} card`);
    }
  });

  test('a four-bar fraction stack with a 12-part bar fits the question card on the phone (#1066)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    // No topic draws a stack yet, so inject the app's own renderVisual output into the card.
    const html = renderVisual({ type: 'fraction', parts: 1, shaded: 1, shape: 'bar', stack: [{ parts: 1, shaded: 1 }, { parts: 4, shaded: 2 }, { parts: 8, shaded: 4 }, { parts: 12, shaded: 6 }] });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis .bar')).toHaveCount(4);
    const widths = await page.locator('#vis .bar').evaluateAll(bars => bars.map(b => Math.round(b.getBoundingClientRect().width * 100) / 100));
    expect(new Set(widths).size, `every bar is the same length: ${widths}`).toBe(1);
    expect(widths[0]).toBeCloseTo(240, 0);
    await expectFitsViewport(page, 'four-bar fraction stack');
  });

  test('y3-line: the ends-only 11-tick 0 to 1,000 line fits the question card at 390x664 (#1082)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year3', 'y3-line');
    await expect(page.locator('.nline span')).toHaveCount(11);
    const box = await page.evaluate(() => {
      const l = document.querySelector('.nline')!.getBoundingClientRect(), c = document.querySelector('.qcard')!.getBoundingClientRect();
      return { lLeft: l.left, lRight: l.right, cLeft: c.left, cRight: c.right };
    });
    expect(box.lLeft, 'the line starts inside the card').toBeGreaterThanOrEqual(box.cLeft - 1);
    expect(box.lRight, 'the line ends inside the card').toBeLessThanOrEqual(box.cRight + 1);
    await expectFitsViewport(page, 'y3-line number line');
  });

  test('y5-timetable: a five-stop timetable with a hidden time shows every row on a phone (#1216)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year5', 'y5-timetable');
    const rows = [['Station', 585], ['Library', 600], ['Market', 615], ['Park', 625], ['School', 650]] as const;
    const html = renderVisual({ type: 'chart', kind: 'table', rows: rows.map(([label, n]) => ({ label, n })), head: ['Stop', 'Time'], time: true, hide: 4 });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis .chart-row')).toHaveCount(6);
    await expect(page.locator('#vis .chart-row').nth(5)).toContainText('?');
    // `.chart-row` is `display: contents`, so the boxes to measure are its cells.
    for (const cell of await page.locator('#vis .chart-row > span').all()) await expect(cell).toBeInViewport({ ratio: 1 });
    await expectFitsViewport(page, 'y5-timetable table');
  });

  test('y3-angles: a four-line geometry drawing sits inside the question card on a short phone (#1075)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year3', 'y3-angles');
    // The first card may be a text-only d1 turn fact, so inject the app's own renderVisual output for a fixed d3 fixture.
    const html = renderVisual({ type: 'geometry', parts: [
      { kind: 'segment', a: [4, 32], b: [30, 32], label: 'A' }, { kind: 'segment', a: [43, 19], b: [57, 45], label: 'B' },
      { kind: 'segment', a: [70, 45], b: [70, 19], label: 'C' }, { kind: 'segment', a: [78, 40], b: [96, 24], label: 'D' },
    ] });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis svg.geo')).toBeVisible();
    for (const height of [664, 640]) {
      await page.setViewportSize({ width: 390, height });
      const [card, art] = await Promise.all([page.locator('.qcard').boundingBox(), page.locator('#vis svg.geo').boundingBox()]);
      expect(art!.y, `drawing top inside the card at 390×${height}`).toBeGreaterThanOrEqual(card!.y - 1);
      expect(art!.y + art!.height, `drawing bottom inside the card at 390×${height}`).toBeLessThanOrEqual(card!.y + card!.height + 1);
      expect(art!.x).toBeGreaterThanOrEqual(card!.x - 1);
      expect(art!.x + art!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);
      await expectFitsViewport(page, `geometry drawing at 390×${height}`);
    }
  });

  test('y5-transform: a shaded shape, a dashed mirror and three lettered candidates fit the card on a phone (#1214)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year5', 'y5-transform');
    const html = renderVisual({ type: 'coords', size: 10, points: [], mirror: { axis: 'x', at: 5 }, shapes: [
      { shaded: true, pts: [[1, 1], [4, 1], [1, 3]] }, { label: 'A', pts: [[6, 1], [9, 1], [9, 3]] },
      { label: 'B', pts: [[6, 5], [9, 5], [6, 7]] }, { label: 'C', pts: [[1, 6], [4, 6], [1, 8]] },
    ] });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis svg.coords polygon.shaded')).toHaveCount(1);
    await expect(page.locator('#vis svg.coords line.mirror')).toHaveCount(1);   // a vertical line has no width, so not toBeVisible
    await expectFitsViewport(page, 'y5-transform shapes and mirror line');
  });

  test('y6-pie: a five-slice pie with seven-letter labels sits inside the question card on a phone (#1239)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year6', 'y6-pie');
    // The first card may have fewer slices, so inject the app's own renderVisual output for a fixed five-slice fixture.
    const html = renderVisual({ type: 'pie', slices: [['rabbits', 5], ['pasta', 2], ['purple', 3], ['tennis', 1], ['mango', 1]].map(([label, n]) => ({ label: String(label), n: Number(n) })) });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await page.setViewportSize({ width: 390, height: 664 });
    const pie = page.locator('#vis svg[aria-label="Pie chart"]');
    await expect(pie).toBeVisible();
    await expect(pie.locator('text')).toHaveCount(5);
    const card = (await page.locator('.qcard').boundingBox())!;
    for (const box of [await pie.boundingBox(), ...(await Promise.all((await pie.locator('text').all()).map(t => t.boundingBox())))]) {
      expect(box!.x).toBeGreaterThanOrEqual(card.x - 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(card.x + card.width + 1);
      expect(box!.y).toBeGreaterThanOrEqual(card.y - 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(card.y + card.height + 1);
    }
    await expectFitsViewport(page, 'y6-pie five-slice chart');
  });

  test('y4-shapes: three lettered triangles with tick and right-angle marks fit the card on a phone (#1154)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year4', 'y4-shapes');
    // The first card may be a text-only d1 statement, so inject the app's own renderVisual output for a fixed fixture.
    const html = renderVisual({ type: 'geometry', parts: [
      { kind: 'polygon', pts: [[4, 50], [29, 50], [16.5, 10]], ticks: [0, 1, 1], label: 'A' },
      { kind: 'polygon', pts: [[37, 50], [62, 50], [39, 20]], label: 'B' },
      { kind: 'polygon', pts: [[70, 50], [95, 50], [70, 20]], right: [0], label: 'C' },
    ] });
    await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
    await expect(page.locator('#vis svg.geo')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 664 });
    const [card, art] = await Promise.all([page.locator('.qcard').boundingBox(), page.locator('#vis svg.geo').boundingBox()]);
    expect(art!.y).toBeGreaterThanOrEqual(card!.y - 1);
    expect(art!.y + art!.height).toBeLessThanOrEqual(card!.y + card!.height + 1);
    expect(art!.x + art!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);
    await expectFitsViewport(page, 'y4-shapes polygons at 390×664');
  });

  test('y4-symmetry: a lettered d3 grid and a d2 shape fit the card on a 390×664 phone (#1155)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year4', 'y4-symmetry');
    // The first card may be d1 (a letter), so inject the app's own renderVisual output for fixed d3 and d2 fixtures.
    const d3 = renderVisual({ type: 'symmetry', grid: ['#..A.#', '.#.#C.', '#.#.B#', '.##.#.', '#..D.#'] });
    const d2 = renderVisual({ type: 'symmetry', grid: ['#....', '#....', '#....', '#....', '#####'], mirror: false });
    for (const html of [d3, d2]) {
      await page.evaluate(h => { document.querySelector('#vis')!.innerHTML = h; }, html);
      await expect(page.locator('#vis svg.symgrid')).toBeVisible();
      await page.setViewportSize({ width: 390, height: 664 });
      const [card, art] = await Promise.all([page.locator('.qcard').boundingBox(), page.locator('#vis svg.symgrid').boundingBox()]);
      expect(art!.y).toBeGreaterThanOrEqual(card!.y - 1);
      expect(art!.y + art!.height).toBeLessThanOrEqual(card!.y + card!.height + 1);
      expect(art!.x + art!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);
      await expectFitsViewport(page, 'y4-symmetry grid at 390×664');
    }
    await page.screenshot({ path: 'test-results/y4-symmetry-390x664.png' });
  });

  // #65, one test per topic rather than one walk through all of them: the walk ran to ~60 s on a loaded desktop
  // runner and was reported as "page.goto hangs" — the test budget expiring mid-navigation, not a wedged page.
  test('no voice: Sound Hunt prints its keywords, mid-wave and without a pause, and stays answerable (#65)', async ({ page }) => {
    await stubSilentEngine(page);
    // Real speed (registered after beforeEach's FAST): flight at 8x leaves a loaded runner a few ms between the wait
    // and the slice, and the nightly of 2026-12-10 lost the fresh question anyway. The probe is real time either way.
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'unknown', tutorialSeen: true });
    // `unknown` is optimistic, so the first card may show "🔊 Listen!" until the probe's silence budget
    // (VOICE_START_MS, real time, summed across the lines the questions hand it) runs out; then the keywords.
    await startTopic(page, 'reception', 'r-soundhunt');
    await expect.poll(() => storedVoice(page), { timeout: 10000 }).toBe('no');
    await expect.poll(() => page.evaluate(() => document.querySelector('.prompt')!.textContent === window.__sna.session.current.listen)).toBe(true);
    const keywords = await page.evaluate(() => window.__sna.session.current.listen as string);
    expect(keywords.split(' · ')).toHaveLength(3);
    expect(await page.evaluate(() => window.__sna.arena!.paused), 'a verdict landing mid-wave never freezes the bubbles').toBe(false);
    await expect(page.locator('#speak')).toBeHidden();                        // the words are on the card: no dead 🔊
    // The probe's silence budget is real time, so the wave above has been falling for seconds and its target can
    // leave the arena between answerAll's wait and slice (nightly 2026-11-23: "the target fell before answer()").
    // Ask a fresh question — full flight ahead of it — and answer that one, which is what "answerable" claims.
    await page.evaluate(() => { window.__sna.session.nextQuestion(); });
    await answerAll(page, 1);                                                 // and the question can actually be answered
  });

  test('no voice: Build a Word shows the whole word to copy AND the place in it (#65)', async ({ page }) => {
    await stubSilentEngine(page);
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'no', tutorialSeen: true });
    await startTopic(page, 'reception', 'r-build');
    const word = await page.evaluate(() => window.__sna.session.current.answer as string);
    await expect(page.locator('.prompt')).toHaveText(word);
    await expect(page.locator('.prompt .seq span')).toHaveCount(word.length);
    await waitForTarget(page); expect(await answer(page)).toBe(true);
    await expect(page.locator('.prompt .seq .got')).toHaveCount(1);           // progress is still shown …
    await expect(page.locator('.prompt')).toHaveText(word);                   // … and the copy word stays for every letter
    await solveCurrent(page);                                                 // the rest of the word is sliceable in order
  });

  test('no voice: a Story Sentence is shown, survives a pause, hides, can be shown again, and is buildable (#65)', async ({ page }) => {
    await stubSilentEngine(page);
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'no', tutorialSeen: true });
    await startTopic(page, 'year1', 'y1-sentence');
    await waitForTarget(page);                                                // the d1 wave (sentence shown) is up …
    const sentence = await page.evaluate(() => {
      const s = window.__sna.session;
      s.stage = 2; s.index = 0; s.nextQuestion();                             // … when the hook jumps to d2 (listen-and-build)
      return s.current.answer;
    });
    await expect(page.locator('.prompt')).toHaveText(sentence);
    await expect(page.locator('#speak')).toHaveAttribute('aria-label', 'Show the sentence again');
    // The d1 bubbles are still the arena's wave: a launch under the overlay would replace them with d2's.
    const held = await page.evaluate(() => window.__sna.bubbles().map(b => b.label));
    await page.click('#pause');
    await expect(page.locator('#resume')).toBeVisible();
    await page.waitForTimeout(1500);                                          // #748: four times the peek at 8×: it would have expired
    await expect(page.locator('.prompt'), 'a child who pauses mid-look keeps the sentence').toHaveText(sentence);
    expect(await page.evaluate(() => window.__sna.arena!.paused)).toBe(true);
    expect(await page.evaluate(() => window.__sna.bubbles().map(b => b.label)), 'nothing launches under the overlay').toEqual(held);
    await page.click('#resume');
    await expect(page.locator('.prompt .seq')).toBeVisible({ timeout: 3000 }); // the rest of the look runs from the resume
    await expect(page.locator('.prompt')).not.toHaveText(sentence);
    await expect.poll(() => page.evaluate(() => window.__sna.arena!.paused)).toBe(false);
    await waitForTarget(page);                                                // the bubbles launch only after the visual memory beat
    // the card tap is the repeat on a silent device: the sentence comes back for a look, bubbles frozen, then goes again
    await page.click('#speak');
    await expect(page.locator('.prompt')).toHaveText(sentence);
    expect(await page.evaluate(() => window.__sna.arena!.paused)).toBe(true);
    await expect(page.locator('.prompt .seq')).toBeVisible({ timeout: 3000 });
    await expect.poll(() => page.evaluate(() => window.__sna.arena!.paused)).toBe(false);
    await solveCurrent(page);                                                 // and the sentence can be built
  });

  test('no voice: the grown-ups dashboard says so once, to the grown-up (#65)', async ({ page }) => {
    await stubSilentEngine(page);
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'no', tutorialSeen: true });
    await openGrownUps(page);
    await expect(page.locator('.voice-note')).toContainText('Settings → Accessibility → Text-to-speech');
    expect(await page.locator('.voice-note').count()).toBe(1);
  });

  test('a late voice verdict never resumes a game the child paused (#65)', async ({ page }) => {
    await stubSilentEngine(page, true);
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'unknown', tutorialSeen: true });
    await startTopic(page, 'year1', 'y1-add');
    await page.click('#pause');
    await expect(page.locator('#resume')).toBeVisible();
    expect(await page.evaluate(() => {
      const u = window.__lastVoiceLine;
      if (!u?.onstart) return false;
      u.onstart(new Event('start') as SpeechSynthesisEvent); return true;
    })).toBe(true);
    await expect.poll(() => storedVoice(page)).toBe('yes');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.__sna.arena!.paused)).toBe(true);
  });

  test('resuming during a no-voice sentence waits for the memory peek to finish (#65)', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });
    await stubSilentEngine(page);
    await seedPlayer(page, 'volt', 'Ada', { speech: true, voice: 'no', tutorialSeen: true });
    expect(await storedVoice(page), 'the seed must survive the v1 → v2 migration, or this test starts in the wrong state').toBe('no');
    await startTopic(page, 'year1', 'y1-sentence');
    const sentence = await page.evaluate(() => {
      const s = window.__sna.session;
      s.stage = 2; s.index = 0; s.nextQuestion();
      return s.current.answer;
    });
    await expect(page.locator('.prompt')).toHaveText(sentence);
    await page.click('#pause');
    await page.click('#resume');
    expect(await page.evaluate(() => window.__sna.arena!.paused)).toBe(true);
    await expect(page.locator('.prompt .seq')).toBeVisible({ timeout: 5000 });
    await expect.poll(() => page.evaluate(() => window.__sna.arena!.paused)).toBe(false);
    await waitForTarget(page);
  });

  test('letter tracing passes when the glyph is covered', { tag: '@smoke' }, async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-trace');
    await expect(page.locator('#trace')).toBeVisible();
    await page.click('#tcheck');
    await expect(page.locator('.toast.bad')).toBeVisible();          // nothing traced yet
    expect(await answer(page)).toBe(true);                            // auto-trace
    await expect(page.locator('.toast.good')).toBeVisible();
    await page.waitForFunction(() => window.__sna.state().index === 1);
  });

  test('tracing feedback is spoken as well as toasted when read-aloud is on (#895)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-trace');
    await expect(page.locator('#hint')).toHaveText('Trace over the dotted letters');      // #1743: a letter card keeps its line
    await page.click('#tcheck');                                       // nothing traced yet
    await expect(page.locator('.toast.bad')).toContainText('Keep tracing');
    await expect.poll(() => page.evaluate(() => window.__spoken)).toContain('Keep tracing, cover the whole letter');
  });

  test('nothing is spoken for tracing feedback when read-aloud is off (#895)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'volt', 'Ada', { speech: false });
    await startTopic(page, 'reception', 'r-trace');
    await page.click('#tcheck');
    await expect(page.locator('.toast.bad')).toContainText('Keep tracing');
    expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  });

  // pr-test-analyzer (#895 review): the two tests above only drove the #tcheck ('check') branch of
  // speakTrace — the live mid-stroke nudge (the 'stroke' branch, wired straight off the Tracer's own
  // onProgress) went unexercised end-to-end. A real pointer stroke well clear of the glyph proves that
  // wiring, not just traceFeedback('stroke', …) as a pure function.
  test('a stroke that never touches the glyph speaks the same nudge as the toast (#895)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-trace');
    const box = (await page.locator('#trace').boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + 6);          // top-left corner: blank paper, clear of the glyph
    await page.mouse.down();
    await page.mouse.move(box.x + 20, box.y + 6);
    await page.mouse.up();
    await expect(page.locator('.toast.bad')).toContainText('Stay on the dotted lines');
    await expect.poll(() => page.evaluate(() => window.__spoken)).toContain('Stay on the dotted lines');
  });

  test('word tracing: 2 of 3 letters is not enough, every letter must be covered', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-trace');
    const word = (await state(page)).answer as string;
    expect(word.length).toBeGreaterThanOrEqual(2);
    await page.evaluate((n) => window.__sna.tracer.autoTrace([...Array(n).keys()]), word.length - 1);   // every letter but the last
    const r = await page.evaluate(() => window.__sna.tracer.result());
    expect(r.coverage).toBeGreaterThan(0.3); expect(r.pass).toBe(false);
    await page.click('#tcheck');
    await expect(page.locator('.toast.bad')).toContainText('every letter');
    // #895: the toast's em dash is spoken as a pause, on this message too — not only "Keep tracing…"'s.
    // The tracing prompt itself is also spoken on question load (play-session.ts), so this checks for the
    // feedback line among whatever else was said rather than asserting the whole __spoken array.
    await expect.poll(() => page.evaluate(() => window.__spoken!.some(l => l.endsWith('too, every letter!')))).toBe(true);
    await page.evaluate(() => window.__sna.tracer.autoTrace());                // the rest
    await expect(page.locator('.toast.good')).toBeVisible();
    await page.waitForFunction(() => window.__sna.state().index === 1);
  });

  test('Trace Numbers: a digit fits the phone, an empty check is refused, tracing it passes (#992)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-tracenum');
    await expectFitsViewport(page);
    expect((await state(page)).answer as string).toMatch(/^[0-9]$/);
    await expect(page.locator('#hint')).toHaveText('Trace over the dotted number');       // #1743: the HUD hint, not only the toast
    await page.click('#tcheck');
    await expect(page.locator('.toast.bad')).toContainText('cover the whole number');   // #1556: not "letter" on a digit card
    await page.evaluate(() => window.__sna.tracer.autoTrace());
    await expect(page.locator('.toast.good')).toBeVisible();
  });

  test('a viewport resize mid-trace rebuilds the mask instead of scoring against a stale one (#592)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-trace');
    const word = (await state(page)).answer as string;
    expect(word.length).toBeGreaterThanOrEqual(2);
    await page.evaluate((n) => window.__sna.tracer.autoTrace([...Array(n).keys()]), word.length - 1);
    let r = await page.evaluate(() => window.__sna.tracer.result());
    expect(r.pass).toBe(false); expect(r.coverage).toBeGreaterThan(0.3);
    const beforeWidth = await page.evaluate(() => window.__sna.tracer.canvas.width);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.height, height: size.width });   // simulate a rotation
    await page.waitForFunction((w) => window.__sna.tracer.canvas.width !== w, beforeWidth);
    // the mask rebuild is also what clears the stale progress — scoring it against the new box instead
    // of resetting it would silently carry a coverage figure computed for a canvas that no longer exists
    r = await page.evaluate(() => window.__sna.tracer.result());
    expect(r.coverage).toBe(0);
    expect(await page.evaluate(() => window.__sna.tracer.strokes)).toBe(0);
    expect(await answer(page)).toBe(true);          // a fresh trace against the rebuilt mask still passes
    await expect(page.locator('.toast.good')).toBeVisible();
  });

  // pr-test-analyzer (#592 review): the two prior tests both drive the tracer through autoTrace(), which never
  // touches `drawing`/`last` — so nothing exercised the actual reported trigger, a finger still down when the
  // tablet rotates. This drives it with a real held pointer instead.
  test('a real stroke held down through a rotation does not resume against the rebuilt mask (#592)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-trace');
    await expect(page.locator('#trace')).toBeVisible();
    const box = (await page.locator('#trace').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();                                                  // finger still down…
    expect(await page.evaluate(() => window.__sna.tracer.strokes)).toBe(1);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.height, height: size.width });   // …when the tablet rotates
    await page.waitForFunction(() => window.__sna.tracer.strokes === 0);      // setup() reset the in-progress stroke
    const newBox = (await page.locator('#trace').boundingBox())!;
    await page.mouse.move(newBox.x + 10, newBox.y + 10);        // the same held pointer's next move, now over the new box
    await page.mouse.up();
    // a stray move/up from the pre-rotation drag must be a no-op — not a stroke painted against the rebuilt mask
    expect(await page.evaluate(() => window.__sna.tracer.strokes)).toBe(0);
    expect(await page.evaluate(() => window.__sna.tracer.result().coverage)).toBe(0);
    expect(await answer(page)).toBe(true);                      // the rebuilt mask is still usable afterwards
    await expect(page.locator('.toast.good')).toBeVisible();
  });

  test('Esc or P pauses a live mission, Space repeats the question, and none works once the screen is left (#902)', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __said: string[] }).__said = [];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        speaking: false, pending: false, getVoices: () => [], onvoiceschanged: null, cancel: () => {},
        speak: (u: SpeechSynthesisUtterance) => { (window as unknown as { __said: string[] }).__said.push(u.text); },
      } });
    });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said.length);
    await page.evaluate(() => { (window as unknown as { __said: string[] }).__said = []; });
    await page.keyboard.press('Space');
    await expect.poll(said, 'Space says the question again').toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#resume')).toBeVisible();
    const before = await said();
    await page.keyboard.press('Space');                                            // an overlay is open: Space does nothing
    await page.keyboard.press('Escape');
    expect(await said()).toBe(before);
    await page.focus('#resume');
    await page.keyboard.press('Space');                                            // review: Space still presses a focused button
    await expect(page.locator('#resume')).toBeHidden();
    await page.keyboard.press('p');
    await expect(page.locator('#resume')).toBeVisible();
    await page.click('#quit');
    await expect(page.locator('.island-screen')).toBeVisible();
    const left = await said();
    await page.keyboard.press('Space'); await page.keyboard.press('Escape');       // the listeners went with the screen
    await expect(page.locator('#resume')).toHaveCount(0);
    expect(await said()).toBe(left);
  });

  test('back button opens Pause first, then steps back: play → island → sky map (#887, Android/browser history)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await page.goBack();                                                          // #887: first back pauses, never leaves a live mission
    await expect(page.locator('#resume')).toBeVisible();
    expect(await page.evaluate(() => window.__sna.state().ended)).toBe(false);
    await page.click('#resume');
    await expect(page.locator('#resume')).toBeHidden();
    await page.goBack();                                                          // after Resume, back pauses again — the guard was re-armed
    await expect(page.locator('#resume')).toBeVisible();
    await page.goBack();                                                          // a second back while paused leaves, raw press not Quit
    await expect(page.locator('.isl-head b')).toContainText('Year 1');
    await page.goBack();
    await expect(page.locator('.islands.big')).toBeVisible();
    await page.click('.island[data-year="reception"]');                          // forward again still works after a pop
    await expect(page.locator('.isl-head b')).toContainText('Reception');
    // in-app Quit pops the same history: one hardware back from the island then reaches the map (no dead press)
    await page.click('.tab[data-s="maths"]'); await page.click('.topic[data-id="r-count"]');
    await page.waitForFunction(() => window.__sna?.state().prompt);
    await page.click('#pause'); await page.click('#quit');
    await expect(page.locator('.island-screen')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.islands.big')).toBeVisible();
    await page.click('#rewards'); await expect(page.locator('.album')).toBeVisible();
    await page.click('#back'); await expect(page.locator('.islands.big')).toBeVisible();
    await page.goBack();                                                          // nothing stale left: back from the map goes before the app
    expect(await page.evaluate(() => history.state)).toBeNull();
  });

  // #1451 review round 1: `enter()` only compared `.screen` when deciding push-vs-replace, so re-entering the
  // SAME screen (Play again/Fix my mistakes/Next topic, none of which ever pop first) replaced the still-live
  // #887 guard entry in place — dropping its `guard` flag — and the fresh screen's own `pushBackGuard()` call
  // then saw no guard on top and pushed a brand new one, leaking one permanent dead history entry per replay.
  test('guard rail: "Play again" does not leak a history entry — #887\'s guard is carried through, not duplicated', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    const before = await page.evaluate(() => history.length);
    await winMission(page);
    await expect(page.locator('#again')).toBeVisible();
    await page.click('#again');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    expect(await page.evaluate(() => history.length), 'one replay must not grow the history stack').toBe(before);
    // and the new mission's own #887 guard still works: first back pauses it, not a stale double-pop
    await page.goBack();
    await expect(page.locator('#resume')).toBeVisible();
    expect(await page.evaluate(() => window.__sna.state().ended), 'the replayed mission, not the old one').toBe(false);
    await page.goBack();
    await expect(page.locator('.isl-head b')).toContainText('Year 1');
  });

  test('a long sentence can be built without waiting: each word arrives in order, in its batch or the next', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-sentence');
    // hardest form: 7 words + decoys, listen-and-build (the shape Sprint/Boss/Sensei serve within a minute)
    const words = await page.evaluate(() => {
      const s = window.__sna.session;
      s.questionsAsked = 14; s.stage = 5; s.index = 0; s.nextQuestion();
      return s.current.sequence as string[];
    });
    expect(words.length).toBeGreaterThanOrEqual(5);
    // nextQuestion() only updates session state; the arena's own wave spawns a frame (or a reveal-hold) later
    // (play-session.ts's onQuestion), so a bubble count alone can pass against the PREVIOUS wave's leftover
    // bubbles before the new one lands. Waiting for every target word to resolve to a distinct bubble — not
    // just enough of them — waits out that gap instead of racing it (a bug this test itself used to hit
    // intermittently in the nightly full matrix: "no bubble for ..." read stale bubbles from the wave before).
    const batchesHandle = await page.waitForFunction((ws) => {
      const bs = window.__sna.arena.bubbles, used = new Set<number>(), idxs: number[] = [];
      for (const w of ws) { const k = bs.findIndex((b: any, i: number) => b.label === w && !used.has(i)); if (k < 0) return false; used.add(k); idxs.push(k); }
      const t0 = Math.min(...bs.map((b: any) => b.launchAt));
      return idxs.map(k => Math.round(bs[k].launchAt - t0));
    }, words);
    const batches = await batchesHandle.jsonValue();
    // the exact batch layout is unit-tested (dealOrdered); here the user-facing property: no long wait between words
    for (let i = 1; i < batches.length; i++) expect(batches[i] - batches[i - 1]).toBeLessThanOrEqual(5000);
    expect(Math.max(...batches)).toBeLessThanOrEqual(9000);                       // the last word is up within one wave, phone or tablet
    // the first batch's words can be sliced back to back, in order, without waiting or losing a life
    const lives0 = (await state(page)).lives;
    // and once the air is clear, the next word's batch is pulled forward instead of making the child wait
    const rushed = await page.evaluate(() => {
      const a = window.__sna.arena, s = window.__sna.session;
      for (const b of a.bubbles) if (b.launched) b.dead = true;                   // as if the first batch had been sliced
      const next = s.current.sequence.find((w: string) => a.bubbles.some((b: any) => b.label === w && !b.launched));
      a.rush(next);
      return Math.round(a.bubbles.find((b: any) => b.label === next).launchAt - performance.now());
    });
    expect(rushed).toBeLessThan(500);                                             // the earned word comes up now, not in 3.5 s
  });

  // GUARD RAILS (#73) — see tests/unit/guardrails.test.ts for the rest. These need a browser.
  // Headless software rendering on CI is well below a device's real frame rate, so the floor is set from the
  // measured clean value with room to spare; the drift bug it guards against roughly halves it. Raise it only
  // with fresh measurements from both projects.
  const FPS_FLOOR = 30;   // clean: 60.4 on both projects; with the drift bug back: 19.9 (phone) / 4.3 (desktop).
  // Half the clean rate, still well above the bug — a shared CI runner can be slow without going red.
  test('guard rail: the play screen still renders at speed', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-onemore');
    await page.waitForFunction(() => window.__sna?.bubbles().length > 0);
    // Incident 2026-09-06: `.bg-play::after` animated `background-position` over 13 gradients under the live
    // canvas — the game ran at 0.17x real time on 1280x800 and 0.67x on a phone, so bubbles crawled and a
    // 5.6 s flight took half a minute. Nothing noticed for weeks. This rail is that alarm.
    // Measure FRAMES, not `arena.time`: the loop clamps dt to 0.1 s, so the arena clock only falls behind
    // once frames pass 100 ms — it would sit at 1.00x while the game stuttered along at 11 fps (#73 review).
    const [fps, ratio] = await page.evaluate(() => new Promise<[number, number]>(res => {
      const a = window.__sna.arena, t0 = a.time, w0 = performance.now();
      let frames = 0;
      const tick = () => { frames++; const el = performance.now() - w0;
        if (el < 2000) requestAnimationFrame(tick); else res([frames / (el / 1000), (a.time - t0) / (el / 1000)]); };
      requestAnimationFrame(tick);
    }));
    console.log(`[guard rail] fps=${fps.toFixed(1)} ratio=${ratio.toFixed(2)}`);
    expect(fps).toBeGreaterThan(FPS_FLOOR);  // clean: see the constant; with the drift bug back it halves
    expect(ratio).toBeGreaterThan(0.8);      // and the arena clock still tracks the wall clock (loop alive)
  });

  // #146: rotating the phone mid-mission used to blank the arena completely — measured at 0 painted pixels
  // in landscape while bubbles kept spawning and falling, with the picture only coming back on rotating to
  // portrait again. A wave is laid out once, for the box it was spawned in, so every bubble sat below the
  // shorter canvas; and `update`'s fall test fired at once for every bubble already on its way down, which in
  // Year 1 and Year 2 costs a life each. The child was playing blind AND being charged for it.
  // Measured in painted pixels rather than by reading the arena's own numbers, because the original report
  // was a rendering symptom and the canvas is the only thing that can answer it honestly.
  test('guard rail: rotating to landscape keeps the arena painted, and costs no lives (#146)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-bonds');          // Year 1: a missed bubble costs a life
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const painted = () => page.evaluate(() => new Promise<number>(res => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.querySelector('canvas#arena') as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      res(n);
    }))));
    const before = { painted: await painted(), lives: (await page.evaluate(() => window.__sna.state())).lives };
    expect(before.painted).toBeGreaterThan(0);             // the control: it paints in portrait

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => window.__sna.arena!.W > window.__sna.arena!.H);
    const after = { painted: await painted(), lives: (await page.evaluate(() => window.__sna.state())).lives };
    console.log(`[guard rail #146] painted portrait=${before.painted} landscape=${after.painted} lives ${before.lives} -> ${after.lives}`);
    expect(after.painted, 'the arena went blank when the phone was rotated').toBeGreaterThan(0);
    expect(after.lives, 'rotating the phone cost the child a life').toBe(before.lives);

    // …and the bubbles are in the box the child is now looking at. Asserted on the *rising* ones only: a
    // bubble already on its way out of the bottom is legitimately below the line, and scaling keeps it there.
    // Running this on desktop is what taught me that — the first version of this check called such a bubble
    // stray and went red on a viewport CI would not have run until tonight.
    // A wave can be entirely on its way down for a moment (the nightly of 2026-10-10 caught exactly that), so
    // wait for a rising bubble rather than sampling once — and take the sample inside the same poll that sees
    // one: a separate wait then evaluate let the last rising bubble turn over in between (the nightly of
    // 2026-10-11, #1724), so the sample is the poll's own return value.
    const inBox = await (await page.waitForFunction(() => {
      const a = window.__sna.arena!, bs = window.__sna.bubbles();
      const rising = bs.filter(b => b.vy < 0).length;
      return rising > 0 && {
        rising,
        risingOutside: bs.filter(b => b.vy < 0 && (b.y - b.r > a.H || b.y + b.r < 0)).length,
        offSide: bs.filter(b => b.x < 0 || b.x > a.W).length,
      };
    })).jsonValue();
    expect(inBox.rising, 'no bubble was rising, so the check below proved nothing').toBeGreaterThan(0);
    expect(inBox, 'a bubble was left outside the resized arena').toMatchObject({ risingOutside: 0, offSide: 0 });
  });

  // #2184: a KS2 card taller than a landscape phone put `topInset` below the arena floor, so `layoutWave` had a
  // negative rise to work with and gave every bubble negative gravity — y6-pie's bubbles crept upwards and never
  // came down (measured at 667×375 on y4-coords, y5-transform, y6-coords, y6-pie, y6-transform and y4-area).
  // Read off the running arena, not recomputed: the first wave's bubbles must pull down, and one of them must
  // be seen rising above the floor, turning over inside the box, and falling back towards it.
  test('guard rail: a landscape KS2 card cannot give a wave negative gravity — y6-pie at 667×375 rises and falls (#2184)', async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await seedPreview(page);
    await seedPlayer(page);
    await startTopic(page, 'year6', 'y6-pie');
    await page.waitForFunction(() => (window.__sna.arena?.bubbles.length ?? 0) > 0);
    const wave = await page.evaluate(() => {
      const a = window.__sna.arena!;
      return { H: a.H, top: a.topInset, cardBottom: document.querySelector('.qcard')!.getBoundingClientRect().bottom, g: a.bubbles.map(b => b.g) };
    });
    console.log(`[guard rail #2184] H=${wave.H} topInset=${wave.top} cardBottom=${wave.cardBottom.toFixed(1)} g=${wave.g.map(g => g.toFixed(1)).join(',')}`);
    for (const g of wave.g) expect(g, 'a bubble of the first wave was given zero or upward gravity').toBeGreaterThan(0);
    const flight = await (await page.waitForFunction(() => {
      const w = window as unknown as { __flight2184?: Record<number, { minY: number; r: number; turned: boolean; fell: boolean }> };
      const seen = w.__flight2184 ??= {}, a = window.__sna.arena!;
      for (const b of a.bubbles) {
        if (!b.launched || b.dead || b.hit) continue;
        const f = seen[b.id] ??= { minY: b.y, r: b.r, turned: false, fell: false };
        if (b.vy > 0) { if (!f.turned) f.turned = true; else if (b.y > f.minY + 1) f.fell = true; }
        f.minY = Math.min(f.minY, b.y);
      }
      const done = Object.values(seen).find(f => f.fell && f.minY + f.r < a.H);
      return done ? { ...done, H: a.H } : false;
    }, null, { polling: 'raf', timeout: 15_000 })).jsonValue();
    expect(flight.minY, 'the apex is off the top of the arena').toBeGreaterThanOrEqual(0);
    expect(flight.minY + flight.r, 'the bubble never rose clear of the floor').toBeLessThan(flight.H);
  });

  // #2184, the owner's iPhone report: the first wave rose past the card and off the top, as a wave laid out for a
  // box taller than the one it plays in would. A resize now reads the card live (`measureInset`) instead of scaling
  // the old line, and every arc still to climb — queued ones included — is held under it.
  test('guard rail: a wave laid out in a taller box stays under the card when the box shrinks mid-wave (#2184)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-bonds');
    await page.waitForFunction(() => window.__sna.bubbles().length > 0);
    await page.setViewportSize({ width: 390, height: 664 });
    const seen = await (await page.waitForFunction(() => {
      const a = window.__sna.arena!;
      if (a.H !== 664) return false;
      const climbing = a.bubbles.filter(b => !b.dead && b.vy < 0 && b.g > 0);
      return climbing.length > 0 && {
        top: a.topInset, card: document.querySelector('.qcard')!.getBoundingClientRect().bottom + 6, H: a.H,
        past: climbing.filter(b => b.y - (b.vy * b.vy) / (2 * b.g) < a.topInset + b.r - 0.5).map(b => b.label),
      };
    })).jsonValue();
    console.log(`[guard rail #2184 tall→short] topInset=${seen.top.toFixed(1)} card=${seen.card.toFixed(1)}`);
    expect(seen.top, 'the card line is read live, not scaled from the taller box').toBeCloseTo(Math.min(seen.card, seen.H / 2), 0);
    expect(seen.past, 'an arc still climbing would rise past the card').toEqual([]);
  });

  /**
   * #328: `@media (max-height: 640px)` in `src/style.css` hid `.hint` outright to buy the play card vertical
   * space, and a phone held sideways is ~390px tall — squarely in that band. For the seven measure topics
   * (`y1-length`, `y1-mass`, `y1-capacity`, `y2-length`, `y2-mass`, `y2-capacity`, `y2-temp`) the values being
   * compared live in `q.hint` and nowhere else on the card: no `visual`, nothing in the prompt. Hidden,
   * "Which is longer?" sits over two coloured bubbles with nothing on screen to decide by — #65's rule that
   * every card stays usable without read-aloud, broken by a layout rule rather than by a generator. The duel
   * screen's half of the same bug is pinned in `duel.spec.ts` (PR #295); this is the play screen's.
   *
   * **The control is `y1-shapes`, and that is the point of it.** This test first used `y1-bonds`, which
   * writes no `hint` at all — so it passed whether the mark was `hintIsData` or the `!!q.hint` the first
   * version of the fix used, and could not see that the latter gives a line back to ~40 instruction-writing
   * topics and pushes the arena down with it (PR #430 review, round 1). `y1-shapes` writes "Slice the shape"
   * and must stay hidden, so the control now fails against the wrong predicate.
   *
   * Run at a landscape phone rather than in `viewport.spec.ts`, which only the two tablet projects run.
   */
  test('guard rail: a phone in landscape keeps the values a measure question is asking about (#328)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-length');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => window.__sna.arena!.W > window.__sna.arena!.H);   // the resize is laid out, not still portrait
    const seen = await page.evaluate(() => {
      const el = document.querySelector('#hint') as HTMLElement, r = el.getBoundingClientRect();
      return {
        text: el.textContent ?? '', display: getComputedStyle(el).display, own: el.classList.contains('own'),
        height: r.height, bottom: r.bottom,
        cardBottom: (document.querySelector('.qcard') as HTMLElement).getBoundingClientRect().bottom,
      };
    });
    console.log(`[guard rail #328] landscape hint: display=${seen.display} h=${seen.height} cardBottom=${seen.cardBottom} "${seen.text}"`);
    expect(seen.own, "the writer did not mark the question's own line, so the CSS cannot let it through").toBe(true);
    expect(seen.display, 'the short-screen rule hid the only values on the card').not.toBe('none');
    expect(seen.height, 'the line is laid out, not collapsed to nothing').toBeGreaterThan(0);
    // The measure hint is `colour noun: value unit`, joined by ` · ` — the one shape no generic line has.
    expect(seen.text, 'the line on screen is not the values being compared').toMatch(/: ?\d+ ?(cm|m|g|kg|ml|°C)\b/);
    expect(seen.bottom, 'the values are on the card but off the bottom of a 390px screen').toBeLessThanOrEqual(390);

    // The control: `y1-shapes`, which WRITES a hint ("Slice the shape") that the card does not need. Same
    // year, same landscape phone. This is the case the first version of the fix got wrong.
    // Through `startTopic()`, which picks the subject tab from the registry (#27). The bare
    // `.topic[data-id=...]` click this used before passed only because `y1-bonds` is maths and maths is the
    // default tab — and the useful controls here are hint-writing topics, several of which are writing
    // (#430 review). `y1-shapes` is maths too, so this is insurance against the next swap, not a fix.
    await leavePlayScreen(page);
    await startTopic(page, 'year1', 'y1-shapes');
    // `#hint` is never empty — `hintText()` falls back to an instruction line when the question writes none —
    // so waiting for non-empty text resolves on the very first frame regardless of which branch was drawn.
    // Name the text this control needs instead: `y1-shapes`' own instruction hint, "Slice the shape".
    await page.waitForFunction(() => (document.querySelector('#hint') as HTMLElement).textContent === 'Slice the shape');
    const plain = await page.evaluate(() => {
      const el = document.querySelector('#hint') as HTMLElement;
      return {
        text: el.textContent ?? '', display: getComputedStyle(el).display,
        own: el.classList.contains('own'), height: el.getBoundingClientRect().height,
        cardBottom: (document.querySelector('.qcard') as HTMLElement).getBoundingClientRect().bottom,
      };
    });
    console.log(`[guard rail #328] landscape control: display=${plain.display} h=${plain.height} cardBottom=${plain.cardBottom} "${plain.text}"`);
    expect(plain.text, 'the wait resolves only on this exact instruction line').toBe('Slice the shape');
    expect(plain.own, "a generator's instruction hint must not be marked as data").toBe(false);
    expect(plain.display, 'the ordinary landscape card gave up a line it used to keep').toBe('none');
    expect(plain.height, 'the hidden line still took layout space').toBe(0);
    // …and the cost is measured where it actually lands (#430 review, note 4). The card's bottom edge is
    // what the wave is laid out under — `arena.topInset = els.qcard.getBoundingClientRect().bottom + 6` in
    // `play-session.ts` — so a line shown here is a line of flight taken away. Read the edge rather than
    // `topInset` itself, which is only written inside the launch rAF and reads its default until a wave goes
    // up; and rather than `arena.H`, which is the viewport's and never moves whatever the card does.
    // Hidden, the control's card ends no lower than the measure card's; with the #430 regression back it
    // ends ~16px lower, which is the whole of what that regression costs a child in landscape.
    // Strictly shorter, by at least the line's own height: `<=` would be satisfied by the two cards being
    // identical, which is exactly what the regression looks like.
    expect(seen.cardBottom - plain.cardBottom, 'the control card did not get the line of arena back')
      .toBeGreaterThanOrEqual(seen.height - 1);
  });

  /**
   * #328 / PR #430 review: a landscape card-height budget, which the play screen had none of while
   * `duel.spec.ts` has had one for the duel strip at this very viewport since #388. The media query exists
   * to keep the card off the arena on a short screen, and nothing bounded how much of the 390px the card
   * may take — so the round-1 regression (an instruction hint shown on ~40 topics) cost `y2-symmetry` 16 of
   * the 69px of flight `main` left it, a 23% cut, with every test green.
   *
   * The sample is the reviewer's own, the tallest cards they measured, and the budget is a BUDGET: it only
   * ever goes down (`.claude/rules/guardrails.md`). Do not raise it to make a build pass — a card that
   * needs more room in landscape is the bug this rail is for.
   *
   * #749: this test's length is the six topics' own `startTopic()` navigations, not a mission played to a
   * win — it never answers a single question, so there is no play to remove. Six is the sample the budget
   * above needs; a shorter sweep would just measure fewer of the tallest cards.
   */
  test('guard rail: no play card eats the landscape arena, on any of the tallest topics (#328)', async ({ page }) => {
    const CARD_BUDGET = 330;   // measured worst on this tree: y2-symmetry at 321 of 390. The regression: 337.
    await seedPlayer(page);
    await page.setViewportSize({ width: 844, height: 390 });
    const worst: { id: string; bottom: number; hint: string }[] = [];
    for (const [year, id] of [['year2', 'y2-symmetry'], ['year1', 'y1-punct'], ['year1', 'y1-spelling'], ['reception', 'r-oddeven'], ['year1', 'y1-position'], ['year1', 'y1-length']] as const) {
      await startTopic(page, year, id);
      await page.waitForFunction(() => window.__sna.arena!.W > window.__sna.arena!.H);
      const m = await page.evaluate(() => ({
        bottom: (document.querySelector('.qcard') as HTMLElement).getBoundingClientRect().bottom,
        hint: (document.querySelector('#hint') as HTMLElement).textContent ?? '',
      }));
      worst.push({ id, ...m });
      await leavePlayScreen(page);
      await page.evaluate(() => history.back());
      await expect(page.locator('.home')).toBeVisible();
    }
    console.log(`[guard rail #328 budget] ${worst.map(w => `${w.id}=${w.bottom}`).join(' ')}`);
    for (const w of worst)
      expect(w.bottom, `${w.id}: the card reaches ${w.bottom}px of a 390px screen, leaving ${390 - w.bottom}px of arena — hint "${w.hint}"`)
        .toBeLessThanOrEqual(CARD_BUDGET);
  });

  test('guard rail: leaving the play screen stops it', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-onemore');
    await page.waitForFunction(() => window.__sna?.bubbles().length > 0);
    // Incident 2026-09-06 (#73 review): only the Quit/Islands/Play-again buttons tore the screen down, so
    // the back button left the old Arena's rAF loop running on a detached canvas — with its window listeners
    // attached and `window.__sna` pointing at the dead session. Every play → back → play stacked another one.
    // Sample only once the route change has finished: the arena legitimately ticks a frame or two between
    // `history.back()` and `popstate` running, so measuring across the pop would flake at ~0.02 s
    // (ugurozsahin/sky-academy-private-archive#74 review).
    //
    // #887 makes the first back press pause the live screen rather than leave it, and `Arena.time` stops
    // advancing the instant it pauses — whether or not the second press ever tears anything down — so the
    // `advanced` check alone can no longer prove teardown on its own. Spying on `destroy()` closes that gap.
    await page.evaluate(() => {
      const arena = window.__sna.arena!; (window as any).__deadArena = arena; (window as any).__destroyed = false;
      const orig = arena.destroy.bind(arena); arena.destroy = () => { (window as any).__destroyed = true; orig(); };
      history.back();                                            // #887: first back pauses the live mission
    });
    await expect(page.locator('#resume')).toBeVisible();
    await page.evaluate(() => history.back());                   // second back actually leaves, tearing the screen down
    await expect(page.locator('.island-screen')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__destroyed), 'destroy() was really called, not just the loop paused').toBe(true);
    const leaked = await page.evaluate(() => new Promise<any>(res => {
      const dead = (window as any).__deadArena, t0 = dead.time;
      setTimeout(() => res({ advanced: +(dead.time - t0).toFixed(2), sna: typeof window.__sna }), 500);
    }));
    expect(leaked).toEqual({ advanced: 0, sna: 'undefined' });   // no ticking loop, and the dead hooks are gone
  });

  // #30: `.qcard` blurred the live arena through itself (`backdrop-filter: blur(8px)`). A backdrop filter over
  // a moving canvas is re-filtered every frame and the compositor can cache none of it — this branch measured
  // 43.0 → 46.7 fps on mobile under 6× CPU throttling, the earlier run on #30 got 49.0 → 54.8 on another
  // machine. So the card drops the filter in play AND takes an opaque-ish background, and the rail pins both:
  // the blur was hiding real ink. `topInset` bounds bubble apex only, so `floatText` (the score float on every
  // correct answer) finishes ~20 px inside the card, and through a 22 %-transparent panel with no blur it
  // reads as a sharp `+10` over the question text. Drop the opacity and the bleed-through comes back with
  // nothing failing, which is exactly what a rail is for.
  // Here rather than in `guardrails.test.ts` because Vitest cannot read CSS text (Vite's css plugin returns ''
  // for `?raw` outside the browser), so a unit rail for it would pass vacuously; computed style in a real
  // browser is the only honest way to ask. The filter half checks *overlap with the canvas*, not the one
  // selector, so re-adding the blur under any new name — or on a new layer over the arena — still goes red.
  // Sampled mid-play on purpose: the pause/results `.overlay` keeps its blur and is measured at zero size
  // while hidden. That is not a hole — the arena stops rendering behind it (#31), so nothing re-filters.
  test('guard rail: nothing blurs its backdrop over the live arena (#30)', async ({ page }) => {
    await pickAvatar(page);
    await startTopic(page, 'reception', 'r-onemore');
    await page.waitForFunction(() => window.__sna?.bubbles().length > 0);
    const found = await page.evaluate(() => {
      const canvas = document.querySelector('#arena');
      if (!canvas) return { canvas: false, card: false, blurred: ['#arena is missing'] };
      const a = canvas.getBoundingClientRect();
      const over = (r: DOMRect) => r.width > 0 && r.height > 0
        && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top;
      // Any filter function, not just blur: `saturate()` over the canvas costs the same re-filter per frame.
      const FILTERS = /blur|saturate|brightness|contrast|invert|grayscale|sepia|hue-rotate|drop-shadow|opacity/;
      const blurred: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('*')) {
        const s = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
        const bf = [s.backdropFilter, s.webkitBackdropFilter].filter(v => v && v !== 'none').join(' ');
        if (FILTERS.test(bf) && over(el.getBoundingClientRect()))
          blurred.push(`${el.id || el.className || el.tagName}: ${bf}`);
      }
      // The panel's own alpha is the other half: with no blur it is all that hides the score float.
      const card = document.querySelector('.play .qcard');
      const bg = card ? getComputedStyle(card).backgroundColor : '';
      const alpha = /rgba?\([^)]*?,\s*([\d.]+)\s*\)/.exec(bg);
      return { canvas: true, card: !!card, cardAlpha: alpha ? +alpha[1] : (bg ? 1 : 0), blurred };
    });
    expect(found.canvas, 'the arena canvas must be on screen, or this rail proves nothing').toBe(true);
    expect(found.card, 'the question card must be on screen, or this rail proves nothing').toBe(true);
    expect(found.blurred).toEqual([]);        // no backdrop filter over the arena — see #30 for the measurement
    // Not a budget: the floor is what keeps `floatText` from reading through the card now the blur is gone.
    expect(found.cardAlpha, 'the play question card must stay opaque-ish (#30): with no blur, its alpha is the '
      + 'only thing hiding the score float that finishes inside it').toBeGreaterThanOrEqual(0.9);
  });

  // #899: the game already honours prefers-reduced-motion for confetti, hero art and the timer (#154), but
  // the wrong-answer card shake and the locked-avatar shake were added later and never joined that rule
  // (`src/styles/overlays.css`'s reduced-motion selector list). Reduced Motion is one of Apple's Accessibility
  // Nutrition Labels, so this is not cosmetic. The colour change (`.qcard.bad`'s red border) is deliberately
  // kept — only the shake stops — so the check pins `animationName` rather than the whole computed style.
  test('guard rail: a wrong answer stops shaking the question card under reduced motion, but stays red (#899)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    const bad = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('.qcard.bad')!);
      return { animation: s.animationName, border: s.borderColor };
    });
    expect(bad.animation).toBe('none');
    expect(bad.border).toBe('rgb(255, 95, 109)');   // the --bad border colour is unaffected — only the shake stops
  });

  test('guard rail: a wrong answer still shakes the question card without reduced motion (#899)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-tables');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    const animation = await page.evaluate(() => getComputedStyle(document.querySelector('.qcard.bad')!).animationName);
    expect(animation).toBe('qshake');
  });

  test('guard rail: tapping a locked avatar does not shake it under reduced motion (#899)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?reset=1');
    const card = page.locator('.avatar-card[data-id="master"]');
    await expect(card).toHaveClass(/locked/);
    await card.click();
    const animation = await page.evaluate(() => getComputedStyle(document.querySelector('.avatar-card.shake')!).animationName);
    expect(animation).toBe('none');
  });

  test('guard rail: tapping a locked avatar still shakes it without reduced motion (#899)', async ({ page }) => {
    await page.goto('/?reset=1');
    const card = page.locator('.avatar-card[data-id="master"]');
    await expect(card).toHaveClass(/locked/);
    await card.click();
    const animation = await page.evaluate(() => getComputedStyle(document.querySelector('.avatar-card.shake')!).animationName);
    expect(animation).toBe('shake');
  });

  // #1346: #899's rule beat `.qcard.bad` only because the override and the state class have the same
  // specificity and the override comes later. `.timer.hurry` and `.villain.hit img` were never in the list, so
  // the plain `.timer` / `.villain img` entries lost to them. Each state class is added and read in one
  // synchronous `evaluate`, so the HUD's own once-a-second `hurry` toggle cannot race the check.
  const animationsWith = (page: Page, checks: [string, string][]) => page.evaluate(cs => cs.map(([sel, cls]) => {
    const el = document.querySelector(sel)!;
    el.classList.add(cls);
    return getComputedStyle(el).animationName;
  }), checks);

  for (const [reduced, want] of [[true, ['none', 'none']], [false, ['hurry', 'qpulse']]] as const) {
    test(`guard rail: the Sprint timer's hurry pulse and the card's correct pulse ${reduced ? 'stop under' : 'still run without'} reduced motion (#1346)`, async ({ page }) => {
      if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedPlayer(page);
      await page.click('.island[data-year="year1"]');
      await page.click('#sprint');
      await page.click('.topic[data-mixed]');
      await expect(page.locator('#timer')).toBeVisible();
      expect(await animationsWith(page, [['#timer', 'hurry'], ['.qcard', 'pulse']])).toEqual(want);
    });

    test(`guard rail: Hammer Man's hit and heal flashes ${reduced ? 'stop under' : 'still run without'} reduced motion (#1346)`, async ({ page }) => {
      if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedPlayer(page);
      await page.click('.island[data-year="year2"]');
      await page.click('#boss');
      await page.click('.topic[data-mixed]');   // #1071: Boss Battle opens the chooser on an island with table drills
      await expect(page.locator('.villain.boss img')).toBeVisible();
      const got = await page.evaluate(() => ['hit', 'heal'].map((k) => {
        const v = document.querySelector('#villain')!;
        v.classList.remove('hit', 'heal'); v.classList.add(k);
        return getComputedStyle(v.querySelector('img')!).animationName;
      }));
      expect(got).toEqual(reduced ? ['none', 'none'] : ['vhit', 'vheal']);
    });
  }

  // #1439: `.islands.big .isl-art` (0,3,0) sets `animation-name` and beat the reduced-motion list's plain
  // `.isl-art` (0,1,0) for that one longhand — masked only because it never sets the duration. Both the base
  // rule (hoverBig, a phone) and its `min-width: 720px` twin (hover) are read, with and without the setting.
  for (const [reduced, width, want] of [[true, 390, 'none'], [true, 800, 'none'], [false, 390, 'hoverBig'], [false, 800, 'hover']] as const) {
    test(`guard rail: the sky map's island art ${reduced ? 'stops under' : 'still floats without'} reduced motion at ${width}px (#1439)`, async ({ page }) => {
      if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 800 });
      await seedPlayer(page);
      await expect(page.locator('.islands.big .isl-art').first()).toBeAttached();
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('.islands.big .isl-art')!).animationName)).toBe(want);
    });
  }

  // #1983: the tutorial's hand and bubble loop forever (`infinite`), so they are the loops reduced motion most
  // needs to stop. Both share `.tut-*` at the list's own (0,1,0) specificity; nothing overrides them.
  for (const [reduced, want] of [[true, ['none', 'none']], [false, ['tutHand', 'tutPop']]] as const) {
    test(`guard rail: the tutorial's hand and bubble ${reduced ? 'stop under' : 'still loop without'} reduced motion (#1983)`, async ({ page }) => {
      if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedPlayer(page);                                       // a fresh save: tutorialSeen is false, so the overlay is rendered
      await startTopic(page, 'year1', 'y1-add');
      await expect(page.locator('.tut-hand')).toBeAttached();       // attached, not visible: the overlay may be hidden, its computed animation still reads
      expect(await page.evaluate(() => ['.tut-hand', '.tut-bubble'].map(s => getComputedStyle(document.querySelector(s)!).animationName))).toEqual(want);
    });
  }

  // #32: the suite runs at 8× (the beforeEach above), which compresses the outcome holds. This one test forces
  // speed 1 and asserts the holds are the curriculum values the owner asked for (correct 1000, wrong 1800,
  // miss 1500). Without it the fast suite verifies nothing about the holds, and the day someone changes a
  // constant nobody would notice (the reason the issue asks for a normal-speed test).
  test('guard rail: outcome holds are the curriculum values at speed 1 (#32)', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });   // overrides the suite's 8× for this test only
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-onemore');
    expect(await page.evaluate(() => window.__sna.timing()))
      .toEqual({ speed: 1, hold: { correct: 1000, wrong: 1800, miss: 1500 } });
  });

  // #32: prove the multiplier speeds the GAME, not the clock a rail reads. At 8× the holds compress
  // (timing().speed === 8), but the arena clock must still track the wall clock (ratio ~1) and the loop must
  // still render real frames. A multiplier that scaled `dt`/`Arena.time` instead would push the ratio towards
  // 8 and pass the "renders at speed" rail on nonsense — the trap the acceptance criteria name explicitly.
  // #748 raised this pin from 4 to 8: a stale value here would silently stop testing the live default.
  test('guard rail: 8× speeds the game, not the clock the rails read (#32)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-onemore');
    await page.waitForFunction(() => (window.__sna?.bubbles().length ?? 0) > 0);
    expect(await page.evaluate(() => window.__sna.timing().speed)).toBe(8);
    const [fps, ratio] = await page.evaluate(() => new Promise<[number, number]>(res => {
      const a = window.__sna.arena!, t0 = a.time, w0 = performance.now();
      let frames = 0;
      const tick = () => { frames++; const el = performance.now() - w0;
        if (el < 2000) requestAnimationFrame(tick); else res([frames / (el / 1000), (a.time - t0) / (el / 1000)]); };
      requestAnimationFrame(tick);
    }));
    console.log(`[guard rail] fast=8 fps=${fps.toFixed(1)} ratio=${ratio.toFixed(2)}`);
    expect(fps).toBeGreaterThan(FPS_FLOOR);   // the loop still renders real frames
    expect(ratio).toBeGreaterThan(0.8);       // the arena clock still tracks wall time...
    expect(ratio).toBeLessThan(1.5);          // ...and is NOT sped up 8× — the clock the rails read is untouched
  });

  // #138: a wave's spawn is deferred twice — behind the first-play tutorial hold, then behind a rAF — and the
  // session can move on in either gap. The superseded spawn used to run anyway, and spawnWave() empties the
  // bubble array before it fills it, so the PREVIOUS question's bubbles replaced the live wave: the child is
  // asked one thing and handed the answers to another. It hid while the hold was 1800 ms of real time, longer
  // than anything that raced with it, and surfaced as an intermittent `no bubble for "<word>"` on desktop the
  // moment that hold started scaling with the game speed (450 ms at 4×).
  // Pinned to speed 1 on purpose: the 1800 ms hold makes this a wide, deterministic window instead of the
  // race that caught it, and the rail asserts the wave is still held before it does anything, so it cannot
  // pass by arriving late and testing nothing.
  test('guard rail: a superseded wave never replaces the live one (#138)', async ({ page }) => {
    await page.addInitScript(() => { window.__SNA_FAST = 1; });   // overrides the suite's 8× for this test only
    await seedPlayer(page);                                       // a fresh save: tutorialSeen is false, so the first wave IS held
    await startTopic(page, 'year1', 'y1-add');
    await expect(page.locator('#tutorial')).toBeVisible();
    // move the session on while the first wave is still behind the hold, and note what the live question wants
    const want = await page.evaluate(() => {
      const s = window.__sna.session;
      if (window.__sna.arena!.bubbles.length) return null;         // the hold already fired: this rail would prove nothing
      s.nextQuestion();
      return { answer: s.current!.answer, options: [...s.current!.options] };
    });
    expect(want, 'the first wave must still be held back, or this rail is vacuous').not.toBeNull();
    await page.waitForFunction(() => window.__sna.arena!.bubbles.length > 0);
    await page.waitForTimeout(2200);                               // outlast the superseded spawn's 1800 ms hold
    const labels = await page.evaluate(() => window.__sna.arena!.bubbles.map(b => b.label).sort());
    expect(labels, 'the wave on screen belongs to the question on screen').toEqual([...want!.options].sort());
    expect(labels).toContain(want!.answer);
  });

  test('guard rail: no control inherits a full-screen rule, and the mode cards match', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    // Incident 2026-09-06: the Memory Match *screen* rule was written on the bare `.memory` class, which the
    // island's mode button also carries — that card rendered 844 px tall against 86 px for the others (#63).
    const heights = await page.evaluate(() => [...document.querySelectorAll('.mode-btn')].map(el => Math.round(el.getBoundingClientRect().height)));
    expect(heights.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(8);
    const giant = await page.evaluate(() => [...document.querySelectorAll('button, .btn')]
      .filter(el => el.getBoundingClientRect().height > window.innerHeight * 0.5)
      .map(el => (el as HTMLElement).id || el.className));
    expect(giant).toEqual([]);               // a button is never half the screen tall
  });

  test('guard rail: island art and grid come from year data, not a per-index CSS class (#27)', async ({ page }) => {
    // Incident #27: island art/tint were keyed by `.i0/.i1/.i2` and the grid was a hard `repeat(3, 1fr)`,
    // so a fourth year (Y3–Y6) drew no art and overflowed the row. Art now comes from YearInfo, inline.
    await seedPlayer(page);
    const arts = await page.$$eval('.islands .island .isl-art', els => els.map(el => getComputedStyle(el).backgroundImage));
    expect(arts.length).toBeGreaterThanOrEqual(3);
    for (const bg of arts) expect(bg).toContain('url(');     // each island draws its own art from data
    expect(new Set(arts).size).toBe(arts.length);            // and the art is distinct per year
    const style = await page.$eval('.islands', el => el.getAttribute('style') || '');
    expect(style).toContain('--cols:');                      // grid tracks YEARS.length, so a new year needs no CSS
  });

  // #1032: the map-visibility gate. A year below the topic-count threshold stays hidden until the `sna:years`
  // device key says `all`. Year 3 crossed the threshold (#1495), so today every year is shown either way; the
  // expectations are read from the registry, so the key's two branches differ by exactly the hidden years
  // (none today) and this keeps guarding the key as the next KS2 year is added.
  test('guard rail: the map reads the sna:years preview key (#1032)', async ({ page }) => {
    await seedPlayer(page);
    const noKey = await page.$$eval('.islands .island', els => els.map(el => (el as HTMLElement).dataset.year));
    expect(noKey).toEqual(shownYears().map(y => y.id));      // no key: the gated list, nothing more

    await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
    await page.reload();
    await expect(page.locator('.home')).toBeVisible();
    const withKey = await page.$$eval('.islands .island', els => els.map(el => (el as HTMLElement).dataset.year));
    expect(withKey).toEqual(YEARS.map(y => y.id));           // key set: every registry row, hidden or not
  });

  /**
   * #1048: with seven islands, the pre-#1048 map put 952px of island cards on a phone before the Daily Dojo
   * card (7 × 124px cards + 6 × 14px gaps), and seven ~95px desktop columns at 720px. `mapLayout`/`islandsHTML`
   * (`src/ui/map-layout.ts`) give a compact size from 4 islands and cap desktop at 4 columns; these inject
   * 4–7 real years (via the same pure functions `mapScreen` calls, the `renderVisual`-in-Node pattern
   * `duel.spec.ts` already uses) onto the live map rather than waiting for #1050+ to add a fourth `YearId`.
   */
  test.describe('the Sky Map holds four to seven islands (#1048)', () => {
    const fixtureYears = (n: number): YearInfo[] => Array.from({ length: n }, (_, i) => ({
      ...YEARS[i % YEARS.length], id: `fixture-${i}` as YearInfo['id'], short: `F${i}`, title: `Fixture Isle ${i + 1}`,
    }));

    const injectIslands = async (page: Page, n: number) => {
      const years = fixtureYears(n);
      const layout = mapLayout(n);
      const html = islandsHTML(years, () => ({ s: 1, m: 3 }), undefined, layout.compact);
      const style = `--cols:${layout.cols}${layout.compact ? COMPACT_VARS : ''}`;
      await page.evaluate(({ html, style }) => {
        const el = document.querySelector('.islands')!;
        el.setAttribute('style', style);
        el.innerHTML = html;
      }, { html, style });
    };

    for (const n of [4, 5, 6, 7]) {
      test(`${n} islands at 390×664: every island is ≥44px tall, no sideways scroll, Daily Dojo within two screen heights`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 664 });
        await seedPlayer(page);
        await injectIslands(page, n);
        await expectFitsViewport(page, `sky map with ${n} islands at 390x664`);
        const heights = await page.$$eval('.islands .island', els => els.map(el => el.getBoundingClientRect().height));
        expect(heights.length, `${n} islands`).toBe(n);
        for (const h of heights) expect(h, `${n} islands: an island under the 44px touch floor`).toBeGreaterThanOrEqual(44);
        const dojoTop = await page.$eval('#dojo', el => el.getBoundingClientRect().top + window.scrollY);
        expect(dojoTop, `${n} islands: Daily Dojo starts past two screen heights`).toBeLessThanOrEqual(2 * 664);
        const labelSizes = await page.$$eval('.islands .island b, .islands .island small',
          els => els.map(el => parseFloat(getComputedStyle(el).fontSize)));
        for (const sz of labelSizes) expect(sz, `${n} islands: a map label under 13px`).toBeGreaterThanOrEqual(13);
      });
    }

    test('7 islands at ≥720px: never more than 4 columns, each at least 150px wide, no sideways scroll', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await seedPlayer(page);
      await injectIslands(page, 7);
      const style = await page.$eval('.islands', el => el.getAttribute('style') || '');
      expect(style).toContain('--cols:4');
      const widths = await page.$$eval('.islands .island', els => els.map(el => el.getBoundingClientRect().width));
      expect(widths.length).toBe(7);
      for (const w of widths) expect(w, 'a desktop island under 150px wide').toBeGreaterThanOrEqual(150);
      await expectFitsViewport(page, 'sky map with 7 islands at 1280x800');
    });

    test('today\'s islands: the map\'s container style is this module\'s own output', async ({ page }) => {
      await seedPlayer(page);
      const n = shownYears().length;
      const layout = mapLayout(n);
      const style = await page.$eval('.islands', el => el.getAttribute('style') || '');
      expect(style).toBe(`--cols:${layout.cols}${layout.compact ? COMPACT_VARS : ''}`);
    });
  });

  test('endless Sky Storm ramps up and ends when lives run out', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await page.click('#endless');
    await expect(page.locator('.villain img')).toBeVisible();
    for (let i = 0; i < 4; i++) await solveCurrent(page);
    expect((await state(page)).score).toBeGreaterThan(30);
    // slice wrong until the lives are gone (a wave missed under a slow renderer may already have cost one)
    for (let i = 0; i < 4; i++) {
      await waitForWrongOrEnd(page);
      if ((await state(page)).ended) break;
      const before = await page.evaluate(() => window.__sna.session.questionsAsked as number);
      expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
      await page.waitForFunction((n) => window.__sna.session.questionsAsked > n || window.__sna.state().ended, before);
    }
    await expect(page.locator('.results h2')).toHaveText('Storm over!');
    await page.click('#home');
    await expect(page.locator('#endless small')).toContainText('best');
  });

  test('Sky Storm, Ninja Sprint and Boss Battle only draw from the island\'s open Maths/Writing tab (#908)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await page.click('.tab[data-s="writing"]');
    await page.click('#endless');
    for (let i = 0; i < 5; i++) {
      const topic = (await state(page)).topic;
      expect(TOPICS.find(t => t.id === topic)?.subject).toBe('writing');
      await solveCurrent(page);
    }
    await page.click('#pause'); await page.click('#quit');
    await expect(page.locator('.island-screen')).toBeVisible();
    await page.click('.tab[data-s="maths"]');
    await page.click('#boss');
    await page.click('.topic[data-mixed]');   // #1071: Boss Battle opens the chooser on an island with table drills
    for (let i = 0; i < 5; i++) {
      const topic = (await state(page)).topic;
      expect(TOPICS.find(t => t.id === topic)?.subject).toBe('maths');
      await solveCurrent(page);
    }
    await page.click('#pause'); await page.click('#quit');
    await expect(page.locator('.island-screen')).toBeVisible();
    await page.click('.tab[data-s="writing"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    for (let i = 0; i < 5; i++) {
      const topic = (await state(page)).topic;
      expect(TOPICS.find(t => t.id === topic)?.subject).toBe('writing');
      await solveCurrent(page);
    }
  });

  test('Train with Sensei: a staged mission over the weakest topics, each question named by topic', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#train small')).toContainText('sessions 0');
    await page.click('#train');
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('#stage .sname')).toHaveText('Apprentice');            // mission rules: stages and lives
    await expect(page.locator('#stage .segs i')).toHaveCount(6); await expect(page.locator('#stage .q')).toHaveText('1/6');   // progress bar (#55)
    await expect(page.locator('#stage .segs i.cur')).toHaveCount(1);
    await expect(page.locator('#lives span')).toHaveCount(3);
    await page.waitForFunction(() => window.__sna?.state().prompt);
    const first = await page.evaluate(() => window.__sna.session.currentTopic.title as string);
    await expect(page.locator('.ttl')).toHaveText(new RegExp(first));
    await solveCurrent(page);
    await expect(page.locator('#stage .segs i.good')).toHaveCount(1);              // the answered question turned green
    await expect.poll(() => page.evaluate(() => window.__sna.state().score)).toBeGreaterThan(0);
    const pool = await page.evaluate(() => window.__sna.session.o.pool.map((t: any) => t.id));
    expect(pool).toHaveLength(3);
    expect(pool).toContain(await page.evaluate(() => window.__sna.session.currentTopic.id));
  });

  test('Ninja Sprint: timed run with no lives ends on the clock and saves a best score', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#sprint small')).toContainText('best 0');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('#timer')).toContainText(/⏱ (60|59|58)/);
    await expect(page.locator('#lives')).toHaveCount(0);
    await expect(page.locator('#stage')).toHaveText('Q1');
    await solveCurrent(page);
    await expect(page.locator('#score')).toHaveText('10');
    await waitForWrongOrEnd(page);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await expect(page.locator('.toast.bad')).toContainText('Not quite');
    expect((await state(page)).lives).toBe(3);                              // a slip costs time, never a life
    await page.click('#pause');
    const frozen = (await state(page)).timeLeft;
    await page.waitForTimeout(400);
    expect((await state(page)).timeLeft).toBe(frozen);                      // the clock stops while paused
    await page.click('#resume');
    await page.waitForFunction((t) => window.__sna.state().timeLeft < t, frozen);
    await page.evaluate(() => window.__sna.session.tick(60_000));            // fast-forward to the whistle
    await expect(page.locator('#timer')).toHaveText('⏱ 0');
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText("Time's up!");
    await expect(results.locator('.best-pill')).toBeVisible();
    await expect(results.locator('.coin-gain')).toContainText('+6');         // 1 correct + 1 star × 5
    await page.click('#home');
    await expect(page.locator('#sprint small')).toContainText('best 10');
  });

  // #925: the Daily Sprint's one-line result is copyable only behind the grown-ups gate, and never carries the child's name.
  test('Daily Sprint result line: absent before a Daily Sprint, then on the grown-ups dashboard with Copy and no name (#925)', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as any).__copied.push(t); } }, configurable: true }); });
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await expect(page.locator('#daily-copy')).toHaveCount(0);
    await page.click('#back');
    await page.click('.island[data-year="year1"]');
    await page.click('#daily');
    await expect(page.locator('.play')).toBeVisible();
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    await expect(page.locator('.results')).not.toContainText(/copy|share|send/i);   // no child-facing share or copy
    await page.click('#home');
    await page.click('#back');
    await openGrownUps(page);
    const line = await page.locator('#daily-text').inputValue();
    expect(line).toMatch(/^Sharpwise · Daily Sprint · Year 1 · \d{4}-\d{2}-\d{2} · 0 correct$/);
    expect(line).not.toContain('Ada');
    await page.click('#daily-copy');
    await expect(page.locator('#daily-msg')).toContainText('Copied');
    expect(await page.evaluate(() => (window as any).__copied)).toEqual([line]);
  });

  test('Ninja Sprint topic chooser (#910): 🎲 Mixed first, then the open subject\'s topics', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    const cards = page.locator('#island-overlay .topics .topic');
    await expect(cards.first()).toHaveAttribute('data-mixed', '');
    await expect(cards.first()).toContainText('Mixed');
    const ids = await cards.evaluateAll(els => els.map(el => (el as HTMLElement).dataset.id).filter(Boolean));
    expect(ids.length).toBeGreaterThan(0);   // the assertions below are vacuous on an empty list
    expect(ids.every(id => TOPICS.find(t => t.id === id)?.subject === 'maths')).toBe(true);
    expect(ids.some(id => TOPICS.find(t => t.id === id)?.input === 'tracing')).toBe(false);   // non-tracing only
  });

  test('Ninja Sprint: "You beat your best!" is toasted once, on the answer that passes the topic best (#914)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y2-tables-5': { stars: 0, best: 0, plays: 1, sprint: 2 } } });
    await page.click('.island[data-year="year2"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y2-tables-5"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y2-tables-5"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    const toast = page.locator('#toast');
    await solveCurrent(page); await solveCurrent(page);
    await expect(toast).not.toContainText('You beat your best!');
    await solveCurrent(page);
    await expect(toast).toContainText('You beat your best!');
    await solveCurrent(page);
    await expect(toast).not.toContainText('You beat your best!');
  });

  test('Ninja Sprint: a sibling\'s best shows on the chooser and the results praise the holder (#1293)', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('sna:profiles')) return;
      localStorage.setItem('sna:v1', JSON.stringify({ v: 6, name: 'Ada', avatar: 'volt', onboarded: true }));
      localStorage.setItem('sna:v1:p2', JSON.stringify({ v: 6, name: 'Bo', avatar: 'blaze', onboarded: true, progress: { 'y2-tables': { stars: 0, best: 0, plays: 0, sprint: 3 } } }));
      localStorage.setItem('sna:profiles', JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2'] }));
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await page.click('.island[data-year="year2"]');
    await page.click('#sprint');
    const tile = page.locator('#island-overlay .topic[data-id="y2-tables"]');
    await expect(tile.locator('.pill')).toHaveText('🏁 3');
    await expect(tile.locator('.pill')).toHaveAttribute('aria-label', "Race Bo's best: 3");
    await tile.click();
    await expect(page.locator('.play')).toBeVisible();
    for (let i = 0; i < 4; i++) await solveCurrent(page);
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toContainText('You set the family best on');
    await expect(page.locator('.results')).not.toContainText(/lost|lose|loser|behind/i);
  });

  test('Challenge a friend: a topic Sprint\'s code is behind the grown-ups gate and replays the same questions (#1294)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y2-tables"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y2-tables"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    const asked: string[] = [];
    for (let i = 0; i < 3; i++) { asked.push((await state(page)).prompt); await solveCurrent(page); }
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    await expect(page.locator('.results')).not.toContainText(/challenge a friend|\bcode\b/i);   // nothing child-facing (the Dojo's own "challenge done" line is not this feature)
    await page.click('#home');
    await page.click('#back');
    await openGrownUps(page);
    const code = (await page.locator('#challenge-code').inputValue()).trim();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    await page.fill('#challenge-in', 'nope');
    await page.click('#challenge-play');
    await expect(page.locator('#challenge-msg')).toContainText("doesn't look right");
    await page.fill('#challenge-in', code.toLowerCase());
    await page.click('#challenge-play');
    await expect(page.locator('.play')).toBeVisible();
    for (const prompt of asked) { expect((await state(page)).prompt).toBe(prompt); await solveCurrent(page); }
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toContainText('to beat');
  });

  test('Ninja Sprint: the 5× table drill asks only the five times table (#916)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y2-tables-5"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y2-tables-5"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 5; i++) {
      const s = await state(page);
      expect(s.topic).toBe('y2-tables-5');
      expect(s.prompt).toContain('5');
      await solveCurrent(page);
    }
  });

  test('Ninja Sprint: the 8× table drill asks only the eight times table (#1125)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year3"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y3-tables-8"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y3-tables-8"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 5; i++) {
      const s = await state(page);
      expect(s.topic).toBe('y3-tables-8');
      expect(s.prompt).toContain('8');
      await solveCurrent(page);
    }
  });

  test('Ninja Sprint: the 7× table drill asks only the seven times table (#1126)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year4"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y4-tables-7"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y4-tables-7"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 5; i++) {
      const s = await state(page);
      expect(s.topic).toBe('y4-tables-7');
      expect(s.prompt).toContain('7');
      await solveCurrent(page);
    }
  });

  test('Ninja Sprint: the Bonds to 10 drill asks only totals of 10 (#917)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds-10"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-bonds-10"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 5; i++) {
      const s = await state(page);
      expect(s.topic).toBe('y1-bonds-10');
      expect(s.prompt).toMatch(/= 10$/);
      await solveCurrent(page);
    }
  });

  test('Ninja Sprint: a one-topic run never changes the year\'s mixed-pool best (#910)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('#sprint small')).toContainText('best 0');
    await expect(page.locator('#endless small')).toContainText('best 0');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-bonds"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 5; i++) {
      expect((await state(page)).topic).toBe('y1-bonds');
      await solveCurrent(page);
    }
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    await page.click('#home');
    await expect(page.locator('#sprint small')).toContainText('best 0');    // never written for a one-topic run
    // A real regression, not a hypothetical: `commitResult()`'s mode chain fell through to the catch-all
    // `else recordEndless(...)` for `sprint && o.topic` until this line existed to catch it.
    await expect(page.locator('#endless small')).toContainText('best 0');
  });

  test('Grammar mix: a pooled Sprint draws from the grammar list and never writes the year best (#1234)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    const read = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('sna:v1')!).sprint ?? {}));
    const before = await read();
    await page.click('.island[data-year="year6"]');
    await page.click('#grammar');
    await expect(page.locator('.play')).toBeVisible();
    for (let i = 0; i < 5; i++) {
      expect(GRAMMAR, `question ${i}`).toContain((await state(page)).topic);
      await solveCurrent(page);
    }
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    expect(await read(), 'the save\'s sprint map is unchanged').toBe(before);
  });

  test('Arithmetic Sprint: draws only from the calculation list and writes no record (#1235)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    const read = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sna:v1')!); return JSON.stringify([s.sprint ?? {}, s.endless ?? {}, s.boss ?? {}]); });
    const before = await read();
    await page.click('.island[data-year="year5"]');
    await page.click('#arith');
    await expect(page.locator('.play')).toBeVisible();
    await expect(page.locator('.play .ttl')).toHaveText('Arithmetic Sprint');
    for (let i = 0; i < 5; i++) {
      expect(ARITHMETIC.year5, `question ${i}`).toContain((await state(page)).topic);
      await solveCurrent(page);
    }
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    expect(await read(), 'sprint, endless and boss maps are unchanged').toBe(before);
  });

  test('Ninja Sprint: a one-topic run stores that topic\'s own best and leaves the year\'s untouched (#911)', async ({ page }) => {
    await seedPlayer(page);
    const read = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sna:v1')!); return { year: JSON.stringify(s.sprint ?? {}), topic: s.progress?.['y1-bonds'] }; });
    const before = await read();
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-bonds"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 3; i++) await solveCurrent(page);
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    const after = await read();
    expect(after.year, 'sprint[year] is byte-identical').toBe(before.year);
    expect(after.topic.sprint, 'the correct-answer count (3 solves), not the points score').toBe(3);
    expect(after.topic.plays ?? 0, 'a Sprint is not a mission play').toBe(before.topic?.plays ?? 0);
  });

  test('Ninja Sprint: a topic Sprint earns a trophy, shown on the results, the chooser and the island header (#912)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('.isl-head small')).toContainText(/🏆 0\/\d+/);
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds"]')).not.toContainText('🥉');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds"]')).toBeVisible({ timeout: 15000 });
    await page.click('#island-overlay .topic[data-id="y1-bonds"]');
    await expect(page.locator('.play')).toBeVisible({ timeout: 15000 });
    for (let i = 0; i < 3; i++) await solveCurrent(page);   // 3 correct: bronze for Year 1 (6 is silver)
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toContainText('New trophy: 🥉 Number Bonds!');
    await page.click('#home');
    await expect(page.locator('.isl-head small')).toContainText(/🏆 1\/\d+/);
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topic[data-id="y1-bonds"]')).toContainText('🥉');
  });

  test('a Mission that beats the topic best announces it on the results screen (#933)', async ({ page }) => {
    // A seeded best of 1 is a real previous best; one genuine solve scores above it (a skipped mission scores 0, #749).
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'r-count': { stars: 1, best: 1, plays: 1 } } });
    await startTopic(page, 'reception', 'r-count');
    await solveCurrent(page);
    await winMission(page);
    await expect(page.locator('.results')).toContainText('New best for Count It!');
  });

  test('a Mission that raises the belt announces it, and the rewards header names it (#951)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'r-counton': { stars: 2, best: 1, plays: 1 } } });
    await startTopic(page, 'reception', 'r-count');
    await solveCurrent(page);
    await winMission(page);
    await expect(page.locator('.results')).toContainText('You earned the Yellow belt!');
    await page.click('#home');
    await page.click('#rewards');
    await expect(page.locator('.isl-head small').first()).toContainText('🥋 Yellow belt');
  });

  test('Ninja Sprint chooser: Back closes it without starting a game (#910)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topics .topic').first()).toBeVisible();
    await page.click('#chooser-back');
    await expect(page.locator('#island-overlay')).toBeHidden();
    await expect(page.locator('.island-screen')).toBeVisible();
    await expect(page.locator('.play')).toHaveCount(0);
  });

  test('Ninja Sprint chooser fits a 390×664 phone without horizontal overflow (#910)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await expect(page.locator('#island-overlay .topics .topic').first()).toBeVisible();
    await expectFitsViewport(page, 'Ninja Sprint chooser at 390x664');
  });

  /** Simulate the tab going to background (#884): override `document.visibilityState` and dispatch the event
   *  the play screen's `onHidden()` listens for. */
  async function hideApp(page: Page) {
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }

  test('hiding the app opens Pause on a live Sprint, stops speech in flight, freezes the clock, and Resume continues it (#884)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await hideApp(page);
    await expect(page.locator('#resume')).toBeVisible();
    expect((await state(page)).paused).toBe(true);
    // hush() reaches the stubbed engine's cancel() — this is the only e2e evidence that onHidden() actually
    // calls it, not only pauseIfLive() (pr-test-analyzer review).
    expect(await page.evaluate(() => window.__cancelled)).toBeGreaterThan(0);
    const frozen = (await state(page)).timeLeft;
    await page.waitForTimeout(2000);
    expect((await state(page)).timeLeft).toBe(frozen);                    // the Sprint clock does not run while hidden
    await page.click('#resume');
    await page.waitForFunction((t) => window.__sna.state().timeLeft < t, frozen);
  });

  test('hiding the app during a stage-clear overlay opens no second overlay, and paused stays false (#884)', async ({ page }) => {
    await seedPlayer(page, 'kai', 'Sam');
    await startTopic(page, 'year1', 'y1-bonds');
    await answerAll(page, 6);
    await expect(page.locator('.celebrate')).toBeVisible();
    await hideApp(page);
    await expect(page.locator('.celebrate')).toBeVisible();              // the stage-clear overlay, unchanged
    await expect(page.locator('#resume')).toHaveCount(0);                // no Pause overlay stacked on top of it
    expect((await state(page)).paused, 'paused names the Pause overlay specifically, not any held overlay').toBe(false);
    await page.click('#next');
    await page.waitForFunction(() => window.__sna.state().stage === 2);
  });

  // pr-test-analyzer review: the overlay/paused test above hides the app only once `.celebrate` is already up
  // — well past the outcome hold that precedes it. This is the tighter version of the same race: the
  // stage-clearing slice and the hide happen in the SAME synchronous tick, before the deferred stage-clear
  // beat (play-session.ts's settle() -> endWave() -> waveEnd()) has had any time to run at all. If Pause did
  // not freeze that beat (screenScope's holdTimers, driven by playSession.hold(true) inside showPause()), it
  // would fire while hidden and overwrite the Pause overlay with .celebrate underneath the child's back.
  test('hiding at the exact instant a stage-clearing answer lands holds the deferred stage-clear off until Resume (#884)', async ({ page }) => {
    await seedPlayer(page, 'kai', 'Sam');
    await startTopic(page, 'year1', 'y1-bonds');
    for (let i = 0; i < 5; i++) { await waitForTarget(page); expect(await answer(page)).toBe(true); }
    await waitForTarget(page);
    const sliced = await page.evaluate(() => {
      const ok = window.__sna.answer();                                    // the 6th, stage-clearing answer
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));               // same tick — the tightest version of the race
      return ok;
    });
    expect(sliced).toBe(true);
    await expect(page.locator('#resume')).toBeVisible();
    await expect(page.locator('.celebrate')).toHaveCount(0);
    await page.waitForTimeout(2500);                                       // real time, well past the (8×-scaled) outcome hold
    expect(await page.locator('#resume').isVisible(), 'Pause must not be clobbered by the deferred stage-clear beat').toBe(true);
    await expect(page.locator('.celebrate')).toHaveCount(0);
    await page.click('#resume');
    await expect(page.locator('.celebrate')).toBeVisible({ timeout: 5000 });
  });

  // #1354: Pause refuses an ended game, so hiding in the gap between the last life going and the results overlay
  // used to leave the deferred results beat running — `say(headline)` and the chime started while hidden.
  test('hiding the app after a game-ending answer holds the results (and their speech) until the app is visible again (#1354)', async ({ page }) => {
    await captureSpeech(page);
    await seedPlayer(page, 'kai', 'Sam');
    await startTopic(page, 'year1', 'y1-bonds');
    for (let guard = 0; guard < 12; guard++) {
      await waitForWrongOrEnd(page);
      if (await page.evaluate(() => window.__sna.state().lives) === 1) break;
      const before = await page.evaluate(() => window.__sna.session.questionsAsked as number);
      expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
      await page.waitForFunction((n) => window.__sna.session.questionsAsked > n, before);
    }
    let spokenBefore = 0;
    const ended = await page.evaluate(() => {
      window.__sna.wrong();                                                // the losing slice
      const e = window.__sna.state().ended;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));               // same tick — before the results beat can run
      return e;
    });
    spokenBefore = (await page.evaluate(() => window.__spoken))!.length;   // the losing slice's own correction is already in
    expect(ended, 'the losing slice ended the game synchronously').toBe(true);
    await page.waitForTimeout(3000);                                       // real time, well past the results reveal
    await expect(page.locator('.results')).toHaveCount(0);
    expect((await page.evaluate(() => window.__spoken))!.length, 'no speech starts while hidden').toBe(spokenBefore);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.locator('.results')).toBeVisible({ timeout: 5000 });
  });

  // #1356: `fakeBackButton` / `pressBack` moved to `./back-button.ts`, shared with `duel.spec.ts`.
  test('a hardware back press during a live Sprint opens Pause; a second press then leaves to the island (#885)', async ({ page }) => {
    await fakeBackButton(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await pressBack(page);
    await expect(page.locator('#resume')).toBeVisible();
    expect((await state(page)).paused).toBe(true);
    expect(await page.evaluate(() => (window as any).__minimized), 'the guard consumed the press: no minimize').toBeUndefined();
    await pressBack(page);                                          // Pause already up: the guard returns false
    await expect(page.locator('.island-screen')).toBeVisible();      // and the press falls through, same as #699
  });

  test('a hardware back press at the sky map — no live game — still backgrounds the app, unchanged (#885)', async ({ page }) => {
    await fakeBackButton(page);
    await seedPlayer(page);
    await expect(page.locator('.home')).toBeVisible();
    await pressBack(page);
    expect(await page.evaluate(() => (window as any).__minimized)).toBe(1);   // #699's own root behaviour, untouched
  });

  /**
   * #1356: `pauseIfLive()`'s `|| session.ended` clause. Between `session.end()` and the results overlay
   * opening there is a window — zero wait on a Sprint, up to ~1.2 s on a mission — in which `#overlay` is still
   * hidden yet the game is over, and a back press there must fall through (leave), never open Pause over a
   * game that has ended. The end and the press run in one page task (`pressBackThenSnapshot`), so the test
   * does not depend on a wall-clock window; the `ended: true, overlayHidden: true` read is the proof the press
   * landed inside it. The second half presses on the open results modal — the other sub-branch of
   * `!overlay.hidden`, whose clause the #884/#885 tests above pin. Found by mutation at filing: deleting the
   * `ended` clause broke nothing in the suite.
   */
  test('a hardware back press after the game has ended but before the results open falls through, never Pause; so does one on the open results (#1356)', async ({ page }) => {
    await fakeBackButton(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    // The ended window: the clock runs out and the press lands before the results beat fires.
    const inWindow = await pressBackThenSnapshot(page, 'end-sprint');
    expect(inWindow.pauseOpen, 'no Pause over an ended game').toBe(false);
    expect(inWindow.paused).toBe(false);
    expect(inWindow.ended, 'the session ended synchronously').toBe(true);
    expect(inWindow.overlayHidden, 'no overlay at all at the press: the results beat had not fired — the window this test is about').toBe(true);
    await expect(page.locator('.island-screen'), 'the press fell through and left the screen').toBeVisible();
    expect(await page.evaluate(() => (window as any).__minimized), 'left by history, not by minimising').toBeUndefined();
    // The other sub-branch of `!overlay.hidden`: the results modal is up (Pause-up is #885's own test above).
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    await page.evaluate(() => window.__sna.session.tick(60_000));
    await expect(page.locator('.results')).toBeVisible();
    const onResults = await pressBackThenSnapshot(page, 'none');
    expect(onResults.results, 'the press was taken on the open results modal').toBe(true);
    expect(onResults.pauseOpen, 'Pause never replaces the results modal').toBe(false);
    expect(onResults.paused).toBe(false);
    await expect(page.locator('.island-screen')).toBeVisible();
  });

  test('Daily Dojo: three challenges on the sky map, progress survives a reload, bonus rows on results', async ({ page }) => {
    await seedPlayer(page);
    const items = page.locator('.dojo-item');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0).locator('.prog')).toHaveText(/^0\/\d+$/);          // the volume challenge ("Answer N questions right")
    await expect(page.locator('.dojo-foot')).toContainText('+25');               // set bonus, ×1 with no dojo streak yet
    await expect(page.locator('.dojo-head .mult')).toHaveCount(0);
    await page.click('.island[data-year="year1"]');
    await page.click('#sprint');
    await page.click('.topic[data-mixed]');   // #910: Sprint opens a chooser first
    await expect(page.locator('.play')).toBeVisible();
    await solveCurrent(page);
    await page.evaluate(() => window.__sna.session.tick(60_000));
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText("Time's up!");
    await expect(results.locator('.coin-gain')).toContainText('+6');             // the session's own coins stay separate from dojo bonuses
    const bonusRows = await results.locator('.dojo-bonus').count();              // "Play a Ninja Sprint" is one of today's challenges only on some days
    await page.click('#home');
    await page.click('#back');
    await expect(items.nth(0).locator('.prog')).toHaveText(/^1\/\d+$/);          // one correct answer counted
    expect(await page.locator('.dojo-item.done').count()).toBe(bonusRows);
    await page.goto('/');
    await expect(page.locator('.dojo-item').nth(0).locator('.prog')).toHaveText(/^1\/\d+$/);
  });

  test('Boss Battle: correct slices hurt Hammer Man, a slip heals him, and the KO is counted', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('#boss small')).toContainText('KOs 0');
    await page.click('#boss');
    await page.click('.topic[data-mixed]');   // #1071: Boss Battle opens the chooser on an island with table drills
    await expect(page.locator('.villain.boss img')).toBeVisible();
    await expect(page.locator('#hp')).toHaveCSS('width', /px/);
    const full = (await state(page)).bossHp; expect(full).toBe(8);
    await solveCurrent(page);
    await page.waitForFunction(() => window.__sna.state().bossHp === 7);
    await expect(page.locator('#villain')).toHaveClass(/hit/);
    await waitForWrongOrEnd(page);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction(() => window.__sna.state().bossHp === 8);           // healed
    await expect(page.locator('.lives span.off')).toHaveCount(1);                     // and it still costs a life
    await page.waitForFunction(() => window.__sna.session.questionsAsked > 2);
    await page.evaluate(() => { window.__sna.session.bossHp = 1; });                  // skip to the final blow
    await solveCurrent(page);
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText('Knock-out!');
    await expect(results.locator('.ko')).toBeVisible();
    await expect(results.locator('.speech')).toContainText('K.O.');
    await page.click('#home');
    await expect(page.locator('#boss small')).toContainText('KOs 1');
  });

  test('Boss Battle: picking the 5× table fights Hammer Man on that table and counts a KO, not a Storm (#1071)', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year2"]');
    await page.click('#boss');
    await expect(page.locator('#island-overlay .topic').first()).toHaveAttribute('data-mixed', '');
    await page.click('.topic[data-id="y2-tables-5"]');
    await expect(page.locator('.villain.boss img')).toBeVisible();
    expect((await state(page)).prompt).toContain('5');
    await page.evaluate(() => { window.__sna.session.bossHp = 1; });
    await solveCurrent(page);
    await expect(page.locator('.results h2')).toHaveText('Knock-out!');
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(save.boss.year2).toBe(1);
    expect(save.endless?.year2).toBeUndefined();
  });

  /**
   * guard rail (#398 round 3, B1). `.ko` is `position: absolute`, and its containing block moved when the
   * overlay became a `.modal.results` > `.scroll` > (content) shell (round 2): `.scroll` declared no
   * `position`, so `.ko` skipped past it to `.modal.results` itself and stayed pinned to the modal's corner
   * while the hero art it decorates scrolled away underneath it. Coverage was a real gap on both axes: the
   * only test that renders `.ko` (above) never overflows the overlay, and neither scroll-sweep test (this
   * file's mission one, `duel.spec.ts`'s) ever renders `.ko`. A 118-coin purse crosses the 120-coin sticker
   * threshold on the KO's own payout, which is enough on its own to overflow a 390x664 viewport.
   */
  test('Boss Battle: the K.O. badge scrolls with the hero art it is stamped on, not pinned to the modal (#398)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 118 });
    await page.click('.island[data-year="year2"]');
    await page.click('#boss');
    await page.click('.topic[data-mixed]');   // #1071: Boss Battle opens the chooser on an island with table drills
    await expect(page.locator('.villain.boss img')).toBeVisible();
    await page.waitForFunction(() => window.__sna.state().bossHp === 8);
    await page.evaluate(() => { window.__sna.session.bossHp = 1; });   // skip straight to the final blow
    await solveCurrent(page);
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText('Knock-out!');
    await expect(results.locator('.ko')).toBeVisible();
    const scroller = results.locator('.scroll');
    const maxScroll = await scroller.evaluate(el => el.scrollHeight - el.clientHeight);
    expect(maxScroll, 'this seed must actually overflow the overlay, or the sweep below proves nothing').toBeGreaterThan(0);
    // `.modal`'s own 350ms pop-in (`transform: scale(.7 → 1)`) shifts every descendant's rect by a different
    // amount depending on its distance from the transform origin while it is still running, which is enough
    // on its own to move the ko-to-hero-big gap by the tens of pixels this assertion is trying to measure —
    // observed directly, and unrelated to scrolling. Settled well before the sweep test above ever reads a
    // position, because it does not compare two time-separated absolute measurements the way this one does.
    await page.waitForTimeout(500);
    const gap = async () => {
      const ko = (await results.locator('.ko').boundingBox())!;
      const hero = (await results.locator('.hero-big').boundingBox())!;
      return ko.y - hero.y;
    };
    const gapAtTop = await gap();
    await scroller.evaluate((el, t) => { el.scrollTop = t; }, maxScroll);
    const gapAtBottom = await gap();
    // Pinned to the modal (the round 3 defect) holds `.ko` at a near-constant screen position while `.hero-big`
    // moves the full `maxScroll` distance underneath it, so the gap changes by roughly `maxScroll`. Scrolling
    // correctly with the content keeps the two in lock-step, so the gap barely moves at all.
    expect(Math.abs(gapAtBottom - gapAtTop), `the K.O. badge must scroll with the hero art (gap moved by ${gapAtBottom - gapAtTop}px, `
      + `not the modal's fixed position (which would move it close to maxScroll = ${maxScroll}px)`).toBeLessThan(10);
  });

  // #964: Read & Match's word card must not read itself when turned over; it is heard once its pair is matched.
  test('Memory Match Read & Match: a word card is silent when flipped and spoken once matched (#964)', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __said: string[] }).__said = [];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        speaking: false, pending: false, getVoices: () => [], onvoiceschanged: null, cancel: () => {},
        speak: (u: SpeechSynthesisUtterance) => { (window as unknown as { __said: string[] }).__said.push(u.text); },
      } });
    });
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="reception"]');
    for (let tries = 0; tries < 60 && (await page.evaluate(() => window.__sna?.theme)) !== 'read'; tries++) {
      if (await page.locator('.memory').count()) {
        await page.click('#back');                                      // lands on the island screen or the map, whichever the router returns to
        await page.locator('#memory, .island[data-year="reception"]').first().waitFor();
        if (!(await page.locator('#memory').count())) await page.click('.island[data-year="reception"]');
      }
      await expect(page.locator('#memory')).toBeVisible();
      await page.click('#memory');
      await expect(page.locator('.memory')).toBeVisible();
    }
    expect(await page.evaluate(() => window.__sna.theme)).toBe('read');
    await expect(page.locator('.card')).toHaveCount(8);
    const cards = await page.evaluate(() => window.__sna.cards() as { pair: number; text: string }[]);
    const wordIdx = cards.map((c, k) => /^[a-z]{3}$/.test(c.text) ? k : -1).filter(k => k >= 0);
    const mateOf = (w: number) => cards.findIndex((c, k) => k !== w && c.pair === cards[w].pair);
    const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    const heard = async (word: string) => (await said()).filter(l => l === word).length;
    const flip = (k: number) => page.evaluate((i) => window.__sna.flip(i), k);
    // Word card first: silent on its flip; the picture (second) speaks the word once, the match adds nothing.
    const w1 = wordIdx[0], word1 = cards[w1].text;
    await flip(w1); await page.waitForTimeout(300);
    expect(await heard(word1), 'the word card is not read to the child').toBe(0);
    await flip(mateOf(w1));
    await expect(page.locator(`.card[data-i="${w1}"]`)).toHaveClass(/matched/);
    expect(await heard(word1)).toBe(1);
    // Picture first, word card second: the picture speaks the word (1), and the match speaks it again (2). Without the match-time speech this stays 1.
    await page.waitForFunction(() => !window.__sna.state().waiting);
    const w2 = wordIdx[1], word2 = cards[w2].text;
    await flip(mateOf(w2));
    await expect.poll(() => heard(word2)).toBe(1);
    await flip(w2);
    await expect(page.locator(`.card[data-i="${w2}"]`)).toHaveClass(/matched/);
    await expect.poll(() => heard(word2)).toBe(2);
    // A miss with the word card turned second stays silent: the child has not matched it, so it is not read to them.
    await page.waitForFunction(() => !window.__sna.state().waiting);
    const w3 = wordIdx[2], other = mateOf(wordIdx[3]);
    await flip(other); await flip(w3);
    await page.waitForTimeout(300);
    expect(await heard(cards[w3].text), 'a missed word card is not read out').toBe(0);
  });
  // #966: Year 2's Past tense deck deals 16 cards; every word must sit whole inside its card on a phone.
  test('Memory Match on Year 6: 12 cards fit the phone, every face whole (#1238)', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="year6"]');
    await expect(page.locator('#memory')).toBeVisible();
    await page.click('#memory');
    await expect(page.locator('.memory')).toBeVisible();
    expect(await page.evaluate(() => window.__sna.theme)).toBe('fdp');
    await expect(page.locator('.card')).toHaveCount(12);
    const vw = page.viewportSize()!.width;
    const clipped = await page.evaluate((w) => [...document.querySelectorAll('.card')].filter(c => {
      const r = c.getBoundingClientRect();
      return r.left < 0 || r.right > w || c.scrollWidth > c.clientWidth + 1;
    }).length, vw);
    expect(clipped, 'cards clipped or past the viewport edge').toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
  test('Memory Match Past tense: 16 cards, every word whole, no page overflow (#966)', async ({ page }) => {
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('#memory')).toBeVisible();
    // Rig only the theme draw (the first Math.random call on the Memory screen, src/ui/memory.ts): the stub
    // restores the real function inside that call, so the deck draw right after it stays random. The
    // assertion below fails loudly if the theme order drifts or another call takes the draw.
    await page.evaluate(() => { const real = Math.random; Math.random = () => { Math.random = real; return 5.5 / 7; }; });
    await page.click('#memory');
    expect(await page.evaluate(() => window.__sna.theme)).toBe('past');
    await expect(page.locator('.card')).toHaveCount(16);
    const vw = page.viewportSize()!.width;
    const clipped = await page.evaluate((w) => [...document.querySelectorAll('.card')].filter(c => {
      const r = c.getBoundingClientRect();
      return r.left < 0 || r.right > w || c.scrollWidth > c.clientWidth + 1;
    }).length, vw);
    expect(clipped, 'cards clipped or past the viewport edge').toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
  test('Memory Match: cards flip, a miss turns back, pairs lock, and the finished board is counted', async ({ page }) => {
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="reception"]');
    await expect(page.locator('#memory small')).toContainText('boards 0');
    await page.click('#memory');
    await expect(page.locator('.memory')).toBeVisible();
    await expect(page.locator('.card')).toHaveCount(8);
    await expect(page.locator('.card.up')).toHaveCount(0);
    const cards = await page.evaluate(() => window.__sna.cards() as { pair: number; matched: boolean }[]);
    const wrong = cards.findIndex((c, i) => i > 0 && c.pair !== cards[0].pair);
    await page.click('.card[data-i="0"]');
    await expect(page.locator('.card[data-i="0"]')).toHaveClass(/up/);
    await page.click(`.card[data-i="${wrong}"]`);
    await expect(page.locator('.toast.bad')).toContainText('Not a pair');
    await expect(page.locator('.card.up')).toHaveCount(0);                              // both turn back over
    expect((await state(page)).moves).toBe(1);
    for (let i = 0; i < cards.length; i++) {
      if (await page.evaluate((k) => window.__sna.cards()[k].matched, i)) continue;
      const mate = cards.findIndex((c, k) => k !== i && c.pair === cards[i].pair);
      await page.waitForFunction(() => !window.__sna.state().waiting);
      expect(await page.evaluate((k) => window.__sna.flip(k), i)).toBe(true);
      expect(await page.evaluate((k) => window.__sna.flip(k), mate)).toBe(true);
      await expect(page.locator(`.card[data-i="${i}"]`)).toHaveClass(/matched/);
    }
    await expect(page.locator('#pairs b')).toHaveText('4');
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText('All pairs found!');
    await expect(results.locator('.stars')).toContainText('★★★');                    // 5 turns for 4 pairs
    await expect(results.locator('.coin-gain')).toContainText('+23');                  // 4 pairs × 2 + 3 stars × 5
    await expect(results.locator('.speech')).toContainText('Mia');
    await page.click('#home');
    await expect(page.locator('#memory small')).toContainText('boards 1');
  });

  /**
   * #518: `recordGameEnd()`'s own `save()` swallows a refused `setItem` (#151) the same way `recordCert()`'s
   * does (#470, the mission/duel cases above) — and Memory Match's own results modal drew the Dojo rows and
   * sticker cards from the in-memory `dojo`/`fresh` outcome regardless. This is the third `recordGameEnd()`
   * call site in the repo (`src/ui/memory.ts`, which also defines `dojoRowsHTML` — `play.ts`/`duel.ts` import
   * it from here), found by a reviewer sweep of this PR's own defect class rather than named in the issue —
   * `memory.ts`'s own gate on `dojoRowsHTML()` was missing outright (the sticker gate alone was there),
   * unlike the two call sites the issue actually named. This case asserts `.dojo-bonus` too, not only
   * `.unlock`, and forces it reachable: Memory Match can only ever move the `volume` group's challenge
   * (`correct: game.pairs.length`) or `memory1` under `mode`, and which of the three volume ids or six mode
   * ids the day draws is the date's business — seeded here the same `dojoSeeds()`-style way `duel.spec.ts`
   * uses for the identical reason, so the day's mode/focus challenges are already done and only the volume
   * one (completable by every date, whichever id it is) is left for this board to finish.
   */
  test('Memory Match on a refusing store shows no Dojo row and no sticker card either (#518)', async ({ page }) => {
    const dojoByDate: Record<string, unknown> = {};
    for (const offset of [0, 1]) {                         // today and tomorrow: the page's clock decides which
      const dt = new Date(); dt.setUTCDate(dt.getUTCDate() + offset);
      const date = dt.toISOString().slice(0, 10);
      const others = dailyChallenges(date).filter(c => c.group !== 'volume');
      const progress: Record<string, number> = Object.fromEntries(others.map(c => [c.id, c.goal]));
      progress.correct15 = 11; progress.correct20 = 16; progress.correct25 = 21;   // this board's 4 pairs clears whichever id the day draws
      dojoByDate[date] = { date, progress, done: others.map(c => c.id), setDone: false, streak: { last: '', days: 0 }, total: others.length };
    }
    // Not `seedPlayer()` (#518 review): it calls `page.goto()` itself, so a `refuseWrites()` after it would
    // register too late for this navigation — the same ordering `refuseWrites`'s own doc comment requires.
    await page.addInitScript(({ save, dojoByDate }) => {
      window.__seedMiss = false;
      if (localStorage.getItem('sna:v1')) return;
      const d = JSON.parse(save) as Record<string, unknown>;
      const seed = dojoByDate[new Date().toISOString().slice(0, 10)];
      if (seed) d.dojo = seed; else window.__seedMiss = true;
      localStorage.setItem('sna:v1', JSON.stringify(d));
    }, { save: JSON.stringify({ v: 1, name: 'Mia', avatar: 'splash', coins: 10 }), dojoByDate });   // +23 for this board crosses the 30-coin threshold
    await refuseWrites(page);   // after the seed above, so only this board's own writes are refused
    await page.goto('/');
    await expect(page.locator('.home')).toBeVisible();
    expect(await page.evaluate(() => window.__seedMiss), "the dojo seed matched the page's own date").toBe(false);
    await page.click('.island[data-year="reception"]');
    await page.click('#memory');
    await expect(page.locator('.memory')).toBeVisible();
    const cards = await page.evaluate(() => window.__sna.cards() as { pair: number; matched: boolean }[]);
    for (let i = 0; i < cards.length; i++) {
      if (await page.evaluate((k) => window.__sna.cards()[k].matched, i)) continue;
      const mate = cards.findIndex((c, k) => k !== i && c.pair === cards[i].pair);
      await page.waitForFunction(() => !window.__sna.state().waiting);
      expect(await page.evaluate((k) => window.__sna.flip(k), i)).toBe(true);
      expect(await page.evaluate((k) => window.__sna.flip(k), mate)).toBe(true);
    }
    const results = page.locator('.results');
    await expect(results.locator('h2')).toHaveText('All pairs found!');
    await expect(results.locator('.coin-gain')).toContainText('+23');
    await expect(results.locator('.unlock'), 'a refused write earns no sticker card, whatever coins crossed a threshold').toHaveCount(0);
    await expect(results.locator('.dojo-bonus'), 'a refused write earns no Dojo row, whatever the day\'s challenges finished').toHaveCount(0);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(stored.coins, 'nothing this board paid reached the store').toBe(10);
    expect(stored.stickers ?? [], 'no sticker reached the album').toEqual([]);
  });

  /**
   * #484 (mirroring #375/#441's Ninja Duel fix): a finished board is committed the instant the winning pair
   * matches, not 900ms later inside `finish()`'s own scope-bound `later()`.
   *
   * `flip()` used to make every write — the board count, the coins, the Daily Dojo move and the streak —
   * only from inside `finish()`. `#back` stays clickable throughout the 900ms wait, so leaving through it in
   * that window ran `cleanup()` -> `scope.dispose()`, which cancelled `finish()` and every write with it: the
   * last board of a session paid the child nothing.
   *
   * The winning flip and the quit run inside one `page.evaluate`, so no timer of any kind gets to run between
   * the match completing the board and `#back` reaching `scope.dispose()` — a commit that happened any later
   * than the flip itself would fail this.
   */
  test('Memory Match left through Back the instant the last pair matches is still paid and recorded (#484)', async ({ page }) => {
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="reception"]');
    await page.click('#memory');
    await expect(page.locator('.card')).toHaveCount(8);
    const cards = await page.evaluate(() => window.__sna.cards() as { pair: number; matched: boolean }[]);
    // Match every pair but the last one normally, through the same hook the test above uses.
    const pairs = [...new Set(cards.map(c => c.pair))];
    for (const p of pairs.slice(0, -1)) {
      const i = cards.findIndex(c => c.pair === p);
      const mate = cards.findIndex((c, k) => k !== i && c.pair === p);
      await page.waitForFunction(() => !window.__sna.state().waiting);
      expect(await page.evaluate((k) => window.__sna.flip(k), i)).toBe(true);
      expect(await page.evaluate((k) => window.__sna.flip(k), mate)).toBe(true);
      await expect(page.locator(`.card[data-i="${i}"]`)).toHaveClass(/matched/);
    }
    // The last pair: both flips and the quit inside one task — `flip()`'s second call is the synchronous
    // commit (#484), and `#back` reaches it before `finish()`'s 900ms timer ever gets a chance to run.
    const lastPair = pairs[pairs.length - 1];
    const i = cards.findIndex(c => c.pair === lastPair);
    const mate = cards.findIndex((c, k) => k !== i && c.pair === lastPair);
    await page.waitForFunction(() => !window.__sna.state().waiting);
    expect(await page.evaluate((k) => window.__sna.flip(k), i)).toBe(true);
    const quitState = await page.evaluate((k) => {
      const ok = window.__sna.flip(k);                    // the winning flip: commit() runs inside this call
      const s = window.__sna.state();
      (document.querySelector('#back') as HTMLButtonElement).click();
      return { ok, ...s };
    }, mate);
    expect(quitState, 'the board is done the instant the last pair is flipped, before any results timer runs').toMatchObject({ ok: true, ended: true });
    await expect(page.locator('.home'), 'the child is back on the islands').toBeVisible();
    // The overlay never ran: this is the window, not a test that quit after the results screen paid out.
    await expect(page.locator('.results')).toHaveCount(0);
    await expect(page.locator('#memory small'), 'the board was counted though the overlay never opened').toContainText('boards 1');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(saved.memory?.reception, 'the board count reached the save').toBe(1);
    expect(saved.coins, 'coins were paid though the overlay never opened').toBeGreaterThan(0);
  });

  test('guard rail: a Memory board never leaves a short row hanging off one edge (#372)', async ({ page }) => {
    // Nothing in this repository rendered a Memory board to LOOK at it, so a five-pair deck shipped as
    // 4 + 4 + 2 with two empty cells beside the last row — the first ragged board the mode had ever had, and
    // the only one whose card count is not a multiple of four. The existing Memory test above plays Reception
    // (8 cards, two full rows) and `viewport.spec.ts` seeds a board count into storage without opening the
    // screen, so both were green throughout. This measures the real boxes.
    await seedPlayer(page, 'splash', 'Mia');
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('#memory')).toBeVisible();
    // Rig only the theme draw (the first Math.random call on the Memory screen, src/ui/memory.ts): the stub
    // restores the real function inside that call, so the deck draw right after it stays random. 'shapes' is
    // third of the seven Year 2 themes; the assertion below fails loudly if the order drifts (#2128).
    await page.evaluate(() => { const real = Math.random; Math.random = () => { Math.random = real; return 2.5 / 7; }; });
    await page.click('#memory');
    await expect(page.locator('.card').first()).toBeVisible();
    const theme = await page.evaluate(() => window.__sna.theme as string);
    expect(theme, 'the 3-D shapes board came up on the first draw').toBe('shapes');
    // The count comes from the DECK, not a literal 10 (#372 review round 2, note 2): this is a rail about
    // GEOMETRY, and a literal would turn it red for a curriculum reason the moment a shape table grew.
    const cards = await page.evaluate(() => window.__sna.memory.pairs.length * 2);
    await expect(page.locator('.card')).toHaveCount(cards);
    const rows = await page.evaluate(() => {
      const grid = document.querySelector('#cards')!.getBoundingClientRect();
      const byRow = new Map<number, DOMRect[]>();
      for (const c of document.querySelectorAll('#cards .card')) {
        const r = c.getBoundingClientRect(); const key = Math.round(r.y);
        (byRow.get(key) ?? byRow.set(key, []).get(key)!).push(r);
      }
      return [...byRow.entries()].sort((a, b) => a[0] - b[0]).map(([, cards]) => ({
        n: cards.length,
        left: Math.round(Math.min(...cards.map(c => c.left)) - grid.left),
        right: Math.round(grid.right - Math.max(...cards.map(c => c.right))),
      }));
    });
    expect(rows.length, 'the deck fills whole rows of four plus a short one').toBe(Math.ceil(cards / 4));
    for (const r of rows) {
      // The gap each side of a row is equal: a full row has none, and a short one is centred rather than
      // pushed against the left edge with the whole remainder showing on the right.
      expect(Math.abs(r.left - r.right), `a row of ${r.n} sits centred (left ${r.left}px, right ${r.right}px)`).toBeLessThanOrEqual(2);
    }
    expect(rows.map(r => r.n).slice(0, -1).every(n => n === 4), 'every row but the last is full').toBe(true);
    expect(rows[rows.length - 1].n, 'and the short row is the last one').toBe(cards % 4 || 4);
  });

  /**
   * #461: Memory Match's theme line matches `.duel-q .hint` and `#hint`'s `own` treatment (#295, #328) — a
   * bare `.hint` is hidden on a landscape phone to buy card space, and `doubles`/`tables` mark themselves
   * `own` because both faces are plain numeric text with nothing else on the board naming the operation
   * that pairs them (`src/game/memory.ts`'s `hintIsData` comment).
   *
   * The control each time is `coins`, same year, same landscape phone: its faces are a coin and a value, so
   * the two kinds are visibly different and the instruction is the ~40-topic case this rule buys space from.
   *
   * Both `doubles` (year1) and `tables` (year2) are covered, not just one (review round 1, note 2): they are
   * structurally distinct exceptions — different hint text, different fact generation, 6 pairs against 8 —
   * so `tables` marking `own` is a fact of its own, not something `doubles` passing can stand in for.
   */
  for (const { year, data, control } of [{ year: 'year1', data: 'doubles', control: 'coins' }, { year: 'year2', data: 'tables', control: 'coins' }] as const) {
    test(`guard rail: a phone in landscape keeps the only statement of a ${data} board's matching rule (#461)`, async ({ page }) => {
      const drawTheme = async (want: string) => {
        let theme = '';
        for (let tries = 0; tries < 60 && theme !== want; tries++) {
          await page.click('#memory');
          await expect(page.locator('.card').first()).toBeVisible();
          theme = await page.evaluate(() => window.__sna.theme as string);
          if (theme !== want) await page.click('#back');
        }
        expect(theme, `a ${want} board came up inside 60 draws`).toBe(want);
      };
      const readHint = () => page.evaluate(() => {
        const el = document.querySelector('.memory .hint') as HTMLElement, r = el.getBoundingClientRect();
        return { text: el.textContent ?? '', display: getComputedStyle(el).display, own: el.classList.contains('own'), height: r.height };
      });

      await seedPlayer(page, 'splash', 'Mia');
      await page.click(`.island[data-year="${year}"]`);
      await drawTheme(data);
      await page.setViewportSize({ width: 844, height: 390 });
      const seen = await readHint();
      console.log(`[guard rail #461] ${data} landscape hint: display=${seen.display} h=${seen.height} own=${seen.own} "${seen.text}"`);
      expect(seen.own, `${data} must mark its hint as the board's own matching rule`).toBe(true);
      expect(seen.display, 'the short-screen rule hid the only statement of the matching rule').not.toBe('none');
      expect(seen.height, 'the line is laid out, not collapsed to nothing').toBeGreaterThan(0);
      await page.click('#back');

      // The control: an ordinary instruction hint the board does not need to keep.
      await drawTheme(control);
      const plain = await readHint();
      console.log(`[guard rail #461] ${control} landscape control: display=${plain.display} h=${plain.height} own=${plain.own} "${plain.text}"`);
      expect(plain.own, 'an instruction hint must not be marked as the board\'s own').toBe(false);
      expect(plain.display, 'the ordinary landscape board gave up its instruction line').toBe('none');
      expect(plain.height, 'the hidden line still took layout space').toBe(0);
    });
  }

  // #138: the one test that still walks the whole cold start — avatar screen → intro (#67) → sky map → island
  // → play — so
  // the path every other test now seeds past keeps a test of its own, end to end and in order.
  test('first play shows the slice tutorial hand, which goes away after the first slice for good', async ({ page }) => {
    // The hand shows for ~1.1 s at 8× speed (play.ts: scaled(9000)); a loaded runner polls past that window
    // (nightly 2026-10-14 and 10-15), so record that it was shown and what it said rather than racing to catch it.
    await page.addInitScript(() => {
      window.__tutShown = false; window.__tutText = '';
      document.addEventListener('DOMContentLoaded', () => new MutationObserver(() => {
        const t = document.querySelector<HTMLElement>('#tutorial');
        if (t && !t.hidden && t.checkVisibility()) { window.__tutShown = true; window.__tutText = t.textContent; }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] }));
    });
    await pickAvatar(page);
    await startTopic(page, 'reception', 'r-count');
    const tut = page.locator('#tutorial');
    await page.waitForFunction(() => window.__tutShown);
    expect(await page.evaluate(() => window.__tutText)).toContain('Slice the bubble');
    await page.waitForFunction(() => window.__sna.bubbles().some((b: any) => b.label === window.__sna.state().answer));
    expect(await answer(page)).toBe(true);
    await expect(tut).toBeHidden();
    await page.click('#pause'); await page.click('#quit');
    await startTopic(page, 'reception', 'r-count');
    await expect(page.locator('#tutorial')).toHaveCount(0);                 // remembered: no demo on the second play
  });

  test('tapping the question card repeats it aloud (pulse feedback)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-add');
    await page.click('#qcard .prompt');
    await expect(page.locator('#qcard')).toHaveClass(/pulse/);
  });

  test('pause and quit return home', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-time');
    await page.click('#pause');
    await expect(page.locator('.modal h2')).toHaveText('Paused');
    await page.click('#quit');
    await expect(page.locator('.island-screen')).toBeVisible();
  });

  test('question visuals render for pictorial topics', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-coins');
    await expect(page.locator('.vis .coin')).toHaveCount(1);
    await page.click('#pause'); await page.click('#quit');
    await startTopic(page, 'year2', 'y2-time');
    await expect(page.locator('.vis .clock')).toBeVisible();
    await page.click('#pause'); await page.click('#quit');
    await startTopic(page, 'year1', 'y1-balance');
    await expect(page.locator('.vis .scales .pan')).toHaveCount(2);
    const prompt = await page.evaluate(() => window.__sna.state().prompt as string);
    expect(prompt).toContain('=');
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__sna.state().score)).toBeGreaterThan(0);
  });

  test('For grown-ups: a maths gate opens the read-only parent dashboard (#9)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await page.click('#grownups');
    await expect(page.locator('.parents .gate')).toBeVisible();

    // a wrong answer keeps the gate closed and warns the grown-up
    await page.fill('#gate-input', '1');
    await page.click('#gate-go');
    await expect(page.locator('#gate-msg')).toBeVisible();
    await expect(page.locator('.parents-dash')).toHaveCount(0);

    // the correct product opens the dashboard
    const q = await page.locator('#gate-q').textContent();          // e.g. "6 × 8"
    await page.fill('#gate-input', String(gateProduct(q!)));
    await page.click('#gate-go');
    await expect(page.locator('.parents-dash')).toBeVisible();
    await expect(page.locator('.p-stats div')).toHaveCount(8);       // overall stat tiles + the four "This week" tiles (#939)
    await expect(page.locator('.p-table tbody tr')).toHaveCount(shownYears().length);  // one row per shown island (#1039)

    // back returns to the sky map
    await page.click('#back');
    await expect(page.locator('.map')).toBeVisible();
  });

  // #714: the 3-D setting is a device-wide choice on the grown-ups screen; the #684 solids obey it (#753). This
  // pins the control and the stored value. It starts from the default, `auto`, so it opts out of the game
  // projects' stored `off` (`THREE_OFF`, #713 decision 5).
  test('For grown-ups: "This week" shows days played from the day log, and an empty week says so (#939)', async ({ page }) => {
    const iso = (back: number) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    await seedPlayer(page, 'volt', 'Ada', { log: [
      { date: iso(8), games: 5, q: 50, ok: 50, topics: ['r-count'] },     // 8 days ago: not this week
      { date: iso(1), games: 1, q: 4, ok: 2, topics: ['r-count'] },
      { date: iso(0), games: 2, q: 6, ok: 6, topics: ['r-count', 'y1-bonds'] },
    ] });
    await openGrownUps(page);
    const week = page.locator('.parents-dash .p-stats').nth(1);   // the lifetime tiles come first
    await expect(page.locator('.parents-dash .p-h').first()).toHaveText('This week');
    await expect(week).toContainText('2/7');
    await expect(week).toContainText('10');          // 4 + 6 questions
    await expect(week).toContainText('80%');         // 8 of 10
    await expectFitsViewport(page, 'grown-ups This week block');
  });

  test('For grown-ups: "Facts to practise" lists the least secure × facts, and a child with none sees no section (#1123)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { ks2: { facts: { '9×6': { right: 0, wrong: 2, slow: 0, last: 'ww', day: '2026-10-06' }, '7×8': { right: 3, wrong: 0, slow: 0, last: 'rrr', day: '2026-10-06' } }, checks: [], words: {} } });
    await openGrownUps(page);
    const sec = page.locator('.parents-dash .p-h', { hasText: 'Facts to practise' });
    await expect(sec).toBeVisible();
    await expect(page.locator('.parents-dash')).toContainText('9 × 6');
    await expect(page.locator('.parents-dash')).not.toContainText('7 × 8');   // secure: never listed
    await sec.scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups Facts to practise');
  });

  test('For grown-ups: "Yet to earn a trophy" lists a tried topic with no Sprint trophy and fits the phone (#913)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y1-add': { stars: 1, best: 0, plays: 1, hits: 1, tries: 2 }, 'y1-sub': { stars: 1, best: 0, plays: 1, hits: 1, tries: 2, sprint: 3 } } });
    await openGrownUps(page);
    const sec = page.locator('.parents-dash .p-h', { hasText: 'Yet to earn a trophy' });
    await expect(sec).toBeVisible();
    await expect(page.locator('.parents-dash')).toContainText('not tried yet');
    const mine = page.locator('.parents-dash h3.p-h:has-text("Yet to earn a trophy") ~ ul.p-topics').first();
    await expect(mine).toContainText('Adding to 20');
    await expect(mine).not.toContainText('Subtracting');
    await sec.scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups Yet to earn a trophy');
  });

  test('For grown-ups: a "Where to help" row shows its "Try at home:" tip and fits a 390×664 phone (#941)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { progress: { 'y1-bonds': { stars: 0, best: 0, plays: 3, hits: 2, tries: 10 } } });
    await openGrownUps(page);
    const sec = page.locator('.parents-dash .p-h', { hasText: 'Where to help' });
    await expect(sec).toBeVisible();
    await expect(page.locator('.parents-dash')).toContainText('Try at home:');
    await sec.scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups Where to help tip');
  });

  test('For grown-ups: no × answers recorded, no "Facts to practise" section (#1123)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await expect(page.locator('.parents-dash .p-h', { hasText: 'Facts to practise' })).toHaveCount(0);
  });

  test('For grown-ups: "Check readiness" shows the Tables Check trend and weeks to the date, and no child screen has it (#1286)', async ({ page }) => {
    const chk = (score: number) => ({ date: '2026-10-01', score, missed: [] });
    await seedPlayer(page, 'volt', 'Ada', { ks2: { schoolYear: 'year4', facts: {}, checks: [chk(22), chk(19), chk(16)], words: {} } });
    await expect(page.locator('body')).not.toContainText('Check readiness');   // the map
    await page.click('.island[data-year="year1"]');
    await expect(page.locator('.island-screen')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Check readiness');   // an island
    await page.click('#back');
    await openGrownUps(page);
    const dash = page.locator('.parents-dash');
    await expect(dash).toContainText('16 → 19 → 22 out of 25');
    const d = new Date(); d.setDate(d.getDate() + 20);
    await page.locator('#ready-date').fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    await expect(page.locator('#ready-weeks')).toHaveText('3 weeks to go');
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await page.reload();                                   // the date is saved, not just shown
    await openGrownUps(page);
    await expect(page.locator('#ready-date')).toHaveValue(iso);
    await expect(page.locator('#ready-weeks')).toHaveText('3 weeks to go');
    await page.locator('#ready-date').fill('');
    await expect(page.locator('#ready-weeks')).toHaveText('');
    await page.reload();                                   // …and clearing it is saved too
    await openGrownUps(page);
    await expect(page.locator('#ready-date')).toHaveValue('');
    await page.locator('#ready-date').scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups Check readiness');
  });

  test('For grown-ups: "Share a progress summary" falls back to the clipboard, with no save code in the text (#942)', async ({ page }) => {
    await page.addInitScript(() => { (navigator as any).share = undefined; (window as any).__copied = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as any).__copied = t; } }, configurable: true }); });
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    const btn = page.locator('#share-progress');
    await btn.scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups share section');
    await btn.click();
    await expect(page.locator('#share-msg')).toContainText('Copied');
    const text = await page.evaluate(() => (window as any).__copied as string);
    expect(text).toContain('progress for Ada');
    expect(text).not.toMatch(/NaN|undefined|—%|sna:v1/);
  });

  test('For grown-ups: "Progress picture" is delivered by the certificate route and names no NaN (#943)', async ({ page }) => {
    await page.addInitScript(() => { (navigator as any).canShare = undefined; });
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    const btn = page.locator('#share-picture');
    await btn.scrollIntoViewIfNeeded();
    await expectFitsViewport(page, 'grown-ups share section with the picture button');
    const download = page.waitForEvent('download');
    await btn.click();
    expect((await download).suggestedFilename()).toMatch(/^sky-ninja-progress-\d{4}-\d{2}-\d{2}\.png$/);
    await expect(page.locator('#share-msg')).toContainText('downloads');
    await expect(btn).toBeEnabled();
  });

  test('For grown-ups: a cancelled share sheet is silent, a failed one leaves the text to copy by hand (#942)', async ({ page }) => {
    const stub = (err: string) => page.addInitScript(e => { Object.defineProperty(navigator, 'share', { value: () => Promise.reject(Object.assign(new Error(e), { name: e })), configurable: true }); }, err);
    await stub('AbortError');
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await page.locator('#share-progress').click();
    await expect(page.locator('#share-progress')).toBeEnabled();
    await expect(page.locator('#share-text')).toBeHidden();
    await expect(page.locator('#share-msg')).toBeHidden();
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })), configurable: true }));
    await page.locator('#share-progress').click();
    await expect(page.locator('#share-text')).toBeVisible();
    await expect(page.locator('#share-text')).toHaveValue(/progress for Ada/);
    await expect(page.locator('#share-msg')).toContainText('by hand');
  });

  test('For grown-ups: with no share sheet and no clipboard the text is shown for copying by hand; the APK share sheet gets the text (#942)', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await page.locator('#share-progress').click();
    await expect(page.locator('#share-text')).toHaveValue(/progress for Ada/);
    await page.evaluate(() => { (window as any).__shared = null; (window as any).Capacitor = { isNativePlatform: () => true, Plugins: { Share: { share: async (o: { text: string }) => { (window as any).__shared = o.text; } } } }; });
    await page.locator('#share-progress').click();
    await expect(page.locator('#share-msg')).toHaveText('Shared.');
    expect(await page.evaluate(() => (window as any).__shared)).toContain('progress for Ada');
  });

  test('a finished Mission writes today\'s entry into the day log with its topic (#939)', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', 'r-count');
    await solveCurrent(page);
    await winMission(page);
    await expect(page.locator('.results')).toBeVisible();
    const e = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('sna:v1')!); return d.log.at(-1); });
    expect(e).toMatchObject({ games: 1, topics: ['r-count'] });
    expect(e.q).toBeGreaterThan(0);
  });

  test('For grown-ups: with no play this week the block says so, with no NaN (#939)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await expect(page.locator('.parents-dash')).toContainText('No play yet this week.');
    await expect(page.locator('.parents-dash .p-stats').nth(1)).not.toContainText(/NaN|—%/);
  });

  test.describe(() => {
    test.use({ storageState: NO_STORED_STATE });
    test('For grown-ups: the 3-D pictures control stores its choice on the device (#714)', async ({ page }) => {
      await seedPlayer(page, 'volt', 'Ada');
      await openGrownUps(page);
      const pick = page.locator('.p-three-pick .tab');
      await expect(pick).toHaveCount(3);
      await expect(pick.nth(0)).toHaveAttribute('aria-checked', 'true');     // Auto, the default
      await pick.nth(2).click();                                              // Off
      await expect(pick.nth(2)).toHaveClass(/\bon\b/);
      await expect(pick.nth(0)).toHaveAttribute('aria-checked', 'false');
      expect(await page.evaluate(() => localStorage.getItem('sna:three'))).toBe('off');
      await page.reload();
      await openGrownUps(page);
      await expect(page.locator('.p-three-pick .tab').nth(2)).toHaveAttribute('aria-checked', 'true');
      await page.locator('.p-three-pick .tab').nth(0).click();                // back to Auto: the slot is cleared, not written
      expect(await page.evaluate(() => localStorage.getItem('sna:three'))).toBeNull();
    });
  });

  // #64: reinstalling the APK wipes localStorage, so the grown-up needs a way to carry the save across.
  test('For grown-ups: the save code copies out and restores back (#64)', { tag: '@smoke' }, async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);

    // the code is the save, and it carries the version that makes it recognisable
    const code = await page.inputValue('#save-code');
    const parsed = JSON.parse(code);
    expect(parsed.v, 'read from storage.ts, not written out: a literal here goes red on every bump').toBe(SAVE_VERSION);
    expect(parsed.name).toBe('Ada');

    // a stray paste is refused, and nothing on the device changes
    await page.fill('#restore-code', 'shopping list');
    await page.click('#restore-go');                                  // first tap only warns
    await expect(page.locator('#move-msg')).toHaveClass(/bad/);
    await page.click('#restore-go');
    await expect(page.locator('#move-msg')).toContainText('not a Sharpwise save');
    await expect(page.locator('.isl-head b')).toContainText('Grown-ups dashboard');
    expect(await page.inputValue('#save-code')).toBe(code);           // the save is untouched

    // a real code from "the other device" lands, and the dashboard redraws from it
    const other = JSON.stringify({ ...parsed, name: 'Rye', coins: 456 });
    await page.fill('#restore-code', other);
    await page.click('#restore-go');
    await expect(page.locator('#move-msg')).toContainText('Tap Restore again');   // never on one tap
    await page.click('#restore-go');
    await expect(page.locator('#move-msg')).toContainText('Restored');
    // #426: the redraw this confirmation follows resets scroll to the top, and #move-msg sits well below it.
    await expect(page.locator('#move-msg')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.p-extra')).toContainText('456 coins');
    await expect(page.locator('.isl-head small')).toContainText('Rye');
    expect(JSON.parse(await page.inputValue('#save-code')).coins).toBe(456);
  });

  // #938: a wrong slice becomes a row on the grown-ups "Recent slips" list, carrying the question it was on.
  test('For grown-ups: Recent slips shows a wrong answer from a played mission (#938)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await startTopic(page, 'year1', 'y1-bonds');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);
    const wrongPrompt = await page.evaluate(() => window.__sna.session.current.prompt as string);
    expect(await page.evaluate(() => window.__sna.wrong())).toBe(true);
    await page.waitForFunction(() => window.__sna.state().index === 1 || window.__sna.state().ended);
    await winMission(page);   // the precondition (#749) — one real wrong slice already logged, the rest fast-forwarded
    await expect(page.locator('.results')).toBeVisible();
    await page.click('#home');
    await expect(page.locator('.island-screen')).toBeVisible();   // #home is history.back(), not the map (up(), main.ts)
    await page.click('#back');
    await expect(page.locator('.map')).toBeVisible();
    await openGrownUps(page);
    const row = page.locator('.p-topics li', { hasText: wrongPrompt });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Sliced:');
  });

  // #115: a guarded "Start again" on the grown-ups screen — for handing the tablet to a new child.
  test('For grown-ups: "Start again" requires the typed word, and cancelling changes nothing (#115)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 200 });
    await openGrownUps(page);

    await page.click('#start-again');
    await expect(page.locator('.reset-modal h2')).toContainText('Start again?');
    await expect(page.locator('#reset-go')).toBeDisabled();

    // a wrong or partial word never arms the button
    await page.fill('#reset-word', 'reset');
    await expect(page.locator('#reset-go')).toBeDisabled();
    await page.fill('#reset-word', 'RESET');
    await expect(page.locator('#reset-go')).toBeEnabled();

    // cancelling closes the modal and touches nothing on the device
    await page.click('#reset-cancel');
    await expect(page.locator('.reset-modal')).toHaveCount(0);
    await expect(page.locator('.p-extra')).toContainText('200 coins');
    await page.click('#back');
    await expect(page.locator('.map')).toBeVisible();
  });

  test('For grown-ups: "Start again" clears the device and lands on onboarding; Undo brings it all back (#115)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 300 });
    await openGrownUps(page);

    await page.click('#start-again');
    await page.fill('#reset-word', 'RESET');
    await page.click('#reset-go');
    await expect(page.locator('.reset-modal h2')).toContainText('All cleared');

    // Undo, while still on this screen, restores the dashboard exactly as it was
    await page.click('#reset-undo');
    await expect(page.locator('.reset-modal')).toHaveCount(0);
    await expect(page.locator('.p-extra')).toContainText('300 coins');
    await expect(page.locator('.isl-head small')).toContainText('Ada');

    // doing it again and continuing this time lands on onboarding with an empty profile
    await page.click('#start-again');
    await page.fill('#reset-word', 'RESET');
    await page.click('#reset-go');
    await page.click('#reset-continue');
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await expect(page.locator('#next')).toBeDisabled();
    await expect(page.locator('.avatar-card.sel')).toHaveCount(0);
    // reset() removes the key outright rather than writing fresh defaults over it — nothing from Ada is left
    // to read back on the next launch. (Not reloaded here: seedPlayer's init script re-seeds an empty slot on
    // every navigation, which would mask exactly the thing this assertion checks.)
    expect(await page.evaluate(() => localStorage.getItem('sna:v1'))).toBeNull();
  });

  // Caught in review: the on-screen back arrow was the only place the post-reset invariant was enforced, so
  // the hardware/browser back button — a more natural gesture here than reaching for the arrow — fell through
  // main.ts's popstate handler straight to the map, with an empty profile (#115, review on PR #274).
  test('For grown-ups: the hardware/browser back button after a reset also lands on onboarding, not the map (#115)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada', { coins: 150 });
    await openGrownUps(page);

    await page.click('#start-again');
    await page.fill('#reset-word', 'RESET');
    await page.click('#reset-go');
    await expect(page.locator('.reset-modal h2')).toContainText('All cleared');

    await page.goBack();   // instead of tapping "Continue" or the on-screen arrow
    await expect(page.locator('.avatar-screen')).toBeVisible();
    await expect(page.locator('.avatar-card.sel')).toHaveCount(0);
  });
});

/**
 * #95: `importSave()` only checks the version, so a hand-edited or corrupted "Restore" paste can carry
 * `progress` (or the other per-year record fields) as anything, and every screen that used to index it
 * directly — the map's star tally, the island screen's mode blurbs, the grown-ups dashboard — threw on the
 * very next launch. The unit tests pin `parentSummary()`; this is the same corrupted blob reaching the real
 * screens, which no unit test can (`home.ts`/`avatar.ts` render through `document`, with no jsdom in this
 * suite).
 *
 * Review of the first cut (PR #171): the fix guarded two readers only, and `topbar()`'s `d.streak.days`,
 * `dojoCard()` (`dojo`) and every `record*()` writer in `storage.ts` still threw on the same corrupted save
 * — the last of those only reachable once a player could get past the map at all, which this PR's own fix
 * is what newly lets them do. `streak`/`dojo` join the seed below, and the second test plays a full mission
 * to completion on the corrupted save — the round trip finding 3 named, not just surviving the read side.
 */
test.describe('a corrupted save does not brick the app (#95)', () => {
  // This describe block sits outside the main one (line 167), so it does not inherit its `beforeEach` — without
  // this, the full-mission test below ran at 1× speed instead of the suite's 8×, several times slower for no reason.
  test.beforeEach(async ({ page }) => { await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST); });

  test('guard rail: the map, an island, and the grown-ups dashboard all still render on a null-shaped save', async ({ page }) => {
    // pageerror only — an uncaught exception is the actual failure mode this rail guards (d.progress[id]
    // throwing when d.progress itself is not an object). A console `error` also catches unrelated resource-load
    // noise (a blocked font fetch, say), which is not what this test is about and would make it flaky for a
    // reason that has nothing to do with #95.
    const failed: string[] = [];
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));

    await seedPlayer(page, 'volt', 'Ada', {
      progress: null, endless: null, sprint: 'not an object', boss: [], training: 42, streak: null, dojo: null,
    });
    // seedPlayer already asserts `.home` (the map) rendered — the corrupted blob alone would have thrown
    // inside mapScreen's star tally, topbar's streak badge, or the Daily Dojo card before this point if the
    // fix were not in place.
    expect(failed, `while landing on the map${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);

    await page.click('.island[data-year="year1"]');
    await expect(page.locator('.island-screen')).toBeVisible();
    expect(failed, `while opening an island${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);

    await page.click('#back');
    await openGrownUps(page);   // renders parentSummary() over the same corrupted save
    await expect(page.locator('.parents-dash')).toContainText('0');   // nothing played, but it renders rather than throwing
    expect(failed, `while opening the grown-ups dashboard${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);
  });

  // Third review round on PR #171: sanitizeTypes() originally covered only object/array/number fields.
  // `name` is the one field a person freely types into the Restore box, and `esc(d.name)`/`hasName(d.name)`
  // in nameScreen() both throw on a non-string — "Change ninja" from the map is a screen every returning
  // player can reach, not an edge case.
  // #67 update: "Change ninja" (`#change-av`, returning players) is now `changeAvatarScreen`, which never
  // renders `d.name` at all — the crash this rail guarded against cannot occur on that screen any more. The
  // name field now lives only on the first-run wizard's `nameScreen` (split from the ninja pick in #67's
  // follow-up), so that half of the rail moves there rather than being dropped.
  test('guard rail: "Change ninja" does not crash on a save with a wrong-typed name, and never touches name at all (#171, #67)', async ({ page }) => {
    const failed: string[] = [];
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));

    await seedPlayer(page, 'volt', 'Ada', { name: 123, sound: 'yes', tutorialSeen: 'true' });
    expect(failed, `while landing on the map${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);

    await page.click('#change-av');
    await expect(page.locator('.change-avatar')).toBeVisible();
    await expect(page.locator('#name')).toHaveCount(0);   // #67: this screen no longer asks for or shows a name
    expect(failed, `while opening "Change ninja"${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);
  });

  test('guard rail: the first-run wizard still opens on a save with a wrong-typed name, and the name step sanitises it (#171, #67)', async ({ page }) => {
    const failed: string[] = [];
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));

    await page.addInitScript(save => {
      if (!localStorage.getItem('sna:v1')) localStorage.setItem('sna:v1', save);
    }, JSON.stringify({ v: 1, name: 123, sound: 'yes', tutorialSeen: 'true' }));   // no avatar → not onboarded
    await page.goto('/');
    // Step 1 never reads d.name at all, so the corrupted value cannot crash it — confirmed by the absence of
    // a page error, not by anything visible on this screen.
    await expect(page.locator('.avatar-screen')).toBeVisible();
    expect(failed, `while opening step 1${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);

    // Step 2 is where the corrupted name would actually be read (esc()/hasName()) and rendered.
    await page.click('.avatar-card[data-id="volt"]');
    await page.click('#next');
    await expect(page.locator('#name')).toHaveValue('');   // the corrupted name was dropped, not rendered as "123"
    expect(failed, `while opening the name step${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);
  });

  // Review finding 3: the reader fix is what lets a player reach the topic list on a corrupted save in the
  // first place — before it, they crashed at the map. Finishing a mission there used to throw in recordTopic()/
  // recordAccuracy() instead, since importSave() had written the corruption straight to the stored blob and
  // every writer indexed into it unguarded. Playing an entire mission to completion is the round trip the
  // unit tests (which call the writers directly) cannot stand in for.
  test('guard rail: a full mission still saves stars and coins on a corrupted save', async ({ page }) => {
    test.setTimeout(150_000);
    const failed: string[] = [];
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));

    await seedPlayer(page, 'volt', 'Ada', {
      progress: null, endless: null, sprint: 'not an object', boss: [], memory: undefined, training: 42,
      streak: null, dojo: null,
    });
    await startTopic(page, 'reception', 'r-count');   // matches the known-fast full-mission path above (line 400)
    // The round trip under test is the writers (recordTopic()/recordAccuracy() etc.) not throwing on a
    // corrupted save when a mission ends — not how the mission was played to get there (#749). winMission()
    // reaches `end(true)` the same way, running the exact same write path.
    await winMission(page);
    await expect(page.locator('.results')).toBeVisible();
    expect(failed, `while playing a full mission${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(saved.progress['r-count'].stars).toBeGreaterThan(0);
    expect(saved.coins).toBeGreaterThan(0);
  });

  /**
   * #363: the seeds above carry `dojo: null`, which the record check catches. A `dojo` that IS a record but
   * broken inside was not — and what it takes down first is the **map screen**, before any game starts.
   *
   * `dojoCard()` (`src/ui/home.ts`) runs at boot and reads `carriedStreak(s, s.date)` → `s.streak.last`,
   * `s.done.includes()` and `s.progress[…]`: a strict **superset** of what `applyEvent()` reads at the end
   * of a game. `dojoFor()` rebuilds only a *stale* state, so a record carrying TODAY's date reaches both
   * readers untouched, and the child meets the boot one first — a blank screen with nothing to start.
   *
   * The end-of-game path is real too and lands worse (inside `duel.ts`'s `showResults()`, between
   * `hold(true)` and `overlay.hidden = false`, freezing both arenas) — but no fixture can reach it to be
   * tested: anything that crashes `applyEvent()` has already crashed the map. So this rail asserts the boot,
   * which is both the first symptom and the stronger guard (PR #408 review, B1).
   */
  test('guard rail: a record-shaped but broken `dojo` still renders the map and its Daily Dojo card', async ({ page }) => {
    const failed: string[] = [];
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));

    // The date is computed IN THE PAGE. `today()` is `toISOString().slice(0, 10)`, so a run crossing UTC
    // midnight between a Node-side seed and the assertion would leave a *stale* `dojo` — which `dojoFor()`
    // rolls over, quietly evaporating the reproduction (PR #408 review, note 8). `v: 1` matches
    // `seedPlayer`: the v2→v3 step is what marks a save with an avatar as already onboarded.
    await page.addInitScript(() => {
      if (localStorage.getItem('sna:v1')) return;
      const date = new Date().toISOString().slice(0, 10);
      localStorage.setItem('sna:v1', JSON.stringify({ v: 1, name: 'Ada', avatar: 'volt', year: 'year2', dojo: { date } }));
    });
    await page.goto('/');

    // The map and the card itself — this is the assertion that goes red without the guard, and it names the
    // reader that actually throws.
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('#dojo')).toBeVisible();
    await expect(page.locator('#dojo .dojo-item')).toHaveCount(3);
    // …drawn from a *default* state, not a half-read one: a fresh day has no streak multiplier and the foot
    // offers the set bonus rather than "come back tomorrow".
    await expect(page.locator('#dojo .mult')).toHaveCount(0);
    await expect(page.locator('#dojo .dojo-foot')).toContainText('Finish all three');
    expect(failed, `while landing on the map with a broken dojo${failed.length ? ':\n  ' + failed.join('\n  ') : ''}`).toEqual([]);
  });
});

/**
 * #15 Part A — offline play. The acceptance criterion for the whole feature is behavioural and there is no
 * way to check it without a browser: the service worker, its install, its cache and its fetch handler are all
 * browser machinery, and the unit tests deliberately stop at the two decisions that are not (whether to
 * register, and what goes in the list).
 *
 * `vite preview` serves `dist/`, so this exercises the real generated `dist/sw.js` — including the precache
 * list `scripts/build-sw.mjs` wrote from the real hashed filenames. That is the pairing that goes wrong: a
 * worker whose list is stale installs perfectly and only fails once the network is gone.
 */
test.describe('offline (#15)', () => {
  test('guard rail: the game still loads and plays with the network off', async ({ page, context, baseURL }) => {
    await seedPlayer(page);
    // Wait for the worker to be in control. `ready` resolves on activation, and `controller` is what decides
    // whether the NEXT navigation is served by it — asserting only `ready` would let this test pass on a
    // reload that quietly went to the network.
    await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 30_000 });
    // Then wait for the ONE entry the offline launch cannot do without, by name. Counting entries ("more than
    // five in some cache") would have been satisfied by a half-filled cache, and `waitForFunction` with an
    // async predicate is not a shape worth betting a rail on. `expect.poll` over `page.evaluate` awaits the
    // promise for certain, and what it asks is exactly what the next line needs to be true.
    await expect.poll(async () => page.evaluate(async () => {
      for (const k of await caches.keys()) if (await (await caches.open(k)).match('index.html')) return true;
      return false;
    }), { timeout: 30_000, message: 'the shell must be precached before the network goes' }).toBe(true);

    // Everything the browser refuses or the app complains about while the network is down, so a failure here
    // names its cause instead of leaving "element not found". The first CI run of this rail served the shell
    // (200, asserted below) and then rendered nothing, and no log said which asset never arrived.
    const failed: string[] = [];
    // Provenance, not just success. Every previous version of this rail was satisfiable by Chromium's own
    // HTTP cache, warmed by `seedPlayer` seconds earlier — which is exactly why reverting the `ignoreVary`
    // fix did not reliably turn it red. `fromServiceWorker()` is the only thing that tells the two apart, so
    // "the worker is installed and answers nothing" is now a named failure. (Raised in review of this PR.)
    const fromNetwork: string[] = [];
    // #123 review: the port is now derived (playwright.config.ts), never the bare literal '4173' —
    // that literal here would make this whole provenance check permanently vacuous the moment the
    // derived port stopped being 4173, which is every run by default now. baseURL is the same value
    // the page itself was navigated with, so this stays correct whatever the port derives to.
    page.on('response', r => { if (r.url().startsWith(baseURL!) && !r.fromServiceWorker()) fromNetwork.push(r.url()); });
    page.on('requestfailed', r => failed.push(`request failed: ${r.url()} — ${r.failure()?.errorText}`));
    page.on('pageerror', e => failed.push(`page error: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') failed.push(`console error: ${m.text()}`); });
    const why = () => (failed.length ? `\nwhile offline:\n  ${failed.join('\n  ')}` : '\nwhile offline: nothing failed and nothing was logged');

    await context.setOffline(true);
    const served = await page.reload();
    // Diagnose before asserting. If the worker did not answer the navigation, the next assertion fails with
    // "element not found", which says nothing about why — and that is the one failure this rail is for.
    expect(served?.status(), `the worker, not the network, must have served the reload${why()}`).toBe(200);
    // Generous on purpose: this is a cold start with every byte coming out of Cache Storage, on a CI runner
    // that has already been busy for minutes. The assertion is unchanged; only the patience is.
    // try/catch rather than expect's message argument: that argument is evaluated when the call is made, and
    // everything worth reporting happens during the wait that follows it.
    try {
      await expect(page.locator('.home')).toBeVisible({ timeout: 20_000 });
    } catch (err) {
      throw new Error(`the sky map must render with no network at all${why()}\n\n${(err as Error).message}`);
    }

    // Not just the shell. Three separate cached assets have to have arrived for this screen to be right, and
    // each is checked for what it actually produced rather than for the element existing:
    //   the JS bundle — the map rendered at all, and its islands respond;
    //   an avatar webp — the portrait decoded, so it is art and not a broken image;
    //   the CSS — a rule from the stylesheet is in effect.
    const portrait = page.locator('#change-av img').first();
    await expect(portrait).toBeVisible();
    expect(await portrait.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
      'the avatar art must come from the cache, not a broken image').toBe(true);
    // `.hero { display: flex }` (src/style.css:232) against a <button>'s `inline-block` default. The previous
    // version of this asked `.home` for `display` — and there is no `.home` rule in the stylesheet at all, so
    // a <div>'s UA `block` satisfied it whether or not the CSS ever arrived. (Raised in review of this PR.)
    expect(await page.locator('#change-av').evaluate(el => getComputedStyle(el).display),
      'the stylesheet must have been served from the cache too').toBe('flex');

    await page.click('.island[data-year="reception"]');
    await expect(page.locator('.island-screen'), 'and the game is navigable offline, not just visible').toBeVisible();
    await expect(page.locator('.topic').first()).toBeVisible();

    // Nothing of ours may have failed to load. Google Fonts is allowed to (it is cross-origin and cannot be
    // precached by URL — `src/ui/font.ts` degrades to the fallback face, which is #44's story, not this one).
    const ours = failed.filter(f => f.includes('localhost') || f.includes('127.0.0.1'));
    expect(ours, 'no same-origin request may fail while offline').toEqual([]);
    // The assertion above is necessary and not sufficient: `requestfailed` fires only on a network-level
    // failure, so it says nothing about WHO answered. This one does, and it is the one that fails if the
    // worker stops serving and the HTTP cache quietly covers for it.
    expect(fromNetwork, 'every same-origin response while offline must come from the service worker').toEqual([]);

    await context.setOffline(false);
  });
});

/**
 * #20 slice 2 — "Who is playing?", the profile picker. Slice 1 gave siblings a save each at the storage layer
 * and nothing in the app called it; these are the first tests where two children actually reach their own game.
 *
 * The index shape is `src/storage.ts`'s: `sna:profiles = { v: 1, active, ids }`, profile 1 under the historical
 * `sna:v1` key and the rest under `sna:v1:p2`… — seeded directly rather than walked, the same trade `seedPlayer`
 * makes above, because the walk through onboarding is the *other* tests' subject.
 */
async function seedSiblings(page: Page, active = 'p1') {
  await page.addInitScript(({ index, ada, bo }) => {
    if (!localStorage.getItem('sna:profiles')) {
      localStorage.setItem('sna:v1', ada);
      localStorage.setItem('sna:v1:p2', bo);
      localStorage.setItem('sna:profiles', index);
    }
  }, {
    index: JSON.stringify({ v: 1, active, ids: ['p1', 'p2'] }),
    ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
    bo: JSON.stringify({ v: SAVE_VERSION, name: 'Bo', avatar: 'blaze', coins: 7, spent: 0, onboarded: true }),
  });
}

test.describe('profile picker (#20 slice 2)', () => {
  test('one profile: the launch picker never appears, and boot is unchanged', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');          // asserts `.home` is visible, i.e. boot went straight there
    await expect(page.locator('.profile-screen')).toHaveCount(0);
    // The route still exists for the one child on the device — it is the only way a second one is ever added.
    await page.click('#who');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.avatar-card[data-profile]')).toHaveCount(1);
    await expect(page.locator('#new-ninja')).toBeVisible();
  });

  test('two profiles: the picker comes first and each child keeps their own coins', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.avatar-card[data-profile]')).toHaveCount(2);
    await expect(page.locator('.avatar-card[data-profile="p1"]')).toContainText('Ada');
    await expect(page.locator('.avatar-card[data-profile="p2"]')).toContainText('Bo');

    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('#change-av')).toContainText('Bo');
    await expect(page.locator('#rewards'), "the sibling's coins, not the other child's").toContainText('7');

    // The switch is persisted, not merely rendered: the next launch opens the picker again (two profiles), and
    // the other card leads to a game that kept its own 40 coins through all of it.
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await page.click('.avatar-card[data-profile="p1"]');
    await expect(page.locator('#change-av')).toContainText('Ada');
    await expect(page.locator('#rewards')).toContainText('40');
  });

  /**
   * guard rail (#380 review B1, round 3): a slot in the index with no save behind it — tap ＋ and close the
   * app before a ninja is chosen, "Start again" in the grown-ups screen, or any sibling save the app cannot
   * read — drew `AVATARS[0]`, Volt, because `avatarById` falls back rather than answering "none". On the one
   * screen a pre-reader picks by the picture, an unplayed slot was pixel for pixel a sibling who plays as
   * Volt, and it was labelled "New ninja" — the same two words as the ＋ card beside it, which does something
   * else entirely. Every card in every other test has an avatar, which is why nothing saw it.
   *
   * The tap is asserted too (#380 review note 2): `afterPick()`'s un-onboarded branch was dead in the suite,
   * and it is #67's rule at a second call site — a child who abandons the wizard must be sent back to it,
   * never dropped on the map with an empty profile.
   */
  test('an unplayed slot is drawn as an empty slot, not as another child (#20 slice 2)', async ({ page }) => {
    await page.addInitScript(({ index, ada }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);                 // p2 is in the index with no save key at all
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();

    const played = page.locator('.avatar-card[data-profile="p1"]'), empty = page.locator('.avatar-card[data-profile="p2"]');
    await expect(played.locator('img')).toHaveAttribute('src', /volt/);
    await expect(empty.locator('img'), 'no portrait at all, rather than the first ninja in the list').toHaveCount(0);
    await expect(empty, 'the dashed ＋ figure the ＋ card already means "empty" with').toHaveClass(/new-ninja/);
    await expect(empty.locator('b'), "and words of its own, not the ＋ card's").not.toHaveText('New ninja');
    await expect(page.locator('#new-ninja b')).toHaveText('New ninja');

    // It is still a card, and tapping it goes where that child belongs: the wizard, not the map.
    await empty.click();
    await expect(page.locator('.choose-ninja-screen'), 'an unplayed slot opens the wizard').toBeVisible();
    await expect(page.locator('.home'), 'never the map with an empty profile (#67)').toHaveCount(0);
  });

  /**
   * #431 review item 2. The grown-ups list was fixed (#420/#431) to say *why* a sibling's card is blank —
   * "Saved by a newer version" or "Cannot be read on this device" — rather than "Not started yet", but the
   * picker one screen over kept the flat `{ future; corrupt }` fields it never checked and drew the same two
   * states as an ordinary unplayed slot. A family could read "Not started yet" about a real save with real
   * coins on it, on the one screen a pre-reader picks by. `ProfileCard` moving to a discriminated union makes
   * reading `.onboarded`/`.name` without checking `.state` first a compile error, closing the picker's half of
   * the gap the grown-ups half was already fixed for.
   */
  test("a newer-build or unreadable sibling's card says why on the picker too, not \"Not started yet\" (#431 review item 2)", async ({ page }) => {
    await page.addInitScript(({ index, ada, future, corrupt }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', future);
        localStorage.setItem('sna:v1:p3', corrupt);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2', 'p3'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      future: JSON.stringify({ v: SAVE_VERSION + 1, name: 'Bo', avatar: 'blaze', coins: 99, spent: 0, onboarded: true }),
      corrupt: JSON.stringify({ v: 'banana', name: 'Cass', avatar: 'kai', coins: 500, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();

    const newer = page.locator('.avatar-card[data-profile="p2"]'), unreadable = page.locator('.avatar-card[data-profile="p3"]');
    await expect(newer).toContainText('Saved by a newer version');
    await expect(newer, 'not the sentence an unplayed slot gets').not.toContainText('Not started yet');
    await expect(unreadable).toContainText('Cannot be read on this device');
    await expect(unreadable, 'never "has not played" about 500 coins this build could not parse the version of').not.toContainText('Not started yet');
  });

  /**
   * #681: a corrupt slot is writable, just unreadable, so tapping straight onto it and playing loses whatever
   * was there the moment the very next ordinary save() runs — no confirmation, no distinguishing sentence
   * beyond the label the test above already covers. `future` gets no such gate here: `readOnly` already
   * protects those bytes, so switching onto one costs nothing.
   */
  test('tapping a corrupt card asks first, and only switches once the family confirms (#681)', async ({ page }) => {
    await page.addInitScript(({ index, ada, corrupt, future }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', corrupt);
        localStorage.setItem('sna:v1:p3', future);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2', 'p3'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      corrupt: JSON.stringify({ v: 'banana', name: 'Cass', avatar: 'kai', coins: 500, spent: 0, onboarded: true }),
      future: JSON.stringify({ v: SAVE_VERSION + 1, name: 'Bo', avatar: 'blaze', coins: 99, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();

    // A `future` card gets no gate at all: `readOnly` already protects those bytes (the session runs on
    // defaults, same as `load()` does for any blob it refuses to touch), so the tap switches straight through
    // with no modal, exactly as it did before this fix.
    await page.click('.avatar-card[data-profile="p3"]');
    await expect(page.locator('.prof-modal'), 'a future card is never gated — nothing is lost switching onto one').toHaveCount(0);
    await expect(page.locator('.choose-ninja-screen'), 'a newer-build save reads as unonboarded here too, so it opens the wizard').toBeVisible();
    await page.goto('/');
    await expect(page.locator('.profile-screen'), 'more than one profile: the picker comes first, same as any other launch').toBeVisible();

    await page.click('.avatar-card[data-profile="p2"]');
    // Still the picker, not the map — the tap opens a question, not a game, and it names the slot the same
    // way the card itself does ("Ninja 2": no name survives an unreadable `v`).
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.prof-modal h2')).toHaveText('Play as Ninja 2?');
    await expect(page.locator('.prof-modal')).toContainText('This device cannot read the game saved here');

    // Cancel: no switch happened at all — the index still names Ada active on the next launch.
    await page.click('#corrupt-cancel');
    await expect(page.locator('.prof-modal')).toHaveCount(0);
    await expect(page.locator('.profile-screen'), 'cancelling leaves the family on the picker').toBeVisible();
    await page.goto('/');
    await expect(page.locator('.profile-screen'), 'more than one profile: the picker comes first, same as any other launch').toBeVisible();
    await page.click('.avatar-card[data-profile="p1"]');
    await expect(page.locator('#change-av'), 'cancelling left Ada the active profile').toContainText('Ada');

    // Confirm: the switch goes through, landing on the wizard — a corrupt blob reads as unonboarded, the same
    // as any other unplayed slot (#380 review B1), never a game built on unknown state.
    await page.click('#who');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await page.click('.avatar-card[data-profile="p2"]');
    await page.click('#corrupt-go');
    await expect(page.locator('.choose-ninja-screen')).toBeVisible();
    await expect(page.locator('.home'), 'never a game screen straight off an unreadable save').toHaveCount(0);
  });

  test('a fourth ninja is the last: the New ninja card goes when the device is full', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await expect(page.locator('#new-ninja')).toBeVisible();
    // Two more, each through the real onboarding the card opens — the child's own route, not the grown-ups'.
    for (const [ninja, name] of [['blaze', 'Cass'], ['kai', 'Dee']] as const) {
      await page.click('#new-ninja');
      await expect(page.locator('.choose-ninja-screen'), 'a new ninja runs the normal wizard').toBeVisible();
      await page.click(`.avatar-card[data-id="${ninja}"]`);
      await page.click('#next');
      await page.fill('#name', name);
      await page.click('#go');
      await page.click('#intro-skip');
      await expect(page.locator('.home')).toBeVisible();
      await expect(page.locator('#change-av')).toContainText(name);
      await page.click('#who');
      await expect(page.locator('.profile-screen')).toBeVisible();
    }
    await expect(page.locator('.avatar-card[data-profile]')).toHaveCount(4);
    await expect(page.locator('#new-ninja'), 'four is the most one device holds').toHaveCount(0);

    // #384 item 3: two siblings onboarded through this card must not have merged over the two who were
    // already there — the failure #335 item 1 exists to prevent, asserted end to end rather than inferred.
    await page.click('.avatar-card[data-profile="p1"]');
    await expect(page.locator('#change-av'), "Ada's save survived Cass and Dee being added").toContainText('Ada');
    await expect(page.locator('#rewards')).toContainText('40');
    await page.click('#who');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('#change-av'), "and so did Bo's").toContainText('Bo');
    await expect(page.locator('#rewards')).toContainText('7');
  });

  /**
   * guard rail (#380 review B1, and round 5's B3): the picker pushes no history entry of its own, so whatever
   * entry is current when it opens is what everything leaving it unwinds onto. `renderIntro`'s `history.go(-2)`
   * landed a brand-new Reception profile on the previous child's Year 2 island, or on an empty rewards screen.
   *
   * The 👥 control is on the sky map, which is the root, so the way to reach the picker over a stacked entry is
   * the **boot** path: `history.state` survives a reload, a PWA relaunch or a restored tab, and boot drew the
   * picker wherever the stack happened to be. Round 5's B3 is that door, and one function is now both doors —
   * so this reloads from a stacked screen rather than clicking a button that no longer sits on one.
   */
  for (const from of ['island', 'rewards'] as const) {
    test(`a new ninja added after a reload from the ${from} screen starts on their own sky map (#20 slice 2)`, async ({ page }) => {
      await seedSiblings(page);
      await page.goto('/');
      await page.click('.avatar-card[data-profile="p1"]');
      await expect(page.locator('.home.map')).toBeVisible();

      if (from === 'island') {
        await page.click('.island[data-year="year2"]');
        await expect(page.locator('.island-screen')).toBeVisible();
      } else {
        await page.click('#rewards');
        await expect(page.locator('.home.rewards')).toBeVisible();
      }
      expect(await page.evaluate(() => history.state?.screen ?? null), 'the screen we reload from pushed an entry').toBe(from);

      await page.reload();
      await expect(page.locator('.profile-screen')).toBeVisible();
      expect(await page.evaluate(() => history.state?.screen ?? null), 'and the picker is drawn at the root, not on it').toBeNull();
      await page.click('#new-ninja');
      await expect(page.locator('.choose-ninja-screen')).toBeVisible();
      await page.click('.avatar-card[data-id="kai"]');
      await page.click('#next');
      await page.fill('#name', 'Cass');
      await page.click('#go');
      await page.click('#intro-skip');

      await expect(page.locator('.home.map'), "the new child's own sky map, not the screen the picker was opened from").toBeVisible();
      await expect(page.locator('#change-av')).toContainText('Cass');
      await expect(page.locator('#rewards'), 'and their own empty purse, not the 40 coins of the child they were added from')
        .toHaveAttribute('aria-label', 'Rewards: 0 coins');
    });
  }

  /**
   * guard rail (#380 review B5): opened from the sky map the picker needs a way out. The ＋ card adds a profile
   * for good — nothing deletes one until slice 3 — so without a back control a child who tapped 👥 out of
   * curiosity could only leave by committing to a profile, and the launch picker would then greet them on
   * every boot forever. At launch there is deliberately no back control: the picker is the root screen there,
   * and since round 5's B3 that is *derived* from a screen being on the page rather than passed in by whichever
   * route called — so this test and the two below it are the pair that hold the two halves apart.
   */
  test('the picker opened from the sky map has a way back that adds nobody (#20 slice 2)', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await page.click('#who');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await page.click('#back');
    await expect(page.locator('.home.map')).toBeVisible();
    await expect(page.locator('#change-av'), 'the same child, still playing').toContainText('Ada');

    await page.click('#who');
    await expect(page.locator('.avatar-card[data-profile]'), 'and backing out created nobody').toHaveCount(1);
  });

  /**
   * guard rail (#380 review B3, round 3): "back from the picker leaves the app, exactly as back from the map
   * does" is stated three times — `main.ts`'s route comment, the rail's comment, the docstring above — and
   * was verified by nothing at any layer. It is the property the whole no-history decision rests on, and on
   * the APK hardware back is the primary navigation control, so a stray `enter('profiles')` would send every
   * "chosen, go to the map" straight back here with no way out. The rail can see the two source sites; only
   * this can see what pressing back actually does.
   */
  test('hardware back at the launch picker leaves the app, as it does from the map (#20 slice 2)', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    // Nothing of ours to pop: the picker is the root screen here, so back is the browser's to answer.
    expect(await page.evaluate(() => history.state?.screen ?? null), 'the picker pushed no entry').toBeNull();
    await page.goBack();
    await expect(page.locator('.home'), 'no sibling\'s sky map was entered by the press').toHaveCount(0);
  });

  /**
   * ...**with a history entry behind it**, which is the half the test above cannot see and round 5's B3 lived in
   * (#380 review round 5, B3). After a single `page.goto('/')` the history length is 1, so `page.goBack()` is a
   * no-op and the assertion above cannot fail however the picker is drawn. `history.state` survives a reload,
   * so a pull-to-refresh, PWA relaunch or restored tab from any screen below the map used to draw the *launch*
   * picker — the one that deliberately has no `←` because "back leaves the app" — on top of that screen's
   * entry. One press then dismissed the screen whose whole question is which child is playing, straight into
   * whoever the index last called active: a sibling playing in the other child's game, earning their coins.
   */
  test('...and with a reloaded entry behind it, which is the one that broke (#20 slice 2)', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p2"]');          // Bo is the child the index now calls active
    await expect(page.locator('.home.map')).toBeVisible();
    await page.click('.island[data-year="year2"]');
    await expect(page.locator('.island-screen')).toBeVisible();

    await page.reload();
    await expect(page.locator('.profile-screen'), 'the reload asks who is playing, as a launch does').toBeVisible();
    expect(await page.evaluate(() => history.state?.screen ?? null), "the restored entry is unwound, not drawn on").toBeNull();
    await expect(page.locator('.profile-screen #back'), 'so there is no back control, and none is owed').toHaveCount(0);

    await page.goBack();
    await expect(page.locator('.home'), 'the press leaves the app rather than walking past the question').toHaveCount(0);
    await expect(page.locator('.island-screen'), 'and does not restore the screen the reload came from').toHaveCount(0);
  });

  /**
   * guard rail (#380 review round 5, B1): 👥 was a fourth `.icon-btn` on the shared topbar, and that row was
   * already full to the pixel — on a 390×844 iPhone, this project's own device, the new button's right edge sat
   * at 397.6 with the screen ending at 390, and `document.documentElement.scrollWidth` went from 390 to 398, so
   * the sky map, the island screen and the rewards screen all gained horizontal scroll. The control this checks
   * is not decorative: with one profile the launch picker never appears, so it is the only way a second child
   * is ever added, and a parent hunting for it found two-thirds of a button against the bezel.
   *
   * Nothing pointed `expectFitsViewport` — the rail shape this repo already built for this class of bug (#107,
   * #109, #110) — at the topbar, and the picker's own e2e clicked the button successfully because Playwright
   * clicks an element's centre, which at 374.6 was still on screen.
   */
  test('the sky map, island and rewards screens fit across, control and all (#20 slice 2)', async ({ page }) => {
    // The purse is seeded on purpose, and it is the whole difference between a rail and a decoration: with an
    // empty purse the coin pill reads "🪙 0" and the row has ~10px of slack, so the four-button topbar fitted
    // and this test passed while the bug was in front of it. The review's own fixture — Ada, 40 coins, no
    // streak — is what the measurement was taken against, so it is what this seeds.
    await page.addInitScript(save => {
      if (!localStorage.getItem('sna:v1')) localStorage.setItem('sna:v1', save);
    }, JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }));
    await page.goto('/');
    await expect(page.locator('.home.map')).toBeVisible();
    const vw = page.viewportSize()!.width;
    const who = page.locator('#who');
    await expect(who, 'the way to the picker is on the map, where every screen comes back to').toBeVisible();
    const box = (await who.boundingBox())!;
    expect(Math.round(box.x + box.width), 'the whole control is on screen, not two-thirds of it').toBeLessThanOrEqual(vw);
    expect(box.height, 'and it clears the 44px touch floor (`design-language` §4)').toBeGreaterThanOrEqual(44);
    await expectFitsViewport(page, 'sky map');

    await page.click('.island[data-year="year2"]');
    await expect(page.locator('.island-screen')).toBeVisible();
    await expectFitsViewport(page, 'island screen');

    await page.goBack();
    await page.click('#rewards');
    await expect(page.locator('.home.rewards')).toBeVisible();
    await expectFitsViewport(page, 'rewards screen');
  });

  /**
   * guard rail (#414): the same topbar row, on the two widths #20 slice 2's own test never measured — a 320px
   * phone, and a 360px one once the coin pill carries four digits and a streak. Measured on `main`, `#spk`'s
   * right edge sat at 344 against a 320px viewport (24px off) and, with a four-figure purse and a streak, at
   * 388 against 360 (28px off) — a child on a small phone saw the read-aloud button sliced by the screen edge,
   * with horizontal scroll on every screen the shared topbar appears on. The empty-purse case at 360px happened
   * to fit on `main` (344/360), so both purses are checked at both widths rather than assuming one implies the
   * other. A five-figure purse (#510) is checked too — `capDigits()` caps the pill's digits at "9999+" so a
   * lifetime total that outgrows four figures never reopens this same overflow.
   */
  test('the topbar fits a 320px and a 360px phone, empty/four-figure/five-figure purses with a streak (#414, #510)', async ({ page }) => {
    for (const [w, h] of [[320, 568], [360, 640]] as const) {
      // #510: a five-figure purse — `capDigits()` caps the pill's digits at "9999+" so this stays bounded.
      for (const purse of [{ coins: 40, days: 0 }, { coins: 1250, days: 12 }, { coins: 12345, days: 12 }]) {
        await page.addInitScript(save => {
          localStorage.removeItem('sna:v1');
          localStorage.setItem('sna:v1', save);
        }, JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: purse.coins, spent: 0, onboarded: true, streak: { last: '', days: purse.days } }));
        await page.setViewportSize({ width: w, height: h });
        await page.goto('/');
        await expect(page.locator('.home.map')).toBeVisible();
        const spk = await page.locator('#spk').boundingBox();
        expect(spk!.x + spk!.width, `${w}x${h}, ${purse.coins} coins/${purse.days}-day streak: the read-aloud button is sliced by the screen edge`)
          .toBeLessThanOrEqual(w);
        expect(spk!.height, 'and it still clears the 44px touch floor (`design-language` §4)').toBeGreaterThanOrEqual(44);
        // round 3 review, B1: `.icon-btn` had no `flex-shrink: 0`, so once `.hero` hit its own floor the
        // remaining deficit shrank #snd/#spk below the 44px touch floor (measured 41.5px) with no overflow to
        // catch it — height alone can't see a width-only shrink, so both buttons' width is checked too.
        expect(spk!.width, 'and the read-aloud button keeps its 44px width, not just its height').toBeGreaterThanOrEqual(44);
        const snd = await page.locator('#snd').boundingBox();
        expect(snd!.width, `${w}x${h}, ${purse.coins} coins/${purse.days}-day streak: the mute button is squeezed under the touch floor`)
          .toBeGreaterThanOrEqual(44);
        // round 1 review, B1: `.hero`'s `min-width: 0` alone let the shrink pressure fall on the fixed-size
        // portrait too (54px -> 12px at this exact scenario), not just on the text it was meant for.
        const portrait = await page.locator('.hero .portrait').boundingBox();
        expect(portrait!.width, `${w}x${h}, ${purse.coins} coins/${purse.days}-day streak: the ninja's portrait is squeezed instead of the text`)
          .toBeGreaterThanOrEqual(53);
        // round 2 review, B1: pinning the portrait moved 100% of the remaining shrink onto the identity text,
        // which collapsed to 0×0 (invisible, not truncated) at this exact scenario. The child's own name is
        // #414's explicit "name last" priority, so the name has to render at a non-zero width everywhere.
        const heroName = await page.locator('.hero b').boundingBox();
        expect(heroName!.width, `${w}x${h}, ${purse.coins} coins/${purse.days}-day streak: the ninja's name has vanished, not just truncated`)
          .toBeGreaterThan(0);
        // #510: a five-figure purse must not reopen the topbar overflow — the pill's digits are capped, not
        // whatever `coins` happens to be, so the string itself never grows past a bounded width.
        expect(await page.locator('.coin-pill b').textContent(), `${purse.coins} coins: the pill must show the real balance under four figures and a bounded "9999+" over it`)
          .toBe(purse.coins > 9999 ? '9999+' : String(purse.coins));
        await expectFitsViewport(page, `sky map at ${w}x${h}, ${purse.coins} coins/${purse.days}-day streak`);
      }
    }
  });

  /**
   * guard rail (#769): the same #414 shape, on the shop's own `.isl-head` row — the one `.isl-head` screen with
   * a third row-mate (`.coin-pill`) competing for width, so the back button shrank below its 44px floor on
   * 320/360px phones with a four/five-figure balance where the other `.isl-head` screens (icon + text only)
   * were never at risk.
   */
  test('the shop back button keeps its 44px floor at 320px and 360px with a four- and five-figure balance (#769)', async ({ page }) => {
    test.slow();   // four navigations, each waiting on the blocked Google Fonts stylesheet in the sandbox (#69's own note)
    for (const [w, h] of [[320, 568], [360, 640]] as const) {
      for (const coins of [1250, 12345]) {
        await page.addInitScript(save => {
          localStorage.removeItem('sna:v1');
          localStorage.setItem('sna:v1', save);
        }, JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins, spent: 0, onboarded: true }));
        await page.setViewportSize({ width: w, height: h });
        await page.goto('/');
        await expect(page.locator('.home.map')).toBeVisible();
        await page.click('#rewards'); await page.click('#shop');
        await expect(page.locator('.shop')).toBeVisible();
        await expect(page.locator('#back')).toBeVisible();
        const back = await page.locator('#back').boundingBox();
        expect(back!.x, `${w}x${h}, ${coins} coins: the back button's left edge is off-screen`).toBeGreaterThanOrEqual(0);
        expect(back!.width, `${w}x${h}, ${coins} coins: the back button is squeezed under the 44px touch floor`).toBeGreaterThanOrEqual(44);
        expect(back!.height, 'and its height (design-language §4 touch floor)').toBeGreaterThanOrEqual(44);
        await expect(page.locator('#balance b')).toHaveText(coins > 9999 ? '9999+' : String(coins));
        await expectFitsViewport(page, `shop at ${w}x${h}, ${coins} coins`);
        // main.ts's history.state survives a reload the same way it survives a relaunch (its own comment) — pop
        // back to the map so the next iteration's `page.goto('/')` lands on `.home.map`, not the screen this one leaves open.
        await page.click('#back'); await expect(page.locator('.rewards')).toBeVisible();
        await page.click('#back'); await expect(page.locator('.home.map')).toBeVisible();
      }
    }
  });

  /**
   * guard rail (#380 review B1 and B2), and the one fixture that holds both. A device whose store reads but
   * refuses writes is a decision this repo has already made twice — #151's `writeFailed`, #232's read-only
   * latch, `parents.ts`'s "This device is not saving progress right now" — and the answer is always that the
   * game degrades rather than stops. Before the picker, such a device booted to the sky map and the child
   * played unsaved.
   *
   * B1: `setActiveProfile` wrote the index even when `id` was already active, so every card on the launch
   * picker was refused — including the child's own — and the launch picker deliberately draws no back
   * control. Three cards, three refusals, no fourth thing to tap: the game became unreachable.
   *
   * B2: nothing at any layer rendered this screen, so both handlers' `refuse(...)` calls were untested code.
   * Deleting them left `tsc` clean and the whole suite green while a refused tap did nothing at all — no
   * hint, no sound, no spoken sentence — which to a pre-reader is indistinguishable from a broken game. The
   * unit rail can only read `refuse`'s *definition*; this is what reads the call.
   */
  test('a refusing store: the refusals are spoken, and the child still reaches their own game (#20 slice 2)', async ({ page }) => {
    await seedSiblings(page);
    await captureSpeech(page);
    await refuseWrites(page);
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.profile-screen #back'), 'no way out but a card, which is why one of them must work').toHaveCount(0);

    // The sibling's card is honestly refused: that switch genuinely cannot be persisted, and the next launch
    // would put the child back on their own game with no explanation.
    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('.profile-screen'), "and the child is not dropped into their sibling's game").toBeVisible();
    await expect(page.locator('#who-hint')).toHaveText('This browser will not let the game save, so it cannot swap ninja. 😕');
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []), { message: 'read aloud, not only printed' })
      .toContain('This browser will not let the game save, so it cannot swap ninja. 😕');

    // "New ninja" the same, and with its own sentence — the two refusals are not one message (#335 item 2).
    await page.click('#new-ninja');
    await expect(page.locator('#who-hint')).toHaveText('This browser will not let the game save, so a new ninja cannot be added. 😕');
    await expect.poll(() => page.evaluate(() => window.__spoken ?? []))
      .toContain('This browser will not let the game save, so a new ninja cannot be added. 😕');

    // ...and their own card lets them through to a game that plays unsaved, as the device did before #20.
    await page.click('.avatar-card[data-profile="p1"]');
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator('#change-av'), 'their own save, read from their own slot').toContainText('Ada');
    await expect(page.locator('#rewards')).toContainText('40');
  });

  test('the launch picker has no back control — it is the root screen (#20 slice 2)', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await expect(page.locator('.profile-screen #back'), 'back from the root leaves the app, as it does from the map').toHaveCount(0);
  });
});

/**
 * #20 slice 3 — rename and remove, from behind the grown-ups gate. Slice 1 gave each sibling a save and slice 2
 * a way to reach it; this is the first time a family can take a slot back, or fix a name typed by a five-year
 * old. Reuses `seedSiblings` above, so the index shape is stated in exactly one place.
 */
test.describe('ninjas on this device (#20 slice 3)', () => {
  test('a grown-up renames a sibling without leaving the dashboard, and the picker agrees', async ({ page }) => {
    await seedSiblings(page);                      // Ada in p1 (active, 40 coins), Bo in p2
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    await expect(page.locator('.p-prof')).toHaveCount(2);
    await expect(page.locator('.p-prof[data-prof="p2"]')).toContainText('Bo');

    await page.fill('.p-prof-in[data-name="p2"]', 'Bobby');
    await page.click('button[data-rename="p2"]');
    await expect(page.locator('#prof-msg')).toHaveText('Renamed to Bobby.');
    // #426: the redraw this confirmation follows resets scroll to the top, and #prof-msg sits below the
    // stats grid and topic tables — off screen exactly when it has something to say.
    await expect(page.locator('#prof-msg')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.p-prof[data-prof="p2"] b'), 'the row redraws from the store').toHaveText('Bobby');
    await expect(page.locator('.parents-dash'), 'and the child playing is untouched — the heading is still theirs').toContainText('Ada');

    // The rename is persisted, not merely rendered: it is on the launch picker at the next boot, and Bo's own
    // coins came through with it.
    await page.goto('/');
    await expect(page.locator('.avatar-card[data-profile="p2"]')).toContainText('Bobby');
    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('#change-av')).toContainText('Bobby');
    await expect(page.locator('#rewards'), 'a rename is one field, not a reset').toContainText('7');
  });

  test("renaming the child holding the device changes the screens they are looking at", async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await expect(page.locator('.p-prof'), 'one profile is still a row — a name is worth fixing on any device').toHaveCount(1);
    await expect(page.locator('button[data-del="p1"]'), 'but the only ninja has no Remove: that is "Start again"').toHaveCount(0);
    await page.fill('.p-prof-in[data-name="p1"]', 'Ada Two');
    await page.click('button[data-rename="p1"]');
    await expect(page.locator('#prof-msg')).toHaveText('Renamed to Ada Two.');
    await expect(page.locator('.parents-dash'), 'the dashboard heading is drawn from the same save').toContainText('Ada Two');
    await page.click('.parents #back');
    await expect(page.locator('#change-av'), 'and so is the map, without a reload').toContainText('Ada Two');
  });

  /**
   * #431 review, "test coverage" section, last bullet: `renameProfile`'s success message is built from
   * `r.name` — the name **as stored**, trimmed and truncated by `cleanName` — not from the input's raw value,
   * because that is what the row redraws with. Every rename test above types a name with no leading or
   * trailing space and well under `NAME_MAX`, so `r.name` and `input.value` are identical strings and
   * swapping one for the other in `profMsg`'s call would still pass them.
   *
   * Two ways to pull them apart, both exercised here: padding with spaces (kept under `maxlength` so the
   * browser's own fill pipeline never clips it), and a name past `NAME_MAX` set directly on the input's
   * `.value` — `page.fill` goes through the same input pipeline as typing and is itself clipped at
   * `maxlength`, so genuinely exceeding it needs the paste-equivalent `NAME_MAX`'s own docstring names as
   * the way past a browser courtesy.
   */
  test('the rename confirmation names the stored name, not what was typed', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await page.fill('.p-prof-in[data-name="p1"]', '  Bobby  ');
    await page.click('button[data-rename="p1"]');
    await expect(page.locator('#prof-msg')).toHaveText('Renamed to Bobby.');
    await expect(page.locator('.parents-dash')).toContainText('Bobby');

    // Past NAME_MAX (14): trim then a 14-grapheme cut — 'Alexanderis The Great' → 'Alexanderis Th'.
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('.p-prof-in[data-name="p1"]')!;
      input.value = '  Alexanderis The Great  ';
    });
    await page.click('button[data-rename="p1"]');
    await expect(page.locator('#prof-msg')).toHaveText('Renamed to Alexanderis Th.');
    await expect(page.locator('.parents-dash')).toContainText('Alexanderis Th');
  });

  test('a blank name is refused, and the refusal says so rather than clearing the row', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await openGrownUps(page);
    await page.fill('.p-prof-in[data-name="p1"]', '   ');
    const beforeClick = await page.evaluate(() => window.scrollY);
    await page.click('button[data-rename="p1"]');
    await expect(page.locator('#prof-msg')).toHaveText('A ninja needs a name — type one in first.');
    // #426: a refusal never redraws, so profMsg's scroll:false is the one deliberate exception to its
    // default scroll-into-view — pinned by measuring the jump rather than asserting exact equality, since
    // Playwright's own click-into-view already moves the page a little (measured: ~13px here) before this
    // runs. `scrollIntoView({ block: 'center' })` firing moves it far past that (measured: ~370px).
    const afterClick = await page.evaluate(() => window.scrollY);
    expect(Math.abs(afterClick - beforeClick), 'a refusal that never redraws must not jump the page to centre the message').toBeLessThan(50);
    await expect(page.locator('#prof-msg')).toHaveClass(/bad/);
    await expect(page.locator('.p-prof[data-prof="p1"] b')).toHaveText('Ada');
  });

  test('removing a sibling asks first, and cancelling changes nothing', async ({ page }) => {
    await seedSiblings(page);
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    await page.click('button[data-del="p2"]');
    await expect(page.locator('.prof-modal h2'), 'named, so a grown-up can see which child this is').toHaveText('Remove Bo?');
    await page.click('#prof-cancel');
    await expect(page.locator('.prof-modal')).toHaveCount(0);
    await expect(page.locator('.p-prof')).toHaveCount(2);

    // Confirming removes the row, stays on the dashboard — this is not the child who is playing — and frees
    // the slot for a new ninja.
    await page.click('button[data-del="p2"]');
    await page.click('#prof-go');
    await expect(page.locator('.prof-modal')).toHaveCount(0);
    await expect(page.locator('.parents-dash'), 'the grown-up is still where they were').toBeVisible();
    await expect(page.locator('#prof-msg')).toHaveText('Bo was removed from this device.');
    await expect(page.locator('.p-prof')).toHaveCount(1);
    await expect(page.locator('button[data-del="p1"]'), 'and the last one left cannot be removed either').toHaveCount(0);

    // Gone from the store, not only from the list: one profile boots straight to the map, and the slot is reusable.
    await page.goto('/');
    await expect(page.locator('.profile-screen'), 'one profile, so no launch picker').toHaveCount(0);
    await expect(page.locator('#change-av')).toContainText('Ada');
    await page.click('#who');
    await expect(page.locator('.avatar-card[data-profile]')).toHaveCount(1);
    await expect(page.locator('#new-ninja'), 'the freed slot is genuinely free').toBeVisible();
  });

  /**
   * The one navigation rule slice 3 adds: a grown-up who removes the ninja this session is playing cannot be
   * left on a dashboard drawn from a save that no longer exists. Where they land is the boot decision re-run
   * (`main.ts`'s `relaunch`) — the picker while two or more profiles remain.
   */
  test('removing the child this session is playing lands on the picker, not on their empty dashboard', async ({ page }) => {
    await page.addInitScript(({ index, ada, bo, cass }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', bo);
        localStorage.setItem('sna:v1:p3', cass);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p2', ids: ['p1', 'p2', 'p3'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      bo: JSON.stringify({ v: SAVE_VERSION, name: 'Bo', avatar: 'blaze', coins: 7, spent: 0, onboarded: true }),
      cass: JSON.stringify({ v: SAVE_VERSION, name: 'Cass', avatar: 'terra', coins: 3, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('#change-av')).toContainText('Bo');
    await openGrownUps(page);
    await page.click('button[data-del="p2"]');
    await page.click('#prof-go');
    await expect(page.locator('.profile-screen'), 'two children left, so the launch picker is the honest answer').toBeVisible();
    await expect(page.locator('.avatar-card[data-profile]')).toHaveCount(2);
    await expect(page.locator('.avatar-card[data-profile="p2"]')).toHaveCount(0);
    // **And it is the LAUNCH picker, with no way past the question** (#420 review B1). `relaunch()` draws on
    // top of the grown-ups screen, so `screenDrawn()` answered true and the picker got a `←`: one tap put the
    // remaining sibling into whoever the index called active — nobody chose them — earning that child's coins
    // and stars. The same defect #380 round 5 B3 spent a round fixing, by a new door. Slice 2 asserts this
    // three times for the boot picker; the post-delete one is the same screen and needs the same assertion.
    await expect(page.locator('.profile-screen #back'), 'no way out but choosing a child (#420 B1)').toHaveCount(0);
    // And the siblings' saves are theirs, not Bo's written over one of them on the way out.
    await page.click('.avatar-card[data-profile="p1"]');
    await expect(page.locator('#change-av')).toContainText('Ada');
    await expect(page.locator('#rewards')).toContainText('40');
  });

  /**
   * `relaunch()`'s other two branches, which nothing reached (#420 review note 5): with **two** profiles a
   * self-delete leaves one, so there is no picker to draw and the remaining child's own screen is the answer.
   * That is the shape most family tablets take, and replacing `nav.launch()` with `drawDash()` left every unit
   * test green.
   */
  test('with two profiles, removing the one playing lands on the sibling’s own map (#20 slice 3)', async ({ page }) => {
    await seedSiblings(page, 'p2');                 // Ada in p1 (40 coins), Bo in p2 and active
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p2"]');
    await expect(page.locator('#change-av')).toContainText('Bo');
    await openGrownUps(page);
    await page.click('button[data-del="p2"]');
    await page.click('#prof-go');
    await expect(page.locator('.profile-screen'), 'one child left, so no picker to choose from').toHaveCount(0);
    await expect(page.locator('.home'), "and not the dashboard of a save that no longer exists").toBeVisible();
    await expect(page.locator('#change-av')).toContainText('Ada');
    await expect(page.locator('#rewards'), "Ada's own coins, not Bo's written over them").toContainText('40');
  });

  test('...and onto onboarding when the profile left has never been played (#20 slice 3)', async ({ page }) => {
    // p1 is a slot the ＋ card made and nothing ever played; p2 is Bo, active and playing.
    await page.addInitScript(({ index, bo }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1:p2', bo);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p2', ids: ['p1', 'p2'] }),
      bo: JSON.stringify({ v: SAVE_VERSION, name: 'Bo', avatar: 'blaze', coins: 7, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p2"]');
    await openGrownUps(page);
    await page.click('button[data-del="p2"]');
    await page.click('#prof-go');
    await expect(page.locator('.avatar-screen'), 'the wizard, because the slot left has no game yet').toBeVisible();
    await expect(page.locator('.home'), 'never the map with an empty profile (#67, #115)').toHaveCount(0);
  });

  /**
   * #420 review B2. `profileCard` blanks a save a newer build wrote, so the row drew ＋ / "Ninja 2" /
   * "Not started yet" / "No name yet — this ninja has not played" beside a Remove button — and the tap
   * destroyed 99 coins and all of that child's progress. Reachable by an APK rollback, a sideloaded older
   * build or a stale service worker: #232's whole scenario. The row must stop claiming the wrong reason, and
   * must not offer the tap.
   */
  test('a sibling’s newer-build save is not offered for renaming or removal, and says why (#20 slice 3)', async ({ page }) => {
    await page.addInitScript(({ index, ada, future }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', future);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      future: JSON.stringify({ v: SAVE_VERSION + 1, name: 'Bo', avatar: 'blaze', coins: 99, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    const newer = page.locator('.p-prof[data-prof="p2"]');
    await expect(newer).toContainText('Saved by a newer version');
    await expect(newer, 'and never "this ninja has not played" about bytes it cannot read').not.toContainText('has not played');
    await expect(newer.locator('.p-prof-in'), 'no rename').toHaveCount(0);
    await expect(page.locator('button[data-del="p2"]'), 'and no Remove — 99 coins are behind it').toHaveCount(0);
    await expect(newer).toContainText('Open the game on the other device');
    // The bytes are still there, which is the whole point: the other device still reads them.
    expect(await page.evaluate(() => localStorage.getItem('sna:v1:p2'))).toContain('99');
  });

  /**
   * #431 review item 3. A `v` no build ever wrote is a different blank than `future` — `load()` resets over
   * it, so it is not a newer build's save the family must open elsewhere — but it used to draw exactly like
   * an unplayed slot, and Remove reported success on a real name and coins the row had just claimed did not
   * exist. Unlike `future`, Remove stays on offer here (`load()` would reset over the slot anyway); only the
   * wording must stop claiming the ninja never played.
   */
  test('a save with an unreadable version says it cannot be read, not that the ninja never played, and stays removable', async ({ page }) => {
    await page.addInitScript(({ index, ada, broken }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', broken);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      broken: JSON.stringify({ v: 'banana', name: 'Bo', avatar: 'blaze', coins: 500, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    const unreadable = page.locator('.p-prof[data-prof="p2"]');
    await expect(unreadable).toContainText('Cannot be read on this device');
    await expect(unreadable, 'never "has not played" about 500 coins this build could not parse the version of')
      .not.toContainText('has not played');
    await expect(unreadable, 'and never the "newer version" sentence — nothing else is waiting for this save').not.toContainText('newer version');
    await expect(unreadable.locator('.p-prof-in'), 'no name to change').toHaveCount(0);
    await expect(page.locator('button[data-del="p2"]'), 'unlike a future save, this slot can still be taken back').toHaveCount(1);
    await page.click('button[data-del="p2"]');
    await page.click('#prof-go');
    await expect(page.locator('.p-prof')).toHaveCount(1);
  });

  /**
   * #446. The row above withholds Remove on the *future* slot itself — 99 coins behind it — but that alone
   * still let a grown-up remove the *readable* sibling and strand the family: with p2 unreadable by this
   * build, taking p1 out leaves an index whose one remaining id resolves to a save this build cannot open,
   * which sends the device into the first-run wizard over a store `readOnly` latches shut. Nothing typed into
   * that wizard is ever kept, so the family is stuck until the other device or an update comes back.
   */
  test('removing the readable ninja is withheld when the only sibling is a newer-build save (#446)', async ({ page }) => {
    await page.addInitScript(({ index, ada, future }) => {
      if (!localStorage.getItem('sna:profiles')) {
        localStorage.setItem('sna:v1', ada);
        localStorage.setItem('sna:v1:p2', future);
        localStorage.setItem('sna:profiles', index);
      }
    }, {
      index: JSON.stringify({ v: 1, active: 'p1', ids: ['p1', 'p2'] }),
      ada: JSON.stringify({ v: SAVE_VERSION, name: 'Ada', avatar: 'volt', coins: 40, spent: 0, onboarded: true }),
      future: JSON.stringify({ v: SAVE_VERSION + 1, name: 'Bo', avatar: 'blaze', coins: 99, spent: 0, onboarded: true }),
    });
    await page.goto('/');
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    // p1 is readable and has a sibling, but that sibling is the only one and it is `future` — stranded.
    await expect(page.locator('button[data-del="p1"]'), 'removing Ada would leave only Bo\'s unreadable save').toHaveCount(0);
    await expect(page.locator('button[data-del="p2"]'), 'the future slot is still withheld on its own terms too').toHaveCount(0);
  });

  /**
   * The grown-ups list draws a slot the picker's ＋ created and nothing ever played — the same state #380
   * review B1 was about, one screen over. It must not offer a rename it would refuse, and it must still be
   * removable, because that is the only way the family gets the slot back.
   */
  test('an unplayed slot says so instead of offering a rename, and can still be removed', async ({ page }) => {
    await seedPlayer(page, 'volt', 'Ada');
    await page.click('#who');
    await page.click('#new-ninja');
    await expect(page.locator('.avatar-screen'), 'the ＋ card runs the wizard').toBeVisible();
    // Leave the wizard before a ninja is chosen: the slot is in the index with no save behind it.
    await page.goto('/');
    await expect(page.locator('.profile-screen')).toBeVisible();
    await page.click('.avatar-card[data-profile="p1"]');
    await openGrownUps(page);
    const unplayed = page.locator('.p-prof[data-prof="p2"]');
    await expect(unplayed).toContainText('Ninja 2');
    await expect(unplayed).toContainText('Not started yet');
    await expect(unplayed.locator('.p-prof-in'), 'no name to change').toHaveCount(0);
    await expect(unplayed).toContainText('No name yet');
    await page.click('button[data-del="p2"]');
    await expect(page.locator('.prof-modal h2')).toHaveText('Remove Ninja 2?');
    await page.click('#prof-go');
    await expect(page.locator('.p-prof')).toHaveCount(1);
    await page.goto('/');
    await expect(page.locator('.profile-screen'), 'back to a one-profile device').toHaveCount(0);
    await expect(page.locator('#change-av')).toContainText('Ada');
  });
});

/**
 * #684 — a real, rotating 3-D solid on the question side of the two 3-D Shapes topics, rendered by three.js
 * from a lazy chunk. The `solid()` hook reports name / frames / WebGL so the tests never read pixels.
 *
 * The draw is pinned, not sampled (the #278 rule): at d1 both generators only ever ask "Which is a …?" — no
 * visual — and from d2 `y2Shapes` reaches its counting card when `rng() < 0.4` is false, picking `SHAPES_3D[5]`
 * (the cuboid) at `rng() = 0.9`. Stage 1 is cleared with the real rng, then the session's rng is pinned before
 * "Next" so stage 2's first card is deterministic. `rng` is TS-private on `Session`, hence the cast.
 */
// #713 decision 5: every game project starts with the grown-ups' 3-D setting stored as `off` (`THREE_OFF` in
// playwright.config.ts). Proved here, outside any override, so a config that stops applying it fails loudly.
test('the game projects start with 3-D off, as a grown-up would set it (#713 decision 5)', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => localStorage.getItem('sna:three'))).toBe('off');
});

test.describe('3-D solids on the 3-D Shapes cards (#684)', () => {
  // The one flag-on group (#713 decision 5): the game projects start with 3-D off (`THREE_OFF` in
  // playwright.config.ts); these tests are about the 3-D path, so they start from the default, `auto`, which
  // headless Chromium passes (WebGL2, enough memory, no reduced motion).
  test.use({ storageState: NO_STORED_STATE });
  test('a Year 2 shapes card shows a rotating WebGL solid where the emoji was, and nothing else does', async ({ page }) => {
    test.setTimeout(90_000);
    await seedPlayer(page);
    const chunks: string[] = [];   // the lazy chunk's requests: one per screen, the first time a solid is wanted
    page.on('request', r => { if (/solids-.*\.js/.test(r.url())) chunks.push(r.url()); });
    await startTopic(page, 'year2', 'y2-shapes');
    // Stage 1: "Which is a …?" has no card visual, so no card solid — its bubbles carry the solids instead.
    expect(await page.evaluate(() => window.__sna.solid())).toBeNull();
    expect(await page.locator('#vis canvas').count()).toBe(0);
    const perStage = await page.evaluate(() => window.__sna.session.perStage);
    await answerAll(page, perStage);
    await expect(page.locator('.celebrate')).toBeVisible();
    expect(chunks, 'the bubbles of stage 1 already asked for three, once').toHaveLength(1);
    await page.evaluate(() => { (window.__sna.session as any).rng = () => 0.9; });
    await page.click('#next');
    await page.waitForFunction(() => window.__sna.state().stage === 2);
    expect(await state(page)).toMatchObject({ prompt: 'How many flat faces has a cuboid?' });
    await page.waitForFunction(() => (window.__sna.solid()?.frames ?? 0) > 5, null, { timeout: 20_000 });
    const solid = await page.evaluate(() => window.__sna.solid());
    expect(solid).toMatchObject({ name: 'cuboid', webgl: true, error: null, beat: 'pop' });   // #740: it pops in
    expect(chunks, 'the card reuses the screen\'s one renderer: no second download, no second GL context').toHaveLength(1);
    // The canvas replaced the emoji card rather than sitting beside it, and it keeps drawing.
    expect(await page.locator('#vis .wordcard').count()).toBe(0);
    await expect(page.locator('#vis .solid canvas')).toBeVisible();
    await page.waitForFunction(f => (window.__sna.solid()?.frames ?? 0) > f + 5, solid!.frames);
    // Layout: the card with a solid still leaves the arena most of the phone, and the bubbles are not shrunk —
    // a bubble's radius comes from its label, never from the card above it.
    await waitForTarget(page);
    const m = await page.evaluate(() => ({
      card: (document.querySelector('.qcard') as HTMLElement).getBoundingClientRect().bottom,
      H: window.innerHeight, r: Math.max(...window.__sna.bubbles().map(b => b.r)),
    }));
    console.log(`[#684 layout] card bottom=${m.card.toFixed(0)} of ${m.H}, bubble r=${m.r}`);
    expect(m.card).toBeLessThanOrEqual(m.H * 0.5);
    expect(m.r).toBeGreaterThanOrEqual(30);
    // A drag turns the solid and is NOT a tap on the card (which reads the question again); a plain tap still is.
    const box = (await page.locator('#vis .solid canvas').boundingBox())!;
    const spun = await page.evaluate(() => window.__sna.solid()!.frames);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2); await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(box.x + box.width * (0.3 + 0.08 * i), box.y + box.height / 2);
    await page.mouse.up();
    expect(await page.evaluate(() => document.querySelector('.qcard')!.classList.contains('pulse'))).toBe(false);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await page.evaluate(() => document.querySelector('.qcard')!.classList.contains('pulse'))).toBe(true);
    expect(await page.evaluate(() => window.__sna.solid()!.frames)).toBeGreaterThan(spun);
    // #740: a right answer cheers the card's solid. Answered and read in one step, before the next question can
    // swap the card and pop a new solid in.
    expect(await page.evaluate(() => { const hit = window.__sna.answer(); return { hit, beat: window.__sna.solid()?.beat }; })).toEqual({ hit: true, beat: 'cheer' });
  });

  test('guard rail: leaving the play screen releases the solid\'s WebGL context with the arena', async ({ page }) => {
    test.setTimeout(90_000);
    await seedPlayer(page);
    await startTopic(page, 'year2', 'y2-shapes');
    const perStage = await page.evaluate(() => window.__sna.session.perStage);
    await answerAll(page, perStage);
    await page.evaluate(() => { (window.__sna.session as any).rng = () => 0.9; });
    await page.click('#next');
    await page.waitForFunction(() => (window.__sna.solid()?.frames ?? 0) > 5, null, { timeout: 20_000 });
    // A GL context per play screen would hit the browser's context cap after a few play → back → play round
    // trips (the #73 teardown incident, one canvas over). `destroy()` forces the context lost; the canvas is
    // kept by hand so the loss can be read after the screen is gone.
    await page.evaluate(() => { (window as any).__deadSolid = document.querySelector('#vis .solid canvas'); history.back(); });   // #887: first back pauses
    await expect(page.locator('#resume')).toBeVisible();
    await page.evaluate(() => history.back());                   // second back actually leaves
    await expect(page.locator('.island-screen')).toBeVisible();
    const after = await page.evaluate(() => {
      const c = (window as any).__deadSolid as HTMLCanvasElement;
      const gl = c.getContext('webgl2') ?? c.getContext('webgl');
      return { lost: gl ? gl.isContextLost() : 'no context', attached: document.contains(c), sna: typeof window.__sna };
    });
    expect(after).toEqual({ lost: true, attached: false, sna: 'undefined' });
  });

  test('a "Which is a …?" wave spins a tinted solid inside every shape bubble, and keeps the arena at speed', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-shapes3d');   // Year 1, stage 1 = d1: every card is "Which is a …?", glyph bubbles
    await waitForTarget(page);
    const want = await page.evaluate(() => window.__sna.session.current!.options);
    await page.waitForFunction(() => (window.__sna.solidArt()?.draws ?? 0) > 20, null, { timeout: 20_000 });
    const art = await page.evaluate(() => window.__sna.solidArt()!);
    expect(art.error).toBeNull();
    const GLYPH: Record<string, string> = { '🎲': 'cube', '⚽': 'sphere', '🥫': 'cylinder', '🍦': 'cone', '🔺': 'pyramid', '🧱': 'cuboid' };
    for (const g of want) expect(art.ready, `${g} has a baked spin sheet`).toContain(GLYPH[g]);
    expect(await page.evaluate(() => window.__sna.solid())).toBeNull();   // no card solid on these questions
    // Frames AND the arena clock, measured while the art bubbles fly (#73's lesson): the first cut of this drew
    // 60 rAF frames a second while each took long enough that the arena clock ran at 0.4× — bubbles fell before
    // a child could reach them. Bubble art is a `drawImage` per bubble, never a GL render.
    const [fps, ratio, drew] = await page.evaluate(() => new Promise<[number, number, number]>(res => {
      const a = window.__sna.arena!, t0 = a.time, w0 = performance.now(), d0 = window.__sna.solidArt()!.draws; let n = 0;
      const tick = () => { n++; const el = performance.now() - w0;
        if (el < 2000) requestAnimationFrame(tick); else res([n / (el / 1000), (a.time - t0) / (el / 1000), window.__sna.solidArt()!.draws - d0]); };
      requestAnimationFrame(tick);
    }));
    console.log(`[#684 bubble art] fps=${fps.toFixed(1)} ratio=${ratio.toFixed(2)} art draws=${drew} ready=${art.ready.join(',')}`);
    expect(fps).toBeGreaterThan(30);     // FPS_FLOOR in the rail above; the arena's own 60.4 clean
    expect(ratio).toBeGreaterThan(0.8);  // and the arena clock keeps up with the wall clock
    // Slicing still keys on the glyph label, art or not: the next wave is answered through the usual hook.
    await waitForTarget(page);
    expect(await answer(page)).toBe(true);
  });

  // The owner, in session, 2026-09-25: "with the flag off I want no 3-D objects at all — back to how it was".
  // Switched off the way a grown-up does it (the Parents screen's setting, `sna:three`), a 3-D Shapes mission is
  // the pre-#684 game: emoji in the bubbles, the emoji word card, and the three chunk never downloaded.
  test('with 3-D switched off by a grown-up, the 3-D Shapes bubbles and card keep their emoji and never load three', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('sna:three', 'off'));
    await seedPlayer(page);
    const chunks: string[] = [];
    page.on('request', r => { if (/solids-.*\.js/.test(r.url())) chunks.push(r.url()); });
    await startTopic(page, 'year2', 'y2-shapes');
    // Stage 1's bubbles are shapes: with the flag on they would spin solids; off, the slot says why not.
    await page.waitForFunction(() => window.__sna.solidArt()?.error === 'flag-off', null, { timeout: 10_000 });
    expect(await page.evaluate(() => window.__sna.solidArt())).toEqual({ ready: [], draws: 0, error: 'flag-off' });
    const perStage = await page.evaluate(() => window.__sna.session.perStage);
    await answerAll(page, perStage);
    await expect(page.locator('.celebrate')).toBeVisible();
    await page.evaluate(() => { (window.__sna.session as any).rng = () => 0.9; });
    await page.click('#next');
    await page.waitForFunction(() => window.__sna.state().stage === 2);
    expect(await state(page)).toMatchObject({ prompt: 'How many flat faces has a cuboid?' });
    // The card is the emoji word card, as before #684 — no canvas in its place.
    await expect(page.locator('#vis .wordcard')).toBeVisible();
    expect(await page.locator('#vis canvas').count()).toBe(0);
    expect(await page.evaluate(() => window.__sna.solid())).toMatchObject({ name: 'cuboid', webgl: false, error: 'flag-off' });
    expect(chunks, 'the three chunk is never downloaded with the flag off').toEqual([]);
    // With no solid to wait on, the wave may not have launched the right bubble yet: poll until it can be hit.
    await expect.poll(() => answer(page), { timeout: 15_000 }).toBe(true);
  });

  test('a 2-D shapes card keeps its emoji and never loads three', async ({ page }) => {
    await seedPlayer(page);
    const chunks: string[] = [];
    page.on('request', r => { if (/solids-.*\.js/.test(r.url())) chunks.push(r.url()); });
    await startTopic(page, 'year1', 'y1-shapes');
    await page.waitForFunction(() => window.__sna.bubbles().length > 0);
    expect(await page.evaluate(() => window.__sna.solid())).toBeNull();
    expect(await page.evaluate(() => window.__sna.solidArt())).toBeNull();
    expect(await page.locator('#vis canvas').count()).toBe(0);
    expect(chunks).toEqual([]);
  });

});

// #926, the first topic to draw an "any-order" card (#918/#919): the prompt stays on screen while targets
// are found in any order, and slicing every target completes the card and raises the score, exactly as
// #919's "no topic uses this yet" left to prove. Sliced highest-first here, deliberately against `sequence`'s
// own ascending order (#926 review): `answer()` always hits `session.remaining()[0]`, the canonically-sorted
// list's own first entry, so a test built on it alone would never distinguish this from an ordered sequence.
test('y2-oddeven "Slice Them All": every target sliced in any order completes the card and scores (#926)', async ({ page }) => {
  await seedPlayer(page);
  await startTopic(page, 'year2', 'y2-oddeven');
  // d2 draws the any-order form about 1 card in 3 (#926) — never guaranteed on the first try, so redraw the
  // current question (the same `s.stage = …; s.index = 0; s.nextQuestion()` hook other tests jump difficulty
  // with) until one lands; (2/3)^60 is astronomically unlikely to exhaust this loop on a real draw.
  const q = await page.evaluate(() => {
    const s = window.__sna.session;
    s.stage = 2; s.index = 0;
    for (let i = 0; i < 60; i++) { s.nextQuestion(); if (s.current!.anyOrder) break; }
    return { anyOrder: !!s.current!.anyOrder, prompt: s.current!.prompt, sequence: s.current!.sequence! };
  });
  expect(q.anyOrder, 'an any-order y2-oddeven card never drew in 60 tries at d2').toBe(true);
  expect(q.prompt).toMatch(/^Slice every (even|odd) number$/);
  // The instruction stays on the card with a `.seq` progress run after it (#919), not replaced by it —
  // unlike an ordered spelling sequence, so this checks the prompt text is still there rather than an exact
  // `.prompt` match, which would also see the "found so far" blanks/letters that run carries.
  await expect(page.locator('.prompt')).toContainText(q.prompt);
  await expect(page.locator('.prompt .seq')).toBeVisible();
  await expectFitsViewport(page, `y2-oddeven any-order card ("${q.prompt}")`);
  const scoreBefore = await page.evaluate(() => window.__sna.session.score);
  for (const label of [...q.sequence].reverse()) {
    await waitForLabel(page, label);
    expect(await page.evaluate((l) => window.__sna.arena!.hitLabel(l), label)).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => window.__sna.session.score)).toBeGreaterThan(scoreBefore);
});

// #920: the any-order form on `y1-skip`. Not @smoke: workflows.test.ts pins the smoke subset at eight paths (#854).
test('y1-skip "Slice every multiple of 5/10": every target sliced in any order completes the card (#920)', async ({ page }) => {
  await seedPlayer(page);
  await startTopic(page, 'year1', 'y1-skip');
  const q = await page.evaluate(() => {
    const s = window.__sna.session;
    s.stage = 2; s.index = 0;
    for (let i = 0; i < 60; i++) { s.nextQuestion(); if (s.current!.anyOrder) break; }
    return { anyOrder: !!s.current!.anyOrder, prompt: s.current!.prompt, sequence: s.current!.sequence! };
  });
  expect(q.anyOrder, 'an any-order y1-skip card never drew in 60 tries at d2').toBe(true);
  expect(q.prompt).toMatch(/^Slice every multiple of (5|10)$/);
  await expect(page.locator('.prompt')).toContainText(q.prompt);
  await expectFitsViewport(page, `y1-skip any-order card ("${q.prompt}")`);
  const scoreBefore = await page.evaluate(() => window.__sna.session.score);
  for (const label of [...q.sequence].reverse()) {
    await waitForLabel(page, label);
    expect(await page.evaluate((l) => window.__sna.arena!.hitLabel(l), label)).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => window.__sna.session.score)).toBeGreaterThan(scoreBefore);
});

// #927: the any-order form on `y2-wordclass`. Not @smoke, for the same reason as #920's.
test('y2-wordclass "Slice every noun": every noun of the sentence, in any order, completes the card (#927)', async ({ page }) => {
  await seedPlayer(page);
  await startTopic(page, 'year2', 'y2-wordclass');
  const q = await page.evaluate(() => {
    const s = window.__sna.session;
    s.stage = 2; s.index = 0;
    for (let i = 0; i < 60; i++) { s.nextQuestion(); if (s.current!.anyOrder) break; }
    return { anyOrder: !!s.current!.anyOrder, prompt: s.current!.prompt, sequence: s.current!.sequence! };
  });
  expect(q.anyOrder, 'an any-order y2-wordclass card never drew in 60 tries at d2').toBe(true);
  expect(q.prompt).toBe('Slice every noun');
  await expect(page.locator('.prompt')).toContainText(q.prompt);
  await expectFitsViewport(page, `y2-wordclass any-order card ("${q.prompt}")`);
  const scoreBefore = await page.evaluate(() => window.__sna.session.score);
  for (const label of [...q.sequence].reverse()) {
    await waitForLabel(page, label);
    expect(await page.evaluate((l) => window.__sna.arena!.hitLabel(l), label)).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => window.__sna.session.score)).toBeGreaterThan(scoreBefore);
});

// #928: the any-order form on Reception's `r-initial` (d3). Not @smoke, for the same reason as #920's.
test('r-initial "Slice every picture that starts like …": every matching picture, in any order, completes the card (#928)', async ({ page }) => {
  await seedPlayer(page);
  await startTopic(page, 'reception', 'r-initial');
  const q = await page.evaluate(() => {
    const s = window.__sna.session;
    s.stage = 5; s.index = 0;
    s.nextQuestion();
    return { anyOrder: !!s.current!.anyOrder, d: s.difficulty, prompt: s.current!.prompt, sequence: s.current!.sequence! };
  });
  expect(q.d, 'the last stage is difficulty 3').toBe(3);
  expect(q.anyOrder).toBe(true);
  expect(q.prompt).toMatch(/^Slice every picture that starts like [a-z]+$/);
  await expectFitsViewport(page, `r-initial any-order card ("${q.prompt}")`);
  const scoreBefore = await page.evaluate(() => window.__sna.session.score);
  for (const label of [...q.sequence].reverse()) {
    await waitForLabel(page, label);
    expect(await page.evaluate((l) => window.__sna.arena!.hitLabel(l), label)).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => window.__sna.session.score)).toBeGreaterThan(scoreBefore);
});

// #1051: the KS2 card holds a long prompt on a phone. The unit rule (`tests/unit/ks2-card-budget.test.ts`) measures
// text with an advance table; this ties it to the real card — the width it assumes, and that three lines fit.
test.describe('a KS2 word-problem card fits a phone (#1051)', () => {
  const FOUR_LINE_PROMPT = 'Mia has 348 stickers and gives away 129 of them to her friends at school today?';   // 4 lines at both sizes
  const THREE_LINE_PROMPT = 'Mia has 348 stickers and gives away 129 of them to her friends at school?';   // 3 lines at 28px and at 26px by `promptLines`
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
    await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  });

  for (const h of [664, 600]) {
    test(`the browser wraps a 3-line and a 4-line prompt as the unit rule says at 390×${h}, the page fits`, async ({ page }, info) => {
      test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
      await page.setViewportSize({ width: 390, height: h });
      await seedPlayer(page);
      await startTopic(page, 'year3', 'y3-count');
      const fs = h <= 640 ? PROMPT_FS_SHORT : PROMPT_FS_PHONE;
      // The rendered line count: distinct line tops over a Range of the prompt's text. An auto-height card never
      // scrolls, so this — the browser's own wrap — is what the unit rule's advance table is held against.
      const render = (p: string) => page.evaluate(t => {
        const el = document.querySelector('#prompt') as HTMLElement;
        el.textContent = t;
        const r = document.createRange(); r.selectNodeContents(el);
        const tops = new Set([...r.getClientRects()].map(c => Math.round(c.top)));
        return { lines: tops.size, w: el.getBoundingClientRect().width, fs: parseFloat(getComputedStyle(el).fontSize) };
      }, p);
      for (const [name, prompt, want] of [['3-line', THREE_LINE_PROMPT, 3], ['4-line', FOUR_LINE_PROMPT, 4]] as const) {
        expect(promptLines(prompt, fs, CARD_TEXT_WIDTH_390), `${name} fixture, unit rule`).toBe(want);
        const m = await render(prompt);
        expect(m.lines, `${name} fixture: the browser wraps it to ${m.lines} lines`).toBe(want);
        expect(m.fs).toBe(fs);
        // 664 is the phone the constant is measured at; the short screen pads 4px less, so its prompt may only be wider
        if (h > 640) expect(Math.abs(m.w - CARD_TEXT_WIDTH_390), `prompt inner width ${m.w}px vs CARD_TEXT_WIDTH_390`).toBeLessThanOrEqual(2);
        else expect(m.w, `prompt inner width ${m.w}px vs CARD_TEXT_WIDTH_390`).toBeGreaterThanOrEqual(CARD_TEXT_WIDTH_390 - 2);
      }
      await render(THREE_LINE_PROMPT);
      await expectFitsViewport(page, `KS2 card 390×${h}`);
    });
  }
});

// #1110: y3-speech puts three lettered sentences on the card, one per line. The card is built here from the real
// generator and the real `renderVisual`, then laid out by the real page, so a line that wraps or overflows shows.
test('a y3-speech d3 card fits a 390×664 phone, one version per line (#1110)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year3', 'y3-speech');
  const speech = TOPICS.find(t => t.id === 'y3-speech')!;
  for (let seed = 1; seed <= 6; seed++) {
    const q = speech.gen(3, seededRng(seed));
    const html = renderVisual(q.visual!);
    const lines = await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
      const el = document.querySelector('#vis .sentence') as HTMLElement;
      const r = document.createRange(); r.selectNodeContents(el);
      return new Set([...r.getClientRects()].map(c => Math.round(c.top))).size;
    }, { html, prompt: q.prompt });
    expect(lines, `seed ${seed}: three versions, three lines, none wrapped`).toBe(3);
    await expectFitsViewport(page, `y3-speech d3 card, seed ${seed}`);
  }
});

test('a y4-area card shows the whole grid and fits a 390×664 phone (#1151)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year4', 'y4-area');
  const area = TOPICS.find(t => t.id === 'y4-area')!;
  for (let seed = 1; seed <= 6; seed++) {
    const q = area.gen(2, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual!), prompt: q.prompt });
    expect(await page.locator('#vis .symgrid .mirror').count(), `seed ${seed}: no mirror line`).toBe(0);
    await expectFitsViewport(page, `y4-area d2 card, seed ${seed}`);
    if (process.env.SHOT && seed === 1) await page.screenshot({ path: process.env.SHOT });
  }
});

test('a y5-factopinion d3 card shows three lettered lines and fits a 390×664 phone (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year5', 'y5-factopinion');
  const topic = TOPICS.find(t => t.id === 'y5-factopinion')!;
  for (let seed = 1; seed <= 6; seed++) {
    const q = topic.gen(3, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual!), prompt: q.prompt });
    expect(await page.locator('#vis .sentence br').count(), `seed ${seed}: A, B and C on separate lines`).toBe(2);
    await expectFitsViewport(page, `y5-factopinion d3 card, seed ${seed}`);
  }
});

test('a y5-equals d3 card shows both scale pans and fits a 390×664 phone (#1192)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year5', 'y5-equals');
  const topic = TOPICS.find(t => t.id === 'y5-equals')!;
  for (let seed = 1; seed <= 12; seed++) {
    const q = topic.gen(3, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual!), prompt: q.prompt });
    await expect(page.locator('#vis .scales .pan'), `seed ${seed}: both pans`).toHaveCount(2);
    await expectFitsViewport(page, `y5-equals d3 card, seed ${seed}`);
    if (process.env.SHOT && seed === 1) await page.screenshot({ path: process.env.SHOT });
  }
});

test('y5-volume layer-grid and capacity cards fit a 390×664 phone (#1206)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year5', 'y5-volume');
  const topic = TOPICS.find(t => t.id === 'y5-volume')!;
  for (let seed = 1; seed <= 12; seed++) for (const d of [2, 3] as const) {
    const q = topic.gen(d, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: q.visual ? renderVisual(q.visual) : '', prompt: q.prompt });
    await expectFitsViewport(page, `y5-volume d${d} card, seed ${seed}`);
    if (process.env.SHOT && seed === 1 && d === 3) await page.screenshot({ path: process.env.SHOT });
  }
});

test('y5-polygons shape cards fit a 390×664 phone (#1211)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year5', 'y5-polygons');
  const topic = TOPICS.find(t => t.id === 'y5-polygons')!;
  for (let seed = 1; seed <= 12; seed++) for (const d of [1, 2] as const) {
    const q = topic.gen(d, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: q.visual ? renderVisual(q.visual) : '', prompt: q.prompt });
    await expectFitsViewport(page, `y5-polygons d${d} card, seed ${seed}`);
    if (process.env.SHOT && seed === 1 && d === 2) await page.screenshot({ path: process.env.SHOT });
  }
});

test('y5-3d name and net cards fit a 390×664 phone (#1208)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year5', 'y5-3d');
  const topic = TOPICS.find(t => t.id === 'y5-3d')!;
  for (let seed = 1; seed <= 12; seed++) for (const d of [1, 2, 3] as const) {
    const q = topic.gen(d, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: q.visual ? renderVisual(q.visual) : '', prompt: q.prompt });
    await expectFitsViewport(page, `y5-3d d${d} card, seed ${seed}`);
    if (process.env.SHOT && seed === 1 && d === 3) await page.screenshot({ path: process.env.SHOT });
  }
});

// #1052: a hidden KS2 year is off the map, so only the preview key reaches it. One smoke test per KS2 shell plays
// its first topic through the real map, island and play screen, so a topic that breaks in the browser shows at once.
test.describe('hidden KS2 years (preview)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  });
  test('Year 3: the map, island and first topic play through (#1052)', { tag: '@smoke' }, async ({ page }) => {
    await seedPlayer(page);                                   // no preview: the map follows the gate and nothing more
    const gated = await page.$$eval('.islands .island', els => els.map(el => (el as HTMLElement).dataset.year));
    expect(gated.includes('year3')).toBe(shownYears().some(y => y.id === 'year3'));

    await seedPreview(page);                                  // before the navigation that seedPlayer makes
    await seedPlayer(page);
    await expect(page.locator('.island[data-year="year3"]')).toBeVisible();
    await startTopic(page, 'year3', 'y3-count');
    await page.waitForFunction(() => window.__sna.bubbles().length > 1);   // the wave is up before the hook can slice
    const before = await page.evaluate(() => window.__sna.state());
    await expect.poll(() => answer(page), { message: 'the hook slices the right bubble once it is launched' }).toBe(true);
    await page.waitForFunction(b => { const s = window.__sna.state(); return s.index !== b.index || s.score !== b.score; }, before);
  });
});

// #1128: Year 4 has its own Memory Match deck (times-table fact and product); 16 cards fit the shortest phone.
test('Year 4 Memory Match: 16 cards fit the 390×664 phone viewport without overflow (#1128)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPreview(page);
  await seedPlayer(page);
  await page.click('.island[data-year="year4"]');
  await expect(page.locator('#memory')).toBeVisible();
  await page.click('#memory');
  await expect(page.locator('.memory')).toBeVisible();
  await expect(page.locator('.memory .card')).toHaveCount(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const box = await page.locator('.memory .card').last().boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(664);
});

// #1072: Boss Battle on a KS2 island offers Mixed and one entry per strand; a strand Boss asks only that strand.
test.describe('strand Boss Battle (#1072)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  });
  test('Year 3: pick Fractions, every question is that strand, a KO counts as a Boss win and not a Storm', async ({ page }) => {
    await seedPreview(page);
    await seedPlayer(page);
    await page.click('.island[data-year="year3"]');
    await page.click('#boss');
    await expect(page.locator('#island-overlay .topic').first()).toHaveAttribute('data-mixed', '');
    await expect(page.locator('#island-overlay .topic[data-id="strand:fractions"]')).toBeVisible();
    await page.click('#island-overlay .topic[data-id="strand:fractions"]');
    await expect(page.locator('.villain.boss img')).toBeVisible();
    for (let i = 0; i < 5; i++) {
      await page.waitForFunction(() => window.__sna.bubbles().length > 1);
      expect(await page.evaluate(() => window.__sna.session.currentTopic?.strand)).toBe('fractions');
      const before = await page.evaluate(() => window.__sna.state());
      await expect.poll(() => answer(page)).toBe(true);
      await page.waitForFunction(b => window.__sna.state().index !== b.index || window.__sna.state().score !== b.score, before);
    }
    await page.evaluate(() => { window.__sna.session.bossHp = 1; });
    await solveCurrent(page);
    await expect(page.locator('.results h2')).toHaveText('Knock-out!');
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('sna:v1')!));
    expect(save.boss.year3).toBe(1);
    expect(save.endless?.year3).toBeUndefined();
  });
  test('Reception starts Boss Battle at once: no chooser', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="reception"]');
    await page.click('#boss');
    await expect(page.locator('.villain.boss img')).toBeVisible();
  });
  test('Year 1 keeps #1071\'s drill chooser with no strand entry', async ({ page }) => {
    await seedPlayer(page);
    await page.click('.island[data-year="year1"]');
    await page.click('#boss');
    await expect(page.locator('#island-overlay .topic[data-mixed]')).toBeVisible();
    await expect(page.locator('#island-overlay .topic[data-id^="strand:"]')).toHaveCount(0);
  });
});

// The on-screen number pad (#1073): the module's own markup, injected into the play screen's input region.
test.describe('number pad (#1073)', () => {
  test('every key is a 44 px target, readable, and the pad fits the phone', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'reception', TOPICS.find(t => t.year === 'reception')!.id);
    await page.evaluate(html => { document.body.insertAdjacentHTML('beforeend', `<div id="keypad" style="position:fixed;left:0;right:0;bottom:0;padding:8px 16px;z-index:50">${html}</div>`); },
      keypadHTML({ decimal: true, minus: true }));
    const keys = page.locator('#keypad [data-key]');
    expect(await keys.count()).toBe(14);
    for (const k of await keys.all()) {
      const box = (await k.boundingBox())!;
      expect(box.width, await k.innerText()).toBeGreaterThanOrEqual(44);
      expect(box.height, await k.innerText()).toBeGreaterThanOrEqual(44);
      expect(await k.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(13);
    }
    await expect(page.locator('#keypad .keypad-out')).toBeVisible();
    await expectFitsViewport(page, 'number pad');
    const [pad, card] = await Promise.all([page.locator('#keypad').boundingBox(), page.locator('#qcard').boundingBox()]);
    expect(card!.y + card!.height, 'the pad sits below the question card, no scrolling').toBeLessThanOrEqual(pad!.y);
    expect(pad!.y + pad!.height, 'the pad ends inside the viewport (664 on the mobile project)').toBeLessThanOrEqual(page.viewportSize()!.height);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the 390×664 shot the PR shows
  });
});

// #1119: a typed number reaches the Session as a slice would. No topic answers by pad yet, so the screen is opened with the
// test-speed-only `?input=keypad` (a child can never reach it) and the y2-tables mission.
test.describe('typed answers from the number pad (#1119)', () => {
  test('wrong then right on a keypad mission, no bubbles, fits the 390×664 phone', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the 390px phone card');
    await page.setViewportSize({ width: 390, height: 664 });
    await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
    await seedPlayer(page);
    await page.goto('/?input=keypad');
    await expect(page.locator('.home')).toBeVisible();
    await startTopic(page, 'year2', 'y2-tables');
    await expect(page.locator('#keypad .keypad')).toBeVisible();
    expect(await page.locator('#arena').count(), 'no arena on a keypad screen').toBe(0);
    expect(await page.evaluate(() => window.__sna.bubbles().length)).toBe(0);
    await expectFitsViewport(page, 'keypad play screen');
    const start = await state(page);
    expect(await page.evaluate(() => window.__sna.wrong()), 'a wrong number is typed and entered').toBe(true);
    await expect(page.locator('.toast.bad')).toContainText('Not quite');
    await page.waitForFunction(() => window.__sna.state().index === 1);
    const afterWrong = await state(page);
    expect(afterWrong.lives, 'a wrong answer costs a life').toBe(start.lives - 1);
    expect(afterWrong.score).toBe(start.score);
    const q = afterWrong.answer as string;   // card 2, by clicking the pad's own keys
    for (const ch of q) await page.click(`#keypad [data-key="${ch}"]`);
    await expect(page.locator('#keypad .keypad-out')).toHaveText(q);
    await page.click('#keypad [data-key="enter"]');
    await page.waitForFunction(() => window.__sna.state().index === 2);
    const afterRight = await state(page);
    expect(afterRight.score, 'the score rises').toBeGreaterThan(afterWrong.score);
    expect(afterRight.lives).toBe(afterWrong.lives);
    expect(await page.evaluate(() => window.__sna.answer()), 'the hook types the right answer on card 3').toBe(true);
    await page.waitForFunction(() => window.__sna.state().index === 3);
    expect((await state(page)).score).toBeGreaterThan(afterRight.score);
    await expect(page.locator('#keypad .keypad-out')).toHaveText('');   // the pad is clear for the next card
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  });
});

// #1068: a 30+ topic tab is drawn in headed strand sections. The fixture is injected, since no registry tab is long enough yet.
test('a 37-topic grouped island tab fits a 390×664 phone, headings legible, cards tappable-size', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card');
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await page.click('.island[data-year="year1"]');
  await expect(page.locator('.island-screen')).toBeVisible();
  const strands = Object.keys(STRANDS) as Strand[];
  const topics = Array.from({ length: 37 }, (_, i): Topic => ({ id: `fx${i}`, title: `Topic ${i}`, icon: '⭐', subject: 'maths', year: 'year3', nc: 'nc', strand: strands[i % strands.length], gen: () => { throw new Error('unused'); } }));
  const html = topicsHTML(groupTopics(topics), {});
  await page.evaluate(h => { document.querySelector('#topics')!.innerHTML = h; }, html);
  await expect(page.locator('#topics .section-title')).toHaveCount(strands.length);
  for (const fs of await page.locator('#topics .section-title').evaluateAll(els => els.map(e => parseFloat(getComputedStyle(e).fontSize)))) expect(fs).toBeGreaterThanOrEqual(13);
  for (const h of await page.locator('#topics .topic').evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
  await expectFitsViewport(page, 'grouped 37-topic island tab');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the PR's 390×664 evidence (#1068)
});

// #1076: the y3-charts bar chart sits inside the question card on the shortest phones, and every number and label is readable.
for (const h of [664, 640]) {
  test(`a 5-bar, step-10 chart with 7-letter labels fits the question card at 390×${h} (#1076)`, async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the 390px phone card');
    await page.setViewportSize({ width: 390, height: h });
    await seedPlayer(page);
    await startTopic(page, 'year3', 'y3-charts');
    const html = renderVisual({ type: 'chart', kind: 'bar', step: 10, max: 50, rows: ['cricket', 'running', 'bananas', 'scooter', 'cherry'].map((label, i) => ({ label, n: 10 * (i + 1) })) });
    await page.evaluate(h2 => { document.querySelector('#vis')!.innerHTML = h2; }, html);
    const card = (await page.locator('#qcard').boundingBox())!, chart = (await page.locator('#vis svg').boundingBox())!;
    expect(chart.x).toBeGreaterThanOrEqual(card.x - 1);
    expect(chart.x + chart.width).toBeLessThanOrEqual(card.x + card.width + 1);
    expect(chart.y + chart.height).toBeLessThanOrEqual(card.y + card.height + 1);
    for (const fs of await page.locator('#vis svg text').evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) expect(fs).toBeGreaterThan(0);
    await expectFitsViewport(page, `y3-charts bar chart at 390×${h}`);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${h}.png`) });   // the PR's 390×664 evidence
  });
}

// #1115: a y3-charts d3 table card with five rows fits the question card on a 390×664 phone. Built from the real generator and renderVisual.
test('a y3-charts d3 table card with 5 rows fits a 390×664 phone (#1115)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card');
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year3', 'y3-charts');
  const charts = TOPICS.find(t => t.id === 'y3-charts')!;
  let found = 0;
  for (let seed = 1; seed <= 200 && found < 1; seed++) {
    const q = charts.gen(3, seededRng(seed));
    if (q.visual?.type !== 'chart' || q.visual.kind !== 'table' || q.visual.rows.length !== 5) continue;
    found++;
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual), prompt: q.prompt });
    expect(await page.locator('.chart.table .chart-row').count(), 'heading row plus five categories').toBe(6);
    const box = await page.evaluate(() => {
      const t = document.querySelector('.chart.table')!.getBoundingClientRect(), c = document.querySelector('.qcard')!.getBoundingClientRect();
      return { tLeft: t.left, tRight: t.right, cLeft: c.left, cRight: c.right };
    });
    expect(box.tLeft).toBeGreaterThanOrEqual(box.cLeft - 1);
    expect(box.tRight).toBeLessThanOrEqual(box.cRight + 1);
    await expectFitsViewport(page, 'y3-charts table card at 390×664');
  }
  expect(found, 'a 5-row table card turned up in 200 seeds').toBe(1);
});

// #1091: a y3-tenths d2 line card (six decimal ticks, one hidden) fits a 390×664 phone. Built from the real generator and renderVisual.
test('a y3-tenths d2 line card fits a 390×664 phone (#1091)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year3', 'y3-tenths');
  const tenths = TOPICS.find(t => t.id === 'y3-tenths')!;
  let lines = 0;
  for (let seed = 1; seed <= 40 && lines < 5; seed++) {
    const q = tenths.gen(2, seededRng(seed));
    if (q.visual?.type !== 'numberline') continue;
    lines++;
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual), prompt: q.prompt });
    expect(await page.locator('#vis .nline span').count(), `seed ${seed}: six ticks`).toBe(6);
    await expectFitsViewport(page, `y3-tenths d2 line, seed ${seed}`);
  }
  expect(lines, 'drew line cards').toBeGreaterThan(0);
});

// #1129: a y4-coords d3 card (a size-10 grid, three joined corners and three candidates) fits a 390×664 phone.
// Built from the real generator and renderVisual, put into the live card.
test('a y4-coords d3 grid card fits a 390×664 phone (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year4', 'y4-coords');
  const coords = TOPICS.find(t => t.id === 'y4-coords')!;
  for (let seed = 1; seed <= 5; seed++) {
    const q = coords.gen(3, seededRng(seed));
    expect(q.visual?.type === 'coords' && q.visual.size).toBe(10);
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual), prompt: q.prompt });
    const grid = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
    expect(grid.x, `seed ${seed}: grid inside the card`).toBeGreaterThanOrEqual(card.x);
    expect(grid.x + grid.width).toBeLessThanOrEqual(card.x + card.width + 1);
    expect(grid.y + grid.height).toBeLessThanOrEqual(card.y + card.height + 1);
    expect(await page.locator('#vis svg .pt').count(), `seed ${seed}: six points`).toBe(6);
    await expectFitsViewport(page, `y4-coords d3 grid, seed ${seed}`);
    if (seed === 1 && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the PR's 390×664 evidence
  }
});

// #1156: a y4-graphs d2 and d3 time graph (four or five points, the d3 halfway points) fits a 390×664 phone. Built from the real generator and renderVisual.
test('a y4-graphs time graph fits a 390×664 phone (#1156)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await page.addInitScript(() => localStorage.setItem('sna:years', 'all'));
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year4', 'y4-graphs');
  const topic = TOPICS.find(t => t.id === 'y4-graphs')!;
  let drawn = 0;
  for (let seed = 1; seed <= 80 && drawn < 6; seed++) {
    const q = topic.gen(seed % 2 ? 2 : 3, seededRng(seed));
    if (q.visual?.type !== 'chart' || q.visual.kind !== 'line') continue;
    drawn++;
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual), prompt: q.prompt });
    const fig = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
    expect(fig.x, `seed ${seed}: graph inside the card`).toBeGreaterThanOrEqual(card.x);
    expect(fig.x + fig.width).toBeLessThanOrEqual(card.x + card.width + 1);
    expect(fig.y + fig.height).toBeLessThanOrEqual(card.y + card.height + 1);
    expect(await page.locator('#vis svg .pt').count(), `seed ${seed}: a marker per point`).toBe(q.visual.rows.length);
    await expectFitsViewport(page, `y4-graphs time graph, seed ${seed}`);
    if (drawn === 1 && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the PR's 390×664 evidence
  }
  expect(drawn, 'drew time graphs').toBeGreaterThan(0);
});

// #1247: a y6-missingangles d1 drawing (crossing lines, or angles at a point) fits a 390×664 phone. Built from the real generator and renderVisual.
test('a y6-missingangles d1 drawing fits a 390×664 phone (#1247)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await seedPreview(page);
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year6', 'y6-missingangles');
  const topic = TOPICS.find(t => t.id === 'y6-missingangles')!;
  for (let seed = 1; seed <= 6; seed++) {
    const q = topic.gen(1, seededRng(seed));
    await page.evaluate(({ html, prompt }) => {
      document.querySelector('#vis')!.innerHTML = html;
      document.querySelector('#prompt')!.textContent = prompt;
    }, { html: renderVisual(q.visual), prompt: q.prompt });
    const fig = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
    expect(fig.x, `seed ${seed}: drawing inside the card`).toBeGreaterThanOrEqual(card.x);
    expect(fig.x + fig.width).toBeLessThanOrEqual(card.x + card.width + 1);
    expect(fig.y + fig.height).toBeLessThanOrEqual(card.y + card.height + 1);
    await expectFitsViewport(page, `y6-missingangles d1 drawing, seed ${seed}`);
    if (seed === 1 && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the PR's 390×664 evidence
  }
});

// #1213: a −5…5 four-quadrant grid with one lettered point per quadrant fits a 390×664 phone. Built from renderVisual, put into the live card.
test('a y6-coords four-quadrant grid fits a 390×664 phone (#1213)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await seedPreview(page);
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year6', 'y6-coords');
  const points = [{ x: 3, y: 4, label: 'A' }, { x: -3, y: 4, label: 'B' }, { x: -2, y: -5, label: 'C' }, { x: 5, y: -1, label: 'D' }];
  await page.evaluate(({ html, prompt }) => {
    document.querySelector('#vis')!.innerHTML = html;
    document.querySelector('#prompt')!.textContent = prompt;
  }, { html: renderVisual({ type: 'coords', size: 5, min: -5, points }), prompt: 'Which point is at (−2, −5)?' });
  const grid = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
  expect(grid.x).toBeGreaterThanOrEqual(card.x);
  expect(grid.x + grid.width).toBeLessThanOrEqual(card.x + card.width + 1);
  expect(grid.y + grid.height).toBeLessThanOrEqual(card.y + card.height + 1);
  expect(await page.locator('#vis svg .pt').count()).toBe(4);
  expect(await page.locator('#vis svg .ax').allTextContents()).toEqual(['−5', '−4', '−3', '−2', '−1', '0', '1', '2', '3', '4', '5']);
  await expectFitsViewport(page, 'y6-coords four-quadrant grid');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });   // the PR's 390×664 evidence
});

test('y6-transform: a point card, a shape card and a vertex card fit a 390×664 phone (#1249)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await seedPreview(page);
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year6', 'y6-transform');
  const gen = TOPICS.find(t => t.id === 'y6-transform')!.gen;
  for (const d of [1, 2, 3] as const) {
    const q = gen(d, seededRng(1249 + d));
    await page.evaluate(({ html, prompt }) => { document.querySelector('#vis')!.innerHTML = html; document.querySelector('#prompt')!.textContent = prompt; }, { html: renderVisual(q.visual!), prompt: q.prompt });
    const grid = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
    expect(grid.x, `d${d}`).toBeGreaterThanOrEqual(card.x);
    expect(grid.x + grid.width, `d${d}`).toBeLessThanOrEqual(card.x + card.width + 1);
    await expectFitsViewport(page, `y6-transform d${d} card`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-d${d}.png` });   // the PR's 390×664 evidence
  }
});

test('y6-graphs: a conversion graph and a cyclist graph fit a 390×664 phone (#1250)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the 390px phone card; the desktop card is wider by design');
  await page.addInitScript((fast) => { window.__SNA_FAST = fast; }, FAST);
  await seedPreview(page);
  await page.setViewportSize({ width: 390, height: 664 });
  await seedPlayer(page);
  await startTopic(page, 'year6', 'y6-graphs');
  await page.waitForFunction(() => window.__sna.bubbles().length > 0);   // the wave spawns in a rAF after the prompt; freezing before that freezes nothing
  await freezeWave(page);   // #2079: fourteen cards walked on a loaded runner let the wave fall, the game ended and .qcard was gone
  const gen = TOPICS.find(t => t.id === 'y6-graphs')!.gen;
  // d1 and d3 draw the conversion graph; d2 draws it or the cyclist's, so walk seeds until both shapes have been fitted.
  const seen = new Set<string>();
  const cards = [[1, 1250], [3, 1251], ...Array.from({ length: 12 }, (_, i) => [2, 1252 + i])] as [1 | 2 | 3, number][];
  for (const [d, seed] of cards) {
    if (d === 2 && seen.has('time') && seen.has('conversion')) continue;
    const q = gen(d, seededRng(seed));
    await page.evaluate(({ html, prompt }) => { document.querySelector('#vis')!.innerHTML = html; document.querySelector('#prompt')!.textContent = prompt; }, { html: renderVisual(q.visual!), prompt: q.prompt });
    seen.add(q.prompt.startsWith('Cyclist') ? 'time' : 'conversion');
    await expect(page.locator('#vis svg .pt')).not.toHaveCount(0);
    const graph = (await page.locator('#vis svg').boundingBox())!, card = (await page.locator('.qcard').boundingBox())!;
    expect(graph.x, `d${d} seed ${seed}`).toBeGreaterThanOrEqual(card.x);
    expect(graph.x + graph.width, `d${d} seed ${seed}`).toBeLessThanOrEqual(card.x + card.width + 1);
    await expectFitsViewport(page, `y6-graphs d${d} seed ${seed}`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${d}-${seed}.png` });   // the PR's 390×664 evidence
  }
  expect([...seen].sort()).toEqual(['conversion', 'time']);
});

// #1288: a KS1 island reads "Warm-up" for a child whose school year is KS2.
test('the Year 2 card reads Warm-up for a Year 3 child, its age band otherwise (#1288)', async ({ page }) => {
  await seedPreview(page);
  await seedPlayer(page, 'volt', 'Ada', { ks2: { schoolYear: 'year3', facts: {}, checks: [], words: {} } });
  const card = page.locator('.island[data-year="year2"]');
  await expect(card).toContainText('Warm-up');
  await expect(card).not.toContainText('Ages 6–7');
  await card.click();
  await expect(page.locator('.isl-head small')).toContainText('Warm-up');
});
test('the Year 2 card keeps its age band with no school year (#1288)', async ({ page }) => {
  await seedPlayer(page);
  await expect(page.locator('.island[data-year="year2"]')).toContainText('Ages 6–7');
});

// #935: once every topic on the current island is starred, the map moves the highlight to the next unstarted one.
test('the map highlights the next island once every topic on the current one is starred (#935)', async ({ page }) => {
  const progress = Object.fromEntries(TOPICS.filter(t => t.year === 'reception').map(t => [t.id, { stars: 1, best: 10, plays: 1 }]));
  await seedPlayer(page, 'volt', 'Ada', { year: 'reception', progress });
  await expect(page.locator('.island[data-year="year1"]')).toHaveClass(/sel/);
  await expect(page.locator('.island[data-year="reception"]')).not.toHaveClass(/sel/);
});
test('the map keeps the current island highlighted while it is only partly starred (#935)', async ({ page }) => {
  await seedPlayer(page, 'volt', 'Ada', { year: 'reception' });
  await expect(page.locator('.island[data-year="reception"]')).toHaveClass(/sel/);
});
test('the map keeps the current island highlighted once the next one already has a star (#935)', async ({ page }) => {
  const stars = Object.fromEntries(TOPICS.filter(t => t.year === 'reception').map(t => [t.id, { stars: 1, best: 10, plays: 1 }]));
  const y1 = TOPICS.find(t => t.year === 'year1')!;
  await seedPlayer(page, 'volt', 'Ada', { year: 'reception', progress: { ...stars, [y1.id]: { stars: 1, best: 10, plays: 1 } } });
  await expect(page.locator('.island[data-year="reception"]')).toHaveClass(/sel/);
  await expect(page.locator('.island[data-year="year1"]')).not.toHaveClass(/sel/);
});

test('Daily Sprint deals the same first three questions on every start the same day (#924)', async ({ page }) => {
  await seedPlayer(page);
  await page.click('.island[data-year="year1"]');
  await expect(page.locator('#daily')).toBeVisible();
  const firstThree = async () => {
    await page.click('#daily');
    await expect(page.locator('.play')).toBeVisible();
    await page.waitForFunction(() => window.__sna?.state().prompt);
    const got = await page.evaluate(() => { const s = window.__sna.session; const out = [s.current!.prompt]; for (let i = 0; i < 2; i++) { s.nextQuestion(); out.push(s.current!.prompt); } return out; });
    await leavePlayScreen(page);
    return got;
  };
  const first = await firstThree();
  expect(await firstThree()).toEqual(first);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
});
test('Play again after a Daily Sprint re-deals the same deck (#924)', async ({ page }) => {
  await seedPlayer(page);
  await page.click('.island[data-year="year1"]');
  const firstThree = () => page.evaluate(() => { const s = window.__sna.session; const out = [s.current!.prompt]; for (let i = 0; i < 2; i++) { s.nextQuestion(); out.push(s.current!.prompt); } return out; });
  await page.click('#daily');
  await page.waitForFunction(() => window.__sna?.state().prompt);
  const first = await firstThree();
  await page.evaluate(() => window.__sna.session.tick(60_000));   // the clock ran out: results, with Play again
  await page.click('#again');
  await page.waitForFunction(() => window.__sna?.state().prompt);
  expect(await firstThree()).toEqual(first);
});

// #1074: desktop keys slice the matching bubble — digits on a build card, A–D on a lettered card, nothing on a spelling card.
test.describe('keyboard answers (#1074)', () => {
  const score = (page: Page) => page.evaluate(() => window.__sna.state().score);
  const seen = (page: Page, label: string) => page.waitForFunction(l => window.__sna.bubbles().some(b => b.label === l), label);
  test('on a build card, typing the answer\'s digits marks it right', async ({ page }) => {
    await seedPreview(page); await seedPlayer(page);
    await startTopic(page, 'year3', 'y3-column');
    const { answer, build } = await page.evaluate(() => ({ answer: window.__sna.state().answer!, build: !!window.__sna.session.current?.build }));
    expect(build, 'y3-column stage 1 is a build card').toBe(true);
    const before = await score(page);
    for (const ch of answer.replace(/[^0-9.]/g, '')) { await seen(page, ch); await page.keyboard.press(ch); }
    await page.waitForFunction(s => window.__sna.state().score > s, before);
  });
  test('on a lettered card, the answer\'s letter marks it right', async ({ page }) => {
    await seedPreview(page); await seedPlayer(page);
    await startTopic(page, 'year3', 'y3-speech');
    const letter = await page.evaluate(() => window.__sna.state().answer!);
    expect(letter).toMatch(/^[A-D]$/);
    const before = await score(page);
    await seen(page, letter); await page.keyboard.press(letter.toLowerCase());
    await page.waitForFunction(s => window.__sna.state().score > s, before);
  });
  test('on a spelling card, a letter key changes nothing', async ({ page }) => {
    await seedPlayer(page);
    await startTopic(page, 'year1', 'y1-spellrules');
    const before = await page.evaluate(() => { const s = window.__sna.state(); return { score: s.score, lives: s.lives, index: s.index }; });
    for (const k of ['a', 'b', 'c', 'd']) await page.keyboard.press(k);
    expect(await page.evaluate(() => { const s = window.__sna.state(); return { score: s.score, lives: s.lives, index: s.index }; })).toEqual(before);
  });
});
