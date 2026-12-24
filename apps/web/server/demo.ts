/** The public demo login (see packages/demo-data). It can explore and edit demo data but never contact anyone. */
export const DEMO_USER_ID = "d3000000-0000-4000-8000-0000000000aa";
export const isDemoUser = (userId: string | null | undefined) => userId === DEMO_USER_ID;
