import { respond, type CaseContext } from "../../../../../lib/http";
import { markSeen } from "../../../../../lib/store";

/** Marks a case's answers as read. */
export const POST = (_: Request, { params }: CaseContext) =>
  respond(async () => {
    await markSeen((await params).id);
    return { seen: true };
  });
