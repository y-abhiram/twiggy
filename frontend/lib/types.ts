export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type ProviderId = "groq" | "gemini" | "openai";
export interface ProfileData {
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address: string;
  lat: number | null;
  lng: number | null;
}
export interface Profile extends ProfileData {
  id?: string;
  name: string;
  email?: string | null;
  is_guest?: boolean;
  is_demo?: boolean;
}
export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  matching_dishes: number;
}
export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  eligible: boolean;
  blocked_reason: string | null;
  restaurant_name?: string;
  cuisine?: string;
}
export interface CartLine {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  spice_level: number;
  eta_minutes: number;
}
export interface Cart {
  items: CartLine[];
  total: number;
  total_paise: number;
  delivery_fee: number;
  eta_minutes: number;
  version: number;
  budget: number;
  over_budget: boolean;
  high_value: boolean;
}
export interface Order {
  order_id: string;
  status: string;
  created_at: number;
  cart: Cart;
  history: { status: string; at: number }[];
  delivery: {
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    restaurant_lat?: number;
    restaurant_lng?: number;
    payment_method?: string;
    simulated?: boolean;
  };
}
export interface Preview {
  confirmation_id: string;
  cart: Cart;
  expires_at: number;
  requires_high_value_approval?: boolean;
  requires_budget_approval?: boolean;
}
export interface Trace {
  name: string;
  arguments: unknown;
  result?: Record<string, unknown>;
  status: "running" | "done" | "error";
}
export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  traces: Trace[];
  providerNotice?: string;
  preview?: Preview;
}
export interface Provider {
  id: ProviderId;
  name: string;
  model: string;
  configured: boolean;
}
export interface Conversation {
  id: string;
  title: string;
}
export interface Filters {
  query: string;
  cuisine: string;
  rating: boolean;
  budget: boolean;
  fast: boolean;
  sort: "recommended" | "rating" | "delivery" | "price";
}
export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];
export const CITY_COORDS: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
  "fish",
  "sesame",
];
export const DIETS: Record<Diet, string> = {
  nonveg: "No dietary restriction",
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
};
export const INITIAL: Profile = {
  name: "Guest",
  is_guest: true,
  diet: "nonveg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
  address: "",
  lat: null,
  lng: null,
};
export const EMPTY_CART: Cart = {
  items: [],
  total: 0,
  total_paise: 0,
  delivery_fee: 0,
  eta_minutes: 0,
  version: 0,
  budget: 500,
  over_budget: false,
  high_value: false,
};
export const STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
export const STATUS: Record<string, { title: string; detail: string }> = {
  PLACED: {
    title: "Your order is in!",
    detail: "We’re sending your order to the kitchen.",
  },
  ACCEPTED: {
    title: "The kitchen has your order",
    detail: "Your meal has been confirmed by the restaurant.",
  },
  PREPARING: {
    title: "Good things are cooking",
    detail: "Your food is being freshly prepared.",
  },
  OUT_FOR_DELIVERY: {
    title: "Next stop: your doorstep",
    detail: "Your meal has left the restaurant.",
  },
  DELIVERED: {
    title: "Enjoy every bite",
    detail: "Your order has been marked delivered.",
  },
  CANCELLED: {
    title: "Order cancelled",
    detail: "This order has been cancelled. You haven’t been charged.",
  },
};

export interface ContextSuggestions {
  period: string;
  timezone: string;
  city: string;
  headline: string;
  weather_status: "off" | "available" | "unavailable";
  weather: {
    temperature_c: number;
    code: number;
    label: string;
    observed_at: string;
    city: string;
    source: string;
    source_url: string;
  } | null;
  items: (Dish & { reason: string })[];
}
export interface SharedGroup {
  id: string;
  name: string;
  owner_id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: "OPEN" | "LOCKED" | "CLOSED" | "ORDERED";
  order_status: string | null;
  order_id: string | null;
  invite_token: string | null;
  invite_expires_at: number;
  members: { user_id: string; name: string; is_host: boolean }[];
  items: {
    dish_id: string;
    contributor_id: string;
    contributor: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    blocked_reason: string | null;
    can_edit: boolean;
    can_remove: boolean;
  }[];
  total: number;
  can_prepare: boolean;
  safety_note: string;
}
export interface GroupInvitation {
  name: string;
  restaurant_name: string;
  city: string;
  member_count: number;
}
