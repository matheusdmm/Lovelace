class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(2048);
    this.index = 0;
    this.port.onmessage = () => {
      this.port.postMessage(this.buffer.slice(0, this.index));
      this.port.postMessage(null);
      this.done = true;
    };
  }
  process(inputs) {
    if (this.done) return false;
    const channel = inputs[0][0];
    if (channel)
      for (const value of channel) {
        this.buffer[this.index++] = Math.max(
          -32768,
          Math.min(32767, value * 32768),
        );
        if (this.index === this.buffer.length) {
          this.port.postMessage(this.buffer);
          this.index = 0;
        }
      }
    return true;
  }
}
registerProcessor("capture", Capture);
