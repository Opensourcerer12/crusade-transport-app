import type { AppState, Attendance, Family, HomeState, MeetingSpot, Member } from './types';

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

const member = (
  name: string,
  attendance: Attendance,
  homeState: HomeState = 'pending',
  phone?: string,
): Member => ({ id: uid(), name, phone, attendance, homeState });

const family = (input: Omit<Family, 'id' | 'notes'> & { notes?: string }): Family => ({
  id: uid(),
  notes: '',
  ...input,
});

function spots(): MeetingSpot[] {
  return [
    {
      id: uid(),
      name: 'Ikeja City Mall — front gate',
      area: 'Ikeja',
      lat: 6.6018,
      lng: 3.3515,
      notes: 'Wide drop-off bay, easy for Uber to stop.',
    },
    {
      id: uid(),
      name: 'Yaba Bus Terminal (Herbert Macaulay)',
      area: 'Yaba',
      lat: 6.5095,
      lng: 3.3711,
      notes: 'Lit at night, plenty of space to wait.',
    },
    {
      id: uid(),
      name: 'Stadium Roundabout, Surulere',
      area: 'Surulere',
      lat: 6.4986,
      lng: 3.3595,
      notes: '',
    },
    {
      id: uid(),
      name: 'Oshodi Transport Interchange',
      area: 'Oshodi',
      lat: 6.5556,
      lng: 3.3376,
      notes: 'Covered waiting area.',
    },
    {
      id: uid(),
      name: 'Lekki Phase 1 Roundabout',
      area: 'Lekki',
      lat: 6.4478,
      lng: 3.4723,
      notes: '',
    },
    {
      id: uid(),
      name: 'Ajah Bus Stop (Lekki–Epe Expressway)',
      area: 'Ajah',
      lat: 6.4667,
      lng: 3.5667,
      notes: '',
    },
    {
      id: uid(),
      name: 'Festac — Apple Road junction',
      area: 'Festac',
      lat: 6.4667,
      lng: 3.2833,
      notes: '',
    },
  ];
}

export function seedState(): AppState {
  const families: Family[] = [
    family({
      name: 'Adeyemi family',
      phone: '+234 803 111 2233',
      address: '12 Bode Thomas Street, Surulere',
      area: 'Surulere',
      lat: 6.4969,
      lng: 3.3534,
      ownTransport: false,
      notes: 'Baby seat needed for the youngest.',
      members: [
        member('Tunde Adeyemi', 'arrived', 'pending', '+234 803 111 2233'),
        member('Bisi Adeyemi', 'arrived'),
        member('Seyi Adeyemi', 'going'),
      ],
    }),
    family({
      name: 'Okafor family',
      phone: '+234 806 442 8871',
      address: '4B Ojuelegba Road, Surulere',
      area: 'Surulere',
      lat: 6.5021,
      lng: 3.3611,
      ownTransport: false,
      notes: '',
      members: [
        member('Chinedu Okafor', 'going', 'pending', '+234 806 442 8871'),
        member('Ngozi Okafor', 'going'),
        member('Ada Okafor', 'maybe'),
      ],
    }),
    family({
      name: 'Balogun family',
      phone: '+234 810 993 4410',
      address: '27 Ogunlana Drive, Surulere',
      area: 'Surulere',
      lat: 6.5044,
      lng: 3.3487,
      ownTransport: true,
      notes: 'Driving themselves, can carry 2 spare.',
      members: [member('Femi Balogun', 'going', 'pending', '+234 810 993 4410'), member('Kemi Balogun', 'going')],
    }),
    family({
      name: 'Nwosu family',
      phone: '+234 802 776 1120',
      address: '9 Commercial Avenue, Yaba',
      area: 'Yaba',
      lat: 6.5102,
      lng: 3.3699,
      ownTransport: false,
      notes: '',
      members: [
        member('Emeka Nwosu', 'arrived', 'ready', '+234 802 776 1120'),
        member('Ify Nwosu', 'arrived', 'ready'),
      ],
    }),
    family({
      name: 'Adeboye family',
      phone: '+234 805 331 7788',
      address: '18 Montgomery Road, Yaba',
      area: 'Yaba',
      lat: 6.5081,
      lng: 3.3742,
      ownTransport: false,
      notes: '',
      members: [
        member('Kunle Adeboye', 'going', 'pending', '+234 805 331 7788'),
        member('Damilola Adeboye', 'going'),
        member('Tolu Adeboye', 'invited'),
        member('Bola Adeboye', 'invited'),
      ],
    }),
    family({
      name: 'Eze family',
      phone: '+234 807 220 6654',
      address: '3 Allen Avenue, Ikeja',
      area: 'Ikeja',
      lat: 6.6003,
      lng: 3.3546,
      ownTransport: false,
      notes: 'Prefers pick-up by 7:30am.',
      members: [
        member('Uche Eze', 'going', 'pending', '+234 807 220 6654'),
        member('Amaka Eze', 'going'),
        member('Chidera Eze', 'going'),
      ],
    }),
    family({
      name: 'Salami family',
      phone: '+234 809 887 3345',
      address: '44 Opebi Road, Ikeja',
      area: 'Ikeja',
      lat: 6.5946,
      lng: 3.3599,
      ownTransport: false,
      notes: '',
      members: [
        member('Yinka Salami', 'invited', 'pending', '+234 809 887 3345'),
        member('Ronke Salami', 'invited'),
      ],
    }),
    family({
      name: 'Okonkwo family',
      phone: '+234 703 445 9901',
      address: '7 Admiralty Way, Lekki Phase 1',
      area: 'Lekki',
      lat: 6.4461,
      lng: 3.4771,
      ownTransport: false,
      notes: '',
      members: [
        member('Peter Okonkwo', 'going', 'pending', '+234 703 445 9901'),
        member('Grace Okonkwo', 'going'),
      ],
    }),
    family({
      name: 'Ibrahim family',
      phone: '+234 815 660 2277',
      address: '22 Lekki–Epe Expressway, Ajah',
      area: 'Ajah',
      lat: 6.4652,
      lng: 3.5714,
      ownTransport: false,
      notes: '',
      members: [
        member('Hauwa Ibrahim', 'not_going', 'pending', '+234 815 660 2277'),
        member('Musa Ibrahim', 'not_going'),
      ],
    }),
    family({
      name: 'Chukwu family',
      phone: '+234 808 113 4402',
      address: '5 Apple Road, Festac Town',
      area: 'Festac',
      lat: 6.4688,
      lng: 3.2881,
      ownTransport: false,
      notes: 'Coming with a neighbour, need one extra seat.',
      members: [
        member('Obi Chukwu', 'maybe', 'pending', '+234 808 113 4402'),
        member('Chika Chukwu', 'going'),
      ],
    }),
  ];

  return {
    version: 1,
    settings: {
      eventName: 'Greater Grace Crusade — Day 1',
      eventDate: new Date().toISOString().slice(0, 10),
      venueName: 'Tafawa Balewa Square, Lagos Island',
      venueLat: 6.4491,
      venueLng: 3.3958,
      seatsPerVehicle: 4,
      clusterRadiusKm: 2,
      snapRadiusKm: 1.2,
    },
    families,
    spots: spots(),
    messages: [],
  };
}

