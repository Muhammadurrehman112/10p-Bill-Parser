import sharp, { type Sharp } from "sharp";
import { AppError } from "./errors";
import type { LlmImage } from "./llm/types";

const PAGE_MAX = 2000;
const SECTION_WIDTH = 1800;
const CLOSER_WIDTH = 2200;
const OVERVIEW_MAX = 1000;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

async function encode(image: Sharp): Promise<LlmImage> {
  const data = await image.flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
  return { mediaType: "image/jpeg", base64: data.toString("base64") };
}

export interface BillImages {
  /** A small full page, enough to recognise the provider and layout. */
  overview: LlmImage;
  /** The full page plus three enlarged, overlapping sections so small print stays legible. */
  detail: LlmImage[];
  /** Larger strips with stronger contrast. The same pictures would give the same misreading, so a second look needs these. */
  closer: () => Promise<LlmImage[]>;
}

export async function prepareImages(file: Buffer): Promise<BillImages> {
  try {
    const { data, info } = await sharp(file).rotate().toBuffer({ resolveWithObject: true });
    if (info.width < 300 || info.height < 300) {
      throw new AppError("unreadable_image", "This image is too small to read. Please upload a larger photo or scan.");
    }
    const page = encode(sharp(data).resize({ width: PAGE_MAX, height: PAGE_MAX, fit: "inside", withoutEnlargement: true }));
    const sectionHeight = Math.min(info.height, Math.ceil(info.height * 0.4));
    const sections = [0, 0.3, 0.6].map((start) => {
      const top = Math.min(Math.floor(info.height * start), info.height - sectionHeight);
      return encode(sharp(data).extract({ left: 0, top, width: info.width, height: sectionHeight })
        .resize({ width: SECTION_WIDTH, kernel: "lanczos3" }));
    });
    const overview = encode(sharp(data).resize({ width: OVERVIEW_MAX, height: OVERVIEW_MAX, fit: "inside", withoutEnlargement: true }));
    const closer = () => Promise.all([0, 0.19, 0.38, 0.57, 0.75].map((start) => {
      const height = Math.min(info.height, Math.ceil(info.height * 0.25));
      const top = Math.min(Math.floor(info.height * start), info.height - height);
      return encode(sharp(data).extract({ left: 0, top, width: info.width, height }).normalise().resize({ width: CLOSER_WIDTH, kernel: "lanczos3" }));
    }));
    return { overview: await overview, detail: await Promise.all([page, ...sections]), closer };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("unreadable_image", "This file couldn't be opened as an image. Please upload a PNG or JPG.");
  }
}
