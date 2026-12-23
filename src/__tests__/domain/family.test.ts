import { afterEach, describe, expect, it } from 'vitest';
import {
  GUEST_TTL_MS,
  addFamilyMember,
  averageEaterRatings,
  familyList,
  formatEaters,
  parseEaterEntries,
  parseEaterRatings,
  parseEaters,
  readAddedFamily,
  removeFamilyMember,
} from '../../domain/family';

describe('family list', () => {
  afterEach(() => window.localStorage.clear());

  it('keeps added guests for one week, after the defaults, without duplicates, and expires older ones', () => {
    const start = 1_700_000_000_000;
    addFamilyMember(' Grandma ', start);
    expect(readAddedFamily(start + GUEST_TTL_MS - 1)).toEqual(['Grandma']);
    expect(familyList([...readAddedFamily(start), 'diana'])).toEqual(['Jonah', 'Elijah', 'Danny', 'Diana', 'Grandma']);

    // One week later the guest expires automatically.
    expect(readAddedFamily(start + GUEST_TTL_MS)).toEqual([]);
    expect(window.localStorage.getItem('dishbook.family.extra')).toBeNull();
  });

  it('removes an added guest on demand', () => {
    const start = 1_700_000_000_000;
    addFamilyMember('Grandma', start);
    addFamilyMember('Uncle Sam', start);
    expect(removeFamilyMember('grandma', start)).toEqual(['Uncle Sam']);
    expect(readAddedFamily(start)).toEqual(['Uncle Sam']);
    expect(removeFamilyMember('Uncle Sam', start)).toEqual([]);
    expect(window.localStorage.getItem('dishbook.family.extra')).toBeNull();
  });

  it('fails loudly on a corrupted saved list', () => {
    window.localStorage.setItem('dishbook.family.extra', '{"a":1}');
    expect(() => readAddedFamily()).toThrow();
  });

  it('round-trips eaters through the saved dish text', () => {
    expect(formatEaters(['Diana', ' Grandma '])).toBe('Diana, Grandma');
    expect(formatEaters([])).toBeNull();
    expect(parseEaters('Diana, Grandma')).toEqual(['Diana', 'Grandma']);
    expect(parseEaters(null)).toEqual([]);
  });

  it('round-trips individual per-person sub-ratings and computes rounded average', () => {
    const encoded = formatEaters(['Jonah', 'Diana', 'Elijah'], { jonah: 5, Diana: 3 });
    expect(encoded).toBe('Jonah:5, Diana:3, Elijah');
    expect(parseEaters(encoded)).toEqual(['Jonah', 'Diana', 'Elijah']);
    expect(parseEaterEntries(encoded)).toEqual([
      { name: 'Jonah', rating: 5 },
      { name: 'Diana', rating: 3 },
      { name: 'Elijah', rating: null },
    ]);
    expect(parseEaterRatings(encoded)).toEqual({ Jonah: 5, Diana: 3 });
    expect(averageEaterRatings(['Jonah', 'Diana', 'Elijah'], { Jonah: 5, Diana: 3 })).toBe(4);
    expect(averageEaterRatings(['Jonah', 'Diana'], { Jonah: 5, Diana: 4 })).toBe(5);
    expect(averageEaterRatings(['Elijah'], { Jonah: 5 })).toBeNull();
  });
});
