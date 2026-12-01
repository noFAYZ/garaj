import { useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import type * as MapcnModule from '@/components/ui/mapcn';
import { boundsOf, CAN_MAP, type LngLat, type Place } from '@/lib/places';
import { radius, useTheme } from '@/lib/theme';

type Mapcn = typeof MapcnModule;

/**
 * mapcn's MapLibre components (components/ui/mapcn), loaded on first draw and only where the
 * binary has MapLibre: a static import would load it in Expo Go too, where it throws.
 */
function mapcn(): Mapcn {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@/components/ui/mapcn') as Mapcn;
}

export interface MapMark {
  readonly point: LngLat;
  readonly tone: 'start' | 'end' | 'here';
}

/**
 * A map of an entry's place or a trip (user, 2026-12-01, through mapcn-rn): OpenFreeMap tiles in
 * the app's scheme, a dot per place — copper where it started or happened, ink where it ended — and
 * the trip's line: its GPS trace in copper, or, with only its ends, a dashed straight line between
 * them. Fitted to what it shows; `follow` instead keeps the last point of the trace in the middle,
 * for a trip being recorded. Where the binary has no native MapLibre (Expo Go, a build from before
 * it), the same map is drawn by MapLibre's web build in a WebView (`WebMap`), so it always shows.
 */
export function PlaceMap({
  marks,
  path,
  follow = false,
  interactive = false,
  style,
}: {
  marks: readonly MapMark[];
  path?: readonly LngLat[];
  follow?: boolean;
  interactive?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  if (!CAN_MAP) {
    return (
      <WebMap
        marks={marks}
        path={path ?? []}
        follow={follow}
        interactive={interactive}
        style={style}
      />
    );
  }
  const { Map, MapMarker, MapRoute } = mapcn();

  const trace = path && path.length > 1 ? [...path] : null;
  const ends = marks.filter((mark) => mark.tone !== 'here').map((mark) => mark.point);
  const all = [...marks.map((mark) => mark.point), ...(trace ?? [])];
  const last = trace?.at(-1) ?? all.at(-1);
  const [west, south, east, north] = boundsOf(all);
  // One point, or a trace still a few metres long, has no box to fit: a street-level view of it.
  const spread = all.length > 1 && (east - west > 0.0005 || north - south > 0.0005);

  return (
    <View style={[styles.frame, { backgroundColor: theme.muted }, style]}>
      <Map
        provider="custom"
        colorScheme={theme.dark ? 'dark' : 'light'}
        interactive={interactive}
        attribution={{ position: 'bottom-right' }}
        loader={false}
        {...(follow && last
          ? { viewport: { center: last, zoom: 16 } }
          : spread
            ? { bounds: [west, south, east, north] as [number, number, number, number] }
            : last
              ? { defaultViewport: { center: last, zoom: 15 } }
              : {})}
        padding={{ top: 36, right: 36, bottom: 36, left: 36 }}
      >
        {trace ? (
          <MapRoute coordinates={trace} color={theme.primary} width={5} opacity={0.95} />
        ) : ends.length === 2 ? (
          <MapRoute
            coordinates={ends}
            color={theme.primary}
            width={3}
            opacity={0.8}
            dashArray={[1.5, 1.5]}
          />
        ) : null}
        {marks.map((mark, index) => (
          <MapMarker key={`${mark.tone}-${index}`} coordinate={mark.point}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor: mark.tone === 'end' ? theme.foreground : theme.primary,
                  borderColor: theme.background,
                },
              ]}
            />
          </MapMarker>
        ))}
      </Map>
    </View>
  );
}

/** MapLibre GL JS, pinned: the web twin of the native renderer, for binaries without it. */
const GL = 'https://unpkg.com/maplibre-gl@4.7.1/dist';

/**
 * The map without native MapLibre: MapLibre GL JS in a WebView, on the same OpenFreeMap style, with
 * the same dots and line. The page is made once per scheme; what it shows is sent in as it changes
 * (a live trip's trace grows without reloading the page).
 * ponytail: needs the network for the library as well as the tiles; the native map is the real one.
 */
