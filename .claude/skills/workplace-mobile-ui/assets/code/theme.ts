// Workplace mobile design values. One place for every colour, size and time.
// Light mode only: set "userInterfaceStyle": "light" in the Expo app config.
import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export const color = {
  page: '#F2F3F3', // screen background behind lists
  card: '#FFFFFF', // rows, sheets, fields, action strip
  ink: '#222527', // main text, chosen part, dark button
  sub: '#50585C', // second line, icons beside labels
  line: '#D3D7D8', // hairline between rows, card edge
  control: '#6D7579', // edge of fields and outlined buttons (3:1 on white)
  soft: '#E6E8E9', // icon boxes, quiet fill
  track: '#DDE1E3', // background of the switch between choices
  bar: '#222527', // top bar, tab bar, call screens, messages
  barRaised: '#3A4043', // round call buttons, chips on charcoal
  onBar: '#FFFFFF',
  onBarSub: '#C9CFD1',
  white: '#FFFFFF',
  notice: '#17191B', // floating notice on a call
  shade: 'rgba(10,12,13,0.62)', // dark layer behind a sheet
  messageDetail: '#DDE2E4', // second line of a message card
  orange: '#F88918', // "you can act here". Text on it is always ink, never white
  orangePressed: '#E07A10',
  onOrange: '#222527',
  danger: '#A8231B', // delete, reject confirm
  dangerPressed: '#8A1C15',
  hangUp: '#C62F25', // end or decline a call
  answer: '#1E7A46', // answer a call
} as const;

// Badge of the message card. White icon on each
export const messageBadge = {
  done: '#1E7A46',
  refused: '#C62F25',
  failed: '#C62F25',
  missing: '#1D5FA8',
  working: '#50585C',
  info: '#50585C',
} as const;

// [text and icon, soft background]
export const tone = {
  blue: ['#0B5A94', '#E4F0F9'],
  green: ['#1D6B3F', '#E3F3E9'],
  red: ['#A8231B', '#FBE7E5'],
  grey: ['#222527', '#E6E8E9'],
} as const;

// Every status has its own shape, colour AND word. Never colour alone.
export const status = {
  todo: { icon: 'Circle', tone: 'grey', label: 'To do' },
  inProgress: { icon: 'Contrast', tone: 'grey', label: 'In progress' },
  review: { icon: 'Eye', tone: 'blue', label: 'Waiting for review' },
  approval: { icon: 'Hourglass', tone: 'blue', label: 'Waiting for approval' },
  done: { icon: 'CircleCheck', tone: 'green', label: 'Done' },
  approved: { icon: 'CircleCheck', tone: 'green', label: 'Approved' },
  refused: { icon: 'CircleX', tone: 'red', label: 'Rejected' },
  blocked: { icon: 'OctagonX', tone: 'red', label: 'Blocked' },
  late: { icon: 'ClockAlert', tone: 'red', label: 'Late' },
} as const;

// React Native needs one family name per weight. Load these with useFonts from
// @expo-google-fonts/atkinson-hyperlegible-next
export const font = {
  regular: 'AtkinsonHyperlegibleNext_400Regular',
  medium: 'AtkinsonHyperlegibleNext_500Medium',
  semibold: 'AtkinsonHyperlegibleNext_600SemiBold',
  bold: 'AtkinsonHyperlegibleNext_700Bold',
  heavy: 'AtkinsonHyperlegibleNext_800ExtraBold',
} as const;

export const text = {
  tabTitle: { fontFamily: font.heavy, fontSize: 26, lineHeight: 29 }, // Tasks, Chat, Inbox
  screenTitle: { fontFamily: font.heavy, fontSize: 19, lineHeight: 23 }, // screens with a back arrow
  section: { fontFamily: font.heavy, fontSize: 19, lineHeight: 23 },
  sheetTitle: { fontFamily: font.heavy, fontSize: 21, lineHeight: 25 },
  rowTitle: { fontFamily: font.bold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: font.medium, fontSize: 17, lineHeight: 24 },
  label: { fontFamily: font.bold, fontSize: 16, lineHeight: 21 }, // field labels, buttons
  meta: { fontFamily: font.medium, fontSize: 15, lineHeight: 20 }, // second line of a row
  tab: { fontFamily: font.medium, fontSize: 14, lineHeight: 16 }, // smallest text in the app
} satisfies Record<string, TextStyle>;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;
export const radius = { field: 12, icon: 11, card: 16, sheet: 22, button: 23, pill: 999 } as const;

export const size = {
  touch: 44, // nothing you can tap is smaller
  button: 46,
  floating: 52,
  switch: 44,
  field: 54,
  row: 72,
  icon: 24,
  buttonIcon: 20,
  callButton: 52,
} as const;

export const motion = {
  // ease for things that arrive: cubic-bezier(.2,.8,.2,1)
  arrive: [0.2, 0.8, 0.2, 1] as const,
  message: 340,
  sheet: 320,
  screen: 300,
  fade: 200,
  pop: 300,
} as const;

export const floatingShadow: ViewStyle = Platform.select<ViewStyle>({
  android: { elevation: 6 },
  default: { shadowColor: '#14181A', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 5 } },
}) as ViewStyle;
