// Workspace mobile design values. One place for every colour, size and time.
// Light mode only: "userInterfaceStyle" is "light" in app.config.ts.
//
// The names of the skill (.claude/skills/workplace-mobile-ui/assets/code/theme.ts) are all here with
// the same values. Below each of them stands what the screen files in docs/mobile-design use on top.
// Where the design draws two values that differ by a hair, there is one value here and a comment.
// Not here on purpose: colours that belong to the phone itself (lock screen, wallpaper, shade of
// notifications) and the colours inside pictures.
import { Platform, type TextStyle, type ViewStyle } from "react-native";

export const color = {
  page: "#F2F3F3", // screen background behind lists
  card: "#FFFFFF", // rows, sheets, fields, action strip
  ink: "#222527", // main text, chosen part, dark button, own chat message
  sub: "#50585C", // second line, icons beside labels
  line: "#D3D7D8", // hairline between rows, card edge
  control: "#6D7579", // edge of fields and outlined buttons (3:1 on white)
  soft: "#E6E8E9", // icon boxes, quiet fill. Also the grey text lines of a file preview (#E1E4E5 there)
  track: "#DDE1E3", // background of the switch between choices
  bar: "#222527", // top bar, tab bar, call screens, messages
  barRaised: "#3A4043", // round call buttons, chips on charcoal
  onBar: "#FFFFFF",
  onBarSub: "#C9CFD1", // second line and quiet tab on charcoal, edge of a button on charcoal
  white: "#FFFFFF",
  notice: "#17191B", // floating notice on a call, name label on a video tile
  shade: "rgba(10,12,13,0.62)", // dark layer behind a sheet (0.66 on a few screens)
  messageDetail: "#DDE2E4", // second line of a message card, time in an own chat message (#D5DADC there)
  orange: "#F88918", // "you can act here". Text on it is always ink, never white
  orangePressed: "#E07A10",
  onOrange: "#222527",
  danger: "#A8231B", // delete, reject confirm
  dangerPressed: "#8A1C15",
  hangUp: "#C62F25", // end or decline a call
  answer: "#1E7A46", // answer a call, strip "Back online"

  // Added from the screen files
  shadeLight: "rgba(10,12,13,0.35)", // layer behind the small menu of a chat
  dayOff: "#8A9296", // a day that cannot be chosen (3.2:1, so never for text that must be read)
  online: "#3CC47C", // dot on the picture of a person who is online
  recording: "#FF6B5E", // dot while a voice note is recorded, on charcoal
  tileLight: "#59666C", // call tile of a person, first tone
  tileDark: "#33383B", // call tile of a person, second tone
  photoStage: "#000000", // behind a photo, a video and the camera
  onCamera: "rgba(40,46,49,0.85)", // round buttons over the camera picture
  photoEdge: "#A9B3B8", // edge of the pause button on the pictures of Home
} as const;

// Badge of the message card. White icon on each
export const messageBadge = {
  done: "#1E7A46",
  refused: "#C62F25",
  failed: "#C62F25",
  missing: "#1D5FA8",
  working: "#50585C",
  info: "#50585C",
} as const;

// [text and icon, soft background]
export const tone = {
  blue: ["#0B5A94", "#E4F0F9"],
  green: ["#1D6B3F", "#E3F3E9"],
  red: ["#A8231B", "#FBE7E5"],
  grey: ["#222527", "#E6E8E9"],
} as const;

// Every status has its own shape, colour AND word. Never colour alone.
export const status = {
  todo: { icon: "Circle", tone: "grey", label: "To do" },
  inProgress: { icon: "Contrast", tone: "grey", label: "In progress" },
  review: { icon: "Eye", tone: "blue", label: "Waiting for review" },
  approval: { icon: "Hourglass", tone: "blue", label: "Waiting for approval" },
  done: { icon: "CircleCheck", tone: "green", label: "Done" },
  approved: { icon: "CircleCheck", tone: "green", label: "Approved" },
  refused: { icon: "CircleX", tone: "red", label: "Rejected" },
  blocked: { icon: "OctagonX", tone: "red", label: "Blocked" },
  late: { icon: "ClockAlert", tone: "red", label: "Late" },
} as const;

// React Native needs one family name per weight. Loaded before the first screen from
// @expo-google-fonts/atkinson-hyperlegible-next
export const font = {
  regular: "AtkinsonHyperlegibleNext_400Regular",
  medium: "AtkinsonHyperlegibleNext_500Medium",
  semibold: "AtkinsonHyperlegibleNext_600SemiBold",
  bold: "AtkinsonHyperlegibleNext_700Bold",
  heavy: "AtkinsonHyperlegibleNext_800ExtraBold",
} as const;

