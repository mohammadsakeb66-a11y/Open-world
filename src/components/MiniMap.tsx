"use client";

import { useEffect, useRef } from "react";

export interface MiniMapSnapshot {
  px: number;
  pz: number;
  camYaw: number;
  vehicles: Float32Array | null;
  aiCars: Float32Array | null;
  policeCars: Float32Array | null;
  missionX: number;
  missionZ: number;
}

interface MiniMapProps {
  dataRef: React.MutableRefObject<MiniMapSnapshot>;
}

const RADAR_RANGE = 135; // meters radius shown on the circular GTA radar

export default function MiniMap({ dataRef }: MiniMapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const s = dataRef.current;
      const size = canvas.width;
      const r = size * 0.5;
      const scale = (r - 6) / RADAR_RANGE;

      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(r, r, r - 2, 0, Math.PI * 2);
      ctx.clip();

      // Base city radar background
      ctx.fillStyle = "rgba(18, 23, 30, 0.90)";
      ctx.fillRect(0, 0, size, size);

      // Transform to heading-up local radar coordinates centered on player
      ctx.save();
      ctx.translate(r, r);
      ctx.rotate(s.camYaw);
      ctx.scale(scale, scale);
      ctx.translate(-s.px, -s.pz);

      // Grid roads spanning around player
      const minX = Math.floor((s.px - RADAR_RANGE * 1.6) / 100) * 100;
      const maxX = Math.ceil((s.px + RADAR_RANGE * 1.6) / 100) * 100;
      const minZ = Math.floor((s.pz - RADAR_RANGE * 1.6) / 100) * 100;
      const maxZ = Math.ceil((s.pz + RADAR_RANGE * 1.6) / 100) * 100;

      // Subtle green park tint for Ridge chunk (-1, 0)
      ctx.fillStyle = "rgba(56, 98, 52, 0.42)";
      ctx.fillRect(-193, 7, 186, 186);
      // Heritage North Campus lawn tint
      ctx.fillStyle = "rgba(62, 102, 58, 0.30)";
      ctx.fillRect(7, 7, 186, 186);

      // Draw arterial & cross roads
      ctx.fillStyle = "rgba(130, 140, 152, 0.52)";
      for (let gx = minX; gx <= maxX; gx += 100) {
        const isArterial = ((gx % 200) + 200) % 200 === 0;
        const w = isArterial ? 14 : 10;
        ctx.fillRect(gx - w * 0.5, minZ, w, maxZ - minZ);
      }
      for (let gz = minZ; gz <= maxZ; gz += 100) {
        const isArterial = ((gz % 200) + 200) % 200 === 0;
        const w = isArterial ? 14 : 10;
        ctx.fillRect(minX, gz - w * 0.5, maxX - minX, w);
      }

      // Highlight Yellow Line Delhi Metro corridor along cz === -1 (z = -100, +800k)
      ctx.fillStyle = "rgba(232, 178, 58, 0.72)";
      for (let gz = minZ; gz <= maxZ; gz += 100) {
        const cz = Math.floor(gz / 200);
        if ((((cz % 4) + 4) % 4) === 3 && ((gz % 200) + 200) % 200 === 100) {
          ctx.fillRect(minX, gz - 3.5, maxX - minX, 7);
        }
      }

      // AI traffic subtle blips
      if (s.aiCars) {
        ctx.fillStyle = "rgba(215, 222, 232, 0.6)";
        for (let i = 0; i < s.aiCars.length; i += 6) {
          ctx.fillRect(s.aiCars[i] - 2.2, s.aiCars[i + 2] - 2.2, 4.4, 4.4);
        }
      }

      // Drivable vehicles colored by Indian archetype
      if (s.vehicles) {
        for (let i = 0; i < s.vehicles.length; i += 11) {
          const kind = s.vehicles[i];
          const vx = s.vehicles[i + 1];
          const vz = s.vehicles[i + 3];
          ctx.beginPath();
          ctx.arc(vx, vz, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = kind === 0 ? "#f2c22e" : kind === 1 ? "#3da1ff" : "#ef4444";
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = "#111";
          ctx.stroke();
        }
      }

      // Delhi Police PCR patrol cars (flashing red/blue when siren active!)
      if (s.policeCars) {
        const flashRed = Math.floor(performance.now() / 180) % 2 === 0;
        for (let i = 0; i < s.policeCars.length; i += 6) {
          const cx = s.policeCars[i];
          const cz = s.policeCars[i + 2];
          const sirenOn = s.policeCars[i + 4] > 0.5;
          if (sirenOn) {
            ctx.beginPath();
            ctx.arc(cx, cz, 8.8, 0, Math.PI * 2);
            ctx.fillStyle = flashRed ? "rgba(255, 59, 48, 0.42)" : "rgba(59, 130, 246, 0.42)";
            ctx.fill();
          }
          ctx.beginPath();
          ctx.arc(cx, cz, sirenOn ? 5.6 : 4.2, 0, Math.PI * 2);
          ctx.fillStyle = sirenOn ? (flashRed ? "#ff3b30" : "#3b82f6") : "#2563eb";
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        }
      }

      ctx.restore();

      // Mission checkpoint marker (clamped cleanly to circular rim when distant!)
      const dx = s.missionX - s.px;
      const dz = s.missionZ - s.pz;
      const cos = Math.cos(s.camYaw);
      const sin = Math.sin(s.camYaw);
      const rx = (dx * cos - dz * sin) * scale;
      const rz = (dx * sin + dz * cos) * scale;
      const distPx = Math.hypot(rx, rz);
      const maxR = r - 12;
      const mx = distPx > maxR ? r + (rx / distPx) * maxR : r + rx;
      const mz = distPx > maxR ? r + (rz / distPx) * maxR : r + rz;
      const pulse = 5.5 + Math.sin(performance.now() * 0.008) * 1.8;

      ctx.beginPath();
      ctx.arc(mx, mz, pulse, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 198, 70, 0.35)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mx, mz, 4.4, 0, Math.PI * 2);
      ctx.fillStyle = "#ffcb47";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#1b1408";
      ctx.stroke();

      // Player heading arrow centered on radar
      ctx.save();
      ctx.translate(r, r);
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(6, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#111827";
      ctx.stroke();
      ctx.restore();

      // North badge on outer radar edge
      const nx = r + Math.sin(s.camYaw) * (r - 12);
      const ny = r - Math.cos(s.camYaw) * (r - 12);
      ctx.beginPath();
      ctx.arc(nx, ny, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = "#14181f";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#e59b49";
      ctx.stroke();
      ctx.fillStyle = "#f7f3ec";
      ctx.font = "700 10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("N", nx, ny + 0.5);

      ctx.restore();
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [dataRef]);

  return (
    <div className="minimap-shell" id="gta-minimap">
      <canvas ref={canvasRef} width={156} height={156} className="minimap-canvas" />
    </div>
  );
}
