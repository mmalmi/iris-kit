/** AudioWorkletProcessor: fixed 960-sample (20 ms @ 48 kHz) capture and playout queue with clean stop. */
export const callAudioWorklet = `
class IrisCallAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super(); this.capture = new Float32Array(960); this.captureIndex = 0;
    this.captured = []; this.capturePending = false; this.rendered = 0;
    this.playoutPending = false; this.playoutAt = undefined;
    this.queue = []; this.offset = 0; this.queued = 0; this.started = false; this.active = false; this.stopped = false;
    this.port.onmessage = event => {
      if (event.data.stop) {
        this.stopped = true; this.active = false; this.captured = []; this.queue = []; this.queued = 0; this.offset = 0;
        return;
      }
      if (event.data.active !== undefined && this.active !== event.data.active) {
        this.active = event.data.active; this.captureIndex = 0; this.captured = [];
      }
      if (event.data.captured) { this.capturePending = false; this.sendCapture(); }
      if (event.data.played) { this.playoutPending = false; this.requestPlayout(); }
      if (event.data.pcm && event.data.pcm.length > 0) {
        const pcm = event.data.pcm; this.queue.push(pcm); this.queued += pcm.length;
        while (this.queued > 9600 && this.queue.length > 1) { this.queued -= this.queue.shift().length - this.offset; this.offset = 0; }
      }
    };
  }
  sendCapture() {
    if (this.stopped || this.capturePending || !this.captured.length) return;
    const frame = this.captured.shift(); this.capturePending = true;
    this.port.postMessage(frame, [frame.pcm.buffer]);
  }
  requestPlayout() {
    if (this.stopped || this.playoutPending || this.playoutAt === undefined) return;
    this.playoutPending = true;
    this.port.postMessage({ playout: this.playoutAt }); this.playoutAt = undefined;
  }
  process(inputs, outputs) {
    if (this.stopped) return false;
    const input = inputs[0]?.[0];
    if (input && this.active) for (let i = 0; i < input.length; i++) {
      this.capture[this.captureIndex++] = input[i];
      if (this.captureIndex === 960) {
        this.captured.push({ pcm: this.capture.slice(), capturedAt: currentTime });
        if (this.captured.length > 4) this.captured.shift();
        this.captureIndex = 0; this.sendCapture();
      }
    }
    const output = outputs[0]?.[0];
    if (output) {
      output.fill(0);
      if (!this.started && this.queued >= 1920) this.started = true;
      if (this.started) {
        let written = 0;
        while (written < output.length && this.queue.length) {
          const head = this.queue[0], count = Math.min(output.length - written, head.length - this.offset);
          output.set(head.subarray(this.offset, this.offset + count), written);
          written += count; this.offset += count; this.queued -= count;
          if (this.offset === head.length) { this.queue.shift(); this.offset = 0; }
        }
        if (this.queued === 0) this.started = false;
      }
      this.rendered += output.length;
      if (this.rendered >= 960) {
        this.rendered -= 960;
        if (this.queued <= 2880) { this.playoutAt = currentTime; this.requestPlayout(); }
      }
    }
    return true;
  }
}
registerProcessor('iris-call-audio', IrisCallAudioProcessor);
`
