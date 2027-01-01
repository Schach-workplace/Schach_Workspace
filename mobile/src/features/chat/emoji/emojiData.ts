// M7-T07.1: the emoji of the drawer, in the order of the design, with a simple English name each.
// Work on a building site comes first, because that is what most people here write about.
// One line is "emoji name | more words to find it". The name is also what a screen reader says.
import { icons, type AppIcon } from "../../../ui/icons";

export type EmojiGroupId =
  | "site" | "smileys" | "hands" | "nature" | "food" | "travel" | "objects" | "symbols";
export type Emoji = { emoji: string; name: string; words: readonly string[] };
export type EmojiGroup = { id: EmojiGroupId; title: string; icon: AppIcon; emoji: readonly Emoji[] };

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function read(lines: string): Emoji[] {
  return lines
    .trim()
    .split("\n")
    .map((line) => {
      const text = line.trim();
      const space = text.indexOf(" ");
      const [name, more = ""] = text.slice(space + 1).split("|").map((part) => part.trim());
      return { emoji: text.slice(0, space), name, words: wordsOf(`${name} ${more}`) };
    });
}

const SITE = `
👷 site worker | engineer builder construction labour
🏗️ site crane | building construction
🧱 bricks | wall masonry
🦺 safety vest | jacket
⛑️ safety helmet | hard hat
🔨 hammer | tool
🛠️ hammer and spanner | tools repair
⚒️ hammer and pick | tools
🔧 spanner | wrench tool repair plumber
🔩 nut and bolt | screw steel
🪛 screwdriver | tool
🪚 saw | wood carpenter cut
⛏️ pick | dig tool
🪜 ladder | scaffolding climb
📐 set square | triangle drawing measure
📏 ruler | measure length
🚧 road block | construction closed barrier
⚠️ warning | danger careful
🏢 office building | tower
🏭 factory | plant
🏠 house | home
🏘️ houses | homes colony
🚜 tractor | machine
🚛 big truck | lorry trailer
🚚 delivery truck | lorry material
🛻 pickup truck | car
🪣 bucket | water paint
🔦 torch | light
🔌 plug | electric power
🔋 battery | power charge
🧰 toolbox | tools
⚙️ gear | settings machine
🧯 fire extinguisher | fire
🦾 machine arm | strong robot
🪝 hook | lift
⛓️ chains | lift
`;

const SMILEYS = `
😀 smiling face | happy
😃 happy face | smile
😄 laughing eyes | smile happy
😁 big smile | happy grin
😆 laughing | funny
😅 smile with sweat | relief phew
😂 tears of joy | laugh funny
🤣 rolling with laughter | laugh funny
😊 smile with red cheeks | happy thanks
😇 angel | good innocent
🙂 small smile | ok
🙃 upside down face | silly
😉 wink | joke
😌 calm face | relief
😍 heart eyes | love
🥰 smile with hearts | love
😘 blowing a kiss | love
😋 tasty | yummy food
😜 tongue out and wink | joke silly
🤪 crazy face | silly
🤨 raised eyebrow | doubt
🧐 looking closely | check inspect
🤓 face with glasses | clever study
😎 sunglasses face | cool
🥳 party face | birthday celebrate
😏 sly smile | smirk
😒 not happy | bored
😔 thoughtful and sad | sorry
😕 confused face | not sure
🙁 a little sad | unhappy
☹️ sad face | unhappy
😣 struggling face | hard
😫 very tired face | tired
😩 worn out face | tired
🥺 please face | begging
😢 crying | sad tear
😭 crying loudly | sad tears
😤 annoyed face | angry proud
😠 angry face | mad
😡 very angry face | mad red
🤯 mind blown | shocked wow
😳 surprised with red cheeks | shy
🥵 hot face | heat summer
🥶 cold face | winter freezing
😱 screaming | shocked fear
😨 frightened face | fear
😰 worried with sweat | nervous
😥 sad but relieved | sweat
😓 hard work sweat | tired
🤗 hug | welcome
🤔 thinking | question hmm
🤭 hand over mouth | oops
🤫 quiet please | silence secret
😶 no mouth | silent
😐 neutral face | ok
😑 no expression | bored
😬 awkward face | nervous teeth
🙄 rolling eyes | bored
😮 amazed | wow surprised open mouth
😯 surprised face | wow
😴 sleeping face | night tired
🤤 hungry face | food
😷 face mask | sick dust
🤒 fever | sick ill thermometer
🤕 hurt head | injury accident bandage
🤠 cowboy | hat
🤝 handshake | deal agreed
`;

