// Qwen's byte-level tokenizer produces at most one token per UTF-8 byte.
// Reserve 2,296 tokens for instructions, chat template and generated JSON.
export function batches(segments) {
  const encoder = new TextEncoder();
  const groups = [];
  let batch = [];
  for (const [i, s] of segments.entries()) {
    const item = { id: i + 1, text: s.text };
    if (encoder.encode(JSON.stringify([...batch, item])).length > 1800) {
      if (!batch.length || encoder.encode(JSON.stringify([item])).length > 1800)
        throw Error("Transcript segment exceeds the context window.");
      groups.push(batch);
      batch = [];
    }
    batch.push(item);
  }
  if (batch.length) groups.push(batch);
  return groups;
}

export async function summarizeBatch(batch, complete) {
  const { content, truncated } = await complete(batch);
  if (truncated) {
    if (batch.length === 1) throw Error("Summary truncated. Transcript saved.");
    const mid = Math.ceil(batch.length / 2);
    return [
      ...(await summarizeBatch(batch.slice(0, mid), complete)),
      ...(await summarizeBatch(batch.slice(mid), complete)),
    ];
  }
  const { notes } = JSON.parse(content);
  const ids = new Set(batch.map((s) => s.id));
  if (!Array.isArray(notes) || notes.length > 8) throw Error("Invalid notes");
  return notes.map(({ title, idea, segments }) => {
    if (
      typeof title !== "string" ||
      typeof idea !== "string" ||
      !Array.isArray(segments) ||
      !segments.length ||
      segments.length > 6 ||
      segments.some((id) => !ids.has(id))
    )
      throw Error("Invalid note or citation");
    return { title, idea, segments: [...new Set(segments)] };
  });
}

function stamp(seconds) {
  const t = Math.floor(seconds);
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function documents({ segments, notes }) {
  if (!segments) return {};
  const escape = (s) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const text = segments.map((s) => s.text);
  const transcript = {
    markdown: text.join("\n\n"),
    html: text.map((t) => "<p>" + escape(t) + "</p>").join(""),
    segment_paragraphs: text.map((_, i) => i),
  };
  if (!notes) return { transcript };
  const summary = { markdown: "# Recording summary\n\n", html: "" };
  for (const note of notes) {
    const links = note.segments.map((id) => ({
      href: "transcricao.md#segment-" + id,
      time: stamp(segments[id - 1].start),
    }));
    summary.markdown +=
      "## " +
      note.title +
      "\n\n" +
      note.idea +
      "\n\n" +
      links.map((l) => "[" + l.time + "](" + l.href + ")").join(" ") +
      "\n\n";
    summary.html +=
      "<h2>" +
      escape(note.title) +
      "</h2><p>" +
      escape(note.idea) +
      "</p><p>" +
      links
        .map((l) => '<a href="' + l.href + '">' + l.time + "</a>")
        .join(" ") +
      "</p>";
  }
  if (!notes.length) {
    summary.markdown += "No notes generated.";
    summary.html = "<p>No notes generated.</p>";
  }
  return { transcript, summary };
}

export function normalize(chunks, duration) {
  return chunks.flatMap(({ timestamp, text }) => {
    const start = Math.min(duration, Math.max(0, Number(timestamp[0]) || 0));
    const end = Math.min(duration, Math.max(start, timestamp[1] ?? duration));
    return (text.trim().match(/.{1,280}/gsu) ?? []).map((text) => ({
      text,
      start,
      end,
    }));
  });
}
