import { recordingSamples } from "./capture.js";
import * as db from "./storage.js";

export function transcriptionEngine(profile) {
  return profile.tiny ? "tinyasr/worker" : "whisper";
}

// Persist the transcript before starting Qwen so a failed summary can be retried.
export async function processSession({
  id,
  language,
  restart,
  live,
  profile,
  run,
  onPhase,
}) {
  const session = await db.get(id);
  if (!session) throw Error("Session no longer exists");
  if (live) {
    onPhase("transcribing");
    try {
      session.segments = await live.finish();
    } finally {
      live.close();
    }
    await db.save(session);
  } else if (!session.segments || restart) {
    onPhase("transcribing");
    const blob = await db.get(id, "audio");
    const transcription = await run(transcriptionEngine(profile), {
      samples: await recordingSamples(blob),
      language,
    });
    session.segments = transcription.result;
    session.notes = undefined;
    await db.save(session);
  }
  if (profile.qwen) {
    onPhase("synthesizing");
    session.notes = session.segments.length
      ? (await run("qwen", { segments: session.segments, language })).result
      : [];
    await db.save(session);
  }
}
