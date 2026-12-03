import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { GovernanceError } from "../errors.js";

export const MAX_ATTACHMENT_IMAGE_BYTES = Math.floor(3.5 * 1024 * 1024);

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function inferImageMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? "image/png";
}

export function getAttachmentsDir(homeDir: string, projectId: string, draftId: string): string {
  return path.join(path.resolve(homeDir), "state", "attachments", projectId, draftId);
}

export interface PersistAttachmentImageInput {
  homeDir: string;
  projectId: string;
  draftId: string;
  label: string;
  dataUrl?: string;
  sourcePath?: string;
  mimeType?: string;
  compressBuffer?: (
    buffer: Buffer,
    mimeType: string,
  ) => Promise<{ buffer: Buffer; mimeType: string }>;
}

export interface PersistedAttachmentImage {
  id: string;
  label: string;
  path: string;
  mimeType: string;
  bytes: number;
}

/**
 * Persist an image attachment (`dataUrl` or local `sourcePath`) strictly under
 * `~/.palladio/state/attachments/<projectId>/<draftId>/`, enforcing a < 3.5MB payload limit.
 */
export async function persistAttachmentImage(
  input: PersistAttachmentImageInput,
): Promise<PersistedAttachmentImage> {
  const id = `att-${randomUUID().slice(0, 8)}`;
  const attachmentsDir = getAttachmentsDir(input.homeDir, input.projectId, input.draftId);
  await mkdir(attachmentsDir, { recursive: true });

  let rawBuffer: Buffer;
  let mimeType = input.mimeType ?? "image/png";

  if (input.dataUrl) {
    const match = /^data:([^;]+);base64,(.+)$/.exec(input.dataUrl);
    if (!match?.[1] || !match[2]) {
      throw new GovernanceError(
        "INVALID_COMMENT_ATTACHMENT",
        "Attachment dataUrl must be base64 encoded.",
      );
    }
    mimeType = input.mimeType ?? match[1];
    rawBuffer = Buffer.from(match[2], "base64");
  } else if (input.sourcePath) {
    const absSource = path.resolve(input.sourcePath);
    if (!existsSync(absSource)) {
      throw new GovernanceError(
        "INVALID_COMMENT_ATTACHMENT",
        `Attachment source file does not exist: "${input.sourcePath}".`,
      );
    }
    mimeType = input.mimeType ?? inferImageMimeType(absSource);

    // Reuse directly if already safely inside the draft attachments dir and within size budget
    const relToAttachments = path.relative(attachmentsDir, absSource);
    if (!relToAttachments.startsWith("..") && !path.isAbsolute(relToAttachments)) {
      const st = await stat(absSource);
      if (st.size <= MAX_ATTACHMENT_IMAGE_BYTES) {
        return {
          id,
          label: input.label,
          path: absSource,
          mimeType,
          bytes: st.size,
        };
      }
    }
    rawBuffer = await readFile(absSource);
  } else {
    throw new GovernanceError(
      "INVALID_COMMENT_ATTACHMENT",
      "Attachment requires either sourcePath or base64 dataUrl.",
    );
  }

  if (rawBuffer.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) {
    if (input.compressBuffer) {
      const compressed = await input.compressBuffer(rawBuffer, mimeType);
      rawBuffer = compressed.buffer;
      mimeType = compressed.mimeType;
    }
    if (rawBuffer.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) {
      throw new GovernanceError(
        "IMAGE_TOO_LARGE",
        `Image attachment "${input.label}" exceeds 3.5MB safety cap (${rawBuffer.byteLength} bytes).`,
      );
    }
  }

  const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
  const destPath = path.join(attachmentsDir, `${id}.${ext}`);
  if (input.sourcePath && !input.dataUrl && rawBuffer.byteLength <= MAX_ATTACHMENT_IMAGE_BYTES) {
    const extMatches =
      path.extname(input.sourcePath).toLowerCase() === `.${ext}` ||
      (ext === "jpeg" && path.extname(input.sourcePath).toLowerCase() === ".jpg");
    if (extMatches) {
      await copyFile(path.resolve(input.sourcePath), destPath);
      return {
        id,
        label: input.label,
        path: destPath,
        mimeType,
        bytes: rawBuffer.byteLength,
      };
    }
  }

  await writeFile(destPath, rawBuffer);
  return {
    id,
    label: input.label,
    path: destPath,
    mimeType,
    bytes: rawBuffer.byteLength,
  };
}

/**
 * Verify an image file exists on disk and stays strictly below the 3.5MB multimodal threshold.
 */
export async function isSafeImageFile(
  filePath: string,
): Promise<{ ok: boolean; bytes: number; mimeType: string }> {
  const abs = path.resolve(filePath);
  const mimeType = inferImageMimeType(abs);
  if (!existsSync(abs)) {
    return { ok: false, bytes: 0, mimeType };
  }
  try {
    const st = await stat(abs);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_ATTACHMENT_IMAGE_BYTES) {
      return { ok: false, bytes: st.size, mimeType };
    }
    return { ok: true, bytes: st.size, mimeType };
  } catch {
    return { ok: false, bytes: 0, mimeType };
  }
}
