import { toAppError } from "./errors";

/** Runs a route handler and turns failures into { error } responses that staff can act on. */
export async function respond(work: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await work();
    return result instanceof Response ? result : Response.json(result);
  } catch (error) {
    const { message, code, status } = toAppError(error);
    return Response.json({ error: message, code }, { status });
  }
}
export type CaseContext = { params: Promise<{ id: string }> };
