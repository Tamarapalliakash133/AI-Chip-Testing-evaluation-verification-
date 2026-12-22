import React from "react";
const seq = (n: number) => Array.from({ length: n }, (_, i) => i);
export function Brand() {
  return (
    <div className="brand">
      <svg
        width="35"
        height="36"
        viewBox="0 0 36 36"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M18 1 34 10 26 14.5 18 10 10 14.5 2 10Z" />
        <path d="M2 13.5 18 22.5 26 18 18 13.5 10 18 2 13.5Z" opacity=".55" />
        <path d="M2 13.5 18 22.5 34 13.5V22.5L18 31.5 2 22.5Z" />
      </svg>
      <b>Silica</b>
    </div>
  );
}

export function Silicon() {
  const sides = seq(4);
  return (
    <svg
      className="silicon"
      viewBox="0 0 760 470"
      aria-hidden="true"
      fill="none"
    >
      <defs>
        <linearGradient id="substrate" x2="1" y2="1">
          <stop stopColor="#3c626c" />
          <stop offset=".33" stopColor="#122c39" />
          <stop offset=".6" stopColor="#071924" />
          <stop offset="1" stopColor="#284858" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#69eddb" />
          <stop offset=".03" stopColor="#25465b" />
          <stop offset=".44" stopColor="#10222e" />
          <stop offset=".5" stopColor="#47707d" />
          <stop offset=".51" stopColor="#203b4a" />
          <stop offset=".98" stopColor="#0e2332" />
          <stop offset="1" stopColor="#7e9eae" />
        </linearGradient>
        <linearGradient id="die" x2="1" y2=".85">
          <stop stopColor="#75fce2" />
          <stop offset=".2" stopColor="#218b8a" />
          <stop offset=".47" stopColor="#285378" />
          <stop offset=".72" stopColor="#757ecd" />
          <stop offset="1" stopColor="#263754" />
        </linearGradient>
        <linearGradient id="silver" x2=".8" y2="1">
          <stop stopColor="#aeffed" />
          <stop offset=".2" stopColor="#568797" />
          <stop offset=".42" stopColor="#274052" />
          <stop offset=".86" stopColor="#0d2432" />
          <stop offset="1" stopColor="#4f7188" />
        </linearGradient>
        <radialGradient id="aura">
          <stop stopColor="#21cfbc" stopOpacity=".35" />
          <stop offset="1" stopColor="#1f9bab" stopOpacity="0" />
        </radialGradient>
        <pattern id="lines" width="6" height="6" patternUnits="userSpaceOnUse">
          <path
            d="M0 0V6M3 0V6"
            stroke="#9bfde5"
            strokeWidth=".6"
            opacity=".65"
          />
        </pattern>
        <pattern
          id="sockets"
          width="10"
          height="10"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="5" cy="5" r="1.8" fill="#93b8bc" />
        </pattern>
        <filter id="bloom" x="-50%" y="-150%" width="200%" height="400%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <g id="leads">
          {seq(25).map((i) => {
            const x = i * 10 - 120,
              end = 220 + ((i * 37) % 142),
              side = x < 0 ? -1 : 1,
              turn = 162 + (i % 6) * 5;
            return (
              <g key={i}>
                <path
                  d={`M${x} 132V${turn}l${side * 35} 35V${end}`}
                  stroke={i % 5 === 0 ? "#47b9b5" : "#447482"}
                  opacity={i % 5 === 0 ? 0.65 : 0.4}
                  strokeWidth="1.2"
                />
                <circle
                  cx={x + side * 35}
                  cy={end}
                  r="2.5"
                  fill="#67d7c6"
                  opacity={i % 3 === 0 ? 0.8 : 0.3}
                />
              </g>
            );
          })}
        </g>
        <g id="wafer">
          <rect
            x="-143"
            y="-143"
            width="286"
            height="286"
            rx="13"
            fill="url(#substrate)"
            stroke="#6e9da8"
            strokeWidth="2"
          />
          <rect
            x="-136"
            y="-136"
            width="272"
            height="272"
            rx="8"
            fill="url(#sockets)"
            opacity=".7"
          />
          {sides.map((k) => (
            <g key={k} transform={`rotate(${k * 90})`}>
              {seq(24).map((i) => (
                <rect
                  key={i}
                  x={-118 + 10 * i}
                  y="126"
                  width="5"
                  height="12"
                  rx="1"
                  fill="#92b9b3"
                />
              ))}
              <path d="M-110 119H110" stroke="#6cf0d8" />
            </g>
          ))}
        </g>
      </defs>
      <ellipse cx="380" cy="255" rx="370" ry="204" fill="url(#aura)" />
      <g transform="translate(380 286) scale(1.21 .66) rotate(45)">
        {sides.map((k) => (
          <use key={k} href="#leads" transform={`rotate(${k * 90})`} />
        ))}
      </g>
      {[298, 253].map((y, k) => (
        <g key={y}>
          <path
            d={`M138 ${y}v16l242 133 242-133v-16L380 ${y + 132}Z`}
            fill="url(#edge)"
            stroke="#416673"
          />
          <g transform={`translate(380 ${y}) scale(1.21 .66) rotate(45)`}>
            <use href="#wafer" />
            <rect
              x="-118"
              y="-118"
              width="236"
              height="236"
              rx="5"
              fill={k ? "#07303a" : "#091b28"}
              stroke="#94ffeb"
            />
            <rect
              x="-112"
              y="-112"
              width="224"
              height="224"
              fill="url(#lines)"
            />
          </g>
          <path
            d={`M144 ${y + 9}l236 129 236-129`}
            stroke="#6effe3"
            strokeWidth="4"
            filter="url(#bloom)"
          />
          <path
            d={`M144 ${y + 9}l236 129 236-129`}
            stroke="#8affec"
            strokeWidth="1.4"
          />
        </g>
      ))}
      <g stroke="#7af5e0" strokeDasharray="3 6" opacity=".45">
        {[-1, 1].map((n) => (
          <path key={n} d={`M${380 + n * 203} 163v132`} />
        ))}
      </g>
      <path
        d="M175 173v23l205 112 205-112v-23L380 285Z"
        fill="url(#edge)"
        stroke="#578595"
      />
      <path
        d="M181 194l199 109 199-109"
        stroke="#53ffdd"
        strokeWidth="7"
        filter="url(#bloom)"
      />
      <g transform="translate(380 174) scale(1.21 .66) rotate(45)">
        <rect
          x="-122"
          y="-122"
          width="244"
          height="244"
          rx="11"
          fill="url(#silver)"
          stroke="#b3e8e9"
          strokeWidth="1.8"
        />
        <rect
          x="-112"
          y="-112"
          width="224"
          height="224"
          rx="6"
          fill="#071b26"
          stroke="#74b9bd"
        />
        {seq(8).flatMap((i) =>
          seq(8).map((j) => (
            <g
              key={i * 8 + j}
              transform={`translate(${i * 26.5 - 105} ${j * 26.5 - 105})`}
            >
              <rect
                width="24"
                height="24"
                rx="1"
                fill="url(#die)"
                opacity={0.38 + ((i * 17 + j * 13) % 10) / 17}
              />
              <rect
                x="2"
                y="2"
                width="20"
                height="20"
                fill="url(#lines)"
                transform={`rotate(${((i + j) % 2) * 90} 12 12)`}
              />
              <path d="M1 8H23M1 17H23" stroke="#0a2130" strokeWidth="2" />
            </g>
          )),
        )}
        <rect
          x="-55"
          y="-55"
          width="110"
          height="110"
          rx="5"
          fill="#0c2431"
          stroke="#88ebdb"
          strokeWidth="2"
        />
        <rect
          x="-49"
          y="-49"
          width="98"
          height="98"
          rx="4"
          fill="url(#substrate)"
          stroke="#558893"
        />
        <g fill="#bdfff1" transform="scale(1.65) translate(-18 -16)">
          <path d="M18 1 34 10 26 14.5 18 10 10 14.5 2 10Z" />
          <path d="M2 13.5 18 22.5 34 13.5V22.5L18 31.5 2 22.5Z" />
        </g>
      </g>
      <g stroke="#9dd8d9" opacity=".65">
        <path d="M238 140H121L77 96H29M511 237H651L687 201H731" />
        <circle cx="238" cy="140" r="4" fill="#6cf1d9" />
        <circle cx="511" cy="237" r="4" fill="#6cf1d9" />
      </g>
      <g fill="#add0d3" fontFamily="monospace" fontSize="12" letterSpacing="2">
        <text x="29" y="84">
          COMPUTE DIE
        </text>
        <text x="732" y="190" textAnchor="end">
          SUBSTRATE
        </text>
      </g>
    </svg>
  );
}
