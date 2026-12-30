import { respond, type CaseContext } from "../../../../../lib/http";
import { cancelJobs, isReading, listJobs } from "../../../../../lib/jobs";
import { readCase } from "../../../../../lib/read";
import { getCase } from "../../../../../lib/store";

/** Starts reading and returns straight away. The browser follows it through /api/progress, even after a page refresh. */
export const POST = (_: Request, { params }: CaseContext) =>
  respond(async () => {
    const { id } = await params;
    await getCase(id);
    if (!isReading(id)) void readCase(id);
    return Response.json(listJobs(), { status: 202 });
  });
export const DELETE = (_: Request, { params }: CaseContext) =>
  respond(async () => {
    cancelJobs((await params).id, "read");
    return { cancelled: true };
  });
