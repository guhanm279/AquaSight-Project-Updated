import React, { useEffect, useRef } from 'react';

const LOOP_SECONDS = 24;

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

// Every time term is a whole multiple of t (0..2PI), so the loop has no seam.
const FRAG = `
precision highp float;
uniform vec2 res;
uniform float t;

vec2 hash(vec2 p){
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

// Distance between the two nearest drifting points: thin along cell borders.
float web(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float a = 8.0, b = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 h = hash(i + g);
      vec2 o = g + 0.5 + 0.38 * sin(t + 6.2831 * h) - f;
      float d = dot(o, o);
      if (d < a) { b = a; a = d; } else if (d < b) { b = d; }
    }
  }
  return sqrt(b) - sqrt(a);
}

void main(){
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = gl_FragCoord.xy / min(res.x, res.y) * 4.0;
  p += 0.22 * vec2(sin(p.y * 1.3 + t), cos(p.x * 1.1 - t));
  p += 0.10 * vec2(sin(p.y * 2.7 - 2.0 * t), cos(p.x * 2.3 + 2.0 * t));

  float near = pow(1.0 - smoothstep(0.0, 0.34, web(p)), 2.2);
  float far = pow(1.0 - smoothstep(0.0, 0.42, web(p * 1.7 + 5.3)), 2.0);

  vec3 deep = vec3(0.027, 0.094, 0.153);    // #071827
  vec3 shallow = vec3(0.043, 0.212, 0.220); // #0B3538
  vec3 teal = vec3(0.078, 0.722, 0.651);    // #14B8A6
  vec3 cyan = vec3(0.133, 0.827, 0.933);    // #22D3EE

  vec3 col = mix(deep, shallow, smoothstep(0.0, 1.0, uv.y));
  col += teal * far * 0.16;
  col += mix(teal, cyan, uv.y) * near * (0.22 + 0.30 * uv.y);
  col += vec3(0.635, 0.933, 1.0) * pow(near, 4.0) * 0.22; // #A2EEFF glints
  gl_FragColor = vec4(col, 1.0);
}`;

export function OceanBackdrop({ enabled }: { enabled: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext('webgl', { antialias: false, powerPreference: 'low-power' });
    if (!canvas || !gl) return; // the CSS background on the canvas stays visible

    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('Water shader failed', gl.getProgramInfoLog(program));
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const resLoc = gl.getUniformLocation(program, 'res');
    const tLoc = gl.getUniformLocation(program, 't');

    const still = !enabled || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let last = 0;

    const draw = (ms: number) => {
      gl.uniform1f(tLoc, (((ms / 1000) % LOOP_SECONDS) / LOOP_SECONDS) * Math.PI * 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const resize = () => {
      // Rendered below screen resolution to spare the GPU; caustics are soft anyway.
      canvas.width = Math.round(window.innerWidth * 0.6);
      canvas.height = Math.round(window.innerHeight * 0.6);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(resLoc, canvas.width, canvas.height);
      draw(still ? 0 : performance.now());
    };
    const tick = (ms: number) => {
      frame = requestAnimationFrame(tick);
      if (ms - last < 32) return; // about 30 fps
      last = ms;
      draw(ms);
    };

    resize();
    window.addEventListener('resize', resize);
    if (!still) frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [enabled]);

  return (
    <>
      <canvas ref={ref} className="aq-water" aria-hidden="true" />
      {enabled ? <div className="aq-rain" aria-hidden="true" /> : null}
    </>
  );
}
