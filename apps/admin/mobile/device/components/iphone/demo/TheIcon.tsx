const paths = {
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2M10 5h4M11 19h2',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l13-8Z',
  reset: 'M3 4v6h6M3.5 10a9 9 0 1 1 1 7',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'M5 12l4 4L19 6',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  expand: 'M9 4H4v5M15 4h5v5M4 15v5h5M15 20h5v-5',
  shrink: 'M4 9h5V4M20 9h-5V4M9 20v-5H4M20 15h-5v5',
  camera:
    'M4 6h3l2-3h6l2 3h3q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2M16 13a4 4 0 1 0-8 0a4 4 0 1 0 8 0',
  bag: 'M5 7h14l2 14H3ZM9 10V6a3 3 0 0 1 6 0v4',
  shield: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5ZM8 12l3 3 5-6',
  search: 'M17 10a7 7 0 1 0-14 0a7 7 0 1 0 14 0M15 15l6 6',
};

export default function TheIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
