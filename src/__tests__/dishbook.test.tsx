import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeUpdatedDish } from '../domain/dishMerge';
import { parseFamilyNotesText } from '../domain/notesParser';
import { rewriteOutboxItemIds, type OutboxItem } from '../domain/offlineStore';
import { extractExifGpsFromJpeg } from '../domain/photoTools';
import { UNPLACED_RESTAURANT_ID } from '../domain/types';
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
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '');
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

    // List view sorts flat by Recent (most recent first) without splitting into distance/region sections
    expect(screen.queryByRole('heading', { name: 'East Village' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Flushing' })).not.toBeInTheDocument();
    const listItems = screen.getAllByRole('listitem');
    expect(listItems[0]).toHaveTextContent('Raku');
    expect(listItems[1]).toHaveTextContent('Nan Xiang');

    // Drive range row has 10/20/30 presets and inline +/- stepper (no Other chip)
    expect(screen.queryByRole('button', { name: 'Other' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Drive minutes')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search restaurant, city, or dish'), 'Flushing');
    await waitFor(() => {
      expect(screen.queryByText('Raku')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Nan Xiang')).toBeInTheDocument();

    // Open restaurant detail overlay
    await user.click(screen.getByRole('button', { name: /Nan Xiang/i }));
    expect(await screen.findByRole('button', { name: 'Back to restaurants' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Log dish at Nan Xiang/i })).toBeInTheDocument();
    expect(screen.getByText('Soup Dumplings')).toBeInTheDocument();
    expect(screen.queryByText(/1 dish/)).not.toBeInTheDocument();
  });

  it('saves in the background with a top loading pill and merges the dish without refetching', async () => {
    let resolveDishPost: ((res: Response) => void) | null = null;
    let restaurantsFetchCount = 0;

    const existingPlace = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      externalPlaceId: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 0,
      avgRating: null,
      topRating: null,
      lastEatenAt: null,
      dishes: [],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 }));
      }
      if (url.includes('/ratings')) {
        return Promise.resolve(
          new Response(JSON.stringify({ id: 'r-1', lat: 40.7272, lng: -73.9866, address: '342 E 6th St' }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/api/restaurants')) {
        restaurantsFetchCount += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              restaurants: [existingPlace],
              areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 0 }],
              totalRestaurants: 1,
              totalDishes: 0,
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/api/dishes') && init?.method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveDishPost = resolve;
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }));
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    await user.click(await screen.findByRole('button', { name: /Raku/i }));
    await user.click(await screen.findByRole('button', { name: /Log dish at Raku/i }));
    await user.click(await screen.findByRole('button', { name: 'Save & close' }));

    // Top syncing indicator appears while POST /api/dishes is still in flight
    expect(await screen.findByRole('status')).toHaveTextContent(/Syncing/i);
    await waitFor(() => expect(resolveDishPost).not.toBeNull());

    resolveDishPost!(
      new Response(
        JSON.stringify({
          dish: {
            id: 'd-new',
            restaurantId: 'r-1',
            name: '',
            rating: null,
            notes: null,
            photoUrl: '/api/photos/d-new?v=3000',
            loggedBy: null,
            eatenAt: 3000,
            createdAt: 3000,
            updatedAt: 3000,
          },
          restaurant: {
            id: 'r-1',
            name: 'Raku',
            area: 'East Village',
            address: '342 E 6th St',
            lat: 40.7272,
            lng: -73.9866,
            externalPlaceId: null,
            createdAt: 1000,
            updatedAt: 3000,
          },
        }),
        { status: 201 },
      ),
    );

    // Syncing pill clears and the unrated photo dish appears in the detail view without refetching /api/restaurants
    await waitFor(() => expect(screen.queryByText(/Syncing/i)).not.toBeInTheDocument());
    expect(await screen.findByText('Photos & notes (1)')).toBeInTheDocument();
    expect(restaurantsFetchCount).toBe(1);
  });

  it('shows Google and Yelp ratings and opens places from the interactive Map view', async () => {
    const placeWithRatings = {
      id: 'r-map-1',
      name: 'Raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      externalPlaceId: null,
      googleRating: 4.7,
      googleReviewCount: 1850,
      googleUrl: 'https://maps.google.com/?q=Raku',
      yelpRating: 4.6,
      yelpReviewCount: 940,
      yelpUrl: 'https://www.yelp.com/biz/raku',
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 1,
      avgRating: 5,
      topRating: 5,
      lastEatenAt: 2000,
      dishes: [
        {
          id: 'd-1',
          restaurantId: 'r-map-1',
          name: 'Niku Udon',
          rating: 4,
          notes: 'Rich broth',
          photoUrl: null,
          loggedBy: 'Jonah:5, Diana:3, Elijah',
          eatenAt: 2000,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 }));
      }
      if (url.includes('/api/restaurants/enrich')) {
        return Promise.resolve(new Response(JSON.stringify({ updated: [], remaining: 0 }), { status: 200 }));
      }
      if (url.includes('/api/restaurants')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              restaurants: [placeWithRatings],
              areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 1 }],
              totalRestaurants: 1,
              totalDishes: 1,
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }));
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    expect(await screen.findByText('Google 4.7')).toBeInTheDocument();
    expect(screen.getByText('Yelp 4.6')).toBeInTheDocument();

    // Switch to Map view, click the pin, and open the restaurant from the preview card
    await user.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.getByText(/1 place on map/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Raku, rated 5 out of 5/i }));
    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(await screen.findByRole('button', { name: 'Back to restaurants' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Google 4\.7/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Yelp 4\.6/i })).toBeInTheDocument();
    expect(screen.getByText('Jonah 5')).toBeInTheDocument();
    expect(screen.getByText('Diana 3')).toBeInTheDocument();
    expect(screen.getByText('Elijah')).toBeInTheDocument();

    // Opening the dish keeps individual ratings collapsed until clicked, then shows saved sub-ratings.
    await user.click(screen.getByText('Niku Udon'));
    expect(screen.queryByRole('button', { name: 'Rate Jonah 5 out of 5' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /Individual ratings \(2\)/i }));
    expect(await screen.findByRole('button', { name: 'Rate Jonah 5 out of 5' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Rate Diana 3 out of 5' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows Needs a place tray for unplaced photos and lets you assign them to a restaurant later', async () => {
    let movePatchBody: Record<string, unknown> | null = null;
    const unplacedBucket = {
      id: '__unplaced__',
      name: 'Needs a place',
      area: 'Unplaced',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: '__unplaced__',
      googleRating: null,
      googleReviewCount: null,
      googleUrl: null,
      yelpRating: null,
      yelpReviewCount: null,
      yelpUrl: null,
      createdAt: 1000,
      updatedAt: 2500,
      dishCount: 1,
      avgRating: null,
      topRating: null,
      lastEatenAt: 2500,
      dishes: [
        {
          id: 'd-unplaced-1',
          restaurantId: '__unplaced__',
          name: 'Mystery Ramen',
          rating: null,
          notes: 'Rich pork broth',
          photoUrl: '/api/photos/d-unplaced-1',
          loggedBy: null,
          eatenAt: 2500,
          createdAt: 2500,
          updatedAt: 2500,
        },
      ],
    };
    const raku = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      externalPlaceId: null,
      googleRating: 4.7,
      googleReviewCount: 1200,
      googleUrl: 'https://maps.google.com/?q=Raku',
      yelpRating: 4.5,
      yelpReviewCount: 800,
      yelpUrl: 'https://www.yelp.com/biz/raku',
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 0,
      avgRating: null,
      topRating: null,
      lastEatenAt: null,
      dishes: [],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(JSON.stringify({ updated: [], remaining: 0 }), { status: 200 });
      }
      if (url.includes('/api/restaurants/menu')) {
        return new Response(JSON.stringify({ items: [], source: 'none', menuUrl: null, cuisine: null, cached: false }), {
          status: 200,
        });
      }
      if (url.includes('/api/nearby')) {
        return new Response(
          JSON.stringify({ currentArea: 'East Village', loggedNearby: [], externalNearby: [], source: 'local-only' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [raku, unplacedBucket],
            areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 0 }],
            totalRestaurants: 1,
            totalDishes: 1,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/dishes/d-unplaced-1') && init?.method === 'PATCH') {
        movePatchBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            dish: {
              ...unplacedBucket.dishes[0],
              restaurantId: 'r-1',
              updatedAt: 3000,
            },
            restaurant: {
              id: raku.id,
              name: raku.name,
              area: raku.area,
              address: raku.address,
              lat: raku.lat,
              lng: raku.lng,
              externalPlaceId: raku.externalPlaceId,
              createdAt: raku.createdAt,
              updatedAt: 3000,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    // Unplaced tray appears above the restaurant list without inflating the restaurant count.
    const trayButton = await screen.findByRole('button', { name: /Needs a place/i });
    expect(trayButton).toBeInTheDocument();

    // Open Needs a place, tap the unplaced dish, assign it to Raku, and save.
    await user.click(trayButton);
    await user.click(await screen.findByText('Mystery Ramen'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Assign a restaurant'), 'Raku');
    await user.click(await within(dialog).findByText('Raku'));
    await user.click(within(dialog).getByRole('button', { name: 'Save to Raku' }));

    await waitFor(() => expect(movePatchBody).toMatchObject({ restaurantId: 'r-1' }));

    // Moving the last unplaced dish automatically closes the empty bucket and removes the tray.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Needs a place/i })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Back to restaurants' })).not.toBeInTheDocument();
  });

  it('re-runs location and rating enrichment on reconnect and displays updated Google and Yelp scores', async () => {
    let enrichCalls = 0;
    const placeMissingMetadata = {
      id: 'r-offline-1',
      name: 'Noodle House',
      area: 'Unknown',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: null,
      googleRating: null,
      googleReviewCount: null,
      googleUrl: null,
      yelpRating: null,
      yelpReviewCount: null,
      yelpUrl: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 1,
      avgRating: 5,
      topRating: 5,
      lastEatenAt: 2000,
      dishes: [
        {
          id: 'd-off-1',
          restaurantId: 'r-offline-1',
          name: 'Beef Noodle',
          rating: 5,
          notes: null,
          photoUrl: null,
          loggedBy: null,
          eatenAt: 2000,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };

    let online = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [placeMissingMetadata],
            areas: [{ area: 'Unknown', restaurantCount: 1, dishCount: 1 }],
            totalRestaurants: 1,
            totalDishes: 1,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich')) {
        enrichCalls += 1;
        return new Response(
          JSON.stringify({
            updated: [
              {
                id: 'r-offline-1',
                area: 'Chinatown',
                lat: 40.7158,
                lng: -73.997,
                address: '12 Pell St',
                googleRating: 4.8,
                googleReviewCount: 640,
                googleUrl: 'https://maps.google.com/?q=Noodle+House',
                yelpRating: 4.4,
                yelpReviewCount: 310,
                yelpUrl: 'https://www.yelp.com/biz/noodle-house',
              },
            ],
            remaining: 0,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    render(<DishbookApp />);
    expect(await screen.findByText('Noodle House')).toBeInTheDocument();
    expect(enrichCalls).toBe(0);

    // Simulate reconnecting: online event triggers background enrichment to backfill area + ratings.
    act(() => {
      online = true;
      window.dispatchEvent(new Event('online'));
    });

    expect(await screen.findByText('Google 4.8', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('Yelp 4.4')).toBeInTheDocument();
    expect(screen.getByText('Chinatown')).toBeInTheDocument();
    expect(enrichCalls).toBeGreaterThanOrEqual(1);
  });

  it('renames a place in place without leaving a duplicate restaurant card behind', async () => {
    const raku = {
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
          notes: null,
          photoUrl: null,
          loggedBy: null,
          eatenAt: 2000,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };
    let patchBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [raku],
            areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 1 }],
            totalRestaurants: 1,
            totalDishes: 1,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(JSON.stringify({ updated: [], remaining: 0 }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants/r-1') && init?.method === 'PATCH') {
        patchBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            restaurant: {
              ...raku,
              name: String(patchBody.name),
              area: String(patchBody.area),
              updatedAt: 3000,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    await user.click(await screen.findByRole('button', { name: /Raku/i }));
    await user.click(await screen.findByRole('button', { name: 'Edit restaurant' }));

    const dialog = await screen.findByRole('dialog');
    const nameInput = within(dialog).getByLabelText('Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Raku East');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patchBody).toMatchObject({ name: 'Raku East', area: 'East Village' }));
    expect(await screen.findByRole('heading', { name: 'Raku East' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back to restaurants' }));
    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Raku East');
    expect(screen.queryByText(/^Raku$/)).not.toBeInTheDocument();
  });

  it('shows Sync paused retry button when a queued save fails and completes on tap', async () => {
    const raku = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 0,
      avgRating: null,
      topRating: null,
      lastEatenAt: null,
      dishes: [],
    };
    let postAttempts = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [raku],
            areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 0 }],
            totalRestaurants: 1,
            totalDishes: 0,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich') || url.includes('/api/restaurants/menu') || url.includes('/api/nearby')) {
        return new Response(JSON.stringify({ updated: [], remaining: 0, items: [], source: 'none', loggedNearby: [], externalNearby: [] }), { status: 200 });
      }
      if (url.endsWith('/api/dishes') && init?.method === 'POST') {
        postAttempts += 1;
        if (postAttempts === 1) {
          return new Response(JSON.stringify({ error: 'Temporary outage' }), { status: 500 });
        }
        return new Response(
          JSON.stringify({
            dish: {
              id: 'd-synced-1',
              restaurantId: 'r-1',
              name: 'Karaage',
              rating: 5,
              notes: null,
              photoUrl: null,
              loggedBy: null,
              eatenAt: 3000,
              createdAt: 3000,
              updatedAt: 3000,
            },
            restaurant: raku,
          }),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    await user.click(await screen.findByRole('button', { name: /Raku/i }));
    await user.click(await screen.findByRole('button', { name: /Log dish at Raku/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Dish name'), 'Karaage');
    await user.click(within(dialog).getByRole('button', { name: 'Rate 5 out of 5' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save & close' }));

    const retryButton = await screen.findByRole('button', { name: /Sync paused/i }, { timeout: 3000 });
    expect(postAttempts).toBe(1);

    await user.click(retryButton);
    await waitFor(() => expect(postAttempts).toBe(2));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Sync paused/i })).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Karaage')).toBeInTheDocument();
  });

  it('supports Next / Save & next in Needs a place and auto-suggests the previously assigned place', async () => {
    const raku = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      externalPlaceId: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 0,
      avgRating: null,
      topRating: null,
      lastEatenAt: null,
      dishes: [],
    };
    const dish1 = {
      id: 'd-u-1',
      restaurantId: UNPLACED_RESTAURANT_ID,
      name: 'Mystery Ramen',
      rating: null,
      notes: null,
      photoUrl: null,
      loggedBy: null,
      eatenAt: 2500,
      createdAt: 2500,
      updatedAt: 2500,
    };
    const dish2 = {
      id: 'd-u-2',
      restaurantId: UNPLACED_RESTAURANT_ID,
      name: 'Mystery Gyoza',
      rating: null,
      notes: null,
      photoUrl: null,
      loggedBy: null,
      eatenAt: 2400,
      createdAt: 2400,
      updatedAt: 2400,
    };
    const unplacedBucket = {
      id: UNPLACED_RESTAURANT_ID,
      name: 'Needs a place',
      area: 'Unplaced',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: UNPLACED_RESTAURANT_ID,
      createdAt: 1000,
      updatedAt: 2500,
      dishCount: 2,
      avgRating: null,
      topRating: null,
      lastEatenAt: 2500,
      dishes: [dish1, dish2],
    };

    const patchedIds: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(JSON.stringify({ updated: [], remaining: 0 }), { status: 200 });
      }
      if (url.includes('/api/restaurants/menu')) {
        return new Response(JSON.stringify({ items: [], source: 'none', menuUrl: null, cuisine: null, cached: false }), {
          status: 200,
        });
      }
      if (url.includes('/api/nearby')) {
        return new Response(
          JSON.stringify({ currentArea: 'East Village', loggedNearby: [], externalNearby: [], source: 'local-only' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [raku, unplacedBucket],
            areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 0 }],
            totalRestaurants: 1,
            totalDishes: 2,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/dishes/d-u-') && init?.method === 'PATCH') {
        const dishId = url.split('/').pop()!;
        patchedIds.push(dishId);
        const orig = dishId === 'd-u-1' ? dish1 : dish2;
        return new Response(
          JSON.stringify({
            dish: { ...orig, restaurantId: 'r-1', updatedAt: 3000 },
            restaurant: raku,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    await user.click(await screen.findByRole('button', { name: /Needs a place/i }));
    await user.click(await screen.findByRole('button', { name: /Mystery Ramen/i }));

    const dialog = await screen.findByRole('dialog');
    // Skipping an untouched dish via Next advances to the next unplaced dish without sending PATCH.
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(within(dialog).getByLabelText('Dish name')).toHaveValue('Mystery Gyoza'));
    expect(patchedIds).toEqual([]);

    // Assign Mystery Gyoza to Raku and tap Save & next to advance directly to Mystery Ramen.
    await user.type(within(dialog).getByLabelText('Assign a restaurant'), 'Raku');
    await user.click(await within(dialog).findByText('Raku'));
    await user.click(within(dialog).getByRole('button', { name: 'Save & next' }));

    await waitFor(() => expect(patchedIds).toEqual(['d-u-2']));
    await waitFor(() => expect(within(dialog).getByLabelText('Dish name')).toHaveValue('Mystery Ramen'));

    // Previously assigned place is auto-suggested as "Last used" on the next dish.
    expect(await within(dialog).findByText(/Last used/)).toBeInTheDocument();
    await user.click(within(dialog).getByText('Raku'));
    await user.click(within(dialog).getByRole('button', { name: 'Save to Raku' }));

    await waitFor(() => expect(patchedIds).toEqual(['d-u-2', 'd-u-1']));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Needs a place/i })).not.toBeInTheDocument();
    });
  });

  it('saves Google Maps and Yelp ratings inline and displays them in detail and on the card', async () => {
    const raku = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      externalPlaceId: null,
      googleRating: null,
      googleReviewCount: null,
      googleUrl: null,
      yelpRating: null,
      yelpReviewCount: null,
      yelpUrl: null,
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
          notes: null,
          photoUrl: null,
          loggedBy: null,
          eatenAt: 2000,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };
    let savedRatingsBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [raku],
            areas: [{ area: 'East Village', restaurantCount: 1, dishCount: 1 }],
            totalRestaurants: 1,
            totalDishes: 1,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(
          JSON.stringify({ updated: [], remaining: 0, googleConfigured: false, yelpConfigured: false }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/restaurants/r-1/ratings') && init?.method === 'PATCH') {
        savedRatingsBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'r-1',
            googleRating: savedRatingsBody.googleRating,
            yelpRating: savedRatingsBody.yelpRating,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    await user.click(await screen.findByRole('button', { name: /Raku/i }));
    await user.click(await screen.findByRole('button', { name: 'Add Google and Yelp ratings' }));

    await user.type(screen.getByLabelText('Google Maps rating'), '4.8');
    await user.type(screen.getByLabelText('Yelp rating'), '4.5');
    await user.click(screen.getByRole('button', { name: 'Save ratings' }));

    await waitFor(() => expect(savedRatingsBody).toEqual({ googleRating: 4.8, yelpRating: 4.5 }));
    expect(await screen.findByText('4.8')).toBeInTheDocument();
    expect(screen.getByText('4.5')).toBeInTheDocument();
    expect(screen.getByText('Google Maps')).toBeInTheDocument();
    expect(screen.getByText('Yelp')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back to restaurants' }));
    expect(await screen.findByText('Google 4.8')).toBeInTheDocument();
    expect(screen.getByText('Yelp 4.5')).toBeInTheDocument();
  });

  it('pulls fresh family changes immediately when tapping Sync now', async () => {
    let fetchCount = 0;
    const raku = {
      id: 'r-1',
      name: 'Raku',
      area: 'East Village',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 0,
      avgRating: null,
      topRating: null,
      lastEatenAt: null,
      dishes: [],
    };
    const newFromOtherPhone = {
      ...raku,
      id: 'r-2',
      name: 'True Food Kitchen',
      area: 'Hackensack',
      updatedAt: 3000,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        fetchCount += 1;
        const list = fetchCount === 1 ? [raku] : [newFromOtherPhone, raku];
        return new Response(
          JSON.stringify({
            restaurants: list,
            areas: [{ area: 'East Village', restaurantCount: list.length, dishCount: 0 }],
            totalRestaurants: list.length,
            totalDishes: 0,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(JSON.stringify({ updated: [], remaining: 0 }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);

    expect(await screen.findByText('Raku')).toBeInTheDocument();
    expect(screen.queryByText('True Food Kitchen')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText('True Food Kitchen')).toBeInTheDocument();
  });

  it('shows All badge for all four family members, single override alongside All, and exact average of sub-ratings at top', async () => {
    const spot = {
      id: 'r-all-1',
      name: 'Pinwheel Garden',
      area: 'Jersey City',
      address: null,
      lat: 40.72,
      lng: -74.04,
      externalPlaceId: null,
      googleRating: 4.8,
      googleReviewCount: 500,
      googleUrl: null,
      yelpRating: null,
      yelpReviewCount: null,
      yelpUrl: null,
      createdAt: 1000,
      updatedAt: 2000,
      dishCount: 3,
      avgRating: 5,
      topRating: 5,
      lastEatenAt: 2000,
      dishes: [
        {
          id: 'd-all-plain',
          restaurantId: 'r-all-1',
          name: 'Miso Soup',
          rating: 5,
          notes: null,
          photoUrl: null,
          loggedBy: 'Jonah, Elijah, Danny, Diana',
          eatenAt: 2000,
          createdAt: 2000,
          updatedAt: 2000,
        },
        {
          id: 'd-all-override',
          restaurantId: 'r-all-1',
          name: 'Scallion Pancake',
          rating: 5,
          notes: null,
          photoUrl: null,
          loggedBy: 'Jonah:3, Elijah, Danny, Diana',
          eatenAt: 1900,
          createdAt: 1900,
          updatedAt: 1900,
        },
        {
          id: 'd-pair-subs',
          restaurantId: 'r-all-1',
          name: 'Mushroom Udon',
          rating: 5,
          notes: null,
          photoUrl: null,
          loggedBy: 'Danny:3, Diana:5',
          eatenAt: 1800,
          createdAt: 1800,
          updatedAt: 1800,
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, configured: true }), { status: 200 });
      }
      if (url.endsWith('/api/restaurants')) {
        return new Response(
          JSON.stringify({
            restaurants: [spot],
            areas: [{ area: 'Jersey City', restaurantCount: 1, dishCount: 3 }],
            totalRestaurants: 1,
            totalDishes: 3,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/enrich')) {
        return new Response(
          JSON.stringify({ updated: [], remaining: 0, googleConfigured: false, yelpConfigured: false }),
          { status: 200 },
        );
      }
      if (url.includes('/api/restaurants/r-all-1/ratings')) {
        return new Response(
          JSON.stringify({
            id: 'r-all-1',
            area: 'Jersey City',
            lat: 40.72,
            lng: -74.04,
            address: null,
            googleRating: 4.8,
            googleReviewCount: 500,
            googleUrl: null,
            yelpRating: null,
            yelpReviewCount: null,
            yelpUrl: null,
            googleConfigured: false,
            yelpConfigured: false,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const user = userEvent.setup();
    render(<DishbookApp />);
    await user.click(await screen.findByRole('button', { name: 'Pinwheel Garden' }));

    expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
    // Both all-4 dishes collapse core members to "All", never listing 4 separate unrated badges.
    expect(screen.getAllByText('All')).toHaveLength(2);
    expect(screen.getByText('Jonah 3')).toBeInTheDocument();
    expect(screen.getByText('Danny 3')).toBeInTheDocument();
    expect(screen.getByText('Diana 5')).toBeInTheDocument();
    // Top ratings reflect the exact averages: 5/5, 4.5/5, and 4/5.
    expect(screen.getByText('4.5/5')).toBeInTheDocument();
    expect(screen.getByText('4/5')).toBeInTheDocument();
    // Overall average across (5 + 4.5 + 4) / 3 = 4.5.
    expect(screen.getByText('Avg 4.5')).toBeInTheDocument();
  });
});

describe('Outbox ID remapping and ghost restaurant cleanup', () => {
  it('rewrites queued temp restaurant and dish IDs and removes emptied temp places on merge', () => {
    const queued: OutboxItem = {
      id: 'ob-1',
      type: 'updateDish',
      createdAt: 1000,
      dishId: 'temp-dish-1',
      restaurantId: 'temp-place-1',
      tempTargetRestaurantId: 'temp-place-2',
      photoBlob: null,
      payload: {
        name: 'Tacos',
        rating: 5,
        restaurantId: 'temp-place-2',
      },
    };
    const step1 = rewriteOutboxItemIds(queued, 'temp-dish-1', 'd-real-1');
    const step2 = rewriteOutboxItemIds(step1, 'temp-place-1', 'r-real-1');
    const rewritten = rewriteOutboxItemIds(step2, 'temp-place-2', 'r-real-2');
    expect(rewritten).toMatchObject({
      type: 'updateDish',
      dishId: 'd-real-1',
      restaurantId: 'r-real-1',
      tempTargetRestaurantId: null,
      payload: { restaurantId: 'r-real-2' },
    });

    const tempGhost = {
      id: 'temp-place-2',
      name: 'New Taco Spot',
      area: 'Brooklyn',
      address: null,
      lat: null,
      lng: null,
      externalPlaceId: null,
      createdAt: 1000,
      updatedAt: 1000,
      dishCount: 1,
      avgRating: 5,
      topRating: 5,
      lastEatenAt: 1000,
      dishes: [
        {
          id: 'd-real-1',
          restaurantId: 'temp-place-2',
          name: 'Tacos',
          rating: 5,
          notes: null,
          photoUrl: null,
          loggedBy: null,
          eatenAt: 1000,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    };
    const merged = mergeUpdatedDish(
      [tempGhost],
      {
        id: 'd-real-1',
        restaurantId: 'r-real-2',
        name: 'Tacos',
        rating: 5,
        notes: null,
        photoUrl: null,
        loggedBy: null,
        eatenAt: 1000,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'r-real-2',
        name: 'New Taco Spot',
        area: 'Brooklyn',
        address: null,
        lat: null,
        lng: null,
        externalPlaceId: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
      { tempTargetRestaurantId: 'temp-place-2' },
    );

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('r-real-2');
    expect(merged[0]?.dishes).toHaveLength(1);
  });
});
