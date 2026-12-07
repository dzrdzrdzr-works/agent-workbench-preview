import type { Page } from '@playwright/test';
// Dedicated synthetic connection data keeps personal SSH hosts out of UI evidence.
export async function mockConnections(page: Page) {
  await page.route('**/api/connections', route => route.fulfill({ json: { agents: [], tools: [{provider:'codex',installed:true,state:'found',connections:0},{provider:'google',installed:true,state:'found',connections:0}], ssh: { available: true, items: [], checked: new Date().toISOString() }, observed: new Date().toISOString(), fixture: true } }));
}
