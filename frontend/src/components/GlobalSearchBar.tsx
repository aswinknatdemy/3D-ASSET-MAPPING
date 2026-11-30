import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { officeMapService } from '../services/officeMap.service';
import type { SelectedEntity, UnifiedSearchResponse } from '../types/officeMap';

export type SearchFocusTarget = {
  floorId: number | null;
  roomId?: number | null;
  tableId?: number | null;
  seatId?: number | null;
};

type GlobalSearchBarProps = {
  onFocusLocation: (target: SearchFocusTarget, select?: SelectedEntity | null) => void;
};

/**
 * Owns its own query/results state so keystrokes do not re-render App / 3D canvas.
 */
export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = React.memo(({ onFocusLocation }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedSearchResponse | null>(null);
  const [open, setOpen] = useState(false);
  const timeoutRef = useRef<number | null>(null);
  const reqIdRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  const runSearch = (val: string) => {
    setQuery(val);
    setOpen(true);
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    if (!val.trim()) {
      setResults(null);
      return;
    }
    const reqId = ++reqIdRef.current;
    timeoutRef.current = window.setTimeout(async () => {
      try {
        const res = await officeMapService.search(val.trim());
        if (reqId !== reqIdRef.current) return;
        setResults(res);
      } catch {
        if (reqId !== reqIdRef.current) return;
        setResults(null);
      }
    }, 280);
  };

  const pick = (target: SearchFocusTarget, select?: SelectedEntity | null) => {
    setOpen(false);
    setResults(null);
    setQuery('');
    onFocusLocation(target, select);
  };

  return (
    <div className="relative flex-1" ref={rootRef}>
      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2 pointer-events-none" />
      <input
        value={query}
        onChange={(e) => runSearch(e.target.value)}
        onFocus={() => setOpen(true)}
        placeholder="Search employee, asset ID, serial, room..."
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        name="office-mapper-global-search"
        className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
      />
      {open && results && (
        <div className="absolute left-0 right-0 top-9 z-40 bg-white border border-slate-200 rounded-xl shadow-2xl max-h-80 overflow-y-auto p-2 space-y-1.5">
          {results.employees.length === 0 && results.assets.length === 0 && results.rooms.length === 0 ? (
            <div className="text-xs text-slate-500 p-3 text-center">No matching employees, assets, or rooms.</div>
          ) : (
            <>
              {results.employees.map((hit) => (
                <button
                  key={`emp-${hit.id}`}
                  type="button"
                  onClick={() =>
                    pick(
                      { floorId: hit.floor_id, roomId: hit.room_id, tableId: hit.table_id, seatId: hit.seat_id },
                      hit.seat_id ? { kind: 'seat', id: hit.seat_id } : null,
                    )
                  }
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-900">{hit.title}</div>
                    <div className="text-[11px] text-slate-500">{hit.subtitle}</div>
                  </div>
                  <span className={`text-[10px] font-medium ${hit.mapped ? 'text-emerald-700' : 'text-amber-600'}`}>
                    {hit.location_label}
                  </span>
                </button>
              ))}
              {results.assets.map((hit) => (
                <button
                  key={`ast-${hit.id}`}
                  type="button"
                  onClick={() =>
                    pick(
                      { floorId: hit.floor_id, roomId: hit.room_id, tableId: hit.table_id, seatId: hit.seat_id },
                      { kind: 'asset', id: hit.id },
                    )
                  }
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-900">{hit.title}</div>
                    <div className="text-[11px] text-slate-500">{hit.subtitle}</div>
                  </div>
                  <span className={`text-[10px] font-medium ${hit.mapped ? 'text-emerald-700' : 'text-amber-600'}`}>
                    {hit.location_label}
                  </span>
                </button>
              ))}
              {results.rooms.map((hit) => (
                <button
                  key={`rm-${hit.id}`}
                  type="button"
                  onClick={() => pick({ floorId: hit.floor_id, roomId: hit.room_id }, { kind: 'room', id: hit.id })}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-900">{hit.title}</div>
                    <div className="text-[11px] text-slate-500">Room · {hit.subtitle}</div>
                  </div>
                  <span className="text-[10px] text-indigo-600 font-medium">{hit.location_label}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
});

GlobalSearchBar.displayName = 'GlobalSearchBar';
