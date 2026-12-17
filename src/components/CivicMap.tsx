import { useEffect, useRef } from 'react';
import L from 'leaflet';
import {
  CATEGORY_SHORT_LABELS,
  PRIORITY_BAND_LABELS,
  STATUS_LABELS,
} from '../shared/types.ts';
import type { ComplaintStatus, IssueCategory, PriorityBand } from '../shared/types.ts';
import { DEFAULT_PILOT_CENTER, statusMarkerHex } from '../lib/format.ts';

export interface MapMarkerItem {
  id: string;
  refCode: string;
  title: string;
  category: IssueCategory;
  status: ComplaintStatus;
  priorityBand: PriorityBand;
  priorityScore: number;
  latitude: number;
  longitude: number;
  wardZone: string;
  isDemo?: boolean;
  isApproximate?: boolean;
}

interface CivicMapProps {
  markers?: MapMarkerItem[];
  center?: [number, number];
  zoom?: number;
  className?: string;
  showHotspots?: boolean;
  fitToMarkers?: boolean;
  selectedRefCode?: string | null;
  onSelectMarker?: (refCode: string) => void;
  pickerMode?: boolean;
  pickedCoords?: { latitude: number; longitude: number } | null;
  onPickCoords?: (latitude: number, longitude: number) => void;
}

