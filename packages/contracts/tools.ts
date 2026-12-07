const text = (description: string) => ({ type: 'string', description, minLength: 1, maxLength: 16000 });
const target = text('One allowed member key. With broadcast permission, use @all for all allowed recipients or #group for allowed members of a named group.');
const alsoTo = { type: 'array', items: text('Another allowed member key'), maxItems: 31, uniqueItems: true,
  description: 'Optional additional recipients. Requires broadcast permission. Do not combine with @all.' };
const body = text('The actual work request, response or progress.');
const artifactId = text('Optional own published artifact ID for field-filtered or conditional links. Otherwise the latest eligible own artifact is used.');
export type ToolDefinition = { name: string; description: string; inputSchema: Record<string, unknown> };
export const toolSpecs = [
  [
    'send_message',
    'Send a message to one teammate, or to several when allowed by the current manifest.',
    { to: target, alsoTo, body, artifactId },
    ['to', 'body'],
  ],
  [
    'request_work',
    'Assign one bounded work request to a permitted teammate.',
    { to: target, alsoTo, body, artifactId },
    ['to', 'body'],
  ],
  [
    'reply',
    'Reply to a specific received request. The router derives the recipient.',
    { reply_to: text('Message ID from the input manifest.'), body },
    ['reply_to', 'body'],
  ],
  [
    'publish_artifact',
    'Publish versioned JSON data in the task artifact store.',
    { name: text('Artifact name'), value: { type: 'object', additionalProperties: true } },
    ['name', 'value'],
  ],
  [
    'submit_task',
    'Submit the actual JSON result for independent runtime validation.',
    { value: { type: 'object', additionalProperties: true } },
    ['value'],
  ],
  ['report_progress', 'Record an observable progress update.', { body }, ['body']],
].map(([key, description, properties, required]) => ({
  name: 'workbench_' + key,
  description: description as string,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
}));
export const defaultLimits = { slots: 4, turns: 30, messages: 40, tools: 100, hops: 6, rework: 2 };
export type Limits = typeof defaultLimits;
export const defaultSchema = {
  type: 'object',
  required: ['summary'],
  properties: { summary: { type: 'string', minLength: 1 } },
  additionalProperties: true,
};
export const teamSchema = {
  type: 'object',
  required: ['results'],
  properties: { results: { type: 'array', minItems: 1 } },
};
