/** The hand-written reference skill, loaded from skills/sort-samples. */
import checks from "@/skills/sort-samples/checks.json";
import program from "@/skills/sort-samples/program.json";
import { importSkill, type Skill } from "./skill";

const SKILL_MD = `---
name: sort-samples
description: Read each sample tube and sort it into keep or discard.
---
## Goal
For each tube in the input rack: seat it in the reader, press start, and move it to the keep rack
if the reading is 0.5 or higher, otherwise to the discard rack.

## Taught by
Written by hand as the reference skill for the bench. No video.

## Clarifications
- Q: What decides which rack, and what happens otherwise?
  A: Keep if the reading is at least 0.5. Otherwise use the discard rack.

## Preconditions
Input rack has at least one tube. Reader is empty. Target racks have a free slot.

## If something goes wrong
- Tube not seated after two tries: put it back in the input rack and skip it.
- Reader gives no reading: stop and call a person.
- A target rack is full: stop and call a person.
`;

export function referenceSkill(): Skill {
  return importSkill({ skillMd: SKILL_MD, program, checks });
}
