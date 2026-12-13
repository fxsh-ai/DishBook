import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFamilyNotesText } from '../domain/notesParser';
import { extractExifGpsFromJpeg } from '../domain/photoTools';
import { clearStickyRestaurant, readStickyRestaurant, STICKY_RESTAURANT_TTL_MS, writeStickyRestaurant } from '../domain/stickySession';
import { DishbookApp } from '../pages/DishbookApp';

/** Builds a minimal valid JPEG with an EXIF GPS APP1 segment for testing EXIF GPS extraction. */
function buildTestJpegWithGps(latDeg: number, latRef: 'N' | 'S', lngDeg: number, lngRef: 'E' | 'W'): ArrayBuffer {
  // Layout inside TIFF (starts at byte 12):
  // 0..7: TIFF header (little-endian "II", 42, IFD0 offset = 8)
  // 8..25: IFD0 (1 entry: tag 0x8825 GPS IFD pointer -> offset 26)
  // 26..79: GPS IFD (4 entries: LatRef, Lat, LngRef, Lng)
  // 80..103: Lat DMS rationals (3 * 8 bytes)
  // 104..127: Lng DMS rationals (3 * 8 bytes)
  const tiffLen = 128;
  const app1PayloadLen = 2 + 6 + tiffLen; // length field + "Exif\0\0" + tiff
  const totalLen = 2 + 2 + app1PayloadLen + 2; // SOI + APP1 marker + payload + EOI
  const buf = new ArrayBuffer(totalLen);
  const v = new DataView(buf);

  v.setUint16(0, 0xffd8, false); // SOI
  v.setUint16(2, 0xffe1, false); // APP1
  v.setUint16(4, app1PayloadLen, false);
  // "Exif\0\0"
  v.setUint32(6, 0x45786966, false);
  v.setUint16(10, 0x0000, false);

  const t = 12;
  v.setUint16(t, 0x4949, false); // Little-endian "II"
  v.setUint16(t + 2, 42, true);
  v.setUint32(t + 4, 8, true); // IFD0 offset

  // IFD0 at t + 8
  v.setUint16(t + 8, 1, true); // 1 entry
  v.setUint16(t + 10, 0x8825, true); // GPS IFD tag
  v.setUint16(t + 12, 4, true); // LONG
  v.setUint32(t + 14, 1, true);
  v.setUint32(t + 18, 26, true); // GPS IFD offset

  // GPS IFD at t + 26
  v.setUint16(t + 26, 4, true); // 4 entries
  // Entry 0: GPSLatitudeRef (0x0001)
  v.setUint16(t + 28, 0x0001, true);
  v.setUint8(t + 36, latRef.charCodeAt(0));
  // Entry 1: GPSLatitude (0x0002) -> offset 80
  v.setUint16(t + 40, 0x0002, true);
  v.setUint32(t + 48, 80, true);
  // Entry 2: GPSLongitudeRef (0x0003)
  v.setUint16(t + 52, 0x0003, true);
  v.setUint8(t + 60, lngRef.charCodeAt(0));
  // Entry 3: GPSLongitude (0x0004) -> offset 104
  v.setUint16(t + 64, 0x0004, true);
  v.setUint32(t + 72, 104, true);

  const writeDms = (offset: number, deg: number) => {
    const d = Math.floor(deg);
    const mFloat = (deg - d) * 60;
    const m = Math.floor(mFloat);
    const s = Math.round((mFloat - m) * 60 * 100);
    v.setUint32(t + offset, d, true);
    v.setUint32(t + offset + 4, 1, true);
    v.setUint32(t + offset + 8, m, true);
    v.setUint32(t + offset + 12, 1, true);
    v.setUint32(t + offset + 16, s, true);
    v.setUint32(t + offset + 20, 100, true);
  };

  writeDms(80, latDeg);
  writeDms(104, lngDeg);
  v.setUint16(totalLen - 2, 0xffd9, false); // EOI
  return buf;
}

