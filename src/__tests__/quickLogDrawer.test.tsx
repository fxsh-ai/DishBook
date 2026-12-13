import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast } from '../components/overlays/Toast';
import * as api from '../domain/api';
import { clearStickyRestaurant, writeStickyRestaurant } from '../domain/stickySession';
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
    clearStickyRestaurant();
  });

  it('saves to the newly typed place after Change, not the remembered one', async () => {
    writeStickyRestaurant({
      id: tavern.id,
      name: tavern.name,
      area: tavern.area,
    });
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
        <QuickLogDrawer open onOpenChange={() => {}} restaurants={[tavern]} onDishSaved={() => {}} />
      </Toast.Provider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Restaurant name'), 'Corner Pho');
    await user.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(createDish).toHaveBeenCalledTimes(1));
    expect(createDish.mock.calls[0]?.[0]).toMatchObject({
      restaurantId: undefined,
      restaurantName: 'Corner Pho',
    });
  });
});
