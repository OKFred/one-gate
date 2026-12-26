import { useId } from 'react';
const pearls = '33 74,42 73,51 75,60 72,68 74,37 81,46 83,55 83,64 81,48 66,59 62'.split(',');

export default function TheDrink({ variant }: { variant: number }) {
  const id = useId();
  const paint = (name: string) => `url(#${id}-${name})`;
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" fill="none">
      <defs>
        <radialGradient id={id + '-shadow'}>
          <stop stopColor="#48280d" stopOpacity=".35" />
          <stop offset="1" stopColor="#48280d" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + '-glass'}>
          <stop stopColor="#472209" stopOpacity=".35" />
          <stop offset=".15" stopColor="white" stopOpacity=".35" />
          <stop offset=".44" stopColor="white" stopOpacity="0" />
          <stop offset=".92" stopColor="#351405" stopOpacity=".25" />
          <stop offset="1" stopColor="white" stopOpacity=".35" />
        </linearGradient>
        <radialGradient id={id + '-fruit'} cx=".3" cy=".3" r=".7">
          <stop stopColor="#ff9584" />
          <stop offset=".55" stopColor="#fa3d44" />
          <stop offset="1" stopColor="#bc1234" />
        </radialGradient>
      </defs>
      <ellipse cx="53" cy="89" rx="44" ry="10" fill={paint('shadow')} />
      {variant === 3 ? (
        <g strokeLinejoin="round">
          <path fill="#c57b3b" d="M8 44 91 38V78Q82 90 57 91L8 78Z" />
          <path fill="#ffdc9b" d="M8 44 91 38V74Q82 86 57 87L8 74Z" />
          <path fill="#f06759" d="M8 54 57 65Q80 65 91 54V65Q80 76 57 76L8 63Z" />
          <path fill="#fff6e5" d="M8 53 57 64Q80 64 91 53V62Q80 73 57 73L8 60Z" />
          <path fill={paint('fruit')} d="M21 64q5-17 12 3m6 1q6-20 13 3m12 2q6-21 13-3" />
          <path fill="#e5ae76" opacity=".6" d="M57 46Q81 45 91 38V75Q82 87 57 87Z" />
          <path fill="#ffddcf" d="M8 40 55 21Q96 26 91 45Q83 57 65 56Q59 66 52 56L8 46Z" />
          <path fill="#fff9e7" stroke="#f8d9c5" d="M8 40 55 21Q86 23 91 38Q83 49 57 50Z" />
          <ellipse cx="56" cy="37" rx="20" ry="6" fill="#f0cab5" />
          <path fill={paint('fruit')} d="M41 26Q40 12 56 11Q75 12 70 26Q56 54 41 26Z" />
          <path
            stroke="#ffdb9a"
            strokeWidth="2"
            strokeLinecap="round"
            d="M48 22v1m8-4v1m8 1v1m-12 6v1m8-2v1"
          />
          <path fill="#3c8548" d="M54 13 40 8 52 9 54 3 59 10 73 8 62 15 52 18Z" />
        </g>
      ) : (
        <g>
          <path fill="#304545" d="M54 29 68 3 75 6 62 30Z" />
          <path stroke="#60766f" strokeWidth="2" d="M70 5 59 26" />
          <path fill="#fbf0ce" stroke="#b89770" d="M21 25H79L72 86C72 95 28 95 28 86Z" />
          {variant === 0 ? (
            <g>
              <path fill="#dfa064" d="M22 28H78L71 85Q50 96 29 85Z" />
              <path fill="#f4c993" d="M22 28H78L74 56Q59 49 57 64T43 60T26 64Z" />
              <path fill="#a44b20" d="M28 76Q50 84 72 73L71 85Q50 96 29 85Z" />
              {pearls.map((point) => (
                <g key={point} transform={`translate(${point})`}>
                  <circle r="4.5" fill="#361713" />
                  <circle cx="-1.5" cy="-2" r="1.25" fill="#bb7860" />
                </g>
              ))}{' '}
            </g>
          ) : variant === 1 ? (
            <g>
              <path fill="#ffae1d" d="M22 28H78L71 85Q50 96 29 85Z" />
              <path fill="#ec6c02" d="M22 28H78L73 64Q44 75 25 55Z" />
              <path
                fill="#ffdda1"
                opacity=".75"
                d="M27 35 40 29 46 40 33 46ZM57 37 70 34 72 46 60 49ZM38 75 54 70 57 83 41 86Z"
              />
              <g transform="translate(45 55) rotate(-24) scale(.9 1)">
                <circle r="18" fill="#ffe32b" stroke="#eb9e00" />
                <circle r="14" fill="#ffc320" stroke="#fffbba" strokeWidth="3" />
                <path
                  stroke="#fffbba"
                  strokeWidth="2"
                  d="M0-14V14M-14 0H14M-10-10 10 10M-10 10 10-10"
                />
              </g>
            </g>
          ) : (
            <g>
              <path fill="#aed673" d="M22 28H78L71 85Q50 96 29 85Z" />
              <path fill="#fff9d8" d="M24 47H76L73 68C56 56 57 93 42 69Q36 54 27 70Z" />
              <path fill="#518f29" d="M22 28H78L75 53Q66 46 60 56T48 49T35 55T24 46Z" />
              <path fill="#89be37" d="M22 28H78L77 41Q62 34 46 41T23 37Z" />
            </g>
          )}
          <path fill={paint('glass')} d="M21 25H79L72 86C72 95 28 95 28 86Z" />
          <path
            stroke="white"
            strokeWidth="3"
            opacity=".7"
            strokeLinecap="round"
            d="M28 36 31 63M70 53 67 81"
          />
          <ellipse cx="50" cy="25" rx="30" ry="9" fill="#fff5dd" stroke="#cea97b" />
          <ellipse
            cx="50"
            cy="25"
            rx="26"
            ry="6"
            fill={['#efbc8a', '#f78a12', '#77a434'][variant]}
          />
          <path fill="#fff" opacity=".65" d="M31 25 42 21 50 25 40 28ZM54 26 62 21 69 25 65 28Z" />
          <path fill="#398040" d="M41 23Q19 26 15 9Q39 6 41 23Q41 6 54 5Q55 20 41 23Z" />
          <path fill="#8dbc39" d="M41 23Q21 26 15 9Z" />
          {variant === 0 && (
            <g transform="translate(40 19)">
              {[1, 2, 3, 4, 5].map((n) => (
                <ellipse
                  key={n}
                  transform={`rotate(${n * 72})`}
                  cy="-5"
                  rx="4"
                  ry="6"
                  fill="#fffdf2"
                />
              ))}
              <circle r="3" fill="#ffa529" />
            </g>
          )}{' '}
        </g>
      )}{' '}
    </svg>
  );
}
