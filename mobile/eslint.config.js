const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

// New pages (src/features) are built from the shared parts in src/ui, so that all of them look the same.
// Left: what a page must not import from react-native. Right: the sentence the person reads.
const RAW_PARTS = {
  TextInput: "Use Field, AmountField or SearchField from src/ui.",
  Pressable: "Use Button, TextButton, ListRow, MenuRow or another part from src/ui.",
  TouchableOpacity: "Use Button, TextButton, ListRow, MenuRow or another part from src/ui.",
  Modal: "Use Sheet, ConfirmSheet or ReasonSheet from src/ui.",
  Alert: "Use useMessage from src/ui/Message to tell a result, and ConfirmSheet from src/ui to ask.",
  Button: "Use Button from src/ui/Button.",
};

// Allowed exceptions. Every one needs a reason, and only the named part is allowed there.
const EXCEPTIONS = [
  {
    file: "src/features/shell/opening/OpeningScreen.tsx",
    allow: ["Pressable"],
    reason: "The whole screen is one invisible button that ends the opening.",
  },
  {
    file: "src/features/auth/SignInScreen.tsx",
    allow: ["Pressable"],
    reason: "The two links on charcoal are larger than TextButton, and only this page has them.",
  },
  {
    file: "src/features/ai/AskAIScreen.tsx",
    allow: ["TextInput", "Pressable"],
    reason: "The question field and its round button on charcoal exist only here.",
  },
  {
    file: "src/features/chat/parts/*.tsx",
    allow: ["Pressable"],
    reason: "Bubbles, quotes, reactions and the voice bar are drawn only inside a conversation.",
  },
  {
    file: "src/features/chat/composer/BarButton.tsx",
    allow: ["Pressable"],
    reason: "The round buttons beside the message box have a drawing of their own.",
  },
  {
    file: "src/features/chat/composer/MessageField.tsx",
    allow: ["TextInput"],
    reason: "The message box grows with the text and keeps the formats of a message.",
  },
  {
    file: "src/features/chat/emoji/*.tsx",
    allow: ["Pressable"],
    reason: "The keys and tabs of the emoji drawer are drawn only there.",
  },
  {
    file: "src/features/chat/attach/*.tsx",
    allow: ["Pressable", "TextInput"],
    reason: "Tiles, the camera and the words under a photo are drawn only there.",
  },
  {
    file: "src/features/chat/viewer/{ViewerBar,ZoomPhoto}.tsx",
    allow: ["Pressable"],
    reason: "A photo on black has its own bar and its own tap to zoom.",
  },
  {
    file: "src/features/calls/parts/CallSurface.tsx",
    allow: ["Modal"],
    reason: "A call lies over every page of the app, also over an open sheet.",
  },
  {
    file: "src/features/calls/incoming/AnswerButton.tsx",
    allow: ["Pressable"],
    reason: "The big round button to answer a call is drawn only there.",
  },
  {
    file: "src/features/calls/mini/CallMini.tsx",
    allow: ["Pressable"],
    reason: "The small call at the bottom is one big button with its own drawing.",
  },
  {
    file: "src/features/calls/huddle/HoldToTalk.tsx",
    allow: ["Pressable"],
    reason: "Hold to talk works while a finger lies on it; the other buttons only know a tap.",
  },
  {
    file: "src/features/home/HomePress.tsx",
    allow: ["Pressable"],
    reason: "Number, round shortcuts, meetings and team rings of Home have a drawing of their own.",
  },
  {
    file: "src/features/tasks/TaskFormParts.tsx",
    allow: ["Pressable", "TextInput"],
    reason: "Folded groups, rows and the boxes in the sheets of the task form have no shared part.",
  },
];

const onlySharedParts = (allow = []) => {
  const denied = Object.entries(RAW_PARTS).filter(([name]) => !allow.includes(name));
  return {
    "no-restricted-imports": [
      "error",
      {
        paths: denied.map(([name, message]) => ({ name: "react-native", importNames: [name], message })),
      },
    ],
  };
};

module.exports = defineConfig([
  expo,
  {
    ignores: ["android/**", "ios/**", "dist/**", "node_modules/**"],
    rules: { "react-hooks/exhaustive-deps": "warn" },
  },
  {
    // Expo loads the native config plugins through Node's CommonJS loader.
    files: ["plugins/*.js"],
    languageOptions: { sourceType: "commonjs", globals: { __dirname: "readonly" } },
  },
  { files: ["src/features/**/*.{ts,tsx}"], rules: onlySharedParts() },
  ...EXCEPTIONS.map(({ file, allow, reason }) => {
    if (!reason) throw new Error(`eslint.config.js: the exception for ${file} needs a reason.`);
    return { files: [file], rules: onlySharedParts(allow) };
  }),
]);
