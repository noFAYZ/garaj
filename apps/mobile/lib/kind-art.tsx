import type { EventType, VehicleType } from '@vehicle-os/domain';
import { Image as Picture } from 'expo-image';
import { memo } from 'react';
import { Image, type ImageSourcePropType } from 'react-native';
import accident from '@/assets/kinds/accident.png';
import charge from '@/assets/kinds/charge.png';
import cleaning from '@/assets/kinds/cleaning.png';
import expense from '@/assets/kinds/expense.png';
import fuel from '@/assets/kinds/fuel.png';
import inspection from '@/assets/kinds/inspection.png';
import insurance from '@/assets/kinds/insurance.png';
import maintenance from '@/assets/kinds/maintenance.png';
import modification from '@/assets/kinds/modification.png';
import note from '@/assets/kinds/note.png';
import purchase from '@/assets/kinds/purchase.png';
import registration from '@/assets/kinds/registration.png';
import repair from '@/assets/kinds/repair.png';
import sale from '@/assets/kinds/sale.png';
import trip from '@/assets/kinds/trip.png';
import valuation from '@/assets/kinds/valuation.png';
import menuMore from '@/assets/menu/everything-else.png';
import menuReminder from '@/assets/menu/reminder.png';
import menuScan from '@/assets/menu/scan.png';
import partAirFilter from '@/assets/parts/air-filter.png';
import partBattery from '@/assets/parts/battery.png';
import partBrakeDisc from '@/assets/parts/brake-disc.png';
import partBrakeFluid from '@/assets/parts/brake-fluid.png';
import partBrakePads from '@/assets/parts/brake-pads.png';
import partCabinFilter from '@/assets/parts/cabin-filter.png';
import partCoolant from '@/assets/parts/coolant.png';
import partEngineOil from '@/assets/parts/engine-oil.png';
import partFuelFilter from '@/assets/parts/fuel-filter.png';
import partGearboxOil from '@/assets/parts/gearbox-oil.png';
import partOilFilter from '@/assets/parts/oil-filter.png';
import partSparkPlug from '@/assets/parts/spark-plug.png';
import partTimingBelt from '@/assets/parts/timing-belt.png';
import partTyre from '@/assets/parts/tyre.png';
import partWiperBlades from '@/assets/parts/wiper-blades.png';
import partAlternator from '@/assets/parts/alternator.png';
import partControlArm from '@/assets/parts/control-arm.png';
import partDiffOil from '@/assets/parts/diff-oil.png';
import partExhaust from '@/assets/parts/exhaust.png';
import partGasket from '@/assets/parts/gasket.png';
import partHeadlight from '@/assets/parts/headlight.png';
import partPowerSteering from '@/assets/parts/power-steering.png';
import partRadiator from '@/assets/parts/radiator.png';
import partRadiatorFan from '@/assets/parts/radiator-fan.png';
import partRim from '@/assets/parts/rim.png';
import partShockAbsorber from '@/assets/parts/shock-absorber.png';
import partSpareTyre from '@/assets/parts/spare-tyre.png';
import partStarterMotor from '@/assets/parts/starter-motor.png';
import partTailLight from '@/assets/parts/tail-light.png';
import partTurbo from '@/assets/parts/turbo.png';
import vehicleAtv from '@/assets/vehicles/atv.png';
import vehicleBicycle from '@/assets/vehicles/bicycle.png';
import vehicleBoat from '@/assets/vehicles/boat.png';
import vehicleCar from '@/assets/vehicles/car.png';
import vehicleLawnmower from '@/assets/vehicles/lawnmower.png';
import vehicleMotorcycle from '@/assets/vehicles/motorcycle.png';
import vehicleRv from '@/assets/vehicles/rv.png';
import vehicleScooter from '@/assets/vehicles/scooter.png';
import vehicleSuv from '@/assets/vehicles/suv.png';
import vehicleTrailer from '@/assets/vehicles/trailer.png';
import vehicleTruck from '@/assets/vehicles/truck.png';
import vehicleVan from '@/assets/vehicles/van.png';

/**
 * Each kind of entry's drawing, from apps/web/src/public/categories, rasterised (some of those
 * SVGs are megabytes of embedded bitmaps). The retired kinds wear their closest: parts the
 * modification's pile, a document the note, a condition check the inspection.
 */
export const KIND_ART: Record<EventType, ImageSourcePropType> = {
  PURCHASE: purchase,
  MAINTENANCE: maintenance,
  REPAIR: repair,
  MODIFICATION: modification,
  INSPECTION: inspection,
  ACCIDENT: accident,
  FUEL: fuel,
  CHARGE: charge,
  CLEANING: cleaning,
  REGISTRATION: registration,
  INSURANCE: insurance,
  TRIP: trip,
  EXPENSE: expense,
  NOTE: note,
  VALUATION: valuation,
  CONDITION_CHECK: inspection,
  DOCUMENT_ADDED: note,
  PART_INSTALLED: modification,
  PART_REMOVED: modification,
  SALE: sale,
};

/**
 * Each position's full-colour drawing (from apps/web/src/public/parts icons, rasterised: some of
 * those SVGs are megabytes of embedded bitmaps). Chain, sprockets, the hull's and Other keep Solar.
 */
