/** What an account may do on an event: admins run it, members work the roster. */
export type Role = 'admin' | 'member';

/** A join waits as `pending` until an admin on the event approves it. */
export type MemberStatus = 'active' | 'pending';

export type Attendance = 'invited' | 'going' | 'maybe' | 'not_going' | 'arrived';
export type HomeState = 'pending' | 'ready' | 'collected';

export type Intent = 'arrived' | 'ready' | 'going' | 'declined' | 'unknown';

export interface Member {
  id: string;
  name: string;
  phone?: string;
  attendance: Attendance;
  homeState: HomeState;
  /** Merge counter, bumped whenever this person is edited on this device. */
  seq?: number;
  /** Removed here. The flag travels with the person so a merge keeps them gone. */
  gone?: boolean;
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
  /** Local edit time. Only used for records written before `seq` existed. */
  updatedAt?: number;
  /**
   * Merge counter. It only ever moves forward, so the newest edit wins without
   * trusting any phone's clock.
   */
  seq?: number;
  /**
   * Removed here. The flag travels with the record, so a deletion survives a
   * merge with another device whatever that device's clock says.
   */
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
  seq?: number;
  /** Removed here, and it stays removed after a merge. */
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
  /** What the WhatsApp line answered by itself, when it said anything. */
  botReply?: string;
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
  seq?: number;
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
