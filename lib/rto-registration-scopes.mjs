export const RTO_DAILY_FUEL_GROUPS = ["EV", "ICE"];
export const RTO_DAILY_CATEGORIES = ["2W", "3W", "4W"];
export const RTO_DAILY_CATEGORY_FILTERS = {
  "2W": {
    vehicleCategories: ["TWO WHEELER(NT)", "TWO WHEELER(T)"],
    vehicleClasses: [],
  },
  "3W": {
    vehicleCategories: ["THREE WHEELER(NT)", "THREE WHEELER(T)"],
    vehicleClasses: [],
  },
  "4W": {
    vehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
    vehicleClasses: [],
  },
};

export const RTO_DAILY_FUEL_FILTERS = {
  EV: ["PURE EV", "ELECTRIC(BOV)"],
  ICE: [
    "CNG ONLY",
    "DIESEL",
    "DUAL DIESEL/BIO CNG",
    "DUAL DIESEL/CNG",
    "DUAL DIESEL/LNG",
    "ETHANOL(E100)",
    "FLEX-FUEL(BIO-DIESEL)",
    "FLEX-FUEL(ETHANOL)",
    "HCNG",
    "HYDROGEN(ICE)",
    "LNG",
    "LPG ONLY",
    "METHANOL",
    "PETROL",
    "PETROL/CNG",
    "PETROL(E20)",
    "PETROL(E20)/CNG",
    "PETROL(E20)/LPG",
    "PETROL/LPG",
    "PETROL/METHANOL",
  ],
};


// Database integer columns may be returned as decimal strings. Empty strings,
// booleans, whitespace, exotic numeric syntax and fractions are not counts.
export function strictRegistrationCount(value) {
  const count=typeof value==="number"?value:typeof value==="string"&&/^(?:0|[1-9]\d*)$/.test(value)?Number(value):null;
  return Number.isSafeInteger(count)&&count>=0?count:null;
}
