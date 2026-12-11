# letters.json

The letter shapes a draw step uses for `{"text": ...}`: the printable ASCII characters of the Hershey "Roman simplex"
single-stroke font (`futural`), which is drawn with single lines like handwriting and so suits a pen.

Each entry is `{"w": width, "s": [[[x, y], ...], ...]}` in the font's own units: x from the letter's left edge, y up
from the line the writing stands on, and a capital 21 units tall.

The Hershey fonts were made by Dr. A. V. Hershey at the U.S. Naval Weapons Laboratory and published by the U.S.
National Bureau of Standards (Special Publication 424). They may be used freely with this acknowledgment. The data
was read with the MIT-licensed `Hershey-Fonts` Python package.
