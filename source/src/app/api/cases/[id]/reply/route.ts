import { draftReply } from "../../../../../lib/answer";
import { AppError } from "../../../../../lib/errors";
import { respond, type CaseContext } from "../../../../../lib/http";
import { getCase } from "../../../../../lib/store";

export const POST = (request: Request, { params }: CaseContext) =>
  respond(async () => {
    const { answer_id } = (await request.json().catch(() => ({}))) as { answer_id?: unknown };
    const { id } = await params;
    const entry = (await getCase(id)).qa.find((q) => q.id === answer_id);
    if (!entry) throw new AppError("not_found", "This answer doesn't exist any more.");
    return { reply: draftReply(entry.answer) };
  });
