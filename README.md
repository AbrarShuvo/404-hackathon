![The Last Visitor](assets/banner.svg)

A 404 page you can get lost in.

[Watch the 60-second demo](media/the-last-visitor-60s.mp4)

## Links

- [Play it — try the broken link](https://abrarshuvo.github.io/404-hackathon/ghost)
- [The home page](https://abrarshuvo.github.io/404-hackathon/)
- [The 404 Hackathon by haX.baby](https://hax.baby/hack404)

![Gameplay](assets/gameplay.gif)

## What it is

You typed an address wrong. So the town in front of you only exists because of that typo. Its name comes from the letters you typed, and a different wrong address grows a slightly different town.

Something tall is erasing the place. It only moves when you are not looking at it. Find the four lost letters of HOME, put them back at the Town Entrance, and the town comes back. The 404 at the end flips to FOUND.

## How to play

WASD to walk. Shift to run. M opens the map. Esc pauses. R puts you back at the Town Entrance. G changes the speed. On a phone, use the walk stick. Sound starts off — turn it on when you want it.

There is a secret in here somewhere. I am not telling you what it is.

## How it works

GitHub Pages serves `404.html` for any page that does not exist, and it answers with a real 404 status. So `/ghost` and `/deep/lost/page` both land here.

The town is named after the wrong address, and it grows a little differently for each one. Everything you see is drawn in code with Three.js. There are no photos in it.

The music only loads after you turn Sound on. The address bar fixes itself at the end, letter by letter, into the home address.

## Built with

HTML for the page, CSS for how it looks, JavaScript for the game itself, and Three.js for the 3D town. The music is plain MP3 files.

The CSS and JavaScript used to live inside the `.html` files — they now live in `assets/style.css` and `assets/game.js`, so GitHub shows the real mix.

## Accessibility

You can play the whole thing with a keyboard. There is a text version of the story, captions for the important sounds, and the game respects reduced motion. The card and the help text come in English, Hindi, Bahasa Indonesia and Bangla.

## Run it locally

Clone the repo. Then start a static server in the folder *above* the repo, not inside it:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000/404-hackathon/404.html>.

Why above the repo? The pages use relative paths like `assets/three.min.js`, so they work at the root and under `/404-hackathon/` alike. Serve from the parent folder and the address matches.

## Credits

- "'Hymn to the Dawn' by Scott Buckley, released under CC-BY 4.0, www.scottbuckley.com.au" — and "Hiraeth" by the same composer, same licence.
- "Paranoid Truth" by Tsorthan Grove and "A lurking evil" by congusbongus, both CC0.
- Three.js, MIT licence.

Made by Abrar Zamil for the 404 Hackathon, 29–30 Nov 2026.
