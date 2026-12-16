import { describe, expect, it } from 'vitest';
import {
  answered,
  back,
  browserOf,
  current,
  done,
  expand,
  fileName,
  fileOf,
  newSession,
  platformOf,
  pseudonym,
  readCorpus,
  restored,
  seedOf,
  strokesOf,
  type Script,
} from './corpus';

const script: Script = {
  name: 'glyphs',
  title: 'Glyphs',
  description: '',
  box: 'line',
  repeat: 3,
  shuffle: true,
  prompts: [
    { type: 'glyph', text: 'A' },
    { type: 'glyph', text: 'B' },
    { type: 'glyph', text: 'C' },
  ],
};
const device = { pointerType: 'pen', platform: 'linux', browser: 'tauri' };
const box = { width: 300, height: 200, baseline: 140 };

describe('expand', () => {
  it('repeats every prompt and keeps the order without shuffle', () => {
    const list = expand({ ...script, shuffle: false }, 1);
    expect(list.map((p) => p.text).join('')).toBe('AAABBBCCC');
  });

  it('shuffles the same way for the same seed, and differently for another', () => {
    const a = expand(script, seedOf('one'));
    expect(expand(script, seedOf('one'))).toEqual(a);
    expect(a.map((p) => p.text).sort().join('')).toBe('AAABBBCCC');
    const others = ['two', 'three', 'four'].map((id) => expand(script, seedOf(id)).map((p) => p.text).join(''));
    expect(others.some((order) => order !== a.map((p) => p.text).join(''))).toBe(true);
  });
});

describe('device', () => {
  it('names the platform', () => {
    expect(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120')).toBe('windows');
    expect(platformOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')).toBe('linux');
    expect(platformOf('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/120')).toBe('android');
    expect(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5)).toBe('ipados');
    expect(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0)).toBe('macos');
  });

  it('names the browser', () => {
    expect(browserOf('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120')).toBe('edge');
    expect(browserOf('Mozilla/5.0 (Linux; Android 14) Chrome/120 Safari/537.36')).toBe('chrome');
    expect(browserOf('Mozilla/5.0 (Macintosh) Version/17 Safari/605.1.15')).toBe('safari');
    expect(browserOf('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0')).toBe('firefox');
    expect(browserOf('anything', true)).toBe('tauri');
  });
});

describe('a session', () => {
  const start = newSession(script, '  Tobi S. ', device, 's1', new Date(2026, 11, 8, 10));

  it('cleans the pseudonym and dates the session', () => {
    expect(start.writer).toBe('tobi-s');
    expect(start.date).toBe('2026-12-08');
    expect(start.prompts).toHaveLength(9);
    expect(fileName(start)).toBe('tobi-s-2026-12-08-linux-glyphs.json');
    expect(pseudonym('***')).toBe('');
  });

  it('answers prompts in order, rounds the points and times them from the first one', () => {
    const strokes = [
      [
        { x: 10.04, y: 20.06, t: 1000.04, p: 0.12345 },
        { x: 11, y: 21, t: 1016.66, p: 0.5 },
      ],
      [{ x: 30, y: 40, t: 1200, p: 0.3 }],
    ];
    const first = current(start);
    const next = answered(start, strokes, box);
    expect(next.samples).toEqual([
      {
        prompt: first,
        box,
        strokes: [
          [
            [10, 20.1, 0, 0.123],
            [11, 21, 16.6, 0.5],
          ],
          [[30, 40, 200, 0.3]],
        ],
      },
    ]);
    expect(current(next)).toBe(start.prompts[1]);
    expect(strokesOf(next.samples[0])[1]).toEqual([{ x: 30, y: 40, t: 200, p: 0.3 }]);
  });

  it('reads a pen bounce back as part of the stroke before it', () => {
    const wire = [
      { x: 300, y: 160, t: 0, p: 0.5 },
      { x: 391.5, y: 161.2, t: 157, p: 0.5 },
    ];
    const bounce = [
      { x: 392.4, y: 165.2, t: 168, p: 0.5 },
      { x: 392.6, y: 165.6, t: 183, p: 0.5 },
    ];
    const dot = [
      { x: 500, y: 100, t: 400, p: 0.5 },
      { x: 500.5, y: 100, t: 460, p: 0.5 },
    ];
    const read = strokesOf(answered(start, [wire, bounce, dot], box).samples[0]);
    expect(read.map((stroke) => stroke.length)).toEqual([4, 2]);
  });

  it('skips without strokes, takes an answer back, and ends', () => {
    let session = answered(start, [], box);
    expect(session.samples[0]).toEqual({ prompt: start.prompts[0], box, strokes: [], skipped: true });
    expect(back(session).samples).toEqual([]);
    for (let i = 1; i < 9; i++) session = answered(session, [], box);
    expect(done(session)).toBe(true);
    expect(current(session)).toBeNull();
    expect(answered(session, [], box)).toBe(session);
  });

  it('becomes a file, and is restored from the autosave', () => {
    const file = fileOf(answered(start, [], box));
    expect(file).toMatchObject({ format: 'quantus-ink', version: 1, writer: 'tobi-s', session: 's1', script: 'glyphs', device });
    expect(readCorpus(JSON.parse(JSON.stringify(file)))).toEqual(file);
    expect(readCorpus({ format: 'other' })).toBeNull();
    expect(restored(JSON.stringify(start))).toEqual(start);
    expect(restored('{')).toBeNull();
    expect(restored('{"writer": 1}')).toBeNull();
    expect(restored(null)).toBeNull();
  });
});
