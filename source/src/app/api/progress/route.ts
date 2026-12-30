import { respond } from "../../../lib/http";
import { listJobs } from "../../../lib/jobs";

export const dynamic = "force-dynamic";
export const GET = () => respond(async () => listJobs());
