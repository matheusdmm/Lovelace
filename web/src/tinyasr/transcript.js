export function wordsText(words) {
  let text = "";
  for (const word of words) {
    if (word.text.includes("\n")) text += "\n\n";
    else
      text +=
        (text && !text.endsWith("\n") && !word.join ? " " : "") + word.text;
  }
  return text;
}

export class Transcript {
  words = [];
  update(events) {
    const change = {};
    for (const e of events) {
      if (e.type === "commit" || e.type === "replace") {
        if (e.type === "replace") this.words = [];
        this.words.push(...e.words);
        change.committed = wordsText(this.words);
        change.partial = "";
      } else if (e.type === "partial") {
        change.partial = wordsText([...e.open, ...e.tail]);
      }
    }
    return change;
  }
  segments() {
    const segments = [];
    let group = [];
    const flush = () => {
      if (group.length) {
        const last = group.at(-1);
        segments.push({
          text: wordsText(group),
          start: group[0].start,
          end: last.end ?? last.start,
        });
        group = [];
      }
    };
    for (const word of this.words) {
      if (!word.text.trim()) {
        flush();
        continue;
      }
      if (
        group.length &&
        (wordsText(group).length + word.text.length >= 270 ||
          word.start - (group.at(-1).end ?? word.start) > 1.5)
      )
        flush();
      group.push(word);
      if (/[.!?…。！？؟۔।።]["”'」』]?$/.test(word.text)) flush();
    }
    flush();
    return segments;
  }
}
