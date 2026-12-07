/**
 * The homepage robot's two camera views, shared by the live scene (components/WelcomeScene.tsx) and the
 * sketch and still that stand in for it while it loads (app/welcome/page.tsx).
 * WIDE is beside the words on a landscape screen; TALL is below them, from further back, on a portrait one.
 */
export type View = { distance: number; shift: [number, number] }; // shift: where the table sits, as a fraction of the screen from its center

export const WIDE: View = { distance: 4.3, shift: [0.2, -0.07] };
export const TALL: View = { distance: 7.4, shift: [0, 0.12] };
