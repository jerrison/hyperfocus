# Fonts

Extracted from the original Superfocus 1.11.2 app bundle (`out/renderer/fonts/`) for the private clone:

- Public Sans (variable, roman + italic) — UI sans
- Geist Sans / Geist Mono (variable) — UI sans fallback and timer numerals
- Stack Sans Headline / Stack Sans Text (variable) — display and body
- IBM Plex Serif Medium — serif accents
- Instrument Serif Italic — editorial accents
- Caveat (variable) — handwritten journal accents

`src/styles/fonts.css` declares the `@font-face` rules and `src/styles/tokens.css` maps them to `--sf-font-*` tokens.
