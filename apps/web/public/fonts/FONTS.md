# Owner app fonts

The owner screens use one font, **Figtree**, for headings, figures and body text.

- `figtree-latin-wght.woff2` is a Latin variable subset (weights 400 to 700, about 18 kB): basic Latin,
  Latin-1, common punctuation, the rupee sign (U+20B9) and the euro sign, with the `tnum` (tabular
  figures) feature kept. Made with fontTools from the Google Fonts release of Figtree.
- Figtree is Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree),
  licensed under the SIL Open Font License 1.1. The licence text is in `OFL-Figtree.txt`.

The font is a single token: `OWNER_FONT` in `packages/ui-tokens/src/index.ts`. To switch, change that
value and the `@font-face` at the top of `apps/web/src/owner/owner-glass.css`.
