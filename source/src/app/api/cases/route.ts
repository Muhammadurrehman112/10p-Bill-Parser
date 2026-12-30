import { AppError } from "../../../lib/errors";
import { respond } from "../../../lib/http";
import { MAX_IMAGE_BYTES } from "../../../lib/image";
import { createCase, listCases } from "../../../lib/store";

export const dynamic = "force-dynamic";

export const GET = () => respond(listCases);

/** Saves an uploaded image as a case. Reading it is a separate request, so a failed read can be retried. */
export const POST = (request: Request) =>
  respond(async () => {
    const file = (await request.formData()).get("bill");
    if (!(file instanceof File)) throw new AppError("bad_request", "Choose a bill image to upload.");
    if (!["image/png", "image/jpeg"].includes(file.type)) throw new AppError("bad_request", `${file.name} isn't a PNG or JPG image.`);
    if (file.size > MAX_IMAGE_BYTES) throw new AppError("bad_request", `${file.name} is larger than 20 MB.`);
    return createCase(file.name, file.type, Buffer.from(await file.arrayBuffer()));
  });
