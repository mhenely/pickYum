// Guests have no account to save to, and POST /api/restaurants requires
// one, so a search result they pick is kept in the browser instead.
// The id is derived from the place, so picking it twice reuses one entry.
export function guestRestaurantFromPlace(place) {
  const key = place.googlePlaceId ?? (place.overtureId ? `ov:${place.overtureId}` : place.name);
  return {
    id: `local-${key}`,
    data: {
      name: place.name,
      type: place.cuisineType ?? 'Restaurant',
      price: place.priceLevel ?? null,
      rating: place.googleRating ?? null,
      ratingCount: place.ratingCount ?? null,
      address: place.address ?? null,
      hours: null,
      phone: place.phone ?? null,
      website: place.website ?? null,
      takeout: place.takeout,
      delivery: place.delivery,
      googlePlaceId: place.googlePlaceId ?? null,
      overtureId: place.overtureId ?? null,
      lat: place.lat ?? null,
      lng: place.lng ?? null,
      photos: Array.isArray(place.photos) ? place.photos : [],
      regularOpeningHours: place.regularOpeningHours ?? null,
    },
  };
}
