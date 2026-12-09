const contour =
  'M106 150C118 119 179 117 215 83C245 55 271 57 308 74C352 95 418 69 459 93C505 120 488 148 457 166C417 188 400 183 358 201C305 224 277 224 235 199C191 173 139 193 111 171C104 165 102 157 106 150Z';
const layers = Array.from({ length: 19 }, (_, i) => 18 - i);

// Project a sampled surface into the same oblique view as the annotation artwork.
function surfacePoint(u: number, v: number) {
  const crest =
    96 * Math.exp(-((u + 0.38) ** 2 / 0.3 + (v + 0.12) ** 2 / 0.62));
  const trough =
    62 * Math.exp(-((u - 0.47) ** 2 / 0.35 + (v - 0.25) ** 2 / 0.45));
  const x = 300 + 145 * u + 87 * v;
  const y = 182 - 41 * u + 56 * v - crest + trough;
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}
const ticks = Array.from({ length: 29 }, (_, i) => i / 14 - 1);
const rows = ticks.map((v) => ticks.map((u) => surfacePoint(u, v)).join(' '));
const columns = ticks.map((u) =>
  ticks.map((v) => surfacePoint(u, v)).join(' '),
);
const surfaceEdge = [
  rows[0],
  columns[28],
  rows[28].split(' ').reverse().join(' '),
  columns[0].split(' ').reverse().join(' '),
].join(' ');

export function TrainingArtwork() {
  return (
    <svg viewBox="0 0 600 350" fill="none" aria-hidden="true">
      <defs>
        <linearGradient
          id="model-grid"
          x1="87"
          y1="245"
          x2="457"
          y2="92"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#4278aa" />
          <stop offset=".38" stopColor="#8fd4ff" />
          <stop offset=".65" stopColor="#c4ddff" />
          <stop offset="1" stopColor="#6198e2" />
        </linearGradient>
        <linearGradient id="model-sheet" x1="0" y1="0" x2=".7" y2="1">
          <stop stopColor="#86caff" stopOpacity=".2" />
          <stop offset="1" stopColor="#4172d1" stopOpacity=".06" />
        </linearGradient>
      </defs>
      <polygon
        points={surfaceEdge}
        fill="url(#model-sheet)"
        stroke="#77b6ee"
        strokeOpacity=".7"
        strokeWidth="1.3"
      />
      <g stroke="url(#model-grid)" strokeWidth=".92" strokeOpacity=".83">
        {rows.map((line) => (
          <polyline key={line} points={line} />
        ))}
      </g>
      <g stroke="url(#model-grid)" strokeWidth=".7" strokeOpacity=".48">
        {columns.map((line) => (
          <polyline key={line} points={line} />
        ))}
      </g>
      <polyline points={rows[14]} stroke="#c2e9ff" strokeWidth="1.8" />
      <g fill="#e0f5ff" stroke="#4c89bc" strokeWidth="1.2">
        {[-1, -0.43, 0.43, 1].map((u) => {
          const [x, y] = surfacePoint(u, 0).split(',');
          return <circle key={u} cx={x} cy={y} r="3.1" />;
        })}
      </g>
    </svg>
  );
}

