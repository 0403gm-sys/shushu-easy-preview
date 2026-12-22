export const beatSeconds = 60 / 96;

// [拍, MIDIノート, 音の長さ(拍), 強さ]
export const scenes = [
  { title: '水面', color: '#adcad4', ink: '#182e38', voice: 'sine',
    notes: [[0, 74, 1.3, .48], [.75, 81, 1.1, .3], [2.25, 79, 1.15, .32]] },
  { title: '都会の夜', color: '#536d87', ink: '#fff', voice: 'triangle',
    notes: [[0, 50, .6, .62], [.75, 57, .38, .44], [1.5, 60, .42, .36], [2.5, 57, .4, .39], [3.25, 62, .5, .38]] },
  { title: '石とコンクリート', color: '#c0b9ae', ink: '#332c27', voice: 'triangle',
    notes: [[0, 50, .46, .57], [1.25, 53, .43, .34], [2.75, 57, .62, .32]] },
  { title: '和室', color: '#e1d2b9', ink: '#3b3229', voice: 'sine',
    notes: [[0, 62, .9, .5], [1, 67, .53, .32], [1.75, 69, .5, .39], [3, 74, .8, .35]] },
  { title: '月明かり', color: '#304965', ink: '#fff', voice: 'sine',
    notes: [[0, 50, 2, .46], [1, 77, 1.6, .29], [2.5, 81, 1.3, .29]] },
  { title: 'バーカウンター', color: '#ad7957', ink: '#1f1611', voice: 'triangle',
    notes: [[0, 53, .9, .54], [.5, 69, .65, .32], [1.5, 72, .85, .31], [2.75, 67, .8, .38]] },
  { title: '家で過ごす時間', color: '#bac6ad', ink: '#273526', voice: 'sine',
    notes: [[0, 55, 1.1, .42], [.5, 62, 1.25, .36], [1.5, 65, .95, .34], [3, 69, 1, .33]] },
  { title: 'クラブ', color: '#6c527f', ink: '#fff', voice: 'triangle',
    notes: [[0, 38, .43, .84], [.5, 62, .26, .38], [1, 38, .42, .7], [1.75, 65, .25, .37], [2, 38, .42, .7], [3, 45, .44, .66], [3.5, 62, .22, .38]] },
  { title: 'アウトドア', color: '#a5b6a7', ink: '#1c3029', voice: 'sine',
    notes: [[0, 55, 1.4, .43], [1, 74, .8, .33], [2.25, 72, .94, .32], [3.1, 69, .8, .34]] },
  { title: 'グランピング', color: '#c18b63', ink: '#2c2119', voice: 'triangle',
    notes: [[0, 57, 1.1, .46], [.5, 60, .72, .34], [1, 64, .78, .38], [2, 57, .9, .36], [3, 67, .95, .32]] },
  { title: '野外音楽イベント', color: '#a8a4ce', ink: '#26233c', voice: 'triangle',
    notes: [[0, 48, .52, .68], [.5, 72, .35, .43], [1, 76, .42, .38], [1.75, 79, .52, .36], [2.5, 72, .38, .38], [3.25, 74, .65, .42]] },
  { title: 'スーパーの陳列棚', color: '#c5c8cc', ink: '#292f36', voice: 'sine',
    notes: [[0, 62, .34, .45], [.33, 69, .35, .36], [1.5, 65, .34, .39], [1.83, 72, .36, .38], [3, 62, .8, .36]] },
];

const stepDegrees = 48;
const revolutionSeconds = 60;
const stepRadians = stepDegrees * Math.PI / 180;
export const spinSpeed = -2 * Math.PI / revolutionSeconds;
export const sceneSeconds = revolutionSeconds * stepDegrees / 360;
const barsPerScene = Math.ceil(sceneSeconds / (beatSeconds * 4));

export function sceneAt(yaw) {
  const progress = -yaw / stepRadians;
  const sector = Math.floor(progress);
  const index = (sector % scenes.length + scenes.length) % scenes.length;
  return { index, sector, elapsed: (progress - sector) * sceneSeconds };
}

export function createSceneSound() {
  let context;
  let master;
  let current;
  let nextClick = 0;

  function stop() {
    if (!current) return;
    const now = context.currentTime;
    const gain = current.bus.gain;
    if (typeof gain.cancelAndHoldAtTime === 'function') {
      gain.cancelAndHoldAtTime(now);
      gain.linearRampToValueAtTime(0, now + .12);
    } else {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(0, now, .027);
    }
    for (const source of current.sources) source.stop(now + .13);
    current = undefined;
  }

  function play(scene, elapsed) {
    stop();
    if (!context || context.state !== 'running') return;
    const bus = context.createGain();
    const start = context.currentTime + .018;
    const sources = [];
    current = { bus, sources };
    bus.gain.setValueAtTime(0, context.currentTime);
    bus.gain.linearRampToValueAtTime(1, start + .055);
    bus.connect(master);

    const phrase = [[0, 50, 3.9, .20], ...scene.notes];
    const notes = Array.from({ length: barsPerScene },
      (_, bar) => phrase.map(([beat, ...note]) => [beat + bar * 4, ...note])).flat();
    for (const [beat, midi, duration, strength] of notes) {
      const offset = beat * beatSeconds;
      if (offset >= sceneSeconds) continue;
      const length = Math.min(duration * beatSeconds, sceneSeconds - offset);
      const remaining = offset + length - elapsed;
      if (remaining < .035) continue;
      const when = start + Math.max(0, offset - elapsed);
      const hold = Math.max(.032, remaining - Math.max(0, offset - elapsed));
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = strength === .20 ? 'sine' : scene.voice;
      oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
      envelope.gain.setValueAtTime(.0001, when);
      envelope.gain.exponentialRampToValueAtTime(strength * .17, when + .025);
      envelope.gain.exponentialRampToValueAtTime(.0001, when + hold + .06);
      oscillator.connect(envelope).connect(bus);
      oscillator.start(when);
      oscillator.stop(when + hold + .075);
      sources.push(oscillator);
    }
    if (!sources.length) { bus.disconnect(); return; }
    let pending = sources.length;
    for (const source of sources) {
      source.onended = () => {
        if (--pending === 0) bus.disconnect();
      };
    }
  }

  function click(count) {
    if (!context || context.state !== 'running') return;
    const first = Math.max(context.currentTime + .009, nextClick);
    for (let i = 0; i < count; i++) {
      const start = first + i * .032;
      const voice = context.createOscillator();
      const envelope = context.createGain();
      voice.type = 'triangle';
      voice.frequency.setValueAtTime(1250, start);
      voice.frequency.exponentialRampToValueAtTime(670, start + .018);
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.linearRampToValueAtTime(.22, start + .0015);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + .044);
      voice.connect(envelope).connect(master);
      voice.start(start);
      voice.stop(start + .05);
      voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
    }
    nextClick = first + count * .032;
  }

  async function enable() {
    if (!context) {
      context = new window.AudioContext();
      master = context.createGain();
      master.gain.value = 0;
      master.connect(context.destination);
    }
    await context.resume();
  }

  function setAudible(audible) {
    if (master) master.gain.setTargetAtTime(audible ? .42 : 0, context.currentTime, .012);
  }

  return { enable, play, stop, click, setAudible };
}
