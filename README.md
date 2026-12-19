# ephemera

Terminal-style personal site. Next.js (App Router) + TypeScript, black and gold.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Sequence

1. `ephemera:` types `who are you?`
2. `####:` takes the visitor's name (Enter to submit)
3. `ephemera:` types `hello {name}`
4. CRT flicker, then power-off
5. Boot checks: `os`, `display`, `audio`, `user` (dots type out slowly, then a green `ok.`), then a gold `core systems functional.`
6. Screen clears; `memento mori; memento vivere` is erased and replaced by `welcome, {name}`
7. The fullscreen terminal shrinks into a window with a title bar (minimize, fullscreen, close)

## Where things live

- `components/Terminal.tsx` - phase state machine and the window shell
- `components/Intro.tsx`, `Boot.tsx`, `Closing.tsx` - one per screen
- `hooks/useTypewriter.ts` - typing effect
- `app/globals.css` - palette (variables at the top), flicker/power keyframes, window sizing

The visitor's name is also saved at `sessionStorage["ephemera:name"]`.
