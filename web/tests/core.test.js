import test from "node:test";
import assert from "node:assert/strict";
import { batches, summarizeBatch, documents, normalize } from "../src/core.js";
import { recordingSamples, wav } from "../src/capture.js";
import { Transcript } from "../src/tinyasr/transcript.js";
import {
  base,
  languages,
  packs,
  missingBytes,
  para,
  vad,
} from "../src/tinyasr/catalog.js";
import {
  defaultSpokenLanguage,
  languageName,
  whisperCode,
} from "../src/tinyasr/languages.js";

test("browser preferences select the first supported spoken language", () => {
  for (const [languages, expected] of [
    [["invalid_tag", "cy-GB", "fr-CA", "en-US"], "fr"],
    [["pt-BR"], "pt"],
    [["ar-EG"], "ar-EG"],
    [["zh-TW"], "zh-Hant"],
    [["zh-CN"], "zh-Hans"],
    [["sr-Latn-RS"], "sr_latn"],
    [["nb-NO"], "no-Bokmål"],
    [["cy-GB"], "en"],
  ]) {
    assert.equal(defaultSpokenLanguage({ languages }), expected);
  }
  assert.equal(
    defaultSpokenLanguage({ languages: [], language: "de-AT" }),
    "de",
  );
  assert.equal(defaultSpokenLanguage({}), "en");
});

test("TinyASR language catalog and shared packs", () => {
  assert.equal(packs.length, 37);
  assert.equal(languages.size, 94);
  assert.equal(packs.flatMap((p) => p.codes).length, languages.size);
  assert.equal(
    new Set([...languages.keys()].map(languageName)).size,
    languages.size,
  );
  for (const pack of [...packs, para, vad]) {
    assert.match(pack.sha256, /^[0-9a-f]{64}$/);
    assert.ok(pack.size > 0);
  }
  const cached = new Set(
    [para, vad, languages.get("pt")].map((item) => base + item.file),
  );
  for (const code of ["pt", "es", "it"])
    assert.equal(missingBytes(code, cached), 0);
  assert.equal(missingBytes("fr", cached), languages.get("fr").size);
  assert.equal(missingBytes("auto", cached), null);
  assert.equal(whisperCode("zh-Hant"), "zh");
  assert.equal(whisperCode("ku-Sorani"), "auto");
});

test("TinyASR replaces provisional speech and retains final timestamps", () => {
  const t = new Transcript();
  const word = (text, start) => ({ text, start, end: start + 0.25 });
  const draft = t.update([
    { type: "partial", open: [word("Hoje", 0)], tail: [word("tem", 1)] },
  ]);
  assert.equal(draft.partial, "Hoje tem");
  assert.deepEqual(t.segments(), []);
  t.update([{ type: "commit", words: [word("Hoje", 0), word("tem.", 1)] }]);
  const update = t.update([
    {
      type: "replace",
      words: [
        word("Hoje", 0),
        word("vamos.", 1),
        { text: "\n\n" },
        word("Agora!", 3),
      ],
    },
  ]);
  assert.equal(update.committed, "Hoje vamos.\n\nAgora!");
  assert.deepEqual(t.segments(), [
    { text: "Hoje vamos.", start: 0, end: 1.25 },
    { text: "Agora!", start: 3, end: 3.25 },
  ]);
});

test("long Unicode transcripts preserve text and contiguous IDs within budget", () => {
  const text = "á😀".repeat(1500);
  const segments = normalize([{ text, timestamp: [0, null] }], 30);
  const groups = batches(segments);
  assert.ok(groups.length > 1);
  for (const group of groups)
    assert.ok(Buffer.byteLength(JSON.stringify(group)) <= 1800);
  assert.equal(
    groups
      .flat()
      .map((i) => i.text)
      .join(""),
    text,
  );
  assert.deepEqual(
    groups.flat().map((i) => i.id),
    segments.map((_, i) => i + 1),
  );
});
test("truncation splits batches and validates each citation", async () => {
  const batch = [{ id: 5 }, { id: 6 }];
  const complete = async (items) =>
    items.length > 1
      ? { truncated: true }
      : {
          content: JSON.stringify({
            notes: [
              {
                title: "title",
                idea: "body",
                segments: [items[0].id, items[0].id],
              },
            ],
          }),
        };
  assert.deepEqual(
    (await summarizeBatch(batch, complete)).map((n) => n.segments),
    [[5], [6]],
  );
  await assert.rejects(
    summarizeBatch(batch, () => complete([{ id: 7 }])),
    /citation/,
  );
  await assert.rejects(
    summarizeBatch(batch, () => ({ truncated: true })),
    /truncated/,
  );
});
test("review escapes generated markup and maps links to readable paragraphs", () => {
  const { summary, transcript } = documents({
    segments: [{ text: "<script>", start: 61 }],
    notes: [{ title: "<img>", idea: "A&B", segments: [1] }],
  });
  assert.match(summary.html, /&lt;img&gt;/);
  assert.match(summary.markdown, /00:01:01.*transcricao.md#segment-1/);
  assert.equal(transcript.html, "<p>&lt;script&gt;</p>");
  assert.deepEqual(transcript.segment_paragraphs, [0]);
});
test("capture encodes mono PCM at 16 kHz", async () => {
  const data = new DataView(
    await wav([new Int16Array([3, -123])]).arrayBuffer(),
  );
  assert.equal(data.getUint32(24, true), 16000);
  assert.equal(data.getUint32(40, true), 4);
  assert.equal(data.getInt16(46, true), -123);
});

test("reprocessing reads the samples written by the recorder", async () => {
  const audio = wav([new Int16Array([-32768, 0]), new Int16Array([16384])]);
  assert.deepEqual(await recordingSamples(audio), new Float32Array([-1, 0, 0.5]));
});
