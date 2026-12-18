const paths = {
  history: "M3 5v5h5M3.5 10a9 9 0 1 1 1 7M12 7v5l3 2",
  home: "M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1z",
  close: "M6 6l12 12M18 6 6 18",
  plus: "M5 12h14M12 5v14",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  hash: "M10 4 6 20M18 4l-4 16M4 9h17M3 15h17",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM12 15v2",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  copy: "M10 9h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1",
  check: "M5 12l4 4L19 6",
  send: "M21 3 3 10l7 3 4 8 7-18ZM10 13 21 3",
  leave: "M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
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

export function PaperPlane() {
  return (
    <svg
      aria-hidden="true"
      className="plane"
      viewBox="0 0 136 80"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M3 55c16 19 42 11 41-8-.7-15-22-8-13 7 8 13 32 6 45-10"
        stroke="#de749d"
        strokeWidth="1.9"
        strokeDasharray="3 5"
      />
      <g stroke="#66233f" strokeWidth="2.1">
        <path d="M60 29 122 9 98 61 85 46 74 52 77 37Z" fill="#ffb3ce" />
        <path d="m77 37-3 15 11-6 37-37Z" fill="#ee6599" />
        <path d="m82 40-8 12 11-6" fill="#9f345f" />
        <path d="M60 29 122 9 77 37Z" fill="#ffe4ee" />
        <path d="m82 40 40-31-24 52Z" fill="#ff96bc" />
        <path d="m94 40 5 6" stroke="white" />
      </g>
      <path
        d="M44 9q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM118 48q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7Z"
        fill="#ffcf68"
        stroke="#8f4d38"
        strokeWidth="1.3"
      />
      <path
        d="M60 72c-1-3-8-7-4-10 2-2 5 0 5 2 2-3 6-2 6 1 0 3-5 5-7 7Z"
        fill="#f06b9f"
      />
    </svg>
  );
}
