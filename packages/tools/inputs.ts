import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Store, hash, requireThat, type Row } from '../storage/store.ts';
import {
  attachmentTypes,
  attachmentLimit,
  singleAttachmentBytes,
  totalAttachmentBytes,
  type AttachmentInfo,
  type AttachmentType,
} from '../contracts/attachments.ts';

export class Inputs {
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  private path(digest: string) {
    requireThat(/^[a-f0-9]{64}$/.test(digest), 'INPUT_INVALID', '附件摘要无效');
    return join(this.store.dir, 'input_blobs', digest);
  }
  save(message: string, files: unknown) {
    if (files === undefined) return [];
    requireThat(
      Array.isArray(files) && files.length <= attachmentLimit,
      'INPUT_LIMIT',
      '本条消息最多三个附件',
    );
    let total = 0;
    return files.map((f: Row, index: number): AttachmentInfo => {
      requireThat(
        f &&
          typeof f.name === 'string' &&
          f.name.trim() &&
          f.name.length <= 200 &&
          !/[\\/\x00-\x1f]/.test(f.name) &&
          attachmentTypes.includes(f.mimeType) &&
          typeof f.data === 'string' &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(f.data),
        'INPUT_INVALID',
        '附件格式、名称或类型无效',
      );
      const data = Buffer.from(f.data, 'base64');
      total += data.length;
      requireThat(
        data.length > 0 &&
          data.length <= singleAttachmentBytes &&
          total <= totalAttachmentBytes &&
          data.toString('base64') === f.data,
        'INPUT_LIMIT',
        '附件超过大小上限或编码不完整',
      );
      if (f.mimeType === 'text/plain') {
        requireThat(
          data.length <= 16000 && !data.includes(0),
          'INPUT_LIMIT',
          '文本资料最多 16 KB，且须为 UTF-8',
        );
        try {
          new TextDecoder('utf-8', { fatal: true }).decode(data);
        } catch {
          throw Error('文本资料须使用 UTF-8');
        }
      }
      const digest = hash(data);
      mkdirSync(join(this.store.dir, 'input_blobs'), { recursive: true });
      const path = this.path(digest);
      if (!existsSync(path)) writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
      this.store.exec(
        'INSERT INTO message_inputs VALUES(?,?,?,?,?,?)',
        message,
        index,
        f.name,
        f.mimeType,
        digest,
        data.length,
      );
      return { name: f.name, mimeType: f.mimeType, digest, size: data.length };
    });
  }
  list(message: string): AttachmentInfo[] {
    return this.store.all(
      'SELECT name,mime AS mimeType,digest,size FROM message_inputs WHERE message=? ORDER BY position',
      message,
    ) as AttachmentInfo[];
  }
  read(info: AttachmentInfo) {
    const path = this.path(info.digest),
      data = readFileSync(path);
    requireThat(
      data.length === info.size && hash(data) === info.digest,
      'INPUT_CHANGED',
      '附件内容缺失或损坏',
    );
    return { mimeType: info.mimeType as AttachmentType, name: info.name, data, path };
  }
}
export type InputFile = ReturnType<Inputs['read']>;
export function acpInputBlocks(prompt: string, files: InputFile[], caps: any) {
  return [
    { type: 'text', text: prompt },
    ...files.map((f) => {
      if (f.mimeType === 'text/plain')
        return { type: 'text', text: '用户附件 ' + f.name + '\n' + f.data.toString('utf8') };
      const type = f.mimeType.startsWith('image/') ? 'image' : 'audio';
      requireThat(
        caps?.promptCapabilities?.[type] === true,
        'UNSUPPORTED_INPUT',
        '执行器本次握手未声明' + (type === 'image' ? '图片' : '音频') + '输入',
      );
      return { type, data: f.data.toString('base64'), mimeType: f.mimeType };
    }),
  ];
}
export function codexInputBlocks(files: InputFile[], modalities: string[]) {
  return files.map((f) => {
    if (f.mimeType === 'text/plain')
      return {
        type: 'text',
        text: '用户附件 ' + f.name + '\n' + f.data.toString('utf8'),
        text_elements: [],
      };
    const type = f.mimeType.startsWith('image/') ? 'image' : 'audio';
    requireThat(
      modalities.includes(type),
      'UNSUPPORTED_INPUT',
      '所选 Codex 模型未声明' + (type === 'image' ? '图片' : '音频') + '输入',
    );
    return { type, url: 'data:' + f.mimeType + ';base64,' + f.data.toString('base64') };
  });
}
