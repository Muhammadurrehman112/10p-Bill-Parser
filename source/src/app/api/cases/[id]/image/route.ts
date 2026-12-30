import { respond, type CaseContext } from "../../../../../lib/http";
import { readImage } from "../../../../../lib/store";

export const GET = (_: Request, { params }: CaseContext) =>
  respond(async () => {
    const { image, mediaType } = await readImage((await params).id);
    return new Response(new Uint8Array(image), {
      headers: { "content-type": mediaType, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
    });
  });
