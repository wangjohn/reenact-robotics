# Brand assets

The Reenact logo is a robot arm reduced to three flat shapes: a base, one link, and the block it
holds, turned 45 degrees. Every file is in [`public/brand/`](../public/brand), so the running app
also serves them at `/brand/<file>`.

## Which file to use

| Need | File |
|---|---|
| Logo on a light background | `logo.svg` (or `logo-full.svg` with "robotics") |
| Logo on a dark background | `logo-on-dark.svg`, `logo-full-on-dark.svg` |
| One color only (print, stamps, embossing) | `*-black.svg`, `*-white.svg` |
| The symbol alone | `mark.svg`, `mark-on-dark.svg`, `mark-black.svg`, `mark-white.svg` |
| App icon | `app-icon.svg`, `png/app-icon-{192,512,1024}.png` |
| Android and PWA maskable icon | `png/app-icon-maskable-{192,512}.png` |
| iOS home screen | `png/apple-touch-icon.png` (180 px, square, no transparency) |
| Browser tab | `favicon.svg`, `favicon.ico` (16, 32, 48), `png/favicon-{16,32,48}.png` |
| Link previews | `png/og-image.png` (1200 x 630) |
| Slides and documents that cannot take SVG | `png/logo*.png`, `png/mark*-1024.png` |

All SVG and PNG files have a transparent background, except the app icons, the favicons, the Apple
touch icon, and the link preview image. The favicons and app icons show the logo's own colors (ink arm,
green block) on a white tile, so the browser tab, the home screen, and the logo in the app look the same.
The wordmark is drawn as outlines, so no font needs to be installed.

## Colors

| Name | Hex | Use |
|---|---|---|
| Ink | `#15191a` | Base, link, and wordmark on light |
| Green | `#0e7c5a` | The held block on light |
| Paper | `#f2f5f3` | Base, link, and wordmark on dark |
| Bright green | `#2fb98a` | The held block on dark |

The wordmark is Instrument Sans, SemiBold for "reenact" and Regular for "robotics".

## Rules

- In the app, use the `Logo` component from `components/ui.tsx`. The tab icon and link preview are the copies in `app/`.
- Prefer SVG. Use PNG only where SVG is not accepted.
- Keep clear space around the logo equal to the side of the base square.
- Do not show the mark smaller than 16 px. Below 32 px use the favicon files, which are drawn bolder (a thicker link).
- Do not recolor, rotate, stretch, outline, add shadows or gradients, or place it on a busy photo.
