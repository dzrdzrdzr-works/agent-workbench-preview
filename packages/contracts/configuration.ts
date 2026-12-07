import { conditions, deliveryModes } from './communication.ts';
import { providerIds } from './executors.ts';
import { defaultLimits, type ToolDefinition } from './tools.ts';

export const configurationMcpName = 'agent_workbench_config';

const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const list = (items: object, maxItems = 32) => ({ type: 'array', items, maxItems, uniqueItems: true });
const object = (properties: object, required: string[] = []) => ({
  type: 'object', properties, required, additionalProperties: false,
});
const key = text(80);
const rule = object({
  mode: { enum: Object.keys(deliveryModes) }, channel: { type: 'string', maxLength: 60 },
  fields: list(key, 64), condition: { enum: Object.keys(conditions) }, field: key,
  equals: { anyOf: [{ type: 'string' }, { type: 'boolean' }, { type: 'number' }, { type: 'null' }] }, once: { type: 'boolean' },
  nextTurnOnly: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 10000 },
});
const call = object({ model: { type: ['string', 'null'], maxLength: 240 }, effort: { type: ['string', 'null'], maxLength: 64 } });
const version = { type: 'integer', minimum: 1 };
const responsibilityPlan = object({
  role: text(100), tasks: { ...list(text(300), 6), minItems: 1 }, inputs: list(text(200), 6),
  deliverables: { ...list(text(300), 6), minItems: 1 }, acceptance: { ...list(text(300), 6), minItems: 1 },
}, ['role', 'tasks', 'deliverables', 'acceptance']);
const routing = {
  targets: list(key), needs: list(key),
  links: { type: 'object', additionalProperties: rule }, inputRules: { type: 'object', additionalProperties: rule },
  broadcast: { type: 'boolean' }, muted: { type: 'boolean' }, groups: list(key),
};
const member = object({
  key, name: text(100), provider: { enum: providerIds }, goal: { type: 'string', maxLength: 4000 },
  responsibilityId: text(100), responsibilityVersion: version, responsibilityPlan,
  callDefaults: call, ...routing,
  workspaceChoice: object({ mode: { enum: ['isolated', 'read', 'native', 'write'] } }, ['mode']),
}, ['key', 'name', 'provider']);

export const configurationSchema = object({
  title: text(4000), entry: key, projectId: text(100),
  strategy: { enum: ['manual', 'sequence', 'parallel', 'dependency', 'coordinator', 'review'] },
  members: { type: 'array', items: member, minItems: 1, maxItems: 32 },
  limits: object(Object.fromEntries(Object.keys(defaultLimits).map(name => [name,
    { type: 'integer', minimum: name === 'rework' ? 0 : 1, maximum: 10000 }]))),
}, ['title', 'members']);

const update = object({ key, defaults: call, goal: { type: 'string', maxLength: 4000 } }, ['key']);
const routeUpdate = object({ key, ...routing }, ['key']);
export const configurationTools: ToolDefinition[] = [
  { name: 'workbench_config_options', description: 'Read native executors, project IDs, saved responsibility names and versions, strategies and link modes. Leave the model unset if no exact model was requested or confirmed.', inputSchema: object({}) },
  { name: 'workbench_read_responsibility', description: 'Read the detailed instructions and output schema for a chosen saved responsibility. Bind its ID and returned version to a member when reusing it.', inputSchema: object({ id: text(100), version }, ['id']) },
  { name: 'workbench_preview_config', description: 'Validate a manual task configuration, detailed member responsibilities and launch order. Put each member’s distinct work, inputs, deliverables and acceptance criteria in responsibilityPlan. For A assigning to B and waiting for a reply, use coordinator with entry A, targets [B], and links.B.mode required.', inputSchema: object({ plan: configurationSchema }, ['plan']) },
  { name: 'workbench_create_draft', description: 'Save the checked plan returned by preview as a manual task draft, keeping its saved responsibility versions. Call when the user asks to create or configure it. Saving a draft does not launch the team.', inputSchema: object({ plan: configurationSchema }, ['plan']) },
  { name: 'workbench_update_draft', description: 'Change a draft title, member goals, model settings or routing. Put target keys and their rules together when adding a message route. The task must be selected or created in this request.', inputSchema: object({ taskId: text(100), title: text(4000), members: list(update), routes: list(routeUpdate) }, ['taskId']) },
  { name: 'workbench_task_status', description: 'Read the current state, actual model calls, work assignments and replies for the selected task or a task created by this request. Use actual recorded evidence when reporting outcomes.', inputSchema: object({ taskId: text(100) }, ['taskId']) },
  { name: 'workbench_start_draft', description: 'Launch the scoped draft through Workbench. Use only if asked to run and launch permission is available. A launch receipt only means execution was queued.', inputSchema: object({ taskId: text(100) }, ['taskId']) },
];
