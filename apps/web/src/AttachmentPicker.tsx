import React, { useState } from 'react';
import { Paperclip, Trash2 } from 'lucide-react';
import { useExecutor } from './ExecutorOptions.tsx';
import { tr } from './locale.ts';
import {
  singleAttachmentBytes,
  totalAttachmentBytes,
  attachmentLimit,
  attachmentTypes,
  type AttachmentUpload,
  type AttachmentType,
} from '../../../packages/contracts/attachments.ts';
import type { RecordData as R } from './api.ts';

const textPattern =
  /\.(md|txt|csv|tsv|json|ya?ml|toml|ini|xml|html|css|js|jsx|ts|tsx|py|rs|go|java|c|h|cpp|sql|log)$/i;
function read(file: File, mimeType: AttachmentType): Promise<AttachmentUpload> {
  return new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () =>
      ok({ name: file.name, mimeType, data: String(reader.result).split(',', 2)[1] });
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
}
export function AttachmentPicker({
  provider,
  value,
  set,
}: {
  provider?: string;
  value: AttachmentUpload[];
  set: (v: AttachmentUpload[]) => void;
}) {
  const [active, open] = useState(false),
    [error, fail] = useState(''),
    [reading, busy] = useState(false);
  const features = useExecutor(provider ?? '', active && !!provider).data?.evidence?.features ?? [];
  const allows = (id: string) =>
    features.some((f: R) => f.id === id && ['ready', 'declared'].includes(f.state));
  const accepted = attachmentTypes.filter(
    (t) => t === 'text/plain' || (t.startsWith('image/') ? allows('image') : allows('audio')),
  );
  async function append(files: FileList | null) {
    if (!files?.length) return;
    fail('');
    busy(true);
    try {
      let total = value.reduce((sum, f) => sum + (f.data.length * 3) / 4, 0);
      if (value.length + files.length > attachmentLimit) throw Error(tr('本条消息最多三个附件'));
      const batch = await Promise.all(
        Array.from(files).map(async (f) => {
          const mime = textPattern.test(f.name) || f.type.startsWith('text/') ? 'text/plain' : f.type;
          total += f.size;
          if (!accepted.includes(mime as AttachmentType)) throw Error(tr('此执行器未声明该附件类型'));
          if (
            !f.size ||
            f.size > (mime === 'text/plain' ? 16000 : singleAttachmentBytes) ||
            total > totalAttachmentBytes
          )
            throw Error(tr('附件为空或超过大小上限'));
          return read(f, mime as AttachmentType);
        }),
      );
      set([...value, ...batch]);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      busy(false);
    }
  }
  return (
    <details className="attachment-picker" onToggle={(e) => open(e.currentTarget.open)}>
      <summary>
        <Paperclip size={14} /> {tr('本条消息的附件')}
        {value.length ? ' · ' + value.length : ''}
      </summary>
      {active && (
        <div className="grid">
          <label>
            {tr('选择附件')}
            <input
              type="file"
              multiple
              disabled={reading || value.length >= attachmentLimit}
              data-disabled-reason={tr(reading ? '正在读取附件，请稍候。' : '本条消息的附件数量已达上限。')}
              accept={accepted.join(',') + ',.md,.txt,.csv,.json,.yaml,.js,.ts,.py'}
              onChange={(e) => {
                void append(e.currentTarget.files);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <small>{tr('可选文本资料，以及执行器当前声明的图片或音频。')}</small>
          {value.map((f, i) => (
            <div className="actions push" key={f.name + i}>
              <small>
                {f.name} · {f.mimeType}
              </small>
              <button
                type="button"
                className="icon"
                aria-label={tr('移除附件') + ' ' + f.name}
                onClick={() => set(value.filter((_, n) => n !== i))}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {error && <small role="alert">{error}</small>}
        </div>
      )}
    </details>
  );
}
