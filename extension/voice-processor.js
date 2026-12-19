"use strict";
class VOXELVoiceProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "gateThreshold", defaultValue: -56, minValue: -70, maxValue: -30, automationRate: "k-rate" },
      { name: "gateAmount", defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "deEssAmount", defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "deEssFrequency", defaultValue: 6200, minValue: 3500, maxValue: 9000, automationRate: "k-rate" }
    ];
  }
  constructor() {
    super();
    this.states = [];
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const thresholdDb = parameters.gateThreshold[0];
    const gateAmount = parameters.gateAmount[0];
    const deEssAmount = parameters.deEssAmount[0];
    const frequency = parameters.deEssFrequency[0];
    const lowPassAlpha = 1 - Math.exp((-2 * Math.PI * frequency) / sampleRate);
    const gateAttack = 1 - Math.exp(-1 / (sampleRate * 0.018));
    const gateRelease = 1 - Math.exp(-1 / (sampleRate * 0.045));
    const detectorAttack = 1 - Math.exp(-1 / (sampleRate * 0.006));
    const detectorRelease = 1 - Math.exp(-1 / (sampleRate * 0.085));
    const essAttack = 1 - Math.exp(-1 / (sampleRate * 0.003));
    const essRelease = 1 - Math.exp(-1 / (sampleRate * 0.035));
    for (let channel = 0; channel < output.length; channel += 1) {
      const source = input && input.length ? input[Math.min(channel, input.length - 1)] : null;
      const destination = output[channel];
      let state = this.states[channel];
      if (!state) {
        state = { envelope: 0, gateGain: 1, low: 0, essEnvelope: 0, essGain: 1 };
        this.states[channel] = state;
      }
      for (let i = 0; i < destination.length; i += 1) {
        const sample = source ? source[i] : 0;
        const absolute = Math.abs(sample);
        const detectorCoefficient = absolute > state.envelope ? detectorAttack : detectorRelease;
        state.envelope += (absolute - state.envelope) * detectorCoefficient;
        const levelDb = 20 * Math.log10(state.envelope + 1e-8);
        const belowThreshold = Math.max(0, thresholdDb - levelDb);
        const attenuationDb = -Math.min(32, belowThreshold * (0.55 + gateAmount * 0.45));
        const gateTarget = Math.pow(10, attenuationDb / 20);
        const gateCoefficient = gateTarget < state.gateGain ? gateAttack : gateRelease;
        state.gateGain += (gateTarget - state.gateGain) * gateCoefficient;
        state.low += lowPassAlpha * (sample - state.low);
        const highBand = sample - state.low;
        const highAbsolute = Math.abs(highBand);
        const essCoefficient = highAbsolute > state.essEnvelope ? essAttack : essRelease;
        state.essEnvelope += (highAbsolute - state.essEnvelope) * essCoefficient;
        const essDb = 20 * Math.log10(state.essEnvelope + 1e-8);
        const essExcess = Math.max(0, essDb + 29);
        const essTarget = 1 - Math.min(0.72, (essExcess / 24) * deEssAmount * 0.72);
        const essSmoothing = essTarget < state.essGain ? essAttack : essRelease;
        state.essGain += (essTarget - state.essGain) * essSmoothing;
        destination[i] = (state.low + highBand * state.essGain) * state.gateGain;
      }
    }
    return true;
  }
}
registerProcessor("voxel-voice-processor", VOXELVoiceProcessor);
