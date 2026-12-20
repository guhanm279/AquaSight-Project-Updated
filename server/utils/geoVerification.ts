import type { GeoPhotoResult } from '../../src/types.ts';
import { haversineDistanceM } from './helpers.ts';

export function verifyPhotoGeo(
  index: number,
  photoLocation: { latitude: number; longitude: number } | null,
  live: { latitude: number; longitude: number },
  toleranceM: number,
  metadata: {
    source: 'camera' | 'gallery';
    takenAt: string;
    heading: number | null;
  },
  address: string,
): GeoPhotoResult {
  if (!photoLocation) {
    return {
      index,
      capture_source: metadata.source,
      taken_at: metadata.takenAt,
      heading: metadata.heading,
      address,
      latitude: null,
      longitude: null,
      distance_m: null,
      status: 'missing',
    };
  }
  const distance = haversineDistanceM(
    photoLocation.latitude,
    photoLocation.longitude,
    live.latitude,
    live.longitude,
  );
  return {
    index,
    capture_source: metadata.source,
    taken_at: metadata.takenAt,
    heading: metadata.heading,
    address,
    latitude: Number(photoLocation.latitude.toFixed(6)),
    longitude: Number(photoLocation.longitude.toFixed(6)),
    distance_m: Math.round(distance * 10) / 10,
    status: distance <= toleranceM ? 'pass' : 'fail',
  };
}
