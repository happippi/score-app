"use client";

import { useRef, useState } from "react";

export type ScoreNote = { pitch: string; durationBeats: number; isRest: boolean };
export type ScoreResult = { tempoBpm: number; notes: ScoreNote[] };

export default function ScorePlayer({ score }: { score: ScoreResult }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const stopRef = useRef(false);

  async function handlePlay() {
    if (isPlaying) return;
    setIsPlaying(true);
    stopRef.current = false;

    try {
      const Tone = await import("tone");
      await Tone.start();

      const sampler = new Tone.Sampler({
        urls: {
          C4: "C4.mp3",
          "D#4": "Ds4.mp3",
          "F#4": "Fs4.mp3",
          A4: "A4.mp3",
        },
        baseUrl: "https://tonejs.github.io/audio/salamander/",
      }).toDestination();

      await Tone.loaded();

      const secondsPerBeat = 60 / score.tempoBpm;
      const now = Tone.now();
      let cursor = now;

      for (const note of score.notes) {
        const duration = note.durationBeats * secondsPerBeat;
        if (!note.isRest) {
          sampler.triggerAttackRelease(note.pitch, duration * 0.95, cursor);
        }
        cursor += duration;
      }

      const totalMs = (cursor - now) * 1000;
      await new Promise((resolve) => setTimeout(resolve, totalMs));
      sampler.dispose();
    } finally {
      setIsPlaying(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <button
        onClick={handlePlay}
        disabled={isPlaying || score.notes.length === 0}
        className="rounded-full bg-black text-white px-6 py-3 font-medium disabled:opacity-40"
      >
        {isPlaying ? "再生中..." : "▶ 再生する"}
      </button>
      <p className="text-sm text-zinc-500">
        テンポ: {score.tempoBpm} BPM ／ 音符数: {score.notes.length}
      </p>
    </div>
  );
}