export function SecurityArtwork() {
  return (
    <svg viewBox="0 0 600 350" fill="none" aria-hidden="true">
      <defs>
        <path
          id="security-envelope"
          d="M308 41C337 67 384 75 413 74L410 146C407 208 361 251 309 277C254 254 209 210 205 151L201 83C244 80 281 62 308 41Z"
        />
        <linearGradient
          id="security-rim"
          x1="202"
          y1="78"
          x2="407"
          y2="234"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#7bc9ad" />
          <stop offset=".32" stopColor="#bafbe2" />
          <stop offset=".65" stopColor="#60c6a5" />
          <stop offset="1" stopColor="#3d8e81" />
        </linearGradient>
        <linearGradient
          id="security-glass"
          x1="224"
          y1="62"
          x2="374"
          y2="251"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#b4ffe0" stopOpacity=".22" />
          <stop offset=".43" stopColor="#63cfac" stopOpacity=".10" />
          <stop offset="1" stopColor="#296d66" stopOpacity=".23" />
        </linearGradient>
      </defs>
      <g transform="translate(-3 4) rotate(9 306 170) skewX(-4)">
        {layers.map((i) => (
          <use
            key={i}
            href="#security-envelope"
            transform={`translate(${-i * 1.5} ${i * 0.95})`}
            stroke="url(#security-rim)"
            strokeOpacity={0.53 - i * 0.019}
            strokeWidth=".85"
          />
        ))}
        <use
          href="#security-envelope"
          stroke="url(#security-rim)"
          strokeWidth="2"
          fill="url(#security-glass)"
        />
        <path
          d="M308 56 311 257C352 235 393 201 396 149L399 89C366 87 334 75 308 56Z"
          fill="#76d4b7"
          fillOpacity=".08"
        />
        <use
          href="#security-envelope"
          transform="translate(307 155) scale(.78) translate(-307 -155)"
          stroke="#98d8c1"
          strokeOpacity=".66"
          strokeWidth=".9"
        />
        <path d="m308 55 3 206" stroke="#96dbc0" strokeOpacity=".52" />
        <g fill="#d4ffed" stroke="#438f7a" strokeWidth="1.1">
          <circle cx="308" cy="41" r="3" />
          <circle cx="410" cy="146" r="3" />
          <circle cx="309" cy="277" r="3" />
        </g>
      </g>
    </svg>
  );
}

export function AnnotationArtwork() {
  return (
    <svg viewBox="0 0 600 350" fill="none" aria-hidden="true">
      <defs>
        <pattern
          id="annotation-points"
          width="10"
          height="9"
          patternUnits="userSpaceOnUse"
          patternTransform="matrix(1 -.14 .5 .75 0 0)"
        >
          <circle cx="1" cy="1" r="1.05" fill="#ffd19b" />
        </pattern>
        <radialGradient id="annotation-falloff">
          <stop stopColor="white" stopOpacity=".8" />
          <stop offset=".72" stopColor="white" stopOpacity=".5" />
          <stop offset="1" stopColor="black" />
        </radialGradient>
        <linearGradient
          id="annotation-edge"
          x1="105"
          y1="100"
          x2="455"
          y2="190"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#b5753d" />
          <stop offset=".36" stopColor="#ffdaaa" />
          <stop offset=".68" stopColor="#ffbd71" />
          <stop offset="1" stopColor="#a36b44" />
        </linearGradient>
        <linearGradient
          id="annotation-surface"
          x1="145"
          y1="93"
          x2="370"
          y2="215"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#e8a05c" stopOpacity=".18" />
          <stop offset="1" stopColor="#b87138" stopOpacity=".035" />
        </linearGradient>
        <mask id="annotation-point-mask">
          <ellipse
            cx="302"
            cy="213"
            rx="263"
            ry="112"
            fill="url(#annotation-falloff)"
          />
        </mask>
        <path id="annotation-outline" d={contour} />
      </defs>
      <g transform="rotate(-9 300 165)">
        <rect
          width="600"
          height="350"
          fill="url(#annotation-points)"
          mask="url(#annotation-point-mask)"
          opacity=".57"
        />
        {layers.map((i) => (
          <use
            key={i}
            href="#annotation-outline"
            transform={`translate(${-i * 0.82} ${i * 3.1})`}
            stroke="url(#annotation-edge)"
            strokeOpacity={0.64 - i * 0.025}
            strokeWidth={i === 0 ? 1.5 : 0.85}
          />
        ))}
        <use
          href="#annotation-outline"
          fill="url(#annotation-surface)"
          stroke="url(#annotation-edge)"
          strokeWidth="1.9"
        />
        <use
          href="#annotation-outline"
          fill="url(#annotation-points)"
          opacity=".21"
        />
        <g fill="#ffe4b9" stroke="#69442d" strokeWidth="1.3">
          <circle cx="106" cy="150" r="3.6" />
          <circle cx="215" cy="83" r="3.6" />
          <circle cx="459" cy="93" r="3.6" />
          <circle cx="358" cy="201" r="3.6" />
        </g>
      </g>
    </svg>
  );
}