const HANDS = `
👍 thumbs up | yes good ok agree
👎 thumbs down | no bad
👌 perfect | ok good
🙏 folded hands | namaste thanks please
👏 clapping | well done bravo
🙌 raised hands | celebrate hurray
👋 waving hand | hello bye
🤚 back of the hand | raised
✋ raised hand | stop high five
🖐️ open hand | five fingers
✌️ victory | peace two
🤞 fingers crossed | luck hope
🤘 rock hand | horns music
🤙 call me | phone hand
👈 pointing left | finger
👉 pointing right | finger
👆 pointing up | finger above
👇 pointing down | finger below
☝️ one finger up | first important
✊ closed fist | strong
👊 fist bump | punch
🤲 open palms | prayer
💪 strong arm | muscle power
✍️ writing hand | sign note
👀 eyes | looking see
🧠 brain | think clever
🙋 person raising a hand | me question
🙆 person showing ok | yes
🙅 person showing no | stop
🤷 shrug | do not know
🤦 hand on the face | oh no
🙇 bowing | sorry thanks
👨 man | person
👩 woman | person
👴 old man | grandfather
👵 old woman | grandmother
👶 baby | child
🚶 person walking | walk
🏃 person running | run hurry fast
👥 two people | team group
👑 crown | king queen
🎩 top hat | formal
👓 glasses | read
🕶️ sunglasses | sun
`;

const NATURE = `
🌞 sun with a face | morning hot
🌙 moon | night
⭐ star | good favourite
🌟 shining star | great
✨ sparkles | clean new
⚡ lightning | power electric fast
🔥 fire | hot
🌈 rainbow | rain
☀️ sun | hot weather
⛅ sun behind a cloud | weather
☁️ cloud | weather
🌧️ rain | monsoon weather
⛈️ thunderstorm | rain weather
❄️ snow | cold
💨 wind | dust fast
💧 water drop | leak
🌊 wave | sea flood water
🌱 young plant | grow
🌿 leaves | green plant
🍀 four leaf clover | luck
🌳 tree | green
🌴 palm tree | beach
🌵 cactus | desert dry
🌷 tulip | flower
🌹 rose | flower
🌻 sunflower | flower
🌸 blossom | flower
🐶 dog | animal
🐱 cat | animal
🐯 tiger face | animal
🦁 lion | animal
🐮 cow | animal
🐵 monkey | animal
🐘 elephant | animal
🐅 tiger | animal
🦚 peacock | bird
🐦 bird | animal
🐝 bee | insect honey
🦋 butterfly | insect
🐢 turtle | slow
🐍 snake | danger
🐟 fish | animal
`;

const FOOD = `
☕ hot drink | coffee chai break
🍵 tea | chai cup
🥤 cold drink | juice
🧃 juice box | drink
💧 water | drink
🍛 curry and rice | lunch
🍚 rice | lunch
🍲 pot of food | dal soup dinner
🥗 salad | healthy
🍞 bread | breakfast
🥪 sandwich | snack
🍔 burger | snack
🍟 fries | chips snack
🍕 pizza | snack
🌮 taco | snack
🥚 egg | breakfast
🍳 fried egg | breakfast cooking
🧀 cheese | food
🥛 milk | drink
🍎 apple | fruit
🍌 banana | fruit
🥭 mango | fruit
🍇 grapes | fruit
🍉 watermelon | fruit
🍊 orange | fruit
🍋 lemon | fruit
🍍 pineapple | fruit
🥥 coconut | fruit
🍅 tomato | vegetable
🥕 carrot | vegetable
🌶️ chilli | spicy hot
🌽 corn | maize
🍰 piece of cake | sweet
🎂 birthday cake | party
🍪 biscuit | cookie sweet
🍫 chocolate | sweet
🍬 sweet | candy
🍦 ice cream | sweet
`;

