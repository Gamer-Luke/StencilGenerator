# Stencil Maker

A browser tool for making 3D-printable spray paint stencils from text or an SVG file.

Stencils are printed as one piece with two layers:

- **Gap layer** (against the surface, 2 mm by default): the artwork cut out exactly as drawn, with no tabs.
- **Tab layer** (on top, 1 mm by default): thin tabs hold enclosed pieces, like the middle of an O, in place.

Because the tabs sit above a gap, paint drifts underneath them and the letters come out solid, with no stencil breaks.

Stencils bigger than the printer bed are split into pieces between words, letters and lines, in one direction or both (a grid of pieces). The pieces join with a glued half-lap overlap and alignment pegs. Pieces alternate like a chessboard: half print as shown and half are exported upside down, so every overlap prints flat on the bed without supports.

Everything runs in the browser. Nothing is uploaded, and the page loads no files from other sites.

## Running it

Open the GitHub Pages site. To run it on your own computer, serve the folder with any static web server, for example:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly from disk won't work, because browsers block JavaScript modules and font loading on `file://` pages.

## Files

| Path | What it is |
|---|---|
| `index.html` | The page and its styles |
| `js/app.js` | The stencil generator |
| `vendor/` | Third-party libraries, each with its licence |
| `fonts/` | Font files, each with its licence |

`index.html` sets a Content Security Policy that only allows files from this site. If you change the import map in `index.html`, update the `sha256-…` hash in that policy to match, or the page won't load.

## Credits

### Libraries

| Library | Version | Licence |
|---|---|---|
| [three.js](https://threejs.org) | 0.160.0 | MIT — `vendor/three/LICENSE` |
| [opentype.js](https://opentype.js.org) | 1.3.4 | MIT — `vendor/opentype/LICENSE` |
| [Clipper](http://www.angusj.com/delphi/clipper.php) (clipper-lib JavaScript port, includes JSBN by Tom Wu) | 6.4.2 | Boost Software License 1.0 — `vendor/clipper/LICENSE` |

### Fonts

Font files are from [Fontsource](https://fontsource.org) (version 5.3.0, Latin subset, WOFF), unmodified. Each font's licence is in its folder.

| Font | Licence |
|---|---|
| Roboto | SIL Open Font License 1.1 |
| Open Sans | SIL Open Font License 1.1 |
| Montserrat | SIL Open Font License 1.1 |
| Poppins | SIL Open Font License 1.1 |
| Oswald | SIL Open Font License 1.1 |
| Bebas Neue | SIL Open Font License 1.1 |
| Anton | SIL Open Font License 1.1 |
| Archivo Black | SIL Open Font License 1.1 |
| Roboto Slab | Apache License 2.0 |
| Courier Prime | SIL Open Font License 1.1 |
| Bangers | SIL Open Font License 1.1 |
| Permanent Marker | Apache License 2.0 |
| Pacifico | SIL Open Font License 1.1 |
| Black Ops One | SIL Open Font License 1.1 |

The font licences cover the font files only. Stencils you make with them are yours to use however you like.
