import { Marker } from "@maplibre/maplibre-react-native";
import { createContext, useId, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

export interface MarkerContextValue {
  coordinate: [number, number];
}

export const MarkerContext = createContext<MarkerContextValue | null>(null);

function anchorObjectToAnchorString(anchor: { x: number; y: number }) {
  const horizontal = anchor.x <= 0.25 ? "left" : anchor.x >= 0.75 ? "right" : "center";
  const vertical = anchor.y <= 0.25 ? "top" : anchor.y >= 0.75 ? "bottom" : "center";

  if (horizontal === "center" && vertical === "center") return "center";
  if (horizontal === "center") return vertical;
  if (vertical === "center") return horizontal;

  return `${vertical}-${horizontal}` as "top-left" | "top-right" | "bottom-left" | "bottom-right";
}

export type MapMarkerProps = {
  children?: ReactNode;
  label?: string;
  /** Anchor point for the marker (0.0 to 1.0). Default is center (0.5, 0.5) */
  anchor?: { x: number; y: number };
  /** Allow marker to overlap with other markers. MapLibre has no native equivalent -- documented as a no-op here (see MAP_CAPABILITIES on the Mapbox side, which honors it). */
  allowOverlap?: boolean;
  /** Callback when marker is pressed */
  onPress?: () => void;
} & (
  | { coordinate: [number, number]; longitude?: never; latitude?: never }
  | { longitude: number; latitude: number; coordinate?: never }
);

/** A native marker view pinned to a coordinate. Prefer `MapGeoJSON`/`MapClusterLayer` above ~100 markers. */
export function MapMarker({
  children,
  label,
  anchor = { x: 0.5, y: 0.5 },
  allowOverlap: _allowOverlap = false,
  onPress,
  ...positionProps
}: MapMarkerProps) {
  const id = useId();

  const coordinate: [number, number] =
    "coordinate" in positionProps && positionProps.coordinate
      ? positionProps.coordinate
      : [positionProps.longitude, positionProps.latitude];

  return (
    <MarkerContext value={{ coordinate }}>
      <Marker id={id} lngLat={coordinate} anchor={anchorObjectToAnchorString(anchor)}>
        <Pressable onPress={onPress}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
            {children || <DefaultMarkerIcon />}
            {label && <MarkerLabel>{label}</MarkerLabel>}
          </View>
        </Pressable>
      </Marker>
    </MarkerContext>
  );
}

export type MarkerContentProps = {
  children?: ReactNode;
};

export function MarkerContent({ children }: MarkerContentProps) {
  return <View style={{ alignItems: "center", justifyContent: "center" }}>{children || <DefaultMarkerIcon />}</View>;
}

function DefaultMarkerIcon() {
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: "#3B82F6",
        borderWidth: 2,
        borderColor: "#FFFFFF",
        elevation: 5,
      }}
    />
  );
}

export type MarkerLabelProps = {
  children: ReactNode;
  position?: "top" | "bottom";
};

export function MarkerLabel({ children, position = "top" }: MarkerLabelProps) {
  return (
    <View
      style={[
        { position: "absolute", alignSelf: "center" },
        position === "top" ? { bottom: "100%", marginBottom: 4 } : { top: "100%", marginTop: 4 },
      ]}
    >
      <Text style={{ fontSize: 10, fontWeight: "600" }}>{children}</Text>
    </View>
  );
}
