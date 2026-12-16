import { describe, expect, it } from 'vitest';
import symbols from '../../../test/ink/scripts/symbols.json';
import { hasStyle } from './styles';

describe('styled symbols', () => {
  it('has a picture for every symbol prompt of the script', () => {
    const prompts = (symbols.prompts as { type: string; kind?: string; style?: string }[]).filter((prompt) => prompt.type === 'symbol');
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.filter((prompt) => !hasStyle(prompt.kind, prompt.style))).toEqual([]);
  });
});
