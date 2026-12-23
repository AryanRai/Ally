import { useEffect, useRef } from 'react';
import { isTutorActive, onTutorActivity } from '../../lib/tutorActivity';
import { hexToUnitRgb, type GlowPalette } from './palette';
import { createQuadProgram, easeOutCubic, prefersReducedMotion } from './webgl';
import { cancelCalmFrame, requestCalmFrame } from '@/lib/calmFrames';


/** Mary's aurora input glow (Orbit aurora-conf.ts; WebGL2 port of Reacticx Aurora). */
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 iResolution;
uniform float iTime;
uniform float uIntensity;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform vec3 uSkyTop;
uniform vec3 uSkyBottom;
uniform float uSpeed;
uniform vec2 uWaveDirection;
out vec4 fragColor;

float hash(float n) { return fract(sin(n) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i.x + hash(i.y)), hash(i.x + 1.0 + hash(i.y)), u.x),
    mix(hash(i.x + hash(i.y + 1.0)), hash(i.x + 1.0 + hash(i.y + 1.0)), u.x),
    u.y
  );
}

vec3 auroraLayer(vec2 uv, float layerSpeed, float layerWeight, vec3 color) {
  float t = iTime * layerSpeed * uSpeed;
  vec2 p = uv * 1.6 + t * uWaveDirection;
  float n = noise(p + noise(color.xy * 0.5 + p * 0.7 + t * 0.3));
  float aurora = smoothstep(-0.15, 0.55, n - uv.y * 0.45);
  return color * aurora * layerWeight * 1.6;
}

void main() {
  vec2 fragCoord = gl_FragCoord.xy;
  vec2 uv = vec2(fragCoord.x, iResolution.y - fragCoord.y) / iResolution;
  uv.x *= iResolution.x / max(iResolution.y, 1.0);

  vec3 color = vec3(0.0);
  color += auroraLayer(uv, 0.04, 0.35, uColor1);
  color += auroraLayer(uv, 0.05, 0.35, uColor2);
  color += auroraLayer(uv, 0.06, 0.25, uColor3);
  color += auroraLayer(uv, 0.07, 0.25, uColor1 * 0.5 + uColor3 * 0.2);

  color += uSkyTop * (1.0 - smoothstep(0.4, 1.0, uv.y));
  color += uSkyBottom * (1.0 - smoothstep(0.5, 0.9, uv.y));

  float alpha = clamp(uIntensity, 0.0, 1.0);
  fragColor = vec4(color * alpha, alpha);
}
`;

const FADE_IN_MS = 500;
const FADE_OUT_MS = 520;
const SETTINGS = { speed: 0.22, intensity: 0.85, wave: [6, -6] as const };

/** The aurora's dark sky, tinted from the selected palette (not a fixed navy) so the whole glow reads as that style. */
export function auroraSky(colors: readonly string[]): { top: [number, number, number]; bottom: [number, number, number] } {
  const [a, b] = [hexToUnitRgb(colors[0] ?? '#000000'), hexToUnitRgb(colors[1] ?? colors[0] ?? '#000000')];
  const shade = (c: [number, number, number], k: number) => c.map(v => v * k) as [number, number, number];
  return { top: shade(a, 0.03), bottom: shade(b, 0.16) };
}

interface AuroraGlowProps {
  active: boolean;
  colors: GlowPalette;
  className?: string;
}

/** Aurora that rises behind the composer while the agent is responding. */
export default function AuroraGlow({ active, colors, className }: AuroraGlowProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fade = useRef({ from: 0, to: active ? 1 : 0, start: 0, value: 0 });
  // Restarts the draw loop below when the glow becomes active again.
  const wake = useRef<(() => void) | null>(null);

  useEffect(() => {
    fade.current = { from: fade.current.value, to: active ? 1 : 0, start: performance.now(), value: fade.current.value };
    wake.current?.();
  }, [active]);

  const key = colors.join(',');

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const quad = createQuadProgram(canvas, FRAGMENT);
    if (!quad) return;
    const { gl, uniform } = quad;
    const [c1, c2, c3] = key.split(',').map(hexToUnitRgb);
    gl.uniform3f(uniform('uColor1'), ...c1);
    gl.uniform3f(uniform('uColor2'), ...c2);
    gl.uniform3f(uniform('uColor3'), ...c3);
    const sky = auroraSky(key.split(','));
    gl.uniform3f(uniform('uSkyTop'), ...sky.top);
    gl.uniform3f(uniform('uSkyBottom'), ...sky.bottom);
    gl.uniform1f(uniform('uSpeed'), SETTINGS.speed);
    gl.uniform2f(uniform('uWaveDirection'), SETTINGS.wave[0], SETTINGS.wave[1]);

    const reduced = prefersReducedMotion();
    let time = 0;
    let last = 0;
    let frame = 0;
    let running = false;
    // The aurora is pinned to the composer, so the rect only changes when the
    // window does — measure once and on resize instead of every frame.
    let rect = root.getBoundingClientRect();
    const onResize = () => {
      rect = root.getBoundingClientRect();
    };
    window.addEventListener('resize', onResize);

    // Hidden windows and fullscreen tutor boards both pause the loop; the
    // listeners below resume it when neither is covering us anymore.
    const paused = () => document.hidden || isTutorActive();
    const resume = () => {
      if (!running && !paused()) {
        running = true;
        frame = requestCalmFrame(draw);
      }
    };

    const draw = (now: number) => {
      running = false;
      if (paused()) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      const f = fade.current;
      const t = Math.min(1, (now - f.start) / (f.to ? FADE_IN_MS : FADE_OUT_MS));
      f.value = f.from + (f.to - f.from) * easeOutCubic(t);

      const { width, height } = rect;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.max(2, Math.round(width * dpr));
      const ph = Math.max(2, Math.round(height * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (f.value > 0.01) {
        if (!reduced) time += dt;
        gl.uniform2f(uniform('iResolution'), pw, ph);
        gl.uniform1f(uniform('iTime'), time);
        gl.uniform1f(uniform('uIntensity'), f.value * SETTINGS.intensity);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (!f.to) {
        // Fully faded out: stop the loop until the next active transition.
        return;
      }
      running = true;
      frame = requestCalmFrame(draw);
    };
    // The [active] effect calls this when the glow turns back on.
    wake.current = resume;
    const onVisibility = () => resume();
    document.addEventListener('visibilitychange', onVisibility);
    const offTutor = onTutorActivity(() => resume());
    running = true;
    frame = requestCalmFrame(draw);

    return () => {
      wake.current = null;
      cancelCalmFrame(frame);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      offTutor();
      quad.dispose();
    };
  }, [key]);

  return (
    <div ref={rootRef} aria-hidden className={className} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  );
}
