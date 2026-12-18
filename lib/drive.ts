import { drive as driveApi, type drive_v3 } from "@googleapis/drive";
import { OAuth2Client } from "google-auth-library";
import { Readable } from "node:stream";
import { env } from "./env";
import { DEV_LOCAL } from "./devmode";
import * as local from "./local-store";
import { googleAuth } from "./sheets";

let _drive: drive_v3.Drive | null = null;
function client(): drive_v3.Drive {
  if (_drive) return _drive;
  _drive = driveApi({ version: "v3", auth: googleAuth() });
  return _drive;
}

export type UploadedFile = { id: string; name: string; mimeType: string; size: number };

// Uploads AS THE USER (their access token) so the file is owned by them (service accounts have
// no storage quota). Placed in the shared folder → the service account can still stream it to
// other users. Reads/streams keep using the service account (getFileWebStream below).
export async function uploadFileAsUser(
  accessToken: string,
  name: string,
  mimeType: string,
  data: Buffer,
): Promise<UploadedFile> {
  if (DEV_LOCAL) return local.putFile(name, mimeType, data);
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: accessToken });
  const drv = driveApi({ version: "v3", auth });
  const res = await drv.files.create({
    requestBody: { name, parents: [env.DRIVE_FOLDER_ID] },
    media: { mimeType, body: Readable.from(data) },
    fields: "id, name, mimeType, size",
    supportsAllDrives: true,
  });
  const f = res.data;
  return {
    id: f.id!,
    name: f.name ?? name,
    mimeType: f.mimeType ?? mimeType,
    size: Number(f.size ?? data.byteLength),
  };
}

export async function getFileMeta(fileId: string) {
  if (DEV_LOCAL) return local.fileMeta(fileId);
  const res = await client().files.get({
    fileId,
    fields: "id, name, mimeType, size",
    supportsAllDrives: true,
  });
  return res.data;
}

/** Web ReadableStream of the file bytes, for streaming straight into a Response. */
export async function getFileWebStream(fileId: string): Promise<ReadableStream> {
  if (DEV_LOCAL) return local.fileStream(fileId);
  const res = await client().files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { responseType: "stream" },
  );
  return Readable.toWeb(res.data as unknown as Readable) as ReadableStream;
}

export async function deleteFile(fileId: string): Promise<void> {
  if (DEV_LOCAL) return local.removeFile(fileId);
  await client().files.delete({ fileId, supportsAllDrives: true });
}