describe('EXIF GPS extraction', () => {
  it('extracts accurate coordinates for North/West and South/East hemispheres', () => {
    const nyc = extractExifGpsFromJpeg(buildTestJpegWithGps(40.7306, 'N', 74.0021, 'W'));
    expect(nyc).not.toBeNull();
    expect(nyc!.lat).toBeCloseTo(40.7306, 3);
    expect(nyc!.lng).toBeCloseTo(-74.0021, 3);

    const sydney = extractExifGpsFromJpeg(buildTestJpegWithGps(33.8688, 'S', 151.2093, 'E'));
    expect(sydney).not.toBeNull();
    expect(sydney!.lat).toBeCloseTo(-33.8688, 3);
    expect(sydney!.lng).toBeCloseTo(151.2093, 3);
  });

  it('returns null for non-JPEG bytes', () => {
    expect(extractExifGpsFromJpeg(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull();
  });
});

describe('Sticky restaurant session', () => {
  afterEach(() => {
    clearStickyRestaurant();
  });

  it('remembers the last restaurant within 2 hours and expires after TTL', () => {
    const start = 1_700_000_000_000;
    writeStickyRestaurant({ id: 'r1', name: 'Raku', area: 'East Village' }, start);
    expect(readStickyRestaurant(start + 60_000)?.name).toBe('Raku');
    expect(readStickyRestaurant(start + STICKY_RESTAURANT_TTL_MS + 1)).toBeNull();
  });
});

describe('Family notes seed parser', () => {
  it('parses area headings, restaurant headings, ratings, notes, and photo tags', () => {
    const text = `
# West Village
Joe's Pizza
- Pepperoni slice - 5 - crispy crust [photo: pep.jpg]
- Garlic knots (2) too greasy

# Flushing
## Nan Xiang Xiao Long Bao
- Pork soup dumplings 5/5
- Scallion pancake: 4 - good, maybe try another
`;

    const parsed = parseFamilyNotesText(text);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      name: "Joe's Pizza",
      area: 'West Village',
      dishes: [
        { name: 'Pepperoni slice', rating: 5, notes: 'crispy crust', photoFile: 'pep.jpg' },
        { name: 'Garlic knots', rating: 2, notes: 'too greasy', photoFile: null },
      ],
    });
    expect(parsed[1]?.area).toBe('Flushing');
    expect(parsed[1]?.dishes).toHaveLength(2);
    expect(parsed[1]?.dishes[0]?.rating).toBe(5);
    expect(parsed[1]?.dishes[1]?.rating).toBe(4);
  });
});

describe('DishbookApp end-to-end UI flows', () => {
  beforeEach(() => {
    // jsdom has no matchMedia; the app checks display-mode before adding its edge swipe.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearStickyRestaurant();
  });

  it('unlocks with family passcode, groups by region, searches, and opens restaurant detail', async () => {
    let authed = false;
    const restaurantsData = {
      restaurants: [
        {
          id: 'r-1',
          name: 'Raku',
          area: 'East Village',
          address: '342 E 6th St',
          lat: 40.7272,
          lng: -73.9866,
          externalPlaceId: null,
          createdAt: 1000,
          updatedAt: 2000,
          dishCount: 1,
          avgRating: 5,
          topRating: 5,
          lastEatenAt: 2000,
          dishes: [
            {
              id: 'd-1',
              restaurantId: 'r-1',
              name: 'Niku Udon',
              rating: 5,
              notes: 'Rich broth',
              photoUrl: null,
              loggedBy: null,
              eatenAt: 2000,
              createdAt: 2000,
              updatedAt: 2000,
            },
          ],
        },
        {
          id: 'r-2',
          name: 'Nan Xiang',
          area: 'Flushing',
          address: null,
          lat: null,
          lng: null,
          externalPlaceId: null,
          createdAt: 1000,
          updatedAt: 1500,
          dishCount: 1,
          avgRating: 4,
          topRating: 4,
          lastEatenAt: 1500,
          dishes: [
            {
              id: 'd-2',
              restaurantId: 'r-2',
              name: 'Soup Dumplings',
              rating: 4,
              notes: null,
              photoUrl: null,
              loggedBy: null,
              eatenAt: 1500,
              createdAt: 1500,
              updatedAt: 1500,
            },
          ],
        },
      ],
      areas: [
        { area: 'East Village', restaurantCount: 1, dishCount: 1 },
        { area: 'Flushing', restaurantCount: 1, dishCount: 1 },
      ],
      totalRestaurants: 2,
      totalDishes: 2,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: authed, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/auth/login')) {
        authed = true;
        return new Response(JSON.stringify({ authenticated: true }), { status: 200 });
      }
      if (url.includes('/api/restaurants')) {
        return new Response(JSON.stringify(restaurantsData), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    const firstDigit = await screen.findByLabelText('Family PIN, digit 1 of 4');
    await user.click(firstDigit);
    await user.keyboard('5952');

    expect(await screen.findByText('Raku')).toBeInTheDocument();
    expect(screen.getByText('Nan Xiang')).toBeInTheDocument();

    // Two far-apart places form two regions, so each gets a header
    expect(screen.getByRole('heading', { name: 'East Village' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Flushing' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search restaurant, city, or dish'), 'Flushing');
    await waitFor(() => {
      expect(screen.queryByText('Raku')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Nan Xiang')).toBeInTheDocument();

    // Open restaurant detail (wait for PageTransition swap to finish)
    await user.click(screen.getByRole('button', { name: /Nan Xiang/i }));
    expect(await screen.findByRole('button', { name: 'Back to restaurants' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Log at Nan Xiang/i })).toBeInTheDocument();
    expect(screen.getByText('Soup Dumplings')).toBeInTheDocument();
    expect(screen.queryByText(/1 dish/)).not.toBeInTheDocument();
  });
});
