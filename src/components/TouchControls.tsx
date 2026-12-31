"use client";

import { useRef, useState } from "react";

export interface TouchInputState {
  steerX: number;
  throttleY: number;
  sprintOrDrift: boolean;
  jump: boolean;
}

interface TouchControlsProps {
  inputRef: React.MutableRefObject<TouchInputState>;
  inVehicle: boolean;
  canEnter: boolean;
  onToggleVehicle: () => void;
}

export default function TouchControls({
  inputRef,
  inVehicle,
  canEnter,
  onToggleVehicle,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const [knob, setKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const updateStick = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxR = rect.width * 0.36;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setKnob({ x: dx, y: dy });
    inputRef.current.steerX = dx / maxR;
    if (!inVehicle) {
      inputRef.current.throttleY = -dy / maxR;
    }
  };

  const resetStick = () => {
    activePointerId.current = null;
    setKnob({ x: 0, y: 0 });
    inputRef.current.steerX = 0;
    if (!inVehicle) {
      inputRef.current.throttleY = 0;
    }
  };

  return (
    <div className="touch-layer" aria-label="On-screen mobile game controls">
      {/* Left Virtual Thumbstick */}
      <div
        ref={padRef}
        className="touch-stick"
        onPointerDown={(e) => {
          activePointerId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (activePointerId.current === e.pointerId) {
            updateStick(e.clientX, e.clientY);
          }
        }}
        onPointerUp={resetStick}
        onPointerCancel={resetStick}
      >
        <div
          className="touch-knob"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>

      {/* Right Action Buttons */}
      <div className="touch-buttons">
        {(canEnter || inVehicle) && (
          <button
            type="button"
            id="touch-btn-vehicle"
            className="touch-btn touch-btn-enter"
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleVehicle();
            }}
          >
            {inVehicle ? "EXIT" : "ENTER"}
          </button>
        )}

        <button
          type="button"
          id="touch-btn-sprint"
          className="touch-btn"
          onPointerDown={(e) => {
            e.stopPropagation();
            inputRef.current.sprintOrDrift = true;
          }}
          onPointerUp={() => (inputRef.current.sprintOrDrift = false)}
          onPointerCancel={() => (inputRef.current.sprintOrDrift = false)}
          onPointerLeave={() => (inputRef.current.sprintOrDrift = false)}
        >
          {inVehicle ? "DRIFT" : "RUN"}
        </button>

        {!inVehicle ? (
          <button
            type="button"
            id="touch-btn-jump"
            className="touch-btn"
            onPointerDown={(e) => {
              e.stopPropagation();
              inputRef.current.jump = true;
            }}
            onPointerUp={() => (inputRef.current.jump = false)}
            onPointerCancel={() => (inputRef.current.jump = false)}
          >
            JUMP
          </button>
        ) : (
          <div className="touch-pedals">
            <button
              type="button"
              id="touch-btn-brake"
              className="touch-btn touch-btn-brake"
              onPointerDown={(e) => {
                e.stopPropagation();
                inputRef.current.throttleY = -1;
              }}
              onPointerUp={() => (inputRef.current.throttleY = 0)}
              onPointerCancel={() => (inputRef.current.throttleY = 0)}
              onPointerLeave={() => (inputRef.current.throttleY = 0)}
            >
              REV
            </button>
            <button
              type="button"
              id="touch-btn-gas"
              className="touch-btn touch-btn-gas"
              onPointerDown={(e) => {
                e.stopPropagation();
                inputRef.current.throttleY = 1;
              }}
              onPointerUp={() => (inputRef.current.throttleY = 0)}
              onPointerCancel={() => (inputRef.current.throttleY = 0)}
              onPointerLeave={() => (inputRef.current.throttleY = 0)}
            >
              GAS
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
