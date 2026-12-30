// The operator is away (P-061, operator 2026-12-30: "when I go to sleep nothing may ask through a dialog"): a dialog holds the
// thread until the morning. Of 427 dialogs in 21 days 39 waited over an hour, 177 h together; this rule meets 12 of them and
// one needless. Read only when a dialog is opened (~20 a day, ~35 ms).
import { t3Query } from './t3-projects.mjs';

const NIGHT_FROM = 23;
const NIGHT_TO = 7;
/** Silence in every thread of T3 (messages from web and mobile, answered dialogs) that means sleep at night. */
const SILENT_MS = 20 * 60_000;
/** "Going to sleep" holds until the next message of the operator, at most this long. */
const SLEEP_MS = 10 * 3600_000;
// \b knows no ť; "keď idem spať" speaks about sleep, it does not announce it.
const SLEEP = /(?<!\p{L})(?<!(?:ke[dď]|k[yý]m|ako|že|ak)\s+)(?:idem|ideme|p[oô]jdem|jdu|p[uů]jdu|going\s+to)\s+(?:\p{L}+\s+)?(?:sp[aá][tť]|sleep|bed)(?!\p{L})/iu;

export const saysSleep = (text) => SLEEP.test(String(text || ''));

/** 'sleep' | 'night' | null from the last message of the operator and the last sign of them ({ at, text }, ms). Pure. */
export function awayReason({ messageAt, text, seenAt }, now = Date.now()) {
  if (!Number.isFinite(messageAt)) return null;
  if (saysSleep(text) && now - messageAt < SLEEP_MS) return 'sleep';
  const hour = new Date(now).getHours();
  return (hour >= NIGHT_FROM || hour < NIGHT_TO) && now - Math.max(messageAt, seenAt || 0) >= SILENT_MS ? 'night' : null;
}

/** Why the operator is away now, or null: they are here, or T3 cannot be read (then the dialog stays allowed). */
export function operatorAway(now = Date.now(), home = undefined) {
  const rows = t3Query((db) => ({
    message: db.prepare("select created_at, json_extract(payload_json,'$.text') as text from orchestration_v2_projection_messages where role='user' and json_extract(payload_json,'$.createdBy')='user' order by created_at desc limit 1").get(),
    dialog: db.prepare("select max(resolved_at) as at from orchestration_v2_projection_runtime_requests where kind='user_input' and status='resolved'").get(),
  }), home);
  if (!rows?.message) return null;
  return awayReason({ messageAt: Date.parse(rows.message.created_at), text: rows.message.text, seenAt: Date.parse(rows.dialog?.at) || 0 }, now);
}

/** Refusal of a dialog while the operator is away (PreToolUse). It gives no consent: a step that needs one waits. */
export const AWAY_NO_ASK = (why) => `the operator is away (${why === 'sleep' ? 'they wrote that they go to sleep' : 'night and no sign of them for 20 minutes'}): no dialog, it would hold the thread until the morning (P-061, operator 2026-12-30). Check yourself whether you have everything the work needs, decide what the task leaves to you by the default and say it in the reply, and go on. Only a step that needs their consent waits: leave it out, do the rest, write the question into **Otázky na operátora:** and the handover`;

/** One line after a new schedule of T3 (PostToolUse): its run has no operator to renew a login or answer. */
export const UNATTENDED_LINE = 'scheduled run: no operator will be there. If the run does more than remind, prepare it now: run its command once without the write (dry run), check that login, files and limits hold at that time, and let the script repair what can be foreseen (renew the login itself, retry). For a time that does not come back add a check some hours before. "I will report a failure" is no preparation (P-061, operator 2026-12-30)';
/** A new schedule (no update of an old one, no switch off). */
export const newSchedule = (tool, ti) => /(^|__)schedule_task$/.test(tool || '') && !!ti?.schedule && !ti.scheduledTaskId && ti.enabled !== false;