// Weight of quiet text (second lines, notes, long text). The skill says 500, the screen files draw 400.
// The skill wins until the owner decides. To follow the screen files, change this one line to font.regular.
const quiet = font.medium;

// lineHeight is written in points at normal text size; React Native grows it together with the text.
export const text = {
  tabTitle: { fontFamily: font.heavy, fontSize: 26, lineHeight: 29 }, // Tasks, Chat, Inbox
  screenTitle: { fontFamily: font.heavy, fontSize: 19, lineHeight: 23 }, // screens with a back arrow
  section: { fontFamily: font.heavy, fontSize: 19, lineHeight: 23 },
  sheetTitle: { fontFamily: font.heavy, fontSize: 21, lineHeight: 25 }, // also groups of Home; 22 on a few sheets
  rowTitle: { fontFamily: font.bold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: font.medium, fontSize: 17, lineHeight: 24 },
  label: { fontFamily: font.bold, fontSize: 16, lineHeight: 21 }, // field labels, buttons
  tileWord: { fontFamily: font.bold, fontSize: 16, lineHeight: 18 }, // page tiles of More
  meta: { fontFamily: quiet, fontSize: 15, lineHeight: 20 }, // second line of a row
  tab: { fontFamily: font.medium, fontSize: 14, lineHeight: 16 }, // smallest text in the app

  // Added from the screen files. Small text
  tabActive: { fontFamily: font.heavy, fontSize: 14, lineHeight: 16 }, // word of the chosen tab
  count: { fontFamily: font.heavy, fontSize: 14, lineHeight: 22 }, // number in the orange badge
  callLabel: { fontFamily: font.bold, fontSize: 14, lineHeight: 17 }, // word under a call button
  time: { fontFamily: quiet, fontSize: 14, lineHeight: 17 }, // time and "Seen" in a chat
  metaStrong: { fontFamily: font.bold, fontSize: 15, lineHeight: 20 }, // "3 days late", name on a call tile
  metaSemi: { fontFamily: font.semibold, fontSize: 15, lineHeight: 21 }, // day in a chat, "Locked"
  note: { fontFamily: quiet, fontSize: 16, lineHeight: 22 }, // notice inside a page, "(required)"
  noteStrong: { fontFamily: font.semibold, fontSize: 16, lineHeight: 22 }, // a link or filter word, first line of a notice

  // Names and headings
  value: { fontFamily: font.semibold, fontSize: 17, lineHeight: 24 }, // chosen value in a field, name in a picker
  rowTitleHeavy: { fontFamily: font.heavy, fontSize: 17, lineHeight: 22 }, // number at the end of a row
  message: { fontFamily: font.medium, fontSize: 17, lineHeight: 23 }, // words of a chat message
  longText: { fontFamily: quiet, fontSize: 17, lineHeight: 25 }, // description of a task or expense
  lead: { fontFamily: quiet, fontSize: 18, lineHeight: 26 }, // sentence under a state title
  workTitle: { fontFamily: font.bold, fontSize: 18, lineHeight: 23 }, // task on Home, person in a request
  cardTitle: { fontFamily: font.heavy, fontSize: 18, lineHeight: 22 }, // name in a chat or call bar, meeting card
  callStatus: { fontFamily: font.semibold, fontSize: 19, lineHeight: 27 }, // "Ringing", time of a call
  callAnswer: { fontFamily: font.bold, fontSize: 19, lineHeight: 27 }, // Answer, Decline, Join
  detailName: { fontFamily: font.bold, fontSize: 22, lineHeight: 28 }, // name on a person or chat page (21 to 23)
  stateTitle: { fontFamily: font.heavy, fontSize: 29, lineHeight: 33 }, // "Call ended", "You cannot join" (28 once)
  callName: { fontFamily: font.bold, fontSize: 30, lineHeight: 33 }, // person in a running call
  appName: { fontFamily: font.heavy, fontSize: 40, lineHeight: 46 }, // the name of the app above Sign in
  signInTitle: { fontFamily: font.heavy, fontSize: 30, lineHeight: 33 },
  callerName: { fontFamily: font.heavy, fontSize: 32, lineHeight: 35 }, // person who rings (31 on incoming calls)

  // Numbers. The design sets the big ones tighter than their own size; Android would cut them off,
  // so their line is at least as high as the number
  numberOf: { fontFamily: font.bold, fontSize: 26, lineHeight: 29 }, // "of 18" beside the big number
  reportNumber: { fontFamily: font.heavy, fontSize: 32, lineHeight: 35 }, // tiles of Reports
  amountSmall: { fontFamily: font.heavy, fontSize: 34, lineHeight: 37 }, // amount while rejecting
  tileNumberSmall: { fontFamily: font.heavy, fontSize: 32, lineHeight: 35 }, // tiles of Reports
  tileNumber: { fontFamily: font.heavy, fontSize: 36, lineHeight: 39 }, // tiles of KPIs
  amount: { fontFamily: font.heavy, fontSize: 40, lineHeight: 44 }, // amount of an expense
  stepperNumber: { fontFamily: font.heavy, fontSize: 48, lineHeight: 52 }, // hours in the effort sheet
  bigNumber: { fontFamily: font.heavy, fontSize: 62, lineHeight: 62, letterSpacing: -2 }, // Home
  goalNumber: { fontFamily: font.heavy, fontSize: 64, lineHeight: 64, letterSpacing: -1.5 }, // a goal
  scoreNumber: { fontFamily: font.heavy, fontSize: 72, lineHeight: 72 }, // the score on KPIs

  // Emoji are drawn by the phone, so they have no font family
  emojiReaction: { fontSize: 26, lineHeight: 32 }, // quick reactions above a message
  emojiKey: { fontSize: 29, lineHeight: 36 }, // emoji panel
  emojiSkin: { fontSize: 32, lineHeight: 40 }, // choice of the skin colour
  emojiBig: { fontSize: 44, lineHeight: 55 }, // message that is only emoji
} satisfies Record<string, TextStyle>;

