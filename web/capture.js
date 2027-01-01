export function wav(parts) {
  const size = parts.reduce((n, part) => n + part.byteLength, 0);
  if (!size) throw Error("No audio captured");
  const header = new DataView(new ArrayBuffer(44));
  function tag(i, text) {
    for (const c of text) header.setUint8(i++, c.charCodeAt(0));
  }
  tag(0, "RIFF");
  tag(8, "WAVEfmt ");
  tag(36, "data");
  for (const [offset, value] of [
    [4, size + 36],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, size],
  ])
    header.setUint32(offset, value, true);
  for (const [offset, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    header.setUint16(offset, value, true);
  return new Blob([header, ...parts], { type: "audio/wav" });
}
export async function capture(id, level, onChunk) {
  const context = new AudioContext({ sampleRate: 16000 });
  let stream;
  const close = () => {
    stream?.getTracks().forEach((t) => t.stop());
    void context.close();
  };
  try {
    await context.resume();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: id ? { exact: id } : undefined, channelCount: 1 },
    });
    await context.audioWorklet.addModule("./pcm.js");
    const node = new AudioWorkletNode(context, "capture", {
      channelCount: 1,
      channelCountMode: "explicit",
    });
    const parts = [];
    const finished = new Promise((resolve) => {
      node.port.onmessage = ({ data }) => {
        if (!data) return resolve();
        parts.push(data);
        if (data.length) onChunk?.(data);
        let peak = 0;
        for (const sample of data) peak = Math.max(peak, Math.abs(sample));
        level(peak / 32768);
      };
    });
    context
      .createMediaStreamSource(stream)
      .connect(node)
      .connect(context.destination);
    return async () => {
      try {
        node.port.postMessage("flush");
        await Promise.race([
          finished,
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("Microphone timed out")), 3000),
          ),
        ]);
        return wav(parts);
      } finally {
        close();
      }
    };
  } catch (e) {
    close();
    throw e;
  }
}
