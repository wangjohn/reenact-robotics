"""Saves what the public homepage shows while its robot loads: a still of the live view's first frame and a
pen sketch of it, for each of the homepage's two views (components/welcomeViews.ts).

It photographs the homepage itself, so the pictures match the live view exactly. Run it after
bake_welcome.py, or after a change to how the homepage scene looks, with the frontend running (`npm run dev`):

    uv run --with playwright --with opencv-python-headless python scripts/bake_welcome_still.py

The first time, install the browser: `uv run --with playwright playwright install chromium`
(or set CHROMIUM to a Chromium you have). Writes public/welcome/still-{wide,tall}.webp and app/welcome/sketch.json.
"""

import io
import json
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from playwright.sync_api import Route, sync_playwright

SITE = os.environ.get("SITE", "http://localhost:3000")
ROOT = Path(__file__).parents[2]
VIEWS = {"wide": (1600, 1000), "tall": (1000, 1000)}  # a landscape and a portrait screen, in CSS pixels
SHARP = 1.5  # the still's pixels per CSS pixel: sharp on most screens, about 40 KB
DETAIL = 2  # the sketch is traced from a sharper picture, so the small portrait view keeps its details


def png(color: tuple[int, int, int]) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (4, 4), color).save(out, "PNG")
    return out.getvalue()


# For the sketch the table is drawn without its wood grain, which would otherwise turn into hundreds of strokes.
PLAIN = {
    "wood_diff": png((170, 125, 80)),
    "wood_nor_gl": png((128, 128, 255)),
    "wood_rough": png((140, 140, 140)),
}


def photograph(browser, size: tuple[int, int], scale: float, plain: bool) -> np.ndarray:
    """The live view alone, without the words over it, at the run's first frame."""
    page = browser.new_page(
        viewport={"width": size[0], "height": size[1]}, device_scale_factor=scale, reduced_motion="reduce"
    )

    def first_frame(
        route: Route,
    ) -> None:  # a run of one frame: the reduced-motion view shows its last, which is its first
        bodies = json.loads(route.fetch(url=route.request.url.replace("run.bin", "geometry.json")).body())[
            "n_bodies"
        ]
        route.fulfill(body=route.fetch().body()[: bodies * 7 * 4], content_type="application/octet-stream")

    page.route("**/welcome/run.bin", first_frame)
    if plain:
        page.route(
            "**/look/wood_*.jpg",
            lambda route: route.fulfill(body=PLAIN[Path(route.request.url).stem], content_type="image/png"),
        )
    page.goto(SITE + "/")
    page.add_style_tag(content="main > :not(:has(canvas)) { visibility: hidden }")
    page.wait_for_selector("html[data-scene=live]", timeout=300_000)
    page.wait_for_timeout(1500)  # the fade in, and the lens effects settling
    shot = cv2.imdecode(np.frombuffer(page.screenshot(timeout=180_000), np.uint8), cv2.IMREAD_COLOR)
    page.close()
    return shot


def trace(shot: np.ndarray, box: tuple[int, int, int, int], scale: float) -> list[str]:
    """The picture's edges as pen strokes, longest first, in CSS pixels of the screen it was taken on."""
    gray = cv2.bilateralFilter(cv2.cvtColor(shot, cv2.COLOR_BGR2GRAY), 9, 40, 9)
    edges = cv2.Canny(gray, 22, 70)
    x, y, w, h = (round(v * scale) for v in box)
    inside = np.zeros_like(edges)
    inside[y : y + h, x : x + w] = 255
    contours, _ = cv2.findContours(edges & inside, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    strokes = [
        cv2.approxPolyDP(c, 1.2 * scale, False)[:, 0, :] / scale
        for c in contours
        if cv2.arcLength(c, False) >= 20 * scale
    ]
    strokes.sort(key=lambda s: -cv2.arcLength(s.reshape(-1, 1, 2).astype(np.float32), False))
    return ["M" + " L".join(f"{px:.4g},{py:.4g}" for px, py in s) for s in strokes if len(s) > 1]


def main() -> None:
    sketch = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.environ.get("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
        )
        for name, size in VIEWS.items():
            still = photograph(browser, size, SHARP, plain=False)
            plain = photograph(browser, size, DETAIL, plain=True)
            # The still covers everything that differs from the empty backdrop, shadow included, with a margin.
            ground = still[4, 4].astype(int)
            ys, xs = np.nonzero(np.abs(still.astype(int) - ground).sum(axis=2) > 3)
            pad = 16
            box = [
                int(xs.min() / SHARP) - pad,
                int(ys.min() / SHARP) - pad,
                int(xs.max() / SHARP) + pad,
                int(ys.max() / SHARP) + pad,
            ]
            box = [max(box[0], 0), max(box[1], 0), min(box[2], size[0]), min(box[3], size[1])]
            box = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
            x, y, w, h = (round(v * SHARP) for v in box)
            Image.fromarray(cv2.cvtColor(still[y : y + h, x : x + w], cv2.COLOR_BGR2RGB)).save(
                ROOT / f"public/welcome/still-{name}.webp", quality=80
            )
            sketch[name] = {"frame": list(size), "box": box, "paths": trace(plain, tuple(box), DETAIL)}
            print(
                f"{name}: still {w}x{h}, {len(sketch[name]['paths'])} strokes, backdrop {ground[::-1].tolist()}"
            )
        browser.close()
    (ROOT / "app/welcome/sketch.json").write_text(json.dumps(sketch, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
