import { LiveMidi, midiAudioTime } from './live-midi';
import type { Gate } from './scheduled-gates';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown>) {
  return Object.assign(document.createElement(tag), props);
}

/** Shared opt-in port controls. The page owns its transport and the sampler's note lookahead. */
export function createMidiOutputControl(
  ctx: AudioContext, layers: readonly string[], notes: () => readonly Readonly<Gate>[], playing: () => boolean,
) {
  const liveMidi = new LiveMidi(layers);
  const enableMidi = el('button', { id: 'enable-midi-output', textContent: 'Enable MIDI output' });
  const portPicker = el('select', { id: 'midi-output', ariaLabel: 'MIDI output port', hidden: true });
  const outputStatus = el('span', { id: 'midi-output-status', role: 'status' });
  let midiAccess: MIDIAccess | undefined;
  let midiPort: MIDIOutput | undefined;
  let midiPortRequest = 0;
  let midiWake: number | undefined;

  function suspend() {
    window.clearTimeout(midiWake);
    liveMidi.suspend();
  }

  function selectMidiPort(port: MIDIOutput | undefined, status: string) {
    window.clearTimeout(midiWake);
    liveMidi.select(undefined);
    midiPort = port;
    ++midiPortRequest;
    portPicker.value = port?.id ?? '';
    outputStatus.textContent = status;
  }

  function refreshMidiPorts() {
    const ports: MIDIOutput[] = [];
    midiAccess?.outputs.forEach((port) => { if (port.state === 'connected') ports.push(port); });
    portPicker.replaceChildren(el('option', { value: '', textContent: 'Choose MIDI output' }),
      ...ports.map((p) => el('option', { value: p.id, textContent: p.name || p.id })),
    );
    portPicker.disabled = ports.length === 0;
    if (midiPort && !ports.includes(midiPort)) selectMidiPort(undefined, 'MIDI output disconnected');
    else if (!midiPort) outputStatus.textContent = ports.length ? 'Select a port to send MIDI' : 'No MIDI outputs detected';
    portPicker.value = midiPort?.id ?? '';
  }

  function pumpLiveMidi() {
    window.clearTimeout(midiWake);
    if (midiPort?.connection !== 'open' || !playing() || ctx.state !== 'running') return;
    const now = midiAudioTime(ctx, performance.now());
    try {
      liveMidi.resume(now);
      const delay = liveMidi.pump(notes(), now);
      if (delay !== undefined) midiWake = window.setTimeout(pumpLiveMidi, Math.max(1, delay));
    } catch {
      selectMidiPort(undefined, 'MIDI output unavailable. Select a port to retry.');
    }
  }
  ctx.addEventListener('statechange', () => { if (ctx.state !== 'running') suspend(); });
  window.addEventListener('pagehide', () => selectMidiPort(undefined, ''));

  enableMidi.onclick = async () => {
    if (midiAccess) {
      midiAccess.removeEventListener('statechange', refreshMidiPorts);
      selectMidiPort(undefined, '');
      midiAccess = undefined;
      portPicker.hidden = true;
      enableMidi.textContent = 'Enable MIDI output';
    } else if (typeof navigator.requestMIDIAccess !== 'function') {
      outputStatus.textContent = 'Web MIDI output is not available in this browser';
    } else {
      enableMidi.disabled = true;
      try {
        midiAccess = await navigator.requestMIDIAccess({ sysex: false });
        midiAccess.addEventListener('statechange', refreshMidiPorts);
        portPicker.hidden = false;
        refreshMidiPorts();
        enableMidi.textContent = 'Disable MIDI output';
      } catch {
        outputStatus.textContent = 'MIDI access denied or unavailable';
      } finally {
        enableMidi.disabled = false;
      }
    }
  };
  portPicker.onchange = async () => {
    const port = portPicker.value ? midiAccess?.outputs.get(portPicker.value) : undefined;
    const name = port?.name || port?.id;
    selectMidiPort(port, port ? 'Opening ' + name : 'Select a port to send MIDI');
    if (!port) return;
    const request = midiPortRequest;
    try {
      // Implicit open would let Chromium enqueue messages even when send() has no deadline.
      await port.open();
      if (request !== midiPortRequest) return;
      if (port.state !== 'connected' || port.connection !== 'open') throw new Error('MIDI output unavailable');
      liveMidi.select(port);
      outputStatus.textContent = 'MIDI output: ' + name;
      pumpLiveMidi();
    } catch {
      if (request === midiPortRequest) selectMidiPort(undefined, 'MIDI output unavailable. Select a port to retry.');
    }
  };

  return { elements: [enableMidi, portPicker, outputStatus], suspend, tick: pumpLiveMidi };
}
