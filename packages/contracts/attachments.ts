export const attachmentTypes = [
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/wav',
  'audio/mpeg',
] as const;
export type AttachmentType = (typeof attachmentTypes)[number];
export type AttachmentUpload = { name: string; mimeType: AttachmentType; data: string };
export type AttachmentInfo = { name: string; mimeType: AttachmentType; digest: string; size: number };
export const attachmentLimit = 3;
export const singleAttachmentBytes = 768 * 1024;
export const totalAttachmentBytes = 1536 * 1024;
