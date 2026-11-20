import { describe, expect, it } from 'vitest';
import { createSearchQuery, MAX_SEARCH_QUERY_LENGTH } from '@chat/domain/search-query.js';
import { createGalleryKind } from '@chat/domain/gallery-kind.js';

describe('SearchQuery (D-123)', () => {
  it('trims, and splits into word terms', () => {
    const result = createSearchQuery('  Trần  văn-đức! ');
    expect(result.ok && result.value).toEqual({ text: 'Trần  văn-đức!', terms: ['Trần', 'văn', 'đức'] });
  });

  it('refuses an empty or blank query', () => {
    expect(createSearchQuery('').ok).toBe(false);
    expect(createSearchQuery('   \t ').ok).toBe(false);
  });

  it('accepts exactly 100 characters after trimming, refuses 101', () => {
    expect(createSearchQuery(` ${'a'.repeat(MAX_SEARCH_QUERY_LENGTH)} `).ok).toBe(true);
    expect(createSearchQuery('a'.repeat(MAX_SEARCH_QUERY_LENGTH + 1)).ok).toBe(false);
  });

  it('keeps no operator character in any term', () => {
    const result = createSearchQuery("tran:* & (x | !y) 'z'");
    expect(result.ok && result.value.terms).toEqual(['tran', 'x', 'y', 'z']);
  });

  it('a punctuation-only query is valid and has no terms', () => {
    const result = createSearchQuery('&|!');
    expect(result.ok && result.value.terms).toEqual([]);
  });

  it('a decomposed "Trần" is one term, the same as a precomposed one', () => {
    const decomposed = 'Trần';
    const result = createSearchQuery(decomposed);
    expect(result.ok && result.value.terms).toEqual(['Trần']);
  });
});

describe('GalleryKind (D-123)', () => {
  it.each(['image', 'video', 'document', 'link'])('accepts %s', (kind) => {
    expect(createGalleryKind(kind).ok).toBe(true);
  });

  it('refuses text, and anything else', () => {
    expect(createGalleryKind('text').ok).toBe(false);
    expect(createGalleryKind('audio').ok).toBe(false);
  });
});