const TRAVEL = `
🚗 car | drive
🚕 taxi | cab
🚌 bus | travel
🚆 train | travel
🚇 metro | train underground
🛵 scooter | two wheeler
🏍️ motorbike | two wheeler
🚲 bicycle | cycle
✈️ aeroplane | flight airport travel
🚁 helicopter | fly
🚢 ship | sea
🚀 rocket | launch start fast
⛽ fuel pump | petrol diesel
🚦 traffic light | signal
🗺️ map | plan route
📍 place on the map | location pin
🏥 hospital | doctor
🏦 bank | money
🏨 hotel | stay
🏫 school | class
🛕 temple | prayer
🎉 party popper | celebrate congratulations
🎊 confetti | celebrate party
🎈 balloon | birthday party
🎁 gift | present
🏆 trophy | win
🥇 gold medal | first win
🏅 medal | win
🏏 cricket | sport bat
⚽ football | sport
🏀 basketball | sport
🏸 badminton | sport
🎾 tennis | sport
🎯 target | goal hit
🎮 video game | play
🎵 music note | song
🎤 microphone | sing speak
🎬 film | movie video
🎨 paint colours | art
🪔 diya lamp | diwali light
`;

const OBJECTS = `
📱 mobile phone | call
💻 laptop | computer
🖨️ printer | print paper
⌨️ keyboard | type
📷 camera | photo
🎥 film camera | video
📞 telephone | call phone
🔔 bell | alert reminder
🔕 bell off | silent mute
⏰ alarm clock | time
⌚ watch | time
⏳ hourglass | wait time
📅 calendar | date day
📆 tear off calendar | date day
📋 clipboard | list checklist
📁 folder | files
📂 open folder | files
📄 page | document paper
📊 bar chart | report numbers
📈 chart going up | growth more
📉 chart going down | less loss
📌 drawing pin | important
📎 paper clip | attach file
✏️ pencil | write drawing
🖊️ pen | write sign
📝 note | write memo
📚 books | study
🔍 magnifying glass | search find
🔑 key | open
🔒 locked | lock closed
🔓 unlocked | lock open
💡 light bulb | idea
💰 bag of money | payment cash
💵 bank notes | money cash payment
💳 bank card | payment credit
🧾 bill | receipt invoice
📦 parcel | box delivery material
📧 email | mail letter
📢 loudspeaker | announcement news
🗑️ waste bin | delete rubbish
💼 briefcase | office work
🎓 graduation cap | study training
💊 pill | medicine
🩹 plaster | bandage first aid injury
`;

const SYMBOLS = `
✅ done | tick yes finished
☑️ ticked box | done check
✔️ tick | check correct
❌ cross | no wrong
❗ exclamation mark | important
❓ question mark | ask
‼️ two exclamation marks | very important
⛔ no entry | stop closed
🚫 not allowed | forbidden no
🛑 stop sign | halt
⭕ red circle outline | round
➕ plus | add more
➖ minus | less
➡️ arrow right | next
⬅️ arrow left | back
⬆️ arrow up | above
⬇️ arrow down | below
🔄 turning arrows | again update
🔁 repeat | again
▶️ play | start
⏸️ pause | wait break
⏹️ stop button | end
❤️ red heart | love
🧡 orange heart | love
💛 yellow heart | love
💚 green heart | love
💙 blue heart | love
💜 purple heart | love
🖤 black heart | love
🤍 white heart | love
💯 hundred | full marks perfect
💬 speech bubble | chat message
💤 sleep | tired night
🔴 red circle | dot
🟠 orange circle | dot
🟡 yellow circle | dot
🟢 green circle | dot
🔵 blue circle | dot
⚫ black circle | dot
⚪ white circle | dot
🆗 ok button | yes
🆕 new button | new
🆘 sos | help emergency
🏁 finish flag | end race
🚩 red flag | problem
♻️ recycling | waste reuse
ℹ️ information | info help
🅿️ parking | car
`;

