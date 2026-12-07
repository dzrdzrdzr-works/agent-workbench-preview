import { useState } from 'react';
import type { CallSettings } from '../../../packages/contracts/calls.ts';
import type { AttachmentUpload } from '../../../packages/contracts/attachments.ts';
type Draft = { modes:Record<string,string>; channel:string; materials:Record<string,any>[]; to: string; group: string[]; body: string; once: CallSettings; files: AttachmentUpload[] };
// Keep unsent content in this app session when navigation temporarily unmounts the workspace.
const drafts = new Map<string, Draft>();
function read(key: string) { let draft = drafts.get(key); if (!draft) { draft = { modes:{},channel:'',materials:[],to: '', group: [], body: '', once: {}, files: [] }; drafts.set(key, draft); } return draft; }
export function useComposeDraft(key: string) {
  const [, redraw] = useState(0), draft = read(key);
  function update(patch: Partial<Draft>) { drafts.set(key, { ...read(key), ...patch }); redraw(value => value + 1); }
  function sent(snapshot: Draft) {
    const current = read(key), patch: Partial<Draft> = {};
    if (current.body === snapshot.body && current.to === snapshot.to && current.group === snapshot.group) patch.body = '';
    if (current.once === snapshot.once && !snapshot.to.startsWith('@named/') && !['@all','@group'].includes(snapshot.to)) patch.once = {};
    if (current.materials === snapshot.materials) patch.materials=[];
    if (current.files === snapshot.files) patch.files = [];
    update(patch);
  }
  return { draft, update, setGroup: (group: string[]) => update({ group }), setTo: (to: string) => update({ to }), setBody: (body: string) => update({ body }), setOnce: (once: CallSettings) => update({ once }), setFiles: (files: AttachmentUpload[]) => update({ files }), sent };
}