export const space = {
  xs: 4,
  sm: 8,
  md: 12, // also the 13 of some rows
  lg: 16,
  xl: 20,
  xxl: 28,

  // Added from the screen files
  xxs: 2, // name and second line
  snug: 6, // icon and its small text, label and field (5 to 7 in the design)
  near: 10, // two buttons side by side, icon and text in a field
  wide: 14, // tick and its sentence, inside of a field
  fields: 18, // between two fields of the expense form
  block: 24, // between two groups
} as const;

export const radius = {
  field: 12,
  fieldTight: 10, // fields of Sign in, Forgot, Join and Log time
  icon: 11,
  card: 16,
  sheet: 22,
  button: 23,
  pill: 999,

  // Added from the screen files
  bubbleCorner: 4, // the one sharp corner of a chat message, the line of the chosen tab; the others are card
  progress: 7, // thick bar of a goal
  tick: 8, // tick box, day in the calendar (9 there)
  chip: 10, // name on a call tile, day in a chat
  tile: 14, // tile with an icon, connection strip, Open chat
  callTile: 18, // video tile
  panel: 20, // white panel of Home, request of a guest
  choice: 22, // switch, date chip, filter
  composer: 26, // message box of a chat
  floating: 28, // floating button
} as const;

export const size = {
  touch: 44, // nothing you can tap is smaller
  button: 46,
  floating: 52,
  switch: 44,
  field: 54,
  factLabel: 92, // name of a fact
  factLabelWide: 112, // name of a fact in a sheet that is checked before sending
  row: 72,
  icon: 24,
  buttonIcon: 20,
  callButton: 52,

  // Top bar: one size on all screens, decided by the owner
  topBar: 52, // height of the row, directly under the status bar
  topBarBottom: 6, // space under the row
  topBarBottomMain: 8, // the same on the main pages, with the large title
  topBarLine: 1, // charcoal line that closes the bar
  topBarSeam: 2, // the bar goes on behind the page, so that no light gap shows
  topBarBack: 48, // width of the back area
  topBarBackIcon: 26,
  topBarAction: 46, // width of an icon at the right
  topBarIcon: 25, // 24 on a few pages

  // Tab bar
  tabBar: 62,
  tabIcon: 26,
  tabLine: 4, // orange line above the chosen tab
  countBadge: 22,

  // Rows and boxes
  tickRow: 56,
  tickRowSpace: 6, // above and below the words of a tick row, decided by the owner
  tickBox: 30,
  tickMark: 22,
  radio: 26, // circle of a choice in Change status
  radioDot: 16,
  menuRow: 60, // detail rows and menu rows (54 to 60)
  personRow: 68,
  switchRow: 66,
  iconBox: 44,
  fileBox: 48,
  receiptBox: 52,
  tile: 80, // tile with an icon and a word
  onOffWidth: 62,
  onOffHeight: 36,
  strip: 54, // connection strip
  notice: 52, // notice over a call
  messageCard: 60,
  messageBadge: 40,
  composer: 52, // message box of a chat, button of a voice note
  bubble: 44, // smallest height of a chat message
  search: 44,
  searchPage: 50, // field at the top of Search

  // Icons
  metaIcon: 17, // second line of a row
  fieldIcon: 22, // inside a field, arrow at the end of a row
  callIcon: 24,
  answerIcon: 36,

  // Bars, dots
  progress: 14, // thick bar of a goal
  bar: 16, // bar of a goal on a list
  presence: 14, // online dot
  unread: 12, // orange dot of something new

  // Calls and camera
  answer: 88, // Answer and Decline on the full call screen
  quickAction: 60, // round buttons of Home
  cameraButton: 56,
  stateCircle: 104, // icon of a state page
  ownVideoWidth: 112, // own small picture in a call between two
  ownVideoHeight: 150,
} as const;