export const EMOJI_GROUPS: readonly EmojiGroup[] = [
  { id: "site", title: "Site work", icon: icons.emojiSite, emoji: read(SITE) },
  { id: "smileys", title: "Smileys", icon: icons.emoji, emoji: read(SMILEYS) },
  { id: "hands", title: "Hands and people", icon: icons.raiseHand, emoji: read(HANDS) },
  { id: "nature", title: "Nature", icon: icons.emojiNature, emoji: read(NATURE) },
  { id: "food", title: "Food", icon: icons.emojiFood, emoji: read(FOOD) },
  { id: "travel", title: "Travel and activities", icon: icons.emojiTravel, emoji: read(TRAVEL) },
  { id: "objects", title: "Objects", icon: icons.emojiObjects, emoji: read(OBJECTS) },
  { id: "symbols", title: "Symbols", icon: icons.emojiSymbols, emoji: read(SYMBOLS) },
];

const byEmoji = new Map<string, Emoji>();
for (const group of EMOJI_GROUPS) for (const one of group.emoji) if (!byEmoji.has(one.emoji)) byEmoji.set(one.emoji, one);

// --- Skin colour ------------------------------------------------------------------------------------------

export type SkinTone = "" | "\u{1F3FB}" | "\u{1F3FC}" | "\u{1F3FD}" | "\u{1F3FE}" | "\u{1F3FF}";
export const SKIN_TONES: readonly { tone: SkinTone; name: string }[] = [
  { tone: "", name: "Yellow" },
  { tone: "\u{1F3FB}", name: "Light" },
  { tone: "\u{1F3FC}", name: "Medium light" },
  { tone: "\u{1F3FD}", name: "Medium" },
  { tone: "\u{1F3FE}", name: "Medium dark" },
  { tone: "\u{1F3FF}", name: "Dark" },
];

// The emoji that phones draw in all skin colours
const WITH_SKIN = new Set(
  "👷 👍 👎 👌 🙏 👏 🙌 👋 🤚 ✋ 🖐️ ✌️ 🤞 🤘 🤙 👈 👉 👆 👇 ☝️ ✊ 👊 🤲 💪 ✍️ 🙋 🙆 🙅 🤷 🤦 🙇 👨 👩 👴 👵 👶 🚶 🏃".split(" "),
);
export const hasSkin = (emoji: string) => WITH_SKIN.has(emoji);
export const withSkin = (emoji: string, tone: SkinTone) =>
  tone && hasSkin(emoji) ? emoji.replace("\uFE0F", "") + tone : emoji;

const SKIN = /[\u{1F3FB}-\u{1F3FF}]/u;
/** What a screen reader says: "thumbs up, medium". Also for an emoji that was kept with its skin colour. */
export function emojiName(emoji: string): string {
  const tone = SKIN.exec(emoji)?.[0] ?? "";
  const plain = emoji.replace(SKIN, "");
  const found = byEmoji.get(emoji) ?? byEmoji.get(plain) ?? byEmoji.get(`${plain}\uFE0F`);
  if (!found) return emoji;
  const skin = tone && SKIN_TONES.find((one) => one.tone === tone)?.name.toLowerCase();
  return skin ? `${found.name}, ${skin}` : found.name;
}

/** Every word must be the start of a word of the emoji. Each emoji comes once. */
export function findEmoji(query: string): Emoji[] {
  const asked = wordsOf(query);
  if (!asked.length) return [];
  return [...byEmoji.values()].filter(({ words }) => asked.every((ask) => words.some((word) => word.startsWith(ask))));
}
