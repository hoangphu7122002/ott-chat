import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **The check that finds a user-facing string that escaped the catalogue (T22
 * step 4).**
 *
 * A test rather than a grep, because a grep is something one person ran once.
 * A test rather than an eslint rule, because the rule this needs is "is this
 * string going to end up on a screen", which is not a syntactic question — it
 * needs the allowlist below, and an allowlist with a reason written next to
 * every entry belongs in a file people read, not in `eslint.config.js`.
 *
 * It runs in `pnpm test:unit`, which is a gate.
 *
 * ### What it looks at
 *
 * Three positions where a literal reaches a person, in `clients/web/src/**`:
 *
 * 1. **JSX text** — `<p>Some words</p>`;
 * 2. **An accessible name or a placeholder** — `aria-label="…"`,
 *    `placeholder="…"`, `title="…"`, `alt="…"`;
 * 3. **A JSX expression holding a bare literal** — `{'Some words'}`.
 *
 * ### What it deliberately does not look at
 *
 * `className`, route paths, `data-testid`, `ErrorCode`s, media types and the
 * mock services' fixture data. A mock's `'Nguyễn Hoàng An'` is *content*, the
 * same as a real message body — translating a person's name would be a bug.
 */

const ROOT = new URL('../../', import.meta.url).pathname; // clients/web/src/

/**
 * Every exception, with the reason it is one. An entry here is a claim that the
 * string is either not user-facing or not translatable — not that translating
 * it was inconvenient.
 */
const ALLOWED: ReadonlyArray<{ readonly file: string; readonly value: string; readonly why: string }> = [
  {
    file: 'main.tsx',
    value: 'The app could not start',
    why: 'The first-render crash screen. It renders when `<App/>` threw, which is exactly the case where `I18nProvider` may be what threw — a catalogue lookup here could fail a second time and leave the blank white page this block exists to replace. Inline styles, no imports, no hooks.',
  },
  {
    file: 'api/errors.ts',
    value: 'Could not reach the server.',
    why: "`ApiError.message` is the last-resort English default; what a screen shows goes through `apiErrorText` → `error.network`, which IS in the catalogue. Keeping a readable default here is what makes a console log and a thrown error legible to a developer. Its `clientText: 'network'` flag is what a view reads, never this text.",
  },
  {
    file: 'api/errors.ts',
    value: 'Something went wrong.',
    why: "The same, for `error.unknown` and `clientText: 'unknown'`.",
  },
  {
    file: 'modules/contacts/services/contactsService.ts',
    value: 'Mock User 2',
    why: "Fixture data inside `createMockContactsService`, not a label. A mock person's name is content, the same as a message body — translating it would be a bug.",
  },
  {
    file: 'modules/profile/services/profileService.ts',
    value: 'An Nguyen',
    why: "The same, in `createMockProfileService`. (The `.mock.` files are skipped wholesale; these two keep their mock inside the real service's file.)",
  },
  {
    file: 'modules/auth/hooks/sessionEnd.ts',
    value: 'Ending the session failed',
    why: 'A `console.error` label, not a label on screen (D-119, release #10 T5). Sign-out deliberately completes whatever the reset threw, and the user is told nothing — the only reader is a developer in the console, so translating it would hide it from the person it is for.',
  },
  {
    file: 'shared/storage/staleCaches.ts',
    value: 'Could not delete a previous user’s cache',
    why: 'The same: a `console.warn` in the path that wipes another user’s cache. It never stops a sign-in and never reaches the DOM.',
  },
  {
    file: 'shared/storage/staleCaches.ts',
    value: 'Deleting a previous cache timed out',
    why: 'An `Error` message inside `withTimeout`, caught by the `console.warn` above and never rendered. `Error.message` is a developer-facing string, the same call as `api/errors.ts` above.',
  },
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * Comments are prose about the code, not code.
 *
 * A block comment is replaced by a **newline**, not by nothing: collapsing it
 * joins the line above to the line below, and this file's first version then
 * reported `": startsRun ?"` as JSX text — a `>` from one statement and a `<`
 * from another, welded together by a stripped comment.
 */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '\n').replace(/^[ \t]*\/\/.*$/gm, '');

/** Two letters in a row of any script, including Vietnamese. A bare `MB` or `%` is not prose. */
const LOOKS_LIKE_PROSE = /\p{L}\p{L}/u;

const ATTRIBUTES = /\b(aria-label|placeholder|title|alt)=(?:"([^"]*)"|'([^']*)')/g;

/**
 * One line of JSX text. `\n` is excluded from the class on purpose: without it
 * this happily matches across a whole function body and reports TypeScript
 * generics — `Promise<Foo>` and `useState<Bar>(null)` both put text between a
 * `>` and a `<`. That is also why it only runs on `.tsx`.
 */
const JSX_TEXT = />([^<>{}\n]+)</g;

