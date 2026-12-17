import { describe, it, expect } from 'vitest';
import { guestRestaurantFromPlace } from '../../utils/guestRestaurant';
import { isLocalId } from '../../utils/resourceId';
import reducer, { addCustomRestaurant, setUserData, patchUserIdentity } from '../../redux/slices/userInfoSlice';

const place = { googlePlaceId: null, overtureId: 'abc', name: 'Boxer Sushi', cuisineType: 'Sushi Restaurant', photos: [] };

describe('guestRestaurantFromPlace', () => {
  it('gives the same place the same browser-only id', () => {
    const { id, data } = guestRestaurantFromPlace(place);
    expect(isLocalId(id)).toBe(true);
    expect(guestRestaurantFromPlace({ ...place }).id).toBe(id);
    expect(data).toMatchObject({ name: 'Boxer Sushi', type: 'Sushi Restaurant', overtureId: 'abc', price: null });
  });

  it('keeps Google and Overture places apart', () => {
    expect(guestRestaurantFromPlace({ ...place, googlePlaceId: 'abc' }).id)
      .not.toBe(guestRestaurantFromPlace(place).id);
  });
});

describe('signing in after browsing as a guest', () => {
  const identity = { id: 7, email: 'a@b.c', username: 'a' };
  for (const action of [setUserData(identity), patchUserIdentity(identity)]) {
    it(`${action.type} drops browser-only restaurants and keeps saved ones`, () => {
      let state = reducer(undefined, { type: '@@init' });
      state = reducer(state, addCustomRestaurant(guestRestaurantFromPlace(place)));
      state = reducer(state, addCustomRestaurant({ id: '42', data: { name: 'Saved' } }));
      expect(Object.keys(reducer(state, action).customRestaurants)).toEqual(['42']);
    });
  }
});
