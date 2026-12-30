import { toAppError } from "./errors";
import { extractBill } from "./extract";
import { runJob } from "./jobs";
import { createLlm } from "./llm";
import { getCase, readImage, saveResult } from "./store";

/** Reads a bill in the background. A failure is stored on the case so staff can see why and try again. */
export async function readCase(id: string): Promise<void> {
  let result: Parameters<typeof saveResult>[1];
  try {
    const { image } = await readImage(id);
    const llm = createLlm();
    result = { record: await runJob("read", id, llm, (job) => extractBill(image, llm, job)) };
  } catch (error) {
    const { code, message } = toAppError(error);
    // Cancelling a second read keeps the details that were already there.
    if (code === "cancelled" && (await getCase(id).catch(() => null))?.record) return;
    result = { error: code === "cancelled" ? "You cancelled reading this bill." : message };
  }
  await saveResult(id, result).catch((error) => {
    if (toAppError(error).code !== "not_found") console.error(error); // not_found: the case was deleted meanwhile
  });
}
