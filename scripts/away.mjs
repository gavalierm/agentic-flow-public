// The operator is away (P-061, operator 2026-12-30: "when I go to sleep nothing may ask through a dialog"): a dialog holds the
// thread until the morning. Of 427 dialogs in 21 days 39 waited over an hour, 177 h together; this rule meets 12 of them and
// one needless. Read only when a dialog is opened (~20 a day, ~35 ms).
import { t3Query } from './t3-projects.mjs';

const NIGHT_FROM = 23;
const NIGHT_TO = 7;
/** Silence in every thread of T3 (messages from web and mobile, answered dialogs) that means sleep at night. */
const SILENT_MS = 20 * 60_000;
/** true at night after silence, from the time of the operator's last message and their last sign ({ messageAt, seenAt }, ms). Pure. */
export function isAway({ messageAt, seenAt }, now = Date.now()) {
  if (!Number.isFinite(messageAt)) return false;
  const hour = new Date(now).getHours();
  return (hour >= NIGHT_FROM || hour < NIGHT_TO) && now - Math.max(messageAt, seenAt || 0) >= SILENT_MS;
}

/** Whether the operator is away now; false when T3 cannot be read (then the dialog stays allowed). */
export function operatorAway(now = Date.now(), home = undefined) {
  const rows = t3Query((db) => ({
    message: db.prepare("select created_at from orchestration_v2_projection_messages where role='user' and json_extract(payload_json,'$.createdBy')='user' order by created_at desc limit 1").get(),
    dialog: db.prepare("select max(resolved_at) as at from orchestration_v2_projection_runtime_requests where kind='user_input' and status='resolved'").get(),
  }), home);
  if (!rows?.message) return false;
  return isAway({ messageAt: Date.parse(rows.message.created_at), seenAt: Date.parse(rows.dialog?.at) || 0 }, now);
}

/** Refusal of a dialog while the operator is away (PreToolUse). It gives no consent: a step that needs one waits. */
export const AWAY_NO_ASK = `the operator is away (night and no sign of them for 20 minutes): no dialog, it would hold the thread until the morning (P-061, operator 2026-12-30). Check yourself whether you have everything the work needs, decide what the task leaves to you by the default and say it in the reply, and go on. Only a step that needs their consent waits: leave it out, do the rest, write the question into **Otázky na operátora:** and the handover`;

/** One line after a new schedule of T3 (PostToolUse): its run has no operator to renew a login or answer. */
export const UNATTENDED_LINE = 'scheduled run: no operator will be there. If the run does more than remind, prepare it now: run its command once without the write (dry run), check that login, files and limits hold at that time, and let the script repair what can be foreseen (renew the login itself, retry). For a time that does not come back add a check some hours before. "I will report a failure" is no preparation (P-061, operator 2026-12-30)';
/** A new schedule (no update of an old one, no switch off). */
export const newSchedule = (tool, ti) => /(^|__)schedule_task$/.test(tool || '') && !!ti?.schedule && !ti.scheduledTaskId && ti.enabled !== false;
