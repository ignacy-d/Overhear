// AudioWorklet: downmixes to mono and posts 4096-sample blocks to the main thread
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096;
    this.buf = new Float32Array(this.size);
    this.i = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const ch = input.length;
      const n = input[0].length;
      for (let k = 0; k < n; k++) {
        let v = 0;
        for (let c = 0; c < ch; c++) v += input[c][k];
        this.buf[this.i++] = v / ch;
        if (this.i === this.size) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.i = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture', CaptureProcessor);
