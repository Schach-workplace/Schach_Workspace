# Help center

The website and the app show the same articles. They are in `topics/<topic>.ts`; the format is in `types.ts`.
Beside every topic, `<topic>.sources.json` names the files of the screens that each article describes.

## How it stays true

`node scripts/help/check.mjs` reads the code of those screens. It is part of the tests of the app, so a change cannot
pass while the help is wrong. It fails when

- a control that an article names (`**Schedule**`, or a name in `where`) is not on its screen any more,
- any words of a screen changed since the article was last read,
- a page of the menu has no article, or an article opens a page that does not exist.

Whoever changes a screen or a flow does this in the same commit:

1. Run `node scripts/help/check.mjs`. It names the articles.
2. Read each one beside the new code and correct it. New function: write a new article. Removed function: remove it.
3. Run `node scripts/help/check.mjs seen <id> ...` for the articles that are right now.

Never run `seen` for an article that nobody read. The check sees words only. When the behaviour changes and the words
stay (who may do it, a limit, what happens after), find the article yourself and correct it.

## How to write

- For a person who is in a hurry and not good with computers. Simple English, short sentences, one action in each step.
- Title: what the person wants to do ("Send a photo in a chat"), not the name of a function.
- `where`: the way from the menu, with the exact names on the screen. Website: the menu on the left. App: the tabs
  below, or **More**.
- Steps: the exact words of a control stand between two stars: `Press **Schedule**.` An icon without a word: use its
  spoken label (`aria-label`, `accessibilityLabel`). Words of the screen that change ("3 people") are not starred.
- `web` and `app` separately, because the two look different. Leave one out when it cannot be done there.
- `who`: only when not everybody can do it. Take it from the code, never guess.
- `tips` and `problems`: limits, what other people see, what cannot be undone, and the errors that people really meet,
  with what to do. No technical words, no names of files, servers or settings that an ordinary person cannot see.
- `sources`: the few files that show the starred words. Files that only hold logic are not needed. The menus are always
  included. One article has 1 to 6 files for each side.
- Everything must be read in the code. What cannot be found there is not written.