/**
 * The households in the sample roster, by name and phone. A device that holds
 * nothing but these is still showing the demo, so joining a shared event
 * replaces them instead of pushing them into everyone else's roster.
 */
const SAMPLE_HOUSEHOLDS: [string, string][] = [
  ['Adeyemi family', '+234 803 111 2233'],
  ['Okafor family', '+234 806 442 8871'],
  ['Balogun family', '+234 810 993 4410'],
  ['Nwosu family', '+234 802 776 1120'],
  ['Adeboye family', '+234 805 331 7788'],
  ['Eze family', '+234 807 220 6654'],
  ['Salami family', '+234 809 887 3345'],
  ['Okonkwo family', '+234 703 445 9901'],
  ['Ibrahim family', '+234 815 660 2277'],
  ['Chukwu family', '+234 808 113 4402'],
];

export function isSampleRoster(state: AppState): boolean {
  const families = state.families.filter((household) => !household.removed);
  if (families.length === 0 || families.length > SAMPLE_HOUSEHOLDS.length) return false;
  const sample = new Set(SAMPLE_HOUSEHOLDS.map(([name, phone]) => `${name}|${phone}`));
  return families.every((household) => sample.has(`${household.name}|${household.phone}`));
}

export const emptyState = (): AppState => ({
  version: 1,
  settings: {
    eventName: 'Crusade Transport',
    eventDate: new Date().toISOString().slice(0, 10),
    venueName: '',
    seatsPerVehicle: 4,
    clusterRadiusKm: 2,
    snapRadiusKm: 1.2,
  },
  families: [],
  spots: [],
  messages: [],
});

export function newMember(name = ''): Member {
  return { id: uid(), name, attendance: 'invited', homeState: 'pending' };
}

export function newFamily(): Family {
  return {
    id: uid(),
    name: '',
    phone: '',
    address: '',
    area: '',
    ownTransport: false,
    notes: '',
    members: [newMember()],
  };
}

export function newSpot(): MeetingSpot {
  return { id: uid(), name: '', area: '', notes: '' };
}

export { uid };
