// Accounts the smoke spec creates on a fresh instance. Specs that run after it
// (playwright.config.ts's project dependencies) sign in with the same ones.
export const ADMIN = { name: 'E2E Admin', email: 'admin@e2e.test', password: 'admin-password-123' }
export const MEMBER = { name: 'E2E Member', email: 'member@e2e.test', password: 'member-password-123' }
export const OUTSIDER = { name: 'E2E Outsider', email: 'outsider@e2e.test', password: 'outsider-password-123' }
export const FAMILY = 'E2E Family'
