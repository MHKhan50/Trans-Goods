export type Role = "customer" | "driver" | "operator";

/** A driver can go online only once an operator has checked their CNIC and licence. */
export type DriverStatus = "pending" | "verified" | "suspended";

export type VehicleType = "loader" | "pickup" | "mazda" | "truck";

export type BookingStatus =
  | "requested"
  | "accepted"
  | "arrived"
  | "loading"
  | "in_transit"
  | "delivered"
  | "cancelled";

export interface Point {
  lat: number;
  lng: number;
}

export interface Place extends Point {
  address: string;
}

export interface VehicleSpec {
  type: VehicleType;
  name: string;
  nameUr: string;
  capacityKg: number;
  baseFare: number;
  perKm: number;
  minimumFare: number;
}

export interface FareQuote {
  vehicle: VehicleType;
  distanceKm: number;
  /** "road": measured along the road network; "estimate": straight line times the city detour factor. */
  distanceSource: "road" | "estimate";
  durationMin: number;
  baseFare: number;
  distanceFare: number;
  helperFare: number;
  nightSurcharge: number;
  total: number;
  currency: "PKR";
}