/** `{'A sentence'}` — a literal handed straight to JSX. */
const JSX_LITERAL = /\{\s*(?:'([^'\n]{2,})'|"([^"\n]{2,})")\s*\}/g;

/** Anything with code punctuation in it is code, not a sentence someone reads. */
const IS_CODE = /[;=(){}[\]<>$@|]|\b(?:const|return|function|import|export)\b/;

/**
 * A bare literal anywhere in a `.ts`/`.tsx` file — the position
 * `'Failed to send'` and `'Could not reach the server.'` used to occupy, in a
 * model deciding wording nowhere near a JSX tag.
 *
 * This position is the noisy one: it is also where every Tailwind `className`
 * lives. So a literal here counts only if it is *shaped* like a sentence —
 * more than one word, and either starting with a capital or ending in sentence
 * punctuation. A class string does neither (`flex items-center gap-2`), an SVG
 * path and a CSS shorthand are mostly digits, and a thrown developer message
 * (`network error during upload`) is deliberately out of scope.
 */
const BARE_LITERAL = /'([^'\n\\]*\p{L}\p{L}[^'\n\\]*)'/gu;

/**
 * `BARE_LITERAL` pairs quotes naively, so in `['/', labelKey: 'x']` it also
 * matches the gap *between* two literals — `", labelKey:"`. A sentence starts
 * with a letter; that gap starts with punctuation, and so does every other
 * one of these. Cheaper and clearer than tokenising TypeScript here.
 */
const startsWithAWord = (value: string): boolean => /^\p{L}/u.test(value);
const startsSentence = (value: string): boolean => /^\p{Lu}/u.test(value);
const endsSentence = (value: string): boolean => /[.!?…]$/.test(value);
const digitHeavy = (value: string): boolean =>
  (value.match(/\d/g)?.length ?? 0) / Math.max(value.length, 1) > 0.25;

const looksLikeASentence = (value: string): boolean =>
  /\s/.test(value) &&
  startsWithAWord(value) &&
  (startsSentence(value) || endsSentence(value)) &&
  !digitHeavy(value);

interface Hit {
  readonly file: string;
  readonly value: string;
}

function hitsIn(file: string, source: string): Hit[] {
  const clean = stripComments(source);
  const found: string[] = [];

  // Positions where anything at all is read by a person: nothing but a
  // user-facing string ever appears here, so no shape test is needed.
  for (const match of clean.matchAll(ATTRIBUTES)) found.push(match[2] ?? match[3] ?? '');
  if (file.endsWith('.tsx')) {
    for (const match of clean.matchAll(JSX_TEXT)) found.push(match[1] ?? '');
    for (const match of clean.matchAll(JSX_LITERAL)) found.push(match[1] ?? match[2] ?? '');
  }
  // The noisy position — see `BARE_LITERAL`.
  for (const match of clean.matchAll(BARE_LITERAL)) {
    const value = (match[1] ?? '').trim();
    if (looksLikeASentence(value)) found.push(value);
  }

  return found
    .map((value) => value.trim())
    .filter((value) => LOOKS_LIKE_PROSE.test(value) && !IS_CODE.test(value))
    .map((value) => ({ file, value }));
}

describe('no user-facing string escapes the catalogue', () => {
  const files = sourceFiles(ROOT).filter(
    (path) =>
      // The catalogues themselves are nothing but literals, and the mock
      // services' fixtures are content (a person's name, a message body).
      !path.includes('/shared/i18n/') && !path.includes('.mock.'),
  );

  it('reads a meaningful number of files (a broken walk would pass vacuously)', () => {
    // The one failure mode a scanner has: finding nothing because it looked
    // nowhere. This is the troubleshooting skill's Class 1, one directory along.
    expect(files.length).toBeGreaterThan(50);
  });

  it('finds no literal in a JSX text node, an accessible name or a placeholder', () => {
    const hits = files.flatMap((path) => hitsIn(path.slice(ROOT.length), readFileSync(path, 'utf8')));
    const unexplained = hits.filter(
      (hit) => !ALLOWED.some((entry) => entry.file === hit.file && entry.value === hit.value),
    );

    expect(
      unexplained.map((hit) => `${hit.file}: ${JSON.stringify(hit.value)}`),
      'Move it into `shared/i18n/en.ts` + `vi.ts` and render it with `useI18n().t(...)`, or add it to ALLOWED with the reason it is not translatable.',
    ).toEqual([]);
  });

  it('has no stale allowlist entry', () => {
    // An exception that no longer matches anything is an exception nobody
    // re-reads, and it is how the next one gets waved through.
    const hits = files.flatMap((path) => hitsIn(path.slice(ROOT.length), readFileSync(path, 'utf8')));
    const stale = ALLOWED.filter(
      (entry) => !hits.some((hit) => hit.file === entry.file && hit.value === entry.value),
    );
    expect(stale.map((entry) => `${entry.file}: ${entry.value}`)).toEqual([]);
  });
});
