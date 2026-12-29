// The steps that several tests take through Access.
import { createHash } from 'node:crypto';

/** Where the screen of a link is: its code opens it, so the address does not have it. */
export const linkAt = (code) => `/#/access/link/${createHash('sha256').update(code).digest('hex').slice(0, 6)}`;
/** From the list, up to the step after the kind. */
export async function chooseKind(page, kind) {
  await page.getByRole('link', { name: 'Invitar', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^${kind}`) }).click();
}
/** Unfolds what is not a person. */
export async function unfold(page, name = /^Integraciones/) {
  await page.getByRole('button', { name, expanded: false }).click();
  // How many there are is only said while it is folded.
  await page.getByRole('button', { name: 'Integraciones', exact: true, expanded: true }).waitFor();
}
export const goOn = (page) => page.getByRole('button', { name: 'Seguir' }).click();
export const inviteUrl = (page) => page.getByLabel('Enlace de invitación').inputValue();
export async function openPerson(page, name) {
  await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
  await page.getByRole('heading', { name, level: 1 }).waitFor();
}
/** On the screen of somebody: the permission for one device, or `Generales`. */
export async function openDevice(page, name) {
  await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
  await page.getByRole('heading', { name: name === 'Generales' ? 'Permisos generales' : name, level: 1 }).waitFor();
}
/** On the permission of one device that follows the general one: from here on it has its own. */
export const ownOne = (page) => page.getByLabel('Usar los generales').uncheck();
