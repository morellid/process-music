# Process music

**Play it: https://morellid.github.io/process-music/**

Music that composes itself in the browser, by a process you can watch. Two tools share one runtime:

- **[Pulse](https://morellid.github.io/process-music/pulse/)**: minimalist pulse music, endless and slowly changing.
- **[Tintinnabuli](https://morellid.github.io/process-music/tintinnabuli/)**: pieces in Arvo Pärt's tintinnabuli technique, each with a form fixed before the first note.

## Pulse

Minimalist pulse music in the general aesthetic of Steve Reich's *Music for 18 Musicians* period: pulsing chord cycles, breath-length swells, patterns built up one note at a time, canons, slow modulation. Not a pastiche, and it never stops: it changes slowly enough to sit behind your work.

### How it works

- **One note at a time.** Every change, from the UI or from the form, adds or removes a single note per stage, so the music morphs instead of jumping.
- **Form driven by information.** A listener measures how much is new in every cycle (in bits, per aspect: rhythm, pitch, register, loudness, harmony, texture, timbre). With form on *auto*, a director adds the next thing only once the last has been absorbed, builds to a climax, releases, then changes whichever aspect the ear has got most used to.
- **Orchestration is part of the form.** Each layer plays on piano, marimba or vibraphone; the same structure in a new colour counts as news.
- **You steer.** Set the ceiling and valley of the arcs, the novelty budget in bits per change, the pace, the keys it may modulate to, which aspects may change, and slow modulation of the form's own parameters. Or draw the pattern on the grid: click order is build order. "New scenario" generates a new pattern, chords and key, and the music morphs into it.
- **Two views.** *Desk* for the controls, *Voices* for every layer live as a scrolling piano roll.

### Record a MIDI take

Start Pulse, then click **Record MIDI** as it plays. **Stop & download MIDI** writes a single `pulse.mid`, with named tracks for the musical layers that played and the live tempo changes. Stopping Pulse finalizes the take without downloading it; click **Download MIDI** to save it. A pause adds no silent wall-clock gap.

The export contains the performed notes (including pitch folding and the sampler's timing and velocity variation), not audio, samples, effects, or the instruments themselves. Notes beginning before Record are omitted; notes still held at the end of the take are trimmed there. Import the file into a DAW and assign your own sounds.

### Play live into a MIDI instrument or Ableton Live

In a browser with Web MIDI support, click **Enable MIDI output**, grant access and pick a port. Pulse sends note on/off as it plays, including its performed pitch, velocity and timing. It sends no samples, sounds, SysEx or MIDI clock. Pulse keeps playing its own audio; turn down its volume if you only want to hear your external instrument.

| Pulse layer | MIDI channel |
| --- | ---: |
| Pulse | 1 |
| Bass | 2 |
| Breath | 3 |
| Pattern | 4 |
| Canon | 5 |
| Doubling | 6 |

On macOS, use a dedicated [IAC bus](https://help.ableton.com/hc/en-us/articles/209774225-Setting-up-a-virtual-MIDI-bus) for Pulse. In [Live's MIDI settings](https://help.ableton.com/hc/en-us/articles/209774205-Live-s-MIDI-Settings), turn on **Track** for that input. Set each instrument track's **MIDI From** to the bus and its own channel, then use **In** monitoring (or **Auto** with the track armed). Keep IAC output off in Live to avoid feedback.

Use a secure page (HTTPS or localhost); timing depends on the browser and can be less precise in a throttled background tab. Pause, Stop and changing ports cancel future messages and release the notes Pulse has sent. Resume sends new attacks rather than replaying notes held when paused. After an unplug, pick the port again; a physically disconnected device cannot receive a final Note Off. If Web MIDI isn't available, recording and downloading a MIDI take still works.

## Tintinnabuli

Each piece is a mechanism: a melodic **M voice** moves stepwise around a central pitch (the tonic), and a **T voice** answers every M note with a note of the tonic triad, never the unison. The rules follow Paul Hillier's description of Pärt's technique.

- **M modes.** Up from the centre, down to it from above, down from it, up to it from below; one mode per piece or several in turn, phrase by phrase.
- **Phrase process.** Phrases grow (1, 2 ... n notes), shrink, rise and fall (an arch), or stay fixed. Every phrase ends on a longer note and a breath.
- **T voice.** The 1st or 2nd triad note above, below, or alternating.
- **Mensuration canon.** The same line at once in two or three voices at proportional speeds (1:2, 1:3, 1:4, 1:2:4), each slower voice an octave lower, as in *Cantus*. Faster voices repeat the line, so all voices finish together on a tonic chord.
- **Sound.** Pärt's writing in C418's sound world: most pieces play on [Resonant Synth](https://github.com/morellid/resonant-synth), an original struck instrument synthesised in the page. Its patches come in two families, singing ones for the M voices (*voice*, *piano*, *felt*) and struck ones for the T voices (*chime*, *glass*, *harp*), all nearly harmonic so the triad stays clear; in a canon each voice gets its own patch, so the voices can be told apart. **Instrument controls** (under Sounds in the studio, closed by default) open every Resonant parameter of each instrument; changes are heard at once and kept in the browser. The sustain pedal is held through each piece, so its sympathetic strings keep the triad ringing under the moving line, and lifted when the last chord ends. The sampled piano, vibraphone and marimba remain as other colours (**Melody sound**, **Bell sound**, **Pedal** in Next piece).
- **Choose by picture.** The next piece is chosen on cards that draw what each option does: ten shapes of the melody (with 26 more on request), where the bell answers, the canon, the sounds. Its whole score is redrawn at every choice.
- **Fixed form.** Every load composes a random piece of about one to four minutes, shown whole with a playhead. Nothing changes it while it plays: the controls shape the *next* piece, which follows after a short silence (or at once, with "Next piece now").

### Download the score or play it into a MIDI instrument

**Download score MIDI** saves the entire piece drawn on the canvas, including while stopped. It preserves the score's tempo, phrases, staggered canon entries and closing chord. Editing **Next piece** does not change the export until the new score appears. The file is not a recording: it has the composed pitches, timings and velocities, not sampler variation, sounds or the silence between pieces.

For external instruments, use **Enable MIDI output** and select a port as in Pulse. Live output uses the played notes and stable channels **M1/T1 = 1/2**, **M2/T2 = 3/4**, and **M3/T3 = 5/6**, the same channels as the named tracks in the file. **Pause**, **Stop** and **Next piece now** release the notes Tintinnabuli has sent and cancel pending sends.

## Reverb

Each page has one reverb that all its instruments share, with two sliders: **reverb** (how much, down to off) and **reverb length** (1 to 12 seconds). They sit beside the volume. Changes are heard at once and kept in the browser. In Tintinnabuli it adds to the reverb each Resonant Synth instrument already has, which stays under **Instrument controls** and fades out with the slider's lower half, so off is dry.

## Under the hood

Runs entirely in the browser: TypeScript, Vite, Web Audio, [smplr](https://github.com/danigb/smplr) for the sampled instruments and [Resonant Synth](https://github.com/morellid/resonant-synth) (its C++ core as about 40 KB of WebAssembly in an AudioWorklet, vendored in `src/vendor/resonant-synth/`) for the synthesised ones. Playback is scheduled ahead on a Worker clock, so it keeps playing in a background tab.

## Run

```bash
npm install
npm run dev     # http://localhost:7802 (landing), /pulse/, /tintinnabuli/
npm test
npm run build   # static site in dist/
```

## Code

- `index.html`, `pulse/index.html`, `tintinnabuli/index.html`: the three pages.
- `src/runtime/`: player (Worker clock, lookahead scheduling, decisions log), instrument output, diatonic theory, the information listener.
- `src/tools/pulse/`: model, stepper engine, compositional devices, form director, scenario generator.
- `src/tools/pulse/ui/desk/`: the page.
- `src/tools/pulse/control.ts`: the control surface for anything outside the page that wants to steer the music (the same command path as the UI).
- `src/tools/tintinnabuli/`: model, composer (the whole piece from a spec), stepper, `ui/` the page.
- `src/vendor/resonant-synth/`: the Web build of Resonant Synth, copied from its repository (see its README there); `src/runtime/resonant-output.ts` plays it like a sample library.

Design decisions and their reasons: [DECISIONS.md](DECISIONS.md).

## Credits

Samples are loaded at runtime from the [smpldsnds](https://github.com/smpldsnds) mirrors used by smplr; none are in this repo.

- Piano: [Splendid Grand Piano](https://github.com/sfzinstruments/SplendidGrandPiano), Steinway samples released into the public domain by Akai.
- Marimba and vibraphone: [Versilian Community Sample Library](https://github.com/sgossner/VCSL), CC0.
- Resonant voice, piano, felt, chime, glass and harp: [Resonant Synth](https://github.com/morellid/resonant-synth), synthesised, no samples; its core and Web build are MIT.

## License

Code: MIT.
