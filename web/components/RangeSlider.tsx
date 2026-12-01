"use client";
import { useEffect, useState } from "react";

const fmt = new Intl.NumberFormat("de-DE");

/** Obergrenze des Reglers. Ganz rechts bedeutet "unbegrenzt". */
export const SLIDER_MIN = 1;
export const SLIDER_MAX = 10_000_000;
const STEPS = 1000; // Auflösung des Reglers

/*
 * Logarithmische Skala: Jeder Abschnitt 1–10, 10–100, 100–1.000 … ist gleich breit.
 * So lässt sich 1.500 genauso fein einstellen wie 1.500.000.
 */
const LOG_SPAN = Math.log10(SLIDER_MAX / SLIDER_MIN);
const toPos = (v: number) => Math.round((Math.log10(Math.max(v, SLIDER_MIN) / SLIDER_MIN) / LOG_SPAN) * STEPS);
function toValue(pos: number) {
  const raw = SLIDER_MIN * 10 ** ((pos / STEPS) * LOG_SPAN);
  // Auf "runde" Zahlen mit 2 gültigen Stellen bringen: 1.234 -> 1.200, 56.789 -> 57.000
  const mag = 10 ** Math.max(Math.floor(Math.log10(raw)) - 1, 0);
  return Math.max(SLIDER_MIN, Math.round(raw / mag) * mag);
}

const SCALE: [number | null, string][] = [
  [1, "1"],
  [100, "100"],
  [10_000, "10.000"],
  [1_000_000, "1 Mio."],
  [null, "∞"],
];

type Props = {
  label: string;
  /** [von, bis] – bis = null heißt "unbegrenzt" */
  value: [number, number | null];
  onChange: (v: [number, number | null]) => void;
};

/** Eingabefeld, das erst beim Verlassen/Enter übernimmt (sonst springt der Wert beim Tippen). */
function NumberBox({
  value,
  placeholder,
  label,
  onCommit,
}: {
  value: number | null;
  placeholder: string;
  label: string;
  onCommit: (v: number | null) => void;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => setText(value == null ? "" : String(value)), [value]);
  const commit = () => {
    const digits = text.replace(/\D/g, "");
    onCommit(digits === "" ? null : Number(digits));
  };
  return (
    <input
      inputMode="numeric"
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/**
 * Schieberegler mit zwei Griffen (von / bis) von 1 bis unbegrenzt,
 * dazu zwei Zahlenfelder für genaue Werte.
 */
export default function RangeSlider({ label, value, onChange }: Props) {
  const [lo, hi] = value;
  const loPos = toPos(lo);
  const hiPos = hi == null ? STEPS : toPos(hi);
  const pct = (p: number) => (p / STEPS) * 100;

  const setLo = (v: number | null) => {
    const n = Math.max(SLIDER_MIN, v ?? SLIDER_MIN);
    onChange([hi != null ? Math.min(n, hi) : n, hi]);
  };
  const setHi = (v: number | null) => {
    if (v == null) return onChange([lo, null]);
    onChange([lo, Math.max(v, lo)]);
  };

  return (
    <div className="range">
      <div className="range-head">
        <span>{label}</span>
        <strong>
          {fmt.format(lo)} – {hi == null ? "unbegrenzt" : fmt.format(hi)}
        </strong>
      </div>
      <div className="range-track">
        <div className="range-fill" style={{
            // Griffe sind 18px breit: ihr Mittelpunkt läuft von 9px bis Breite-9px
            left: `calc(9px + (100% - 18px) * ${pct(loPos) / 100})`,
            right: `calc(9px + (100% - 18px) * ${1 - pct(hiPos) / 100})`,
          }} />
        <input
          type="range"
          aria-label={`${label} von`}
          min={0}
          max={STEPS}
          value={loPos}
          onChange={(e) => {
            const p = Math.min(Number(e.target.value), hiPos - 1);
            setLo(toValue(Math.max(p, 0)));
          }}
          // Wenn beide Griffe ganz rechts stehen, muss der linke oben liegen
          style={{ zIndex: loPos > STEPS * 0.9 ? 5 : 3 }}
        />
        <input
          type="range"
          aria-label={`${label} bis`}
          min={0}
          max={STEPS}
          value={hiPos}
          onChange={(e) => {
            const p = Math.max(Number(e.target.value), loPos + 1);
            setHi(p >= STEPS ? null : toValue(p));
          }}
          style={{ zIndex: 4 }}
        />
      </div>
      <div className="range-scale muted">
        {SCALE.map(([v, text]) => (
          <span key={text} style={{ left: `${pct(v == null ? STEPS : toPos(v))}%` }}>
            {text}
          </span>
        ))}
      </div>
      <div className="range-inputs">
        <NumberBox label={`${label} von`} value={lo} placeholder="1" onCommit={setLo} />
        <span>bis</span>
        <NumberBox label={`${label} bis`} value={hi} placeholder="unbegrenzt" onCommit={setHi} />
      </div>
    </div>
  );
}
