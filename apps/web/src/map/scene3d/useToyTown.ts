import type { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useState } from 'react';
import type { MapPlace, MapTown } from '../MapContext';
import type { MapStyleMode } from '../styles';
import type { ToyTown3DLayer } from './layer';

export function useToyTown(
  map: MapLibreMap | null,
  town: MapTown | null,
  places: MapPlace[],
  mode: MapStyleMode,
  visible: boolean,
) {
  const [layer, setLayer] = useState<ToyTown3DLayer | null>(null);
  useEffect(() => {
    if (!map) return;
    let active = true;
    void import('./layer').then(({ ToyTown3DLayer }) => {
      if (active) setLayer(new ToyTown3DLayer());
    });
    return () => {
      active = false;
    };
  }, [map]);

  useEffect(() => {
    if (!layer) return;
    layer.setVisible(visible);
    layer.setTown(town);
    layer.setPlaces(places);
    layer.setStyleMode(mode);
  }, [layer, visible, town, places, mode]);

  useEffect(() => {
    if (!map || !layer) return;
    const attach = () => {
      if (!map.getLayer(layer.id)) {
        map.addLayer(layer, map.getLayer('street-names') ? 'street-names' : undefined);
      }
    };
    map.on('style.load', attach);
    // A slow tile can keep isStyleLoaded false after the style.load event.
    if (map.isStyleLoaded() || map.getLayer('street-names')) attach();
    return () => {
      map.off('style.load', attach);
      if (map.getLayer(layer.id)) map.removeLayer(layer.id);
      layer.onRemove();
    };
  }, [map, layer]);
}
