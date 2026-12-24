import { app } from "@/server/app";

// The whole REST API is one Hono app; Next.js just hands it every request under /api.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = (req: Request) => app.fetch(req);
export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
