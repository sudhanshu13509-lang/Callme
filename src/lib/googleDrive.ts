import type { CallRecordingItem } from '../types';
import { isAudioFileName } from './format';

export interface DriveFolderInfo {
  id: string;
  name: string;
  webViewLink: string;
  modifiedTime?: string;
}

export interface DriveAudioFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: number;
  webViewLink: string;
}

export interface DriveUploadResult {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DrivePairSyncResult {
  folder: DriveFolderInfo;
  rootFolder: DriveFolderInfo;
  audio: DriveUploadResult;
  pdf: DriveUploadResult;
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const RESUMABLE_THRESHOLD = 8 * 1024 * 1024; // Use resumable upload above 8 MB

function escapeQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function handleDriveError(res: Response, fallback: string): never {
  if (res.status === 401) {
    throw new Error('DRIVE_AUTH_EXPIRED');
  }
  if (res.status === 403) {
    throw new Error('Google Drive permission missing. Please reconnect Drive and allow access.');
  }
  throw new Error(`${fallback} (${res.status})`);
}

/**
 * Lists folders in the user's Google Drive so they can pick ONE folder to auto-transcribe.
 */
export async function listDriveFolders(
  accessToken: string,
  searchQuery = ''
): Promise<DriveFolderInfo[]> {
  const parts = [`mimeType = 'application/vnd.google-apps.folder'`, `trashed = false`];
  const trimmed = searchQuery.trim();
  if (trimmed) {
    parts.push(`name contains '${escapeQueryValue(trimmed)}'`);
  }
  const q = encodeURIComponent(parts.join(' and '));
  const fields = encodeURIComponent('nextPageToken,files(id,name,webViewLink,modifiedTime)');
  const results: DriveFolderInfo[] = [];
  let pageToken = '';

  for (let page = 0; page < 5; page++) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `${DRIVE_API}/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=100${tokenParam}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) handleDriveError(res, 'Could not load Google Drive folders');

    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: DriveFolderInfo[];
    };
    for (const f of data.files || []) {
      results.push({
        id: f.id,
        name: f.name,
        modifiedTime: f.modifiedTime,
        webViewLink: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
      });
    }
    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }

  if (!trimmed) {
    return [
      {
        id: 'root',
        name: 'My Drive (Root)',
        webViewLink: 'https://drive.google.com/drive/my-drive',
      },
      ...results,
    ];
  }
  return results;
}

/**
 * Lists EVERY audio file inside a selected Google Drive folder (including subfolders).
 * Skips the dedicated output folder itself so paired transcripts are never re-scanned.
 */
export async function listAudioFilesInDriveFolder(
  accessToken: string,
  rootFolderId: string,
  skipFolderIds: Set<string> = new Set()
): Promise<DriveAudioFile[]> {
  const found: DriveAudioFile[] = [];
  const visitedFolders = new Set<string>();
  const queue: string[] = [rootFolderId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visitedFolders.has(currentId) || skipFolderIds.has(currentId)) continue;
    visitedFolders.add(currentId);

    let pageToken = '';
    do {
      const q = encodeURIComponent(`'${escapeQueryValue(currentId)}' in parents and trashed = false`);
      const fields = encodeURIComponent(
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)'
      );
      const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url = `${DRIVE_API}/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=100${tokenParam}`;

      const res = await fetch(url, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) handleDriveError(res, 'Could not read files from Google Drive folder');

      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{
          id: string;
          name: string;
          mimeType?: string;
          size?: string;
          modifiedTime?: string;
          webViewLink?: string;
        }>;
      };

      for (const f of data.files || []) {
        if (!f.id || !f.name) continue;
        if (f.mimeType === 'application/vnd.google-apps.folder') {
          if (!skipFolderIds.has(f.id) && !visitedFolders.has(f.id)) {
            queue.push(f.id);
          }
          continue;
        }
        const mime = f.mimeType || '';
        const isAudio = mime.startsWith('audio/') || isAudioFileName(f.name);
        if (!isAudio) continue;

        found.push({
          id: f.id,
          name: f.name,
          mimeType: mime && mime !== 'application/octet-stream' ? mime : 'audio/mpeg',
          sizeBytes: Number(f.size || 0) || 0,
          modifiedTime: f.modifiedTime ? new Date(f.modifiedTime).getTime() : Date.now(),
          webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        });
      }

      pageToken = data.nextPageToken || '';
    } while (pageToken);
  }

  return found.sort((a, b) => b.modifiedTime - a.modifiedTime);
}

/**
 * Downloads an audio file's raw bytes from Google Drive.
 */
export async function downloadDriveFileBlob(
  accessToken: string,
  fileId: string,
  fallbackMime = 'audio/mpeg'
): Promise<Blob> {
  const url = `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) handleDriveError(res, 'Could not download audio from Google Drive');
  const raw = await res.blob();
  if (!raw.type || raw.type === 'application/octet-stream') {
    return new Blob([raw], { type: fallbackMime });
  }
  return raw;
}

/** Finds or creates the single dedicated Google Drive folder for paired recordings + PDFs. */
export async function ensureDriveFolder(
  accessToken: string,
  folderName: string,
  cachedFolderId?: string
): Promise<DriveFolderInfo> {
  if (cachedFolderId) {
    const check = await fetch(
      `${DRIVE_API}/files/${encodeURIComponent(cachedFolderId)}?fields=id,name,webViewLink,trashed`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (check.status === 401) handleDriveError(check, 'Drive auth expired');
    if (check.ok) {
      const meta = (await check.json()) as DriveFolderInfo & { trashed?: boolean };
      if (!meta.trashed && meta.name === folderName) {
        return {
          id: meta.id,
          name: meta.name,
          webViewLink: meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
        };
      }
    }
  }

  const q = encodeURIComponent(
    `name = '${escapeQueryValue(folderName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const search = await fetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=1`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!search.ok) handleDriveError(search, 'Could not check Google Drive folder');

  const listData = (await search.json()) as { files?: DriveFolderInfo[] };
  if (listData.files && listData.files.length > 0) {
    const existing = listData.files[0];
    return {
      id: existing.id,
      name: existing.name,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const create = await fetch(`${DRIVE_API}/files?fields=id,name,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!create.ok) handleDriveError(create, 'Could not create Google Drive folder');

  const created = (await create.json()) as DriveFolderInfo;
  return {
    id: created.id,
    name: created.name,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

/** Finds or creates a dedicated subfolder inside a parent Google Drive folder (e.g. per caller name/number). */
export async function ensureDriveSubfolder(
  accessToken: string,
  parentFolderId: string,
  folderName: string,
  cachedSubfolderId?: string
): Promise<DriveFolderInfo> {
  if (cachedSubfolderId && cachedSubfolderId !== parentFolderId) {
    const check = await fetch(
      `${DRIVE_API}/files/${encodeURIComponent(cachedSubfolderId)}?fields=id,name,webViewLink,trashed,parents`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (check.status === 401) handleDriveError(check, 'Drive auth expired');
    if (check.ok) {
      const meta = (await check.json()) as DriveFolderInfo & {
        trashed?: boolean;
        parents?: string[];
      };
      if (
        !meta.trashed &&
        meta.name === folderName &&
        (!meta.parents || meta.parents.includes(parentFolderId))
      ) {
        return {
          id: meta.id,
          name: meta.name,
          webViewLink: meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
        };
      }
    }
  }

  const q = encodeURIComponent(
    `'${escapeQueryValue(parentFolderId)}' in parents and name = '${escapeQueryValue(folderName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const search = await fetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=1`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!search.ok) handleDriveError(search, `Could not check subfolder ${folderName}`);

  const listData = (await search.json()) as { files?: DriveFolderInfo[] };
  if (listData.files && listData.files.length > 0) {
    const existing = listData.files[0];
    return {
      id: existing.id,
      name: existing.name,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const create = await fetch(`${DRIVE_API}/files?fields=id,name,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentFolderId],
    }),
  });
  if (!create.ok) handleDriveError(create, `Could not create subfolder ${folderName}`);

  const created = (await create.json()) as DriveFolderInfo;
  return {
    id: created.id,
    name: created.name,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

async function uploadMultipart(
  accessToken: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  existingFileId?: string
): Promise<DriveUploadResult> {
  const boundary = `callscribe_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metadata = JSON.stringify(
    existingFileId ? { name: fileName, mimeType } : { name: fileName, parents: [folderId], mimeType }
  );

  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const body = new Blob([head, blob, tail], { type: `multipart/related; boundary=${boundary}` });

  const url = existingFileId
    ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,webViewLink`
    : `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink`;

  const res = await fetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (res.status === 404 && existingFileId) {
    return uploadMultipart(accessToken, folderId, fileName, blob, mimeType);
  }
  if (!res.ok) handleDriveError(res, `Upload failed for ${fileName}`);
  const data = (await res.json()) as DriveUploadResult;
  return {
    id: data.id,
    name: data.name,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

async function uploadResumable(
  accessToken: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  existingFileId?: string
): Promise<DriveUploadResult> {
  const initUrl = existingFileId
    ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(existingFileId)}?uploadType=resumable&fields=id,name,webViewLink`
    : `${DRIVE_UPLOAD}/files?uploadType=resumable&fields=id,name,webViewLink`;

  const initRes = await fetch(initUrl, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(blob.size),
    },
    body: JSON.stringify(
      existingFileId ? { name: fileName, mimeType } : { name: fileName, parents: [folderId], mimeType }
    ),
  });
  if (initRes.status === 404 && existingFileId) {
    return uploadResumable(accessToken, folderId, fileName, blob, mimeType);
  }
  if (!initRes.ok) handleDriveError(initRes, `Upload start failed for ${fileName}`);

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    return uploadMultipart(accessToken, folderId, fileName, blob, mimeType, existingFileId);
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: blob,
  });
  if (!putRes.ok) handleDriveError(putRes, `Upload failed for ${fileName}`);
  const data = (await putRes.json()) as DriveUploadResult;
  return {
    id: data.id,
    name: data.name,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

export async function uploadFileToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  existingFileId?: string
): Promise<DriveUploadResult> {
  const safeMime = mimeType || 'application/octet-stream';
  if (blob.size > RESUMABLE_THRESHOLD) {
    return uploadResumable(accessToken, folderId, fileName, blob, safeMime, existingFileId);
  }
  return uploadMultipart(accessToken, folderId, fileName, blob, safeMime, existingFileId);
}

/**
 * Step 1 (Audio-First): Immediately uploads the voice recording into
 * CallScribe_Transcripts/<Caller Name>/ before transcription starts so nothing is ever lost.
 */
export async function uploadAudioOnlyToDrive(
  accessToken: string,
  folderName: string,
  item: CallRecordingItem,
  audioBlob: Blob,
  cachedFolderId?: string,
  subfolderName?: string
): Promise<{ folder: DriveFolderInfo; rootFolder: DriveFolderInfo; audio: DriveUploadResult }> {
  const rootFolder = await ensureDriveFolder(accessToken, folderName, cachedFolderId);
  const subName = (subfolderName || '').trim();
  const targetFolder = subName
    ? await ensureDriveSubfolder(
        accessToken,
        rootFolder.id,
        subName,
        item.driveFolderId && item.driveFolderId !== rootFolder.id ? item.driveFolderId : undefined
      )
    : rootFolder;

  const audio = await uploadFileToDrive(
    accessToken,
    targetFolder.id,
    item.fileName,
    audioBlob,
    item.mimeType || 'audio/mp4',
    item.driveFolderId === targetFolder.id ? item.driveAudioFileId : undefined
  );
  return { folder: targetFolder, rootFolder, audio };
}

/**
 * Step 3 (PDF-Only): Uploads the pure-black speaker-labeled PDF transcript into the
 * exact same caller folder after transcription completes.
 */
export async function uploadPdfOnlyToDrive(
  accessToken: string,
  folderName: string,
  item: CallRecordingItem,
  pdfBlob: Blob,
  cachedFolderId?: string,
  subfolderName?: string
): Promise<{ folder: DriveFolderInfo; rootFolder: DriveFolderInfo; pdf: DriveUploadResult }> {
  const rootFolder = await ensureDriveFolder(accessToken, folderName, cachedFolderId);
  const subName = (subfolderName || '').trim();
  const targetFolder = subName
    ? await ensureDriveSubfolder(
        accessToken,
        rootFolder.id,
        subName,
        item.driveFolderId && item.driveFolderId !== rootFolder.id ? item.driveFolderId : undefined
      )
    : rootFolder;

  const pdf = await uploadFileToDrive(
    accessToken,
    targetFolder.id,
    item.pdfFileName,
    pdfBlob,
    'application/pdf',
    item.driveFolderId === targetFolder.id ? item.drivePdfFileId : undefined
  );
  return { folder: targetFolder, rootFolder, pdf };
}

/**
 * Syncs BOTH the call recording audio and its exact-name black-background PDF
 * into the single dedicated Google Drive folder, updating existing files in place
 * instead of creating duplicates.
 */
export async function syncCallPairToDrive(
  accessToken: string,
  folderName: string,
  item: CallRecordingItem,
  audioBlob: Blob,
  pdfBlob: Blob,
  cachedFolderId?: string,
  options?: { updatePdfOnly?: boolean; subfolderName?: string }
): Promise<DrivePairSyncResult> {
  const rootFolder = await ensureDriveFolder(accessToken, folderName, cachedFolderId);
  const subName = (options?.subfolderName || '').trim();
  const targetFolder = subName
    ? await ensureDriveSubfolder(
        accessToken,
        rootFolder.id,
        subName,
        item.driveFolderId && item.driveFolderId !== rootFolder.id ? item.driveFolderId : undefined
      )
    : rootFolder;

  const shouldReuseAudio =
    Boolean(options?.updatePdfOnly) &&
    Boolean(item.driveAudioFileId) &&
    item.driveFolderId === targetFolder.id;

  const audioPromise: Promise<DriveUploadResult> = shouldReuseAudio
    ? Promise.resolve({
        id: item.driveAudioFileId!,
        name: item.fileName,
        webViewLink: item.driveAudioUrl || `https://drive.google.com/file/d/${item.driveAudioFileId}/view`,
      })
    : uploadFileToDrive(
        accessToken,
        targetFolder.id,
        item.fileName,
        audioBlob,
        item.mimeType || 'audio/mp4',
        item.driveFolderId === targetFolder.id ? item.driveAudioFileId : undefined
      );

  const pdfPromise = uploadFileToDrive(
    accessToken,
    targetFolder.id,
    item.pdfFileName,
    pdfBlob,
    'application/pdf',
    item.driveFolderId === targetFolder.id ? item.drivePdfFileId : undefined
  );

  const [audio, pdf] = await Promise.all([audioPromise, pdfPromise]);
  return { folder: targetFolder, rootFolder, audio, pdf };
}
