import type { Family, MeetingSpot } from './types';

export interface LatLng {
  lat: number;
  lng: number;
}

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function familyPos(f: Family): LatLng | undefined {
  if (typeof f.lat !== 'number' || typeof f.lng !== 'number') return undefined;
  if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng)) return undefined;
  return { lat: f.lat, lng: f.lng };
}

export function spotPos(s: MeetingSpot): LatLng | undefined {
  if (typeof s.lat !== 'number' || typeof s.lng !== 'number') return undefined;
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return undefined;
  return { lat: s.lat, lng: s.lng };
}

export function centroid(points: LatLng[]): LatLng | undefined {
  if (!points.length) return undefined;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }), {
    lat: 0,
    lng: 0,
  });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
}

function coordsLabel(p: LatLng): string {
  return `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;
}

export function mapUrl(p: LatLng | undefined, label?: string): string | undefined {
  if (!p) return undefined;
  const query = label ? `${label} ${p.lat},${p.lng}` : `${p.lat},${p.lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export interface Cluster {
  key: string;
  label: string;
  kind: 'geo' | 'area' | 'unknown';
  families: Family[];
  pos?: LatLng;
  /** Widest distance from the group's centre, in km. */
  spreadKm: number;
  areas: string[];
}

function topArea(families: Family[]): string | undefined {
  const counts = new Map<string, number>();
  for (const f of families) {
    const area = f.area.trim();
    if (!area) continue;
    counts.set(area, (counts.get(area) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [area, count] of counts) {
    if (count > bestCount) {
      best = area;
      bestCount = count;
    }
  }
  return best;
}

function areasOf(families: Family[]): string[] {
  return [...new Set(families.map((f) => f.area.trim()).filter(Boolean))].sort();
}

/**
 * Groups households that are close enough to be fetched by one vehicle.
 * Households with a pin are clustered by distance; the rest fall back to
 * their written area so nothing is silently dropped.
 */
export function clusterFamilies(families: Family[], radiusKm: number): Cluster[] {
  const pinned = families.filter(familyPos).sort((a, b) => a.id.localeCompare(b.id));
  const unpinned = families.filter((f) => !familyPos(f));
  const clusters: Cluster[] = [];
  const taken = new Set<string>();

  for (const seed of pinned) {
    if (taken.has(seed.id)) continue;
    const seedPos = familyPos(seed)!;
    const group = pinned.filter(
      (f) => !taken.has(f.id) && distanceKm(seedPos, familyPos(f)!) <= radiusKm,
    );
    group.forEach((f) => taken.add(f.id));
    const pos = centroid(group.map((f) => familyPos(f)!))!;
    const spreadKm = Math.max(...group.map((f) => distanceKm(pos, familyPos(f)!)));
    const area = topArea(group);
    clusters.push({
      key: `geo:${seed.id}`,
      label: area ? `${area} area` : `Near ${coordsLabel(pos)}`,
      kind: 'geo',
      families: group,
      pos,
      spreadKm,
      areas: areasOf(group),
    });
  }

  const byArea = new Map<string, Family[]>();
  const noArea: Family[] = [];
  for (const f of unpinned) {
    const area = f.area.trim();
    if (!area) {
      noArea.push(f);
      continue;
    }
    const key = area.toLowerCase();
    byArea.set(key, [...(byArea.get(key) ?? []), f]);
  }
  for (const group of [...byArea.values()].sort((a, b) => b.length - a.length)) {
    clusters.push({
      key: `area:${group[0].area.trim().toLowerCase()}`,
      label: group[0].area.trim(),
      kind: 'area',
      families: group,
      spreadKm: 0,
      areas: areasOf(group),
    });
  }
  if (noArea.length) {
    clusters.push({
      key: 'unknown',
      label: 'No unit/area set',
      kind: 'unknown',
      families: noArea,
      spreadKm: 0,
      areas: [],
    });
  }

  return clusters.sort((a, b) => b.families.length - a.families.length);
}

export interface Suggestion {
  label: string;
  detail: string;
  pos?: LatLng;
  spot?: MeetingSpot;
}

/**
 * Turns a cluster into one place everybody can walk to. A saved landmark
 * within the walking radius wins; otherwise the middle of the group is used.
 */
export function suggestMeeting(
  cluster: Cluster,
  spots: MeetingSpot[],
  snapKm: number,
): Suggestion {
  if (cluster.pos) {
    let best: { spot: MeetingSpot; pos: LatLng; dist: number } | undefined;
    for (const spot of spots) {
      const pos = spotPos(spot);
      if (!pos) continue;
      const dist = distanceKm(cluster.pos, pos);
      if (dist <= snapKm && (!best || dist < best.dist)) best = { spot, pos, dist };
    }
    if (best) {
      return {
        label: best.spot.name,
        detail: `${best.dist.toFixed(1)} km from the middle of this group`,
        pos: best.pos,
        spot: best.spot,
      };
    }
    return {
      label: cluster.areas[0] ? `Middle of ${cluster.areas[0]}` : 'Middle of this group',
      detail: `Group centre — spread ${cluster.spreadKm.toFixed(1)} km`,
      pos: cluster.pos,
    };
  }

  const match = spots.find(
    (s) =>
      s.area.trim() &&
      cluster.areas.some((a) => a.toLowerCase() === s.area.trim().toLowerCase()),
  );
  if (match) {
    return {
      label: match.name,
      detail: 'Saved meet-up point for this area',
      pos: spotPos(match),
      spot: match,
    };
  }

  if (cluster.kind === 'unknown') {
    return {
      label: 'Needs a unit/area or a pin',
      detail: 'Add a unit/area to these families so they can be grouped',
    };
  }

  return {
    label: cluster.label,
    detail: 'No saved meet-up point — use this area as the pick-up point',
  };
}
