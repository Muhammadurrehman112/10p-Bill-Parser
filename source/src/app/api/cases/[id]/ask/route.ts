import { answerQuestions } from "../../../../../lib/answer";
import { AppError } from "../../../../../lib/errors";
import { respond, type CaseContext } from "../../../../../lib/http";
import { runJob } from "../../../../../lib/jobs";
import { createLlm } from "../../../../../lib/llm";
import { quickAnswer } from "../../../../../lib/quick";
import { addAnswer, getCase } from "../../../../../lib/store";

export const POST = (request: Request, { params }: CaseContext) =>
  respond(async () => {
    const { id } = await params;
    const { question } = (await request.json().catch(() => ({}))) as { question?: unknown };
    if (typeof question !== "string" || !question.trim()) throw new AppError("bad_request", "Type a question first.");
    if (question.length > 1000) throw new AppError("bad_request", "Keep the question under 1,000 characters.");
    const { record } = await getCase(id);
    if (!record) throw new AppError("bad_request", "This bill hasn't been read yet.");
    const instant = quickAnswer(record, question);
    if (instant) return addAnswer(id, { question: question.trim(), answer: instant, warnings: [] });
    const llm = createLlm();
    // Saved as part of the job, so the answer is there as soon as the job leaves the queue.
    return runJob("question", id, llm, async (job) => {
      const [result] = await answerQuestions(record, [{ id: "Q1", text: question.trim() }], llm, job);
      if (!result?.answer) throw new AppError("model_error", "The AI model didn't return an answer. Please try again.");
      return addAnswer(id, { question: question.trim(), answer: result.answer, warnings: result.warnings });
    });
  });
