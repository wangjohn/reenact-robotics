---
name: sort-blocks
description: "Sort the blocks: red ones into the red bin, every other color into the blue bin."
---
## Goal
For each block on the table: put it in the red bin if it is red, otherwise in the blue bin.

## Clarifications
- Q: The video shows a red block going to the red bin. Where do the other colors go?
  A: Everything that is not red goes in the blue bin.

## Preconditions
The blocks are on the table within reach, not stacked.

## If something goes wrong
- A block misses its bin: pick it up again and retry.
- It still fails: put it back where it was and carry on with the next block.