export function CivicMap({
  markers = [],
  center = DEFAULT_PILOT_CENTER,
  zoom = 15,
  className = 'h-[420px] w-full',
  showHotspots = false,
  fitToMarkers = true,
  selectedRefCode = null,
  onSelectMarker,
  pickerMode = false,
  pickedCoords = null,
  onPickCoords,
}: CivicMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const hotspotLayerRef = useRef<L.LayerGroup | null>(null);
  const pickerMarkerRef = useRef<L.CircleMarker | null>(null);
  const onSelectRef = useRef(onSelectMarker);
  const onPickRef = useRef(onPickCoords);
  onSelectRef.current = onSelectMarker;
  onPickRef.current = onPickCoords;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center,
      zoom,
      scrollWheelZoom: true,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const hotspotLayer = L.layerGroup().addTo(map);
    const markerLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    hotspotLayerRef.current = hotspotLayer;
    markerLayerRef.current = markerLayer;

    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      hotspotLayerRef.current = null;
      pickerMarkerRef.current = null;
    };
    // Initialize map once; updates handled in dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Picker click listener & marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickerMode && onPickRef.current) {
        onPickRef.current(
          Math.round(e.latlng.lat * 1_000_000) / 1_000_000,
          Math.round(e.latlng.lng * 1_000_000) / 1_000_000,
        );
      }
    };

    if (pickerMode) {
      map.on('click', handleClick);
      map.getContainer().classList.add('cursor-crosshair');
    } else {
      map.getContainer().classList.remove('cursor-crosshair');
    }

    return () => {
      map.off('click', handleClick);
    };
  }, [pickerMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pickerMarkerRef.current) {
      pickerMarkerRef.current.remove();
      pickerMarkerRef.current = null;
    }
    if (pickerMode && pickedCoords) {
      const marker = L.circleMarker([pickedCoords.latitude, pickedCoords.longitude], {
        radius: 9,
        color: '#0B192C',
        weight: 2.5,
        fillColor: '#2563EB',
        fillOpacity: 0.9,
      }).addTo(map);
      pickerMarkerRef.current = marker;
      map.panTo([pickedCoords.latitude, pickedCoords.longitude], { animate: false });
    }
  }, [pickerMode, pickedCoords]);

  // Display markers and optional grid-based hotspot overlays
  useEffect(() => {
    const map = mapRef.current;
    const markerLayer = markerLayerRef.current;
    const hotspotLayer = hotspotLayerRef.current;
    if (!map || !markerLayer || !hotspotLayer) return;

    markerLayer.clearLayers();
    hotspotLayer.clearLayers();

    if (showHotspots && markers.length > 0) {
      // Aggregate markers into ~300m grid cells from real coordinates.
      const cellSize = 0.0028;
      const cells = new Map<string, { lat: number; lng: number; count: number; urgent: number }>();
      for (const m of markers) {
        if (m.status === 'resolved' || m.status === 'verified_closed') continue;
        const key = `${Math.floor(m.latitude / cellSize)}:${Math.floor(m.longitude / cellSize)}`;
        const entry = cells.get(key) ?? { lat: 0, lng: 0, count: 0, urgent: 0 };
        entry.lat += m.latitude;
        entry.lng += m.longitude;
        entry.count += 1;
        if (m.priorityBand === 'urgent' || m.priorityBand === 'high') entry.urgent += 1;
        cells.set(key, entry);
      }
      for (const cell of cells.values()) {
        if (cell.count < 1) continue;
        const color = cell.urgent > 0 && cell.count >= 2 ? '#B91C1C' : '#1D4ED8';
        L.circle([cell.lat / cell.count, cell.lng / cell.count], {
          radius: 90 + cell.count * 55,
          color,
          weight: 1,
          opacity: 0.35,
          fillColor: color,
          fillOpacity: Math.min(0.28, 0.1 + cell.count * 0.05),
          interactive: false,
        }).addTo(hotspotLayer);
      }
    }

    const bounds = L.latLngBounds([]);
    for (const item of markers) {
      if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
      const fill = statusMarkerHex(item.status, item.priorityBand);
      const isSelected = selectedRefCode === item.refCode;
      const circle = L.circleMarker([item.latitude, item.longitude], {
        radius: isSelected ? 10 : 7,
        color: '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: fill,
        fillOpacity: 0.95,
      });

      // Build popup strictly via DOM textContent to prevent XSS.
      const wrapper = document.createElement('div');
      wrapper.className = 'min-w-[200px] max-w-[260px] space-y-1';

      const metaLine = document.createElement('div');
      metaLine.className = 'text-[11px] font-mono text-[#64748B]';
      metaLine.textContent = item.isDemo ? `${item.refCode} · Sample` : item.refCode;
      wrapper.appendChild(metaLine);

      const titleEl = document.createElement('div');
      titleEl.className = 'text-sm font-semibold text-[#0B192C] leading-snug';
      titleEl.textContent = item.title;
      wrapper.appendChild(titleEl);

      const detailEl = document.createElement('div');
      detailEl.className = 'text-xs text-[#475569]';
      detailEl.textContent = `${CATEGORY_SHORT_LABELS[item.category]} · ${STATUS_LABELS[item.status]} · ${PRIORITY_BAND_LABELS[item.priorityBand]} (${item.priorityScore})`;
      wrapper.appendChild(detailEl);

      const locEl = document.createElement('div');
      locEl.className = 'text-xs text-[#64748B]';
      locEl.textContent = item.isApproximate
        ? `${item.wardZone} (approximate pin)`
        : item.wardZone;
      wrapper.appendChild(locEl);

      if (onSelectRef.current) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'mt-2 inline-block text-xs font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none';
        btn.textContent = 'View full report';
        btn.addEventListener('click', () => {
          onSelectRef.current?.(item.refCode);
        });
        wrapper.appendChild(btn);
      }

      circle.bindPopup(wrapper);
      circle.addTo(markerLayer);
      bounds.extend([item.latitude, item.longitude]);
    }

    if (fitToMarkers && !pickerMode && bounds.isValid()) {
      if (markers.length === 1) {
        map.setView([markers[0].latitude, markers[0].longitude], 16, { animate: false });
      } else {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16, animate: false });
      }
    }
  }, [markers, showHotspots, fitToMarkers, pickerMode, selectedRefCode]);

  return (
    <div
      ref={containerRef}
      className={`rounded-md overflow-hidden border border-[#E2E8F0] ${className}`}
      aria-label={pickerMode ? 'Interactive location picker map' : 'Interactive civic issues map'}
    />
  );
}
