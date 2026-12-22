// Standing operator stamp (operator 2026-12-22: "keď vyjde nová verzia, už sa ma to nebudeš pýtať a rovno to pošleš aj
// so značkou … vždy to schvaľujem"): one dialog approves one exact text to one recipient for every later send. Another
// text or another recipient needs its own dialog. The approval lives on this machine (~/.config/agentic-flow, outside
// every brain; the hook keeps the agents of a brain from writing there), never in a brain or in the mail.
import path from 'node:path';
import crypto from 'node:crypto';
import { machineConfigDir, readJson, writeJson } from './util.mjs';

/** The question or the chosen answer of the dialog says that the approval stands for every later send. */
export const STANDING_WORDS = /trval|standing|zakaždým|pri každom|každé vydanie|vždy/i;

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const digest = (text) => crypto.createHash('sha256').update(flat(text)).digest('hex');
const file = (env) => path.join(machineConfigDir(env), 'standing-stamps.json');

/** The standing approvals of this machine: [{ to, sha256, text (the start), question, answer, at, by }]. */
export function standingStamps(env = process.env) {
  const list = readJson(file(env), { stamps: [] })?.stamps;
  return Array.isArray(list) ? list : [];
}

/** The standing approval of this exact text to this recipient, or null. */
export function findStanding(to, text, env = process.env) {
  const h = digest(text);
  return standingStamps(env).find((s) => s.to === to && s.sha256 === h) || null;
}

/** Keeps the approval (dialog: { question, answer, at }) of this text to this recipient; one per text and recipient. */
export function addStanding({ to, text, dialog, by }, env = process.env) {
  const h = digest(text);
  const rec = { to, sha256: h, text: flat(text).slice(0, 300), question: dialog.question, answer: dialog.answer, at: dialog.at || new Date().toISOString(), by };
  writeJson(file(env), { stamps: [...standingStamps(env).filter((s) => s.to !== to || s.sha256 !== h), rec] });
  return rec;
}

/** Removes every standing approval to this recipient; returns how many. */
export function revokeStanding(to, env = process.env) {
  const all = standingStamps(env);
  const rest = all.filter((s) => s.to !== to);
  if (rest.length !== all.length) writeJson(file(env), { stamps: rest });
  return all.length - rest.length;
}
