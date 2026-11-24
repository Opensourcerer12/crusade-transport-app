import { clusterFamilies, mapUrl, suggestMeeting, type LatLng } from './geo';
import type { Family, MeetingSpot, Settings } from './types';

export type RideMode = 'inbound' | 'home';

export interface RideGroup {
  id: string;
  clusterLabel: string;
  pickupLabel: string;
  pickupPos?: LatLng;
  dropLabel: string;
  dropPos?: LatLng;
  families: Family[];
  headcount: number;
}

export interface RidePlan {
  groups: RideGroup[];
  peopleWaiting: number;
  vehicles: number;
  seatsLeft: number;
}

function headcount(family: Family, mode: RideMode): number {
  const people =
    mode === 'inbound'
      ? family.members.filter((m) => m.attendance === 'going')
      : family.members.filter((m) => m.homeState === 'ready');
  return people.length;
}

function rideEligible(family: Family, mode: RideMode): boolean {
  if (family.ownTransport) return false;
  return headcount(family, mode) > 0;
}

export function planRides(
  mode: RideMode,
  families: Family[],
  settings: Settings,
  spots: MeetingSpot[],
): RidePlan {
  const seats = Math.max(1, settings.seatsPerVehicle);
  const eligible = families.filter((f) => rideEligible(f, mode));
  const clusters = clusterFamilies(eligible, Math.max(0.2, settings.clusterRadiusKm));
  const groups: RideGroup[] = [];
  const venuePos: LatLng | undefined =
    typeof settings.venueLat === 'number' && typeof settings.venueLng === 'number'
      ? { lat: settings.venueLat, lng: settings.venueLng }
      : undefined;

  for (const cluster of clusters) {
    const meeting = suggestMeeting(cluster, spots, Math.max(0.1, settings.snapRadiusKm));
    const bins: Family[][] = [];
    for (const family of cluster.families) {
      const size = headcount(family, mode);
      if (size > seats) {
        bins.push([family]);
        continue;
      }
      const bin = bins.find(
        (candidate) => candidate.reduce((sum, f) => sum + headcount(f, mode), 0) + size <= seats,
      );
      if (bin) bin.push(family);
      else bins.push([family]);
    }
    bins.forEach((bin, index) => {
      const total = bin.reduce((sum, f) => sum + headcount(f, mode), 0);
      groups.push({
        id: `${mode}:${cluster.key}:${index}`,
        clusterLabel: cluster.label,
        pickupLabel: mode === 'inbound' ? meeting.label : settings.venueName || 'Venue',
        pickupPos: mode === 'inbound' ? meeting.pos : venuePos,
        dropLabel: mode === 'inbound' ? settings.venueName || 'Venue' : meeting.label,
        dropPos: mode === 'inbound' ? venuePos : meeting.pos,
        families: bin,
        headcount: total,
      });
    });
  }

  const waiting = eligible.reduce((sum, f) => sum + headcount(f, mode), 0);
  const vehicles = groups.length;
  return {
    groups,
    peopleWaiting: waiting,
    vehicles,
    seatsLeft: Math.max(0, vehicles * seats - waiting),
  };
}

export function rideSheet(mode: RideMode, plan: RidePlan, settings: Settings): string {
  const title =
    mode === 'inbound'
      ? `Pick-up plan — ${settings.eventName || 'Crusade'}`
      : `Going home — ${settings.eventName || 'Crusade'}`;
  const lines: string[] = [title];
  if (settings.eventDate) lines.push(settings.eventDate);
  lines.push(`${plan.peopleWaiting} people · ${plan.vehicles} vehicles · ${settings.seatsPerVehicle} seats each`);
  lines.push('');
  plan.groups.forEach((group, index) => {
    lines.push(`Ride ${index + 1} — ${group.clusterLabel}`);
    lines.push(
      mode === 'inbound'
        ? `  Meet at: ${group.pickupLabel}`
        : `  Pick up at: ${group.pickupLabel}`,
    );
    lines.push(`  ${mode === 'inbound' ? 'Drop' : 'Drop off'}: ${group.dropLabel}`);
    group.families.forEach((family) => {
      const names = family.members
        .filter((m) => (mode === 'inbound' ? m.attendance === 'going' : m.homeState === 'ready'))
        .map((m) => m.name)
        .join(', ');
      lines.push(`  • ${family.name} (${headcount(family, mode)}): ${names}`);
      lines.push(`    ${family.address || 'No address'}${family.phone ? ` · ${family.phone}` : ''}`);
    });
    if (mode === 'inbound') {
      const link = mapUrl(group.pickupPos, group.pickupLabel);
      if (link) lines.push(`  Map: ${link}`);
    }
    lines.push('');
  });
  return lines.join('\n').trim();
}
