import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast } from '../components/overlays/Toast';
import * as api from '../domain/api';
import * as photoTools from '../domain/photoTools';
import type { RestaurantWithDishes } from '../domain/types';
import { QuickLogDrawer } from '../pages/QuickLogDrawer';

const tavern: RestaurantWithDishes = {
  id: 'r-1',
  name: 'Park West Tavern',
  area: 'Ridgewood',
  address: null,
  lat: null,
  lng: null,
  externalPlaceId: null,
  createdAt: 0,
  updatedAt: 0,
  dishCount: 0,
  avgRating: null,
  topRating: null,
  lastEatenAt: null,
  dishes: [],
};

describe('QuickLogDrawer', () => {
  beforeEach(() => {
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
  });

  it('saves a typed place with who ate it, and Next dish keeps the eaters for the next plate', async () => {
    vi.spyOn(api, 'fetchNearby').mockResolvedValue({
      currentArea: null,
      loggedNearby: [],
      externalNearby: [],
      source: 'local-only',
    });
    const createDish = vi.spyOn(api, 'createDish').mockResolvedValue({
      dish: {
        id: 'd-1',
        restaurantId: 'r-2',
        name: '',
        rating: 5,
        notes: null,
        photoUrl: null,
        loggedBy: null,
        eatenAt: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      restaurant: {
        id: 'r-2',
        name: 'Corner Pho',
        area: 'Ridgewood',
        address: null,
        lat: null,
        lng: null,
        externalPlaceId: null,
        createdAt: 0,
        updatedAt: 0,
      },
    });
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={() => {}}
          restaurants={[tavern]}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
        />
      </Toast.Provider>,
    );

    await user.type(await screen.findByLabelText('Restaurant name'), 'Corner Pho');
    await user.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    await user.click(screen.getByRole('button', { name: 'Diana' }));
    await user.click(screen.getByRole('button', { name: 'Add someone' }));
    await user.type(screen.getByLabelText('Name'), 'Grandma');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Next dish' }));

    await waitFor(() => expect(createDish).toHaveBeenCalledTimes(1));
    expect(createDish.mock.calls[0]?.[0]).toMatchObject({
      restaurantId: undefined,
      restaurantName: 'Corner Pho',
      loggedBy: 'Diana, Grandma',
    });
    // Next dish stays open for another plate, and added guests are kept for one week.
    expect(await screen.findByRole('button', { name: 'Next dish' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Diana' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Grandma' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('dishbook.family.extra')).toContain('Grandma');

    // Added guests can be deleted directly with one tap, and opening + turns it into a close control.
    await user.click(screen.getByRole('button', { name: 'Remove Grandma' }));
    expect(screen.queryByRole('button', { name: 'Grandma' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add someone' }));
    await user.click(screen.getByRole('button', { name: 'Close add person' }));
    await waitFor(() => expect(screen.queryByLabelText('Name')).not.toBeInTheDocument());

    // Select all picks all four core family members without needing an Everyone chip.
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    for (const member of ['Jonah', 'Elijah', 'Danny', 'Diana']) {
      expect(screen.getByRole('button', { name: member })).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('allows saving a photo without name, rating, or who ate it and closes immediately in the background', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'plate.jpg', { type: 'image/jpeg' });
    vi.spyOn(photoTools, 'compressDishPhoto').mockResolvedValue({ blob: file, gps: null });
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:preview'),
      revokeObjectURL: vi.fn(),
    });
    const onOpenChange = vi.fn();
    const onEnqueueSave = vi.fn();
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={onOpenChange}
          restaurants={[tavern]}
          lockedRestaurant={tavern}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
          onEnqueueSave={onEnqueueSave}
        />
      </Toast.Provider>,
    );

    await user.upload(screen.getByLabelText('Take dish photo'), file);
    await user.click(screen.getByRole('button', { name: 'Save & close' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onEnqueueSave).toHaveBeenCalledTimes(1);
    const job = onEnqueueSave.mock.calls[0]?.[0];
    expect(job.hasPhoto).toBe(true);
    expect(job.payload).toMatchObject({
      restaurantId: tavern.id,
      name: '',
      rating: null,
      loggedBy: null,
    });
    expect(await job.photoPromise).toBeInstanceOf(Blob);
  });

  it('auto-saves a mid-note draft when closing the drawer without tapping Save', async () => {
    const onOpenChange = vi.fn();
    const onEnqueueSave = vi.fn();
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={onOpenChange}
          restaurants={[tavern]}
          lockedRestaurant={tavern}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
          onEnqueueSave={onEnqueueSave}
        />
      </Toast.Provider>,
    );

    await user.type(screen.getByLabelText('Note'), 'Crispy fries, get again');
    await user.click(screen.getByRole('button', { name: 'Close quick log' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onEnqueueSave).toHaveBeenCalledTimes(1);
    expect(onEnqueueSave.mock.calls[0]?.[0]).toMatchObject({
      autoSaved: true,
      payload: {
        restaurantId: tavern.id,
        notes: 'Crispy fries, get again',
        rating: null,
      },
    });
  });

  it('keeps individual ratings collapsed until clicked, derives the overall average, and resets sub-ratings on Next dish', async () => {
    const onEnqueueSave = vi.fn();
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={() => {}}
          restaurants={[tavern]}
          lockedRestaurant={tavern}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
          onEnqueueSave={onEnqueueSave}
        />
      </Toast.Provider>,
    );

    await user.type(screen.getByLabelText('Dish name'), 'Spicy Tuna');
    await user.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    await user.click(screen.getByRole('button', { name: 'Jonah' }));
    await user.click(screen.getByRole('button', { name: 'Diana' }));

    // Individual ratings stay collapsed until explicitly clicked.
    expect(screen.queryByRole('button', { name: 'Rate Jonah 5 out of 5' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Individual ratings/i }));

    await user.click(screen.getByRole('button', { name: 'Rate Jonah 5 out of 5' }));
    await user.click(screen.getByRole('button', { name: 'Rate Diana 3 out of 5' }));

    // Overall rating updates from 5 to 4 (the average of Jonah 5 and Diana 3).
    expect(screen.getByRole('button', { name: 'Rate 4 out of 5' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Next dish' }));

    expect(onEnqueueSave).toHaveBeenCalledTimes(1);
    expect(onEnqueueSave.mock.calls[0]?.[0].payload).toMatchObject({
      restaurantId: tavern.id,
      name: 'Spicy Tuna',
      rating: 4,
      loggedBy: 'Jonah:5, Diana:3',
    });

    // Eaters carry over to the next dish, while their individual sub-ratings reset cleanly.
    expect(screen.getByRole('button', { name: 'Jonah' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Diana' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Rate Jonah 5 out of 5' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Rate Diana 3 out of 5' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('logs a photo without a place into Needs a place and preserves EXIF GPS as geoHint', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'unplaced.jpg', { type: 'image/jpeg' });
    vi.spyOn(photoTools, 'compressDishPhoto').mockResolvedValue({
      blob: file,
      gps: { lat: 40.7272, lng: -73.9866 },
    });
    vi.spyOn(api, 'fetchNearby').mockResolvedValue({
      currentArea: 'East Village',
      loggedNearby: [],
      externalNearby: [],
      source: 'local-only',
    });
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:unplaced-preview'),
      revokeObjectURL: vi.fn(),
    });
    const onOpenChange = vi.fn();
    const onEnqueueSave = vi.fn();
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={onOpenChange}
          restaurants={[tavern]}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
          onEnqueueSave={onEnqueueSave}
        />
      </Toast.Provider>,
    );

    await user.upload(screen.getByLabelText('Take dish photo'), file);
    await waitFor(() => {
      expect(screen.getByText(/Saving to Needs a place/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Save & close' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onEnqueueSave).toHaveBeenCalledTimes(1);
    expect(onEnqueueSave.mock.calls[0]?.[0]).toMatchObject({
      hasPhoto: true,
      placeName: 'Needs a place',
      geoHint: { lat: 40.7272, lng: -73.9866 },
      payload: {
        restaurantId: '__unplaced__',
        name: '',
      },
    });
  });

  it('auto-suggests nearby places within 200m, biases typed search, and keeps an explicit Add option', async () => {
    const fetchNearbySpy = vi.spyOn(api, 'fetchNearby').mockImplementation(async (params) => {
      if (params.q) {
        return {
          currentArea: 'East Village',
          loggedNearby: [],
          externalNearby: [
            {
              externalPlaceId: 'ext:sushi-nakazawa',
              name: 'Sushi',
              area: 'West Village',
              address: '23 Commerce St',
              lat: 40.7318,
              lng: -74.0045,
              distanceMeters: 220,
            },
          ],
          source: 'osm',
        };
      }
      return {
        currentArea: 'East Village',
        loggedNearby: [],
        externalNearby: [
          {
            externalPlaceId: 'ext:raku',
            name: 'Raku',
            area: 'East Village',
            address: '342 E 6th St',
            lat: 40.7289,
            lng: -73.987,
            distanceMeters: 155,
          },
          {
            externalPlaceId: 'ext:cha-an',
            name: 'Cha-An',
            area: 'East Village',
            address: '230 E 9th St',
            lat: 40.7292,
            lng: -73.987,
            distanceMeters: 190,
          },
          {
            externalPlaceId: 'ext:far-spot',
            name: 'Far Diner',
            area: 'East Village',
            address: '999 E 14th St',
            lat: 40.7305,
            lng: -73.987,
            distanceMeters: 330,
          },
        ],
        source: 'osm',
      };
    });
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={() => {}}
          restaurants={[tavern]}
          userCoords={{ lat: 40.7275, lng: -73.987 }}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
        />
      </Toast.Provider>,
    );

    // Nearby external places within 200m appear automatically; farther places are excluded.
    expect(await screen.findByText('Raku')).toBeInTheDocument();
    expect(screen.getByText('Cha-An')).toBeInTheDocument();
    expect(screen.queryByText('Far Diner')).not.toBeInTheDocument();

    // Typing surfaces live matches AND still offers an explicit Add "<typed>" row even when an external result shares the name.
    await user.type(screen.getByLabelText('Restaurant name'), 'Sushi');
    expect(await screen.findByText('Sushi')).toBeInTheDocument();
    expect(screen.getByText('Add "Sushi"')).toBeInTheDocument();
    expect(fetchNearbySpy).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'Sushi', lat: 40.7275, lng: -73.987 }),
    );
  });

  it('auto-suggests menu items and offers an explicit Add custom dish option', async () => {
    const ramenSpot: RestaurantWithDishes = {
      ...tavern,
      id: 'r-menu-test',
      name: 'Raku Udon',
      area: 'East Village',
    };
    const fetchMenuSpy = vi.spyOn(api, 'fetchRestaurantMenu').mockResolvedValue({
      items: ['Niku Udon', 'Kitsune Udon', 'Agedashi Tofu'],
      source: 'menu',
      menuUrl: 'https://raku.example/menu',
      cuisine: 'japanese',
    });
    const user = userEvent.setup();

    render(
      <Toast.Provider>
        <QuickLogDrawer
          open
          onOpenChange={() => {}}
          restaurants={[ramenSpot]}
          lockedRestaurant={ramenSpot}
          onDishSaved={() => {}}
          onViewPlace={() => {}}
        />
      </Toast.Provider>,
    );

    await waitFor(() => expect(fetchMenuSpy).toHaveBeenCalledTimes(1));
    const dishInput = screen.getByLabelText('Dish name');
    await user.type(dishInput, 'Nik');

    expect(await screen.findByText('Niku Udon')).toBeInTheDocument();
    const customOption = screen.getByText('Add "Nik"');
    expect(customOption).toBeInTheDocument();
    await user.click(customOption);
    expect(dishInput).toHaveValue('Nik');
  });
});
