/** What an account may do on an event: admins run it, members work the roster. */
export type Role = 'admin' | 'member';

export type Attendance = 'invited' | 'going' | 'maybe' | 'not_going' | 'arrived';
export type HomeState = 'pending' | 'ready' | 'collected';

export type Intent = 'arrived' | 'ready' | 'going' | 'declined' | 'unknown';

export interface Member {
  id: string;
  name: string;
  phone?: string;
  attendance: Attendance;
  homeState: HomeState;
}

export interface Family {
  id: string;
  name: string;
  phone: string;
  address: string;
  area: string;
  lat?: number;
  lng?: number;
  ownTransport: boolean;
  notes: string;
  members: Member[];
  /** Local edit time, used to merge two devices' copies. */
  updatedAt?: number;
  /** Tombstone: removed here, so it stays removed after a merge. */
  removed?: boolean;
}

export interface MeetingSpot {
  id: string;
  name: string;
  area: string;
  lat?: number;
  lng?: number;
  notes: string;
  updatedAt?: number;
  removed?: boolean;
}

export interface InboxMessage {
  id: string;
  at: string;
  from: string;
  text: string;
  intent: Intent;
  familyId: string;
  memberId?: string;
  /** What the app did with the message. */
  note: string;
  /** Members of the family before the message was applied, for undo. */
  before?: Member[];
}

export interface Settings {
  eventName: string;
  eventDate: string;
  venueName: string;
  venueLat?: number;
  venueLng?: number;
  seatsPerVehicle: number;
  clusterRadiusKm: number;
  snapRadiusKm: number;
  updatedAt?: number;
}

export type TabId =
  | 'overview'
  | 'families'
  | 'coming'
  | 'meetups'
  | 'rides'
  | 'messages'
  | 'settings';

export interface AppState {
  version: number;
  settings: Settings;
  families: Family[];
  spots: MeetingSpot[];
  messages: InboxMessage[];
  /** Cleared messages stay gone after a merge with another device. */
  messageTombstones?: string[];
  /**
   * Removed households and meet-up points, by id. A removal is remembered
   * separately from the record so a device whose clock runs ahead cannot bring
   * the record back by having a newer `updatedAt`.
   */
  familyTombstones?: string[];
  spotTombstones?: string[];
}

export const ATTENDANCE_LABEL: Record<Attendance, string> = {
  invited: 'Invited',
  going: 'Coming',
  maybe: 'Maybe',
  not_going: 'Not coming',
  arrived: 'At venue',
};

export const HOME_LABEL: Record<HomeState, string> = {
  pending: 'Not ready',
  ready: 'Ready to go home',
  collected: 'Gone home',
};

export const INTENT_LABEL: Record<Intent, string> = {
  arrived: 'Arrived at venue',
  ready: 'Ready to leave',
  going: 'Still coming',
  declined: 'Not coming',
  unknown: 'Unclear',
};
