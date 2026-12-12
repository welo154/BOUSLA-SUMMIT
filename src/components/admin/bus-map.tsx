"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { useEffect, useRef } from "react";
import { signalState, type BusBoard } from "@/lib/bus-tracking";
import type { Locale } from "@/lib/constants";

/** Distinct, high-contrast colours for up to 8 buses (then they repeat). */
export const BUS_COLORS = ["#5b069f", "#ff6400", "#0b6e45", "#d4009b", "#270099", "#a42a03", "#0077b6", "#7a4a00"];
export const busColor = (index: number) => BUS_COLORS[index % BUS_COLORS.length];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Cairo, used until the first bus or checkpoint has a position. */
const DEFAULT_CENTER: [number, number] = [30.05, 31.45];

/**
 * Live map of the day's buses on OpenStreetMap (Leaflet, no API key). Shows
 * each bus with its recent trail, its checkpoints (filled when reached) and
 * the venue. Click a bus to select it.
 */
export function BusMap({
  board,
  locale,
  selectedId,
  onSelect,
  fitSignal,
  labels,
}: {
  board: BusBoard;
  locale: Locale;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Change this number to zoom the map to show everything again. */
  fitSignal: number;
  labels: { venue: string; noSignal: string; mapLabel: string };
}) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const fitted = useRef(false);
  const onSelectRef = useRef(onSelect);
  const boardRef = useRef(board);
  const selectedRef = useRef(selectedId);
  useEffect(() => {
    onSelectRef.current = onSelect;
    boardRef.current = board;
    selectedRef.current = selectedId;
  });

  const draw = () => {
    const lib = L.current;
    const m = map.current;
    const group = layer.current;
    if (!lib || !m || !group) return;
    const b = boardRef.current;
    const selectedId = selectedRef.current;
    group.clearLayers();
    const bounds: [number, number][] = [];
    const name = (x: { name_en: string; name_ar: string }) => (locale === "ar" ? x.name_ar : x.name_en);

    if (b.destination) {
      bounds.push([b.destination.lat, b.destination.lng]);
      lib
        .marker([b.destination.lat, b.destination.lng], {
          icon: lib.divIcon({
            className: "",
            html: `<div class="bus-venue-pin" title="${esc(labels.venue)}">★</div>`,
            iconSize: [34, 34],
            iconAnchor: [17, 17],
          }),
          zIndexOffset: 100,
        })
        .bindTooltip(`${esc(labels.venue)}: ${esc(name(b.destination))}`)
        .addTo(group);
    }

    // Checkpoints (shared points are drawn once per bus, slightly offset by colour ring).
    b.buses.forEach((bus, i) => {
      const color = busColor(i);
      const dim = selectedId != null && selectedId !== bus.id;
      bus.stops.forEach((s, n) => {
        if (!s.location) return;
        bounds.push([s.location.lat, s.location.lng]);
        lib
          .circleMarker([s.location.lat, s.location.lng], {
            radius: 9,
            color,
            weight: 3,
            opacity: dim ? 0.35 : 1,
            fillColor: s.reachedAt ? color : "#ffffff",
            fillOpacity: dim ? 0.3 : 1,
          })
          .bindTooltip(`${esc(bus.name)} · ${n + 1}. ${esc(name(s))}${s.reachedAt ? " ✓" : ""}`)
          .addTo(group);
      });
    });

    // Trails and buses on top.
    b.buses.forEach((bus, i) => {
      const color = busColor(i);
      const dim = selectedId != null && selectedId !== bus.id;
      if (bus.trail.length > 1) {
        lib.polyline(bus.trail, { color, weight: 4, opacity: dim ? 0.25 : 0.75, dashArray: "1 7", lineCap: "round" }).addTo(group);
      }
      if (!bus.position) return;
      bounds.push([bus.position.lat, bus.position.lng]);
      const sig = signalState(bus.position.seenAt);
      const lost = sig === "lost" || sig === "delayed";
      const marker = lib
        .marker([bus.position.lat, bus.position.lng], {
          icon: lib.divIcon({
            className: "",
            html: `<div class="bus-pin${lost ? " bus-pin--stale" : ""}${selectedId === bus.id ? " bus-pin--selected" : ""}" style="--bus:${color}"><span aria-hidden="true">🚌</span>${esc(bus.name)}</div>`,
            iconSize: undefined,
            iconAnchor: [18, 18],
          }),
          zIndexOffset: selectedId === bus.id ? 1000 : 500,
          keyboard: true,
          title: bus.name,
        })
        .on("click", () => onSelectRef.current(bus.id))
        .addTo(group);
      if (lost) marker.bindTooltip(labels.noSignal);
      if (bus.position.accuracyM && bus.position.accuracyM > 30 && !dim) {
        lib
          .circle([bus.position.lat, bus.position.lng], {
            radius: Math.min(bus.position.accuracyM, 2000),
            color,
            weight: 1,
            fillOpacity: 0.08,
          })
          .addTo(group);
      }
    });

    if (!fitted.current && bounds.length) {
      fitted.current = true;
      m.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  };

  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      const lib = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet);
      if (cancelled || !el.current || map.current) return;
      L.current = lib;
      const m = lib.map(el.current, { center: DEFAULT_CENTER, zoom: 11, zoomControl: true, attributionControl: true });
      lib
        .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        })
        .addTo(m);
      layer.current = lib.layerGroup().addTo(m);
      map.current = m;
      draw();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
      fitted.current = false;
    };
    // Map is created once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => draw(), [board, selectedId, locale]);

  useEffect(() => {
    if (fitSignal === 0) return;
    fitted.current = false;
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal]);

  // Follow the selected bus.
  useEffect(() => {
    const bus = board.buses.find((x) => x.id === selectedId);
    if (bus?.position && map.current) map.current.panTo([bus.position.lat, bus.position.lng]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return (
    <div
      ref={el}
      dir="ltr"
      role="region"
      aria-label={labels.mapLabel}
      className="bus-map h-[min(70vh,560px)] min-h-[360px] w-full overflow-hidden rounded-[var(--radius-card)] border-brand bg-blush-50 shadow-brutal-sm"
      data-testid="bus-map"
    />
  );
}