export const PART_ART: Record<string, ImageSourcePropType> = {
  ENGINE_OIL: partEngineOil,
  OIL_FILTER: partOilFilter,
  AIR_FILTER: partAirFilter,
  FUEL_FILTER: partFuelFilter,
  SPARK_PLUGS: partSparkPlug,
  TIMING_BELT: partTimingBelt,
  COOLANT: partCoolant,
  GEARBOX_OIL: partGearboxOil,
  BRAKE_PADS_FRONT: partBrakePads,
  BRAKE_PADS_REAR: partBrakePads,
  BRAKE_DISCS_FRONT: partBrakeDisc,
  BRAKE_DISCS_REAR: partBrakeDisc,
  BRAKE_FLUID: partBrakeFluid,
  TYRES_FRONT: partTyre,
  TYRES_REAR: partTyre,
  BATTERY: partBattery,
  WIPER_BLADES: partWiperBlades,
  CABIN_FILTER: partCabinFilter,
  TURBO: partTurbo,
  RADIATOR: partRadiator,
  RADIATOR_FAN: partRadiatorFan,
  GASKETS: partGasket,
  EXHAUST: partExhaust,
  DIFF_OIL: partDiffOil,
  RIMS: partRim,
  SPARE_TYRE: partSpareTyre,
  SHOCK_ABSORBERS: partShockAbsorber,
  CONTROL_ARMS: partControlArm,
  POWER_STEERING_FLUID: partPowerSteering,
  ALTERNATOR: partAlternator,
  STARTER_MOTOR: partStarterMotor,
  HEADLIGHTS: partHeadlight,
  TAIL_LIGHTS: partTailLight,
};

/**
 * The emoji the app has drawings for, keyed without the variation selector, and `part:<POSITION>`
 * for a part's own: `Glyph` draws these instead of the emoji (user, 2026-12-02: "change icons
 * everywhere"). The kinds' emoji wear their kind, the jobs' their part.
 */
export const GLYPH_ART: Record<string, ImageSourcePropType> = {
  '⛽': fuel,
  '🔌': charge,
  '🧰': maintenance,
  '🛠': repair,
  '⚙': modification,
  '🔍': inspection,
  '💥': accident,
  '🧼': cleaning,
  '📋': registration,
  '🛡': insurance,
  '🗺': trip,
  '💸': expense,
  '📝': note,
  '🛢': PART_ART.ENGINE_OIL!,
  '🛞': PART_ART.TYRES_FRONT!,
  '🛑': PART_ART.BRAKE_PADS_FRONT!,
  '⛓': PART_ART.TIMING_BELT!,
  '🔋': PART_ART.BATTERY!,
  '🌬': PART_ART.AIR_FILTER!,
  '❄': PART_ART.COOLANT!,
  '⚡': PART_ART.SPARK_PLUGS!,
  ...Object.fromEntries(Object.entries(PART_ART).map(([key, src]) => [`part:${key}`, src])),
  // The + fan's own cards (apps/web/src/public/menu).
  'menu:reminder': menuReminder,
  'menu:scan': menuScan,
  'menu:more': menuMore,
};

/** Whether `Glyph` draws this emoji (or `part:` key) as one of the drawings above. */
export const hasArt = (emoji: string) => emoji.replace(/\uFE0F/g, '') in GLYPH_ART;

/** A kind's drawing, square, decorative: the row or control it sits in carries the words. */
export const KindGlyph = memo(function KindGlyph({
  type,
  size = 22,
}: {
  type: EventType;
  size?: number;
}) {
  return (
    <Image
      source={KIND_ART[type] ?? note}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
});

/**
 * Each kind of vehicle's drawing, from apps/web/src/public/vehicles rasterised and trimmed to the
 * vehicle (a side view, so most are wider than tall). Other wears the mower: what is left once
 * cars, bikes, boats and rigs are counted is mostly kit with a small engine.
 */
export const VEHICLE_ART: Record<VehicleType, ImageSourcePropType> = {
  CAR: vehicleCar,
  SUV: vehicleSuv,
  TRUCK: vehicleTruck,
  MOTORCYCLE: vehicleMotorcycle,
  SCOOTER: vehicleScooter,
  BICYCLE: vehicleBicycle,
  BOAT: vehicleBoat,
  ATV: vehicleAtv,
  TRAILER: vehicleTrailer,
  VAN: vehicleVan,
  RV: vehicleRv,
  OTHER: vehicleLawnmower,
};

/**
 * A kind of vehicle's drawing, fitted inside `size` × `height` (square by default) and standing on
 * the box's floor — a wide car in a tall box parks at the bottom rather than floating. Decorative.
 */
export const VehicleArt = memo(function VehicleArt({
  type,
  size = 22,
  height = size,
}: {
  type: VehicleType;
  size?: number;
  height?: number;
}) {
  return (
    <Picture
      // A bundled asset is a number at runtime; RN's wider type names arrays expo-image refuses.
      source={(VEHICLE_ART[type] ?? vehicleCar) as number}
      style={{ width: size, height }}
      contentFit="contain"
      contentPosition="bottom"
      accessible={false}
    />
  );
});
