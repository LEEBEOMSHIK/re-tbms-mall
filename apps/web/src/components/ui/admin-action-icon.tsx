const actionPaths = {
  search: 'M15 9a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.76 4.24L18 18',
  add: 'M10 4v12M4 10h12',
  tag: 'M3 3h7l7 7-7 7-7-7V3Zm4 4h.01',
  edit: 'm12.5 3 4.5 4.5M3 17l1-5L13 3a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-9 9-5 1Z',
  stock: 'M3 6 10 2l7 4v9l-7 3-7-3V6Zm0 0 7 4 7-4M10 10v8',
  options: 'M3 4h14M3 10h14M3 16h14M7 2v4M13 8v4M7 14v4',
  delete: 'M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6M12 8v6',
  save: 'm4 10 4 4 8-8',
  download: 'M10 3v10m-4-4 4 4 4-4M3 13v4h14v-4',
  back: 'm8 5-5 5 5 5m-5-5h14',
  next: 'm12 5 5 5-5 5m5-5H3',
  history: 'M3 10a7 7 0 1 1 2 5m-2-5V5m0 5h5m2-4v4l3 2',
  refresh: 'M16.5 8a6.6 6.6 0 1 0-.6 5.2M16.5 3.5V8H12',
  cancel: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM7.5 7.5l5 5m0-5-5 5',
  lock: 'M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Zm2 0V6a3 3 0 0 1 6 0v3m-3 3v2',
  login: 'M10 3h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5M3 10h10m-3.5-3.5L13 10l-3.5 3.5',
} as const;

export function AdminActionIcon({action}: {action: keyof typeof actionPaths}) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none"
      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      <path d={actionPaths[action]}/>
    </svg>
  );
}
