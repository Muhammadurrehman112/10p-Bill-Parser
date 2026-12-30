import { respond, type CaseContext } from "../../../../lib/http";
import { cancelJobs } from "../../../../lib/jobs";
import { deleteCase, getCase } from "../../../../lib/store";

export const GET = (_: Request, { params }: CaseContext) => respond(async () => getCase((await params).id));
export const DELETE = (_: Request, { params }: CaseContext) =>
  respond(async () => {
    const { id } = await params;
    await deleteCase(id);
    cancelJobs(id);
    return { deleted: true };
  });