// Width of the round picture of a person
export const avatar = {
  row: 40, // task and review rows
  bar: 42, // chat top bar
  people: 46, // list of people
  request: 48, // a person who waits (50 for a guest)
  list: 52, // chats
  callSmall: 54, // small call tile
  callTile: 74, // call tile
  detail: 92, // account, chat details
  person: 96, // page of a person
  ended: 116, // after a call
  incoming: 140, // somebody calls
  call: 148, // call between two
} as const;

// Initials are about a third of the picture, never under the smallest text (within 2 points of every screen file)
export const initialsSize = (box: number) => Math.max(14, Math.round(box * 0.36));

// Line width of icons
export const stroke = {
  icon: 2,
  strong: 2.5, // icon of the message card
  tick: 3.5, // tick in its box
} as const;

// Style of an icon beside words. Without it a browser makes the icon narrower when the words are long
export const keepsSize = { flexShrink: 0 } as const satisfies ViewStyle;

export const border = {
  line: 1, // between rows
  button: 1.5, // edge of a button
  control: 2, // edge of a field, a tick box, the message card
  callTile: 4, // edge of a call tile; white while the person speaks
} as const;

export const motion = {
  // ease for things that arrive: cubic-bezier(.2,.8,.2,1)
  arrive: [0.2, 0.8, 0.2, 1] as const,
  message: 340,
  sheet: 320,
  screen: 300,
  fade: 200,
  pop: 300,

  // Added from the screen files. The opening has its own times, see references/opening.md of the skill
  drop: 280, // small notice that drops in (340 and 380 on a few screens)
  ring: 2400, // one circle around a person who rings, three circles
  ringSmall: 1800, // the same on a small call tile, two circles
  shake: 1100, // phone icon that shakes
  spin: 1100, // one turn of the waiting circle
  slideRest: 1500, // a line that is too long waits at each end
  slidePoint: 30, // and slides one point in this time
  typing: 1200, // three dots
  typingStep: 160, // each dot starts a little later
  wave: 500, // shortest bar of the sound picture, each next bar 130 longer

  // Where things come from
  messageFrom: -26,
  messageScale: 0.96,
  dropFrom: -14,
  popFrom: 0.8,
} as const;

// How long things stay on the screen, in milliseconds
export const stay = {
  message: 4000,
  undo: 7000, // a message with Undo. A failure stays until the person acts
  callNotice: 5000,
  backOnline: 3000,
  guestRequest: 15000, // then the request folds away into People
  cardGone: 700, // the place of that card takes no taps for the things under it
} as const;

export const floatingShadow: ViewStyle = Platform.select<ViewStyle>({
  android: { elevation: 6 },
  default: { shadowColor: "#14181A", shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 5 } },
}) as ViewStyle;

// Message card under the top bar
export const messageShadow: ViewStyle = Platform.select<ViewStyle>({
  android: { elevation: 10 },
  default: { shadowColor: "#000000", shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } },
}) as ViewStyle;

// Notice over a call
export const noticeShadow: ViewStyle = Platform.select<ViewStyle>({
  android: { elevation: 8 },
  default: { shadowColor: "#000000", shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } },
}) as ViewStyle;

// Request of a guest over a meeting
export const panelShadow: ViewStyle = Platform.select<ViewStyle>({
  android: { elevation: 12 },
  default: { shadowColor: "#000000", shadowOpacity: 0.5, shadowRadius: 15, shadowOffset: { width: 0, height: 10 } },
}) as ViewStyle;