function WebMap({
  marks,
  path,
  follow,
  interactive,
  style,
}: {
  marks: readonly MapMark[];
  path: readonly LngLat[];
  follow: boolean;
  interactive: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const web = useRef<ComponentRef<typeof WebView>>(null);
  const data = JSON.stringify({
    marks: marks.map((mark) => ({
      point: mark.point,
      color: mark.tone === 'end' ? theme.foreground : theme.primary,
    })),
    path: path.length > 1 ? path : [],
    ends: marks.filter((mark) => mark.tone !== 'here').map((mark) => mark.point),
    follow,
  });
  // The page, once per scheme and colour; the first drawing goes in with it.
  const first = useRef(data);
  const html = useMemo(
    () => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link href="${GL}/maplibre-gl.css" rel="stylesheet"><script src="${GL}/maplibre-gl.js"></script>
<style>html,body,#map{margin:0;height:100%;background:${theme.muted}}
.dot{width:10px;height:10px;border-radius:50%;border:3px solid ${theme.background}}</style>
</head><body><div id="map"></div><script>
var map = new maplibregl.Map({container:'map',
  style:'https://tiles.openfreemap.org/styles/${theme.dark ? 'dark' : 'positron'}',
  center:[0,0],zoom:1,interactive:${interactive},attributionControl:{compact:true}});
var dots = [];
// The credit as its (i) key, opened by a tap, not a banner over the trip.
map.on('load', function () {
  var credit = document.querySelector('.maplibregl-ctrl-attrib');
  if (credit) { credit.classList.remove('maplibregl-compact-show'); credit.removeAttribute('open'); }
});
window.draw = function (d) {
  var apply = function () {
    var line = d.path.length > 1 ? d.path : d.ends.length === 2 ? d.ends : [];
    var shape = {type:'Feature',properties:{},geometry:{type:'LineString',coordinates:line}};
    if (map.getSource('route')) map.getSource('route').setData(shape);
    else {
      map.addSource('route',{type:'geojson',data:shape});
      map.addLayer({id:'route',type:'line',source:'route',layout:{'line-cap':'round','line-join':'round'},
        paint:{'line-color':'${theme.primary}','line-width':4,'line-opacity':0.95}});
    }
    map.setPaintProperty('route','line-dasharray', d.path.length > 1 ? null : [1.5,1.5]);
    dots.forEach(function (m) { m.remove(); });
    dots = d.marks.map(function (m) {
      var el = document.createElement('div'); el.className = 'dot'; el.style.background = m.color;
      return new maplibregl.Marker({element:el}).setLngLat(m.point).addTo(map);
    });
    var pts = d.marks.map(function (m) { return m.point; }).concat(d.path);
    if (!pts.length) return;
    var last = d.path.length ? d.path[d.path.length - 1] : pts[pts.length - 1];
    if (d.follow) { map.easeTo({center:last,zoom:16,duration:300}); return; }
    var b = pts.reduce(function (box, p) { return box.extend(p); },
      new maplibregl.LngLatBounds(pts[0], pts[0]));
    if (b.getEast() - b.getWest() > 0.0005 || b.getNorth() - b.getSouth() > 0.0005)
      map.fitBounds(b,{padding:36,duration:0,maxZoom:15});
    else map.jumpTo({center:last,zoom:15});
  };
  if (map.loaded()) apply(); else map.once('load', apply);
};
window.draw(${first.current});
</script></body></html>`,
    [theme.dark, theme.muted, theme.background, theme.primary, interactive],
  );
  // Later drawings go into the page already loaded.
  useEffect(() => {
    if (data === first.current) return;
    web.current?.injectJavaScript(`window.draw && window.draw(${data}); true;`);
  }, [data]);

  return (
    <View
      style={[styles.frame, { backgroundColor: theme.muted }, style]}
      pointerEvents={interactive ? 'auto' : 'none'}
    >
      <WebView
        ref={web}
        source={{ html, baseUrl: 'https://garajj.fayzan.xyz' }}
        originWhitelist={['*']}
        scrollEnabled={false}
        style={{ backgroundColor: theme.muted }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}

/** A place as a map mark. */
export const markOf = (place: Pick<Place, 'latitude' | 'longitude'>, tone: MapMark['tone']) => ({
  point: [place.longitude, place.latitude] as LngLat,
  tone,
});

const styles = StyleSheet.create({
  frame: { height: 180, borderRadius: radius.lg, overflow: 'hidden' },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 3 },
});
